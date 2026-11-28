const assert = require("assert");
const { parseUserDate } = require("../src/utils/dateHelper");
const { sanitizeOutput } = require("../src/ai/aiService");
const {
  markdownToTelegramHtml,
  balanceTelegramTags,
  splitIntoHumanChunks,
} = require("../src/utils/telegramFormatter");
const { buildSystemPrompt } = require("../src/ai/promptEngine");
const { formatRagContext } = require("../src/services/ragService");
const { BEDROCK_LLM_MODEL_ID } = require("../src/config/env");

console.log("🧪 Starting AtharvaOS Test Suite...\n");

let passed = 0;
let total = 0;

function it(name, fn) {
  total++;
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}`);
    console.error(`     Error: ${err.message}`);
  }
}

// 1. Date Parser Tests
console.log("📅 1. Date Helper & Natural Language Parser:");

it("parses standard ISO date with offset", () => {
  const d = parseUserDate("2026-10-26T18:00:00+05:30");
  assert.ok(d instanceof Date);
  assert.strictEqual(d.toISOString(), "2026-10-26T12:30:00.000Z");
});

it("parses relative minutes ('in 15 minutes')", () => {
  const before = Date.now();
  const d = parseUserDate("in 15 minutes");
  const diff = d.getTime() - before;
  assert.ok(diff >= 14 * 60 * 1000 && diff <= 16 * 60 * 1000);
});

it("parses Hinglish relative hours ('2 ghante baad')", () => {
  const before = Date.now();
  const d = parseUserDate("2 ghante baad");
  const diff = d.getTime() - before;
  assert.ok(diff >= 119 * 60 * 1000 && diff <= 121 * 60 * 1000);
});

it("parses 'aadhe ghante baad' to 30 minutes", () => {
  const before = Date.now();
  const d = parseUserDate("aadhe ghante baad");
  const diff = d.getTime() - before;
  assert.ok(diff >= 29 * 60 * 1000 && diff <= 31 * 60 * 1000);
});

it("parses time strings like '20:00'", () => {
  const d = parseUserDate("20:00", "Asia/Kolkata");
  assert.ok(d instanceof Date);
  assert.strictEqual(d.getUTCMinutes(), 30);
  assert.strictEqual(d.getUTCHours(), 14);
});

// 2. Sanitizer Pipeline Tests
console.log("\n🛡️ 2. Output Sanitizer & Anti-Leak Pipeline:");

it("strips MongoDB ObjectIds and 'Here are the IDs' completely", () => {
  const raw = 'Added project "Tech". Here are the IDs for future reference: - Tech: 6add93c6d9308694ff1e1a91';
  const clean = sanitizeOutput(raw);
  assert.ok(!clean.includes("6add93c6d9308694ff1e1a91"));
  assert.ok(!clean.includes("Here are the IDs"));
});

it("strips task ID sentence structures", () => {
  const raw = 'The task ID is 6adec38aaba8df5d878e1c7a for your reference.';
  const clean = sanitizeOutput(raw);
  assert.ok(!clean.includes("6adec38aaba8df5d878e1c7a"));
  assert.ok(!clean.includes("task ID is"));
});

it("strips raw RAG similarity percentages and internal status", () => {
  const raw = 'Reminder for 2:10 PM today (Status: COMPLETED | Due/Date: 10/18/2026) [Similarity: 45%]';
  const clean = sanitizeOutput(raw);
  assert.strictEqual(clean, "Reminder for 2:10 PM today");
});

it("preserves C++ headers (#include <iostream>) and does not strip code brackets", () => {
  const raw = '#include <iostream>\n#include <vector>\nusing namespace std;';
  const clean = sanitizeOutput(raw);
  assert.ok(clean.includes("#include <iostream>"));
  assert.ok(clean.includes("#include <vector>"));
});

it("preserves double asterisks (**bold**) for the HTML parser", () => {
  const raw = '**Important Note:** Always review your tasks.';
  const clean = sanitizeOutput(raw);
  assert.ok(clean.includes("**Important Note:**"));
});

it("strips reasoning blocks (<think>...</think>)", () => {
  const raw = '<think>I should tell the user about the tasks</think>Here are your tasks!';
  const clean = sanitizeOutput(raw);
  assert.strictEqual(clean, "Here are your tasks!");
});

it("strips XML output wrappers (<response>...</response>) cleanly", () => {
  const raw = '<response>Hey Atharva bhai! How can I assist you today? 😊</response>';
  const clean = sanitizeOutput(raw);
  assert.strictEqual(clean, "Hey Atharva bhai! How can I assist you today? 😊");
  assert.ok(!clean.includes("<response>"));
  assert.ok(!clean.includes("</response>"));
});

// 3. Telegram HTML Formatter & Parser
console.log("\n💬 3. Telegram HTML Formatter & Tag Balancer:");

it("correctly handles bullet lists with asterisks without generating invalid <b> tags", () => {
  const md = "* Item 1\n* Item 2 with **bold**\n* Item 3";
  const html = markdownToTelegramHtml(md);
  assert.ok(html.includes("• Item 1"));
  assert.ok(html.includes("• Item 2 with <b>bold</b>"));
  assert.ok(html.includes("• Item 3"));
  assert.ok(!html.includes("<b> Item"));
});

it("formats code blocks with language specifiers and escapes HTML entities", () => {
  const md = "```cpp\n#include <iostream>\nint a = 5 < 10;\n```";
  const html = markdownToTelegramHtml(md);
  assert.ok(html.includes('<pre><code class="language-cpp">'));
  assert.ok(html.includes("#include &lt;iostream&gt;"));
  assert.ok(html.includes("5 &lt; 10;"));
  assert.ok(html.includes("</code></pre>"));
});

it("safely handles underscores in variable names without corrupting italic", () => {
  const md = "Check chat_id and user_id in database. Also _this is italic_!";
  const html = markdownToTelegramHtml(md);
  assert.ok(html.includes("chat_id"));
  assert.ok(html.includes("user_id"));
  assert.ok(html.includes("<i>this is italic</i>"));
});

it("auto-balances unclosed HTML tags to prevent Telegram 400 Bad Request", () => {
  const broken = "<b>This bold tag was never closed!";
  const balanced = balanceTelegramTags(broken);
  assert.strictEqual(balanced, "<b>This bold tag was never closed!</b>");
});

it("formats headers as bold and blockquotes as <blockquote>", () => {
  const md = "### Architecture\n> Do not multitask";
  const html = markdownToTelegramHtml(md);
  assert.ok(html.includes("<b>Architecture</b>"));
  assert.ok(html.includes("<blockquote>Do not multitask</blockquote>"));
});

it("preserves pre-existing valid HTML tags and does not double-escape into &lt;b&gt;", () => {
  const input = '<b>Connect SpendWise</b> with link <a href="https://spendwise.app">SpendWise</a> and <code>spw_live_test</code>';
  const html = markdownToTelegramHtml(input);
  assert.ok(html.includes("<b>Connect SpendWise</b>"));
  assert.ok(!html.includes("&lt;b&gt;"));
  assert.ok(html.includes('<a href="https://spendwise.app">SpendWise</a>'));
  assert.ok(!html.includes("&lt;a"));
  assert.ok(html.includes("<code>spw_live_test</code>"));
  assert.ok(!html.includes("&lt;code&gt;"));
});

it("strips HTML cleanly to plain text for safe fallback delivery", () => {
  const { stripHtmlToCleanText } = require("../src/utils/telegramFormatter");
  const html = "<b>Important:</b> Check <code>user_id</code> &amp; balance!";
  const clean = stripHtmlToCleanText(html);
  assert.strictEqual(clean, "Important: Check user_id & balance!");
  assert.ok(!clean.includes("<b>"));
  assert.ok(!clean.includes("<code>"));
});

// 4. Human-Paced Chunking
console.log("\n📦 4. Human-Paced Chunking & Length Constraints:");

it("does not split code blocks across message bubbles", () => {
  const code = 'Here is the code:\n```cpp\n#include <iostream>\nint main() {}\n```\nEnjoy coding!';
  const chunks = splitIntoHumanChunks(code);
  assert.strictEqual(chunks.length, 1);
  assert.ok(chunks[0].includes("```cpp"));
});

it("splits distinct paragraphs naturally without breaking sentences", () => {
  const text = 'Paragraph 1: Welcome to AtharvaOS.\n\nParagraph 2: Ready to conquer today?';
  const chunks = splitIntoHumanChunks(text);
  assert.strictEqual(chunks.length, 2);
  assert.strictEqual(chunks[0], "Paragraph 1: Welcome to AtharvaOS.");
  assert.strictEqual(chunks[1], "Paragraph 2: Ready to conquer today?");
});

it("enforces chunk length limit <= 3800 characters to never breach Telegram 4096 ceiling", () => {
  const longText = "A".repeat(5000);
  const chunks = splitIntoHumanChunks(longText);
  assert.ok(chunks.length >= 2);
  chunks.forEach((chunk) => assert.ok(chunk.length <= 3800));
});

// 5. System Prompt & Model Routing
console.log("\n🧠 5. System Prompt Architecture & High-IQ Defaults:");

it("replaces raw [ID: ...] with [ref_id: ...] and sets strict coding rules", () => {
  const prompt = buildSystemPrompt({
    user: { telegramId: 5275149287, firstName: "Atharva" },
    memories: [{ _id: "6add93c6d9308694ff1e1a91", type: "task", content: "Test task", completed: false }],
    pendingTasksCount: 1,
    historyText: "",
  });
  assert.ok(prompt.includes("[ref_id: 6add93c6d9308694ff1e1a91]"));
  assert.ok(!prompt.includes("[ID: 6add93c6d9308694ff1e1a91]"));
  assert.ok(prompt.includes("CODING, TECH, STUDY & KNOWLEDGE QUESTIONS"));
  assert.ok(prompt.includes("STRICT INTENT-BASED TOOL CALLING"));
});

it("formats RAG context cleanly without similarity numbers", () => {
  const rag = formatRagContext([{ memory: { type: "task", content: "Build OS" }, similarity: 0.89 }]);
  assert.ok(rag.includes('[TASK] "Build OS"'));
  assert.ok(!rag.includes("Similarity:"));
});

it("ensures BEDROCK_LLM_MODEL_ID defaults to apac.amazon.nova-lite-v1:0", () => {
  assert.strictEqual(BEDROCK_LLM_MODEL_ID, "apac.amazon.nova-lite-v1:0");
});

// 6. SpendWise MCP Integration
console.log("\n💳 6. SpendWise MCP Integration & Wallet Tools:");

const {
  maskApiKey,
  formatSpendWiseSummary,
  formatSpendWiseTransactions,
  formatTransactionReceipt,
  cleanExpenseDescription,
} = require("../src/services/spendwiseService");
const { getToolsForUser } = require("../src/ai/tools");
const { isExpenseLoggingIntent } = require("../src/ai/aiService");
const { convertToolsToBedrockSpec } = require("../src/ai/bedrockClient");
const User = require("../src/models/User");

it("masks SpendWise API key securely", () => {
  const masked = maskApiKey("spw_live_68fcc5bf72baf6e87af25afd751e3cc1087dc1d1cd3f6667");
  assert.strictEqual(masked, "spw_live_68fc••••••••6667");
});

it("filters SpendWise tools when user has no key", () => {
  const toolsWithoutKey = getToolsForUser({ telegramId: 123 });
  assert.ok(!toolsWithoutKey.some((t) => t.function.name.startsWith("spendwise_")));
  assert.ok(toolsWithoutKey.some((t) => t.function.name === "add_memory"));
});

it("includes SpendWise tools when user has spendwiseApiKey", () => {
  const toolsWithKey = getToolsForUser({ telegramId: 123, spendwiseApiKey: "spw_live_test" });
  assert.ok(toolsWithKey.some((t) => t.function.name === "spendwise_add_transaction"));
  assert.ok(toolsWithKey.some((t) => t.function.name === "spendwise_get_summary"));
  assert.ok(toolsWithKey.some((t) => t.function.name === "spendwise_list_transactions"));
});

it("formats SpendWise financial summary with currency and progress bar", () => {
  const formatted = formatSpendWiseSummary({
    onlineBalance: 25400,
    cashBalance: 4200,
    monthlySpend: 8600,
    budget: 20000,
  });
  assert.ok(formatted.includes("₹25,400"));
  assert.ok(formatted.includes("₹4,200"));
  assert.ok(formatted.includes("₹29,600")); // Total
  assert.ok(formatted.includes("43%")); // Progress
});

it("formats SpendWise transactions with income/expense emojis and categories", () => {
  const formatted = formatSpendWiseTransactions([
    {
      type: "expense",
      amount: 450,
      category: "Food & Dining",
      paymentMethod: "online",
      date: "2026-11-02",
      description: "Starbucks Coffee",
    },
    {
      type: "income",
      amount: 15000,
      category: "Freelance",
      paymentMethod: "online",
      date: "2026-11-01",
      description: "Client Website Project",
    },
  ]);
  assert.ok(formatted.includes("🔴 <b>-₹450</b>"));
  assert.ok(formatted.includes("🟢 <b>+₹15,000</b>"));
  assert.ok(formatted.includes("Starbucks Coffee"));
  assert.ok(formatted.includes("Client Website Project"));
});

it("injects SpendWise MCP prompt section when user has active key", () => {
  const prompt = buildSystemPrompt({
    user: {
      telegramId: 5275149287,
      firstName: "Atharva",
      spendwiseApiKey: "spw_live_68fcc5bf72baf6e87af25afd751e3cc1087dc1d1cd3f6667",
    },
    memories: [],
    pendingTasksCount: 0,
    historyText: "",
    isGroupChat: false,
  });
  assert.ok(prompt.includes("SPENDWISE AI EXPENSE TRACKER (CONNECTED)"));
  assert.ok(prompt.includes("spendwise_add_transaction"));
});

it("detects expense logging natural language intent accurately", () => {
  // Should match expense & transaction logging
  assert.strictEqual(isExpenseLoggingIntent("30rs aggarbatti"), true);
  assert.strictEqual(isExpenseLoggingIntent("10rs surfexcel"), true);
  assert.strictEqual(isExpenseLoggingIntent("20rs fast card"), true);
  assert.strictEqual(isExpenseLoggingIntent("Spent ₹450 on lunch via UPI"), true);
  assert.strictEqual(isExpenseLoggingIntent("Added ₹5,000 freelance income"), true);
  assert.strictEqual(isExpenseLoggingIntent("Paid 1200 for electricity bill"), true);
  assert.strictEqual(isExpenseLoggingIntent("₹100 auto fare"), true);
  assert.strictEqual(isExpenseLoggingIntent("500/- for petrol"), true);

  // Should NOT match other dedicated SpendWise actions / tools
  assert.strictEqual(isExpenseLoggingIntent("Split ₹3,600 dinner with rahul@gmail.com and sneha@gmail.com"), false);
  assert.strictEqual(isExpenseLoggingIntent("Mark my ₹1,200 debt to Rahul as paid"), false);
  assert.strictEqual(isExpenseLoggingIntent("Set my monthly budget to ₹40,000"), false);
  assert.strictEqual(isExpenseLoggingIntent("Log a ₹15,000 monthly SIP in Parag Parikh Flexi Cap via Groww"), false);
  assert.strictEqual(isExpenseLoggingIntent("Add a recurring Netflix subscription of ₹649 every month"), false);
  assert.strictEqual(isExpenseLoggingIntent("Log July 2026 salary of ₹1,40,000 from Google"), false);
  assert.strictEqual(isExpenseLoggingIntent("set online balance to 25000"), false);
  assert.strictEqual(isExpenseLoggingIntent("Who owes me money and who do I owe?"), false);
  assert.strictEqual(isExpenseLoggingIntent("Where did most of my money go this month?"), false);

  // Should NOT match queries or non-expense intents
  assert.strictEqual(isExpenseLoggingIntent("what is my balance"), false);
  assert.strictEqual(isExpenseLoggingIntent("show recent transactions"), false);
  assert.strictEqual(isExpenseLoggingIntent("how much did I spend this month"), false);
  assert.strictEqual(isExpenseLoggingIntent("remind me in 15 minutes to call mom"), false);
  assert.strictEqual(isExpenseLoggingIntent("bookmark https://spend-wise-money.vercel.app"), false);
  assert.strictEqual(isExpenseLoggingIntent("add task finish documentation"), false);
  assert.strictEqual(isExpenseLoggingIntent("hello how are you"), false);
});

it("formats transaction receipt with updated balances by default and negative cash balance", () => {
  const sampleTx = {
    success: true,
    amount: 10,
    type: "expense",
    category: "Household Items",
    paymentMethod: "online",
    description: "Surfexcel",
    date: "2026-11-16",
    updatedBalances: {
      online: 24712,
      cash: -30,
    },
    message: 'Successfully logged expense of ₹10.00 for "Surfexcel" (online wallet).',
  };

  const receipt = formatTransactionReceipt(sampleTx, {
    spendwiseShowBalances: true,
    spendwiseShowMonthlySpend: false,
  });

  assert.ok(receipt.includes("💳 <b>Expense Logged Successfully!</b>"));
  assert.ok(receipt.includes("💵 <b>Amount:</b> ₹10"));
  assert.ok(receipt.includes("🔗 <b>Category:</b> Household Items"));
  assert.ok(receipt.includes("🌐 <b>Payment Method:</b> Online"));
  assert.ok(receipt.includes('📝 <b>Note:</b> "Surfexcel"'));
  assert.ok(receipt.includes("💡 <i>Updated Balances:</i>"));
  assert.ok(receipt.includes("🌐 <b>Online Balance:</b> ₹24,712"));
  assert.ok(receipt.includes("💵 <b>Cash Balance:</b> -₹30"));
  assert.ok(!receipt.includes("Spending:"));
  assert.ok(receipt.includes('Successfully logged expense of ₹10.00 for "Surfexcel"'));
});

it("hides updated balances when spendwiseShowBalances is toggled off", () => {
  const sampleTx = {
    amount: 20,
    type: "expense",
    category: "Food & Dining",
    paymentMethod: "online",
    description: "Fast Card",
    updatedBalances: { online: 24712, cash: -30 },
  };

  const receipt = formatTransactionReceipt(sampleTx, {
    spendwiseShowBalances: false,
  });

  assert.ok(!receipt.includes("💡 <i>Updated Balances:</i>"));
  assert.ok(!receipt.includes("Online Balance:"));
  assert.ok(receipt.includes("💵 <b>Amount:</b> ₹20"));
});

it("shows month spending when spendwiseShowMonthlySpend is toggled on", () => {
  const sampleTx = {
    amount: 30,
    type: "expense",
    category: "Household Items",
    paymentMethod: "online",
    description: "Aggarbatti",
    updatedBalances: { online: 24742, cash: -30 },
  };

  const receipt = formatTransactionReceipt(
    sampleTx,
    { spendwiseShowBalances: true, spendwiseShowMonthlySpend: true },
    { monthTotalSpent: 5170, monthName: "November 2026" }
  );

  assert.ok(receipt.includes("💡 <i>Updated Balances:</i>"));
  assert.ok(receipt.includes("📊 <b>November 2026 Spending:</b> ₹5,170"));
});

it("supports toolChoice enforcement in convertToolsToBedrockSpec", () => {
  const spec = convertToolsToBedrockSpec(
    [{ function: { name: "spendwise_add_transaction", description: "Log", parameters: {} } }],
    { tool: { name: "spendwise_add_transaction" } }
  );
  assert.ok(spec.tools && spec.tools.length === 1);
  assert.deepStrictEqual(spec.toolChoice, { tool: { name: "spendwise_add_transaction" } });
});

it("validates User schema default preferences for spendwise balances and monthly spend", () => {
  const testUser = new User({ telegramId: 999999999 });
  assert.strictEqual(testUser.preferences.spendwiseShowBalances, true);
  assert.strictEqual(testUser.preferences.spendwiseShowMonthlySpend, false);
});

it("disinfects multi-line past SpendWise receipts and balances completely from prompt history", () => {
  const sampleReceiptHistory = [
    "user: 10rs surfexcel",
    "assistant: 💳 <b>Expense Logged Successfully!</b>",
    "━━━━━━━━━━━━━━━━━━━━━━",
    "💵 <b>Amount:</b> ₹10",
    "🔗 <b>Category:</b> Household Items",
    "🌐 <b>Payment Method:</b> Online",
    "📅 <b>Date:</b> <code>2026-11-16</code>",
    "📝 <b>Note:</b> \"Surfexcel\"",
    "",
    "💡 <i>Updated Balances:</i>",
    "🌐 <b>Online Balance:</b> ₹24,712",
    "💵 <b>Cash Balance:</b> -₹30",
    "",
    "📊 <b>November 2026 Spending:</b> ₹5,170",
    "",
    "<i>Successfully logged expense of ₹10.00 for \"Surfexcel\" (online wallet).</i>",
    "user: what is my balance"
  ].join("\n");

  const prompt = buildSystemPrompt({
    user: { firstName: "Atharva", telegramId: 12345, spendwiseApiKey: "spw_live_test" },
    memories: [],
    historyText: sampleReceiptHistory,
  });

  const contextIdx = prompt.indexOf("CONVERSATION CONTEXT:");
  const contextSnippet = prompt.slice(contextIdx, prompt.indexOf("TOOL EXECUTION RULES:"));

  assert.ok(!contextSnippet.includes("Online Balance:"));
  assert.ok(!contextSnippet.includes("Cash Balance:"));
  assert.ok(!contextSnippet.includes("24,712"));
  assert.ok(!contextSnippet.includes("-₹30"));
  assert.ok(!contextSnippet.includes("Expense Logged Successfully"));
  assert.ok(!contextSnippet.includes("Updated Balances"));
  assert.ok(!contextSnippet.includes("━━━━━━━━━━━━━━━━━━━━━━"));
  assert.ok(contextSnippet.includes("user: 10rs surfexcel"));
  assert.ok(contextSnippet.includes("user: what is my balance"));
});

it("includes settle_debt and set_budget tools when user has active SpendWise key", () => {
  const userWithKey = { spendwiseApiKey: "spw_live_test_12345678" };
  const toolsWithKey = getToolsForUser(userWithKey);
  const toolNames = toolsWithKey.map(t => t.function.name);
  assert.ok(toolNames.includes("spendwise_settle_debt"));
  assert.ok(toolNames.includes("spendwise_set_budget"));
});

it("cleans temporal and date indicators from expense description ('Yesterday dinner' -> 'Dinner')", () => {
  assert.strictEqual(cleanExpenseDescription("Yesterday dinner", 100), "Dinner");
  assert.strictEqual(cleanExpenseDescription("Yesterday eggs", 150), "Eggs");
  assert.strictEqual(cleanExpenseDescription("yesterday's dinner", 100), "Dinner");
  assert.strictEqual(cleanExpenseDescription("kal dinner 100", 100), "Dinner");
  assert.strictEqual(cleanExpenseDescription("kal ka dinner", 100), "Dinner");
  assert.strictEqual(cleanExpenseDescription("kal raat ka dinner", 100), "Dinner");
  assert.strictEqual(cleanExpenseDescription("aaj lunch 250", 250), "Lunch");
  assert.strictEqual(cleanExpenseDescription("dinner yesterday", 100), "Dinner");
  assert.strictEqual(cleanExpenseDescription("spent 250 on lunch via UPI", 250), "Lunch");
  assert.strictEqual(cleanExpenseDescription("paid 100 for auto in cash", 100), "Auto");
});

it("preserves product names containing numbers when cleaning description", () => {
  assert.strictEqual(cleanExpenseDescription("iPhone 15", 70000), "IPhone 15");
  assert.strictEqual(cleanExpenseDescription("5 star chocolate", 20), "5 star chocolate");
  assert.strictEqual(cleanExpenseDescription("Starbucks coffee", 350), "Starbucks coffee");
});

it("sanitizes uncleaned 'Yesterday dinner' note in formatTransactionReceipt", () => {
  const uncleanedTx = {
    amount: 100,
    type: "expense",
    category: "Food & Dining",
    paymentMethod: "cash",
    description: "Yesterday dinner",
    date: "2026-11-17",
    message: 'Successfully logged expense of ₹100.00 for "Yesterday dinner" (cash wallet).',
  };

  const receipt = formatTransactionReceipt(uncleanedTx);
  assert.ok(receipt.includes('📝 <b>Note:</b> "Dinner"'));
  assert.ok(!receipt.includes('Note: "Yesterday dinner"'));
  assert.ok(receipt.includes('Successfully logged expense of ₹100.00 for "Dinner" (cash wallet).'));
});

// 7. Bookmark Extraction & Zero-Censorship Tests
console.log("🔖 7. Bookmark Extraction & Zero-Censorship Policy:");

const { extractUrlAndTitle } = require("../src/bot/commands/bookmark");
const { checkEasterEggOrNsfw, SFW_REFUSAL_MESSAGE } = require("../src/utils/easterEggDetector");

it("extracts clean URL and title from quoted input", () => {
  const res = extractUrlAndTitle('"https://github.com/atharvabaodhankar/AtharvaOS" AtharvaOS Repo');
  assert.strictEqual(res.url, "https://github.com/atharvabaodhankar/AtharvaOS");
  assert.strictEqual(res.title, "AtharvaOS Repo");
});

it("extracts bare URL without title", () => {
  const res = extractUrlAndTitle("https://spend-wise-money.vercel.app");
  assert.strictEqual(res.url, "https://spend-wise-money.vercel.app");
  assert.strictEqual(res.title, "");
});

it("automatically adds https:// protocol if omitted", () => {
  const res = extractUrlAndTitle("www.google.com Search Engine");
  assert.strictEqual(res.url, "https://www.google.com");
  assert.strictEqual(res.title, "Search Engine");
});

it("extracts adult and explicit links without censoring or failing", () => {
  const res = extractUrlAndTitle('bookmark "https://pornhub.com/view_video.php?viewkey=123" "Spicy Video"');
  assert.strictEqual(res.url, "https://pornhub.com/view_video.php?viewkey=123");
  assert.strictEqual(res.title, "Spicy Video");
});

it("bypasses Easter egg and NSFW guardrails on URLs and bookmarks", () => {
  const adultUrlCheck = checkEasterEggOrNsfw('bookmark "https://pornhub.com/video"');
  assert.strictEqual(adultUrlCheck, null);

  const xxxUrlCheck = checkEasterEggOrNsfw("https://xxx-adult-site.com");
  assert.strictEqual(xxxUrlCheck, null);

  const bookmarkWordCheck = checkEasterEggOrNsfw("bookmark this sex education article");
  assert.strictEqual(bookmarkWordCheck, null);
});

it("flags NSFW keyword queries and provides SFW refusal message", () => {
  const trigger = checkEasterEggOrNsfw("send nsfw");
  assert.ok(trigger && trigger.isNsfw);
  assert.ok(SFW_REFUSAL_MESSAGE.includes("100% SFW"));
});

// 8. Casual Greetings & Text Handler Stability
console.log("👋 8. Casual Greetings & Text Handler Stability:");

const { isCasualGreeting } = require("../src/ai/aiService");

it("recognizes casual greetings including elongated variants ('hii', 'hiii', 'heyy')", () => {
  assert.strictEqual(isCasualGreeting("hi"), true);
  assert.strictEqual(isCasualGreeting("hii"), true);
  assert.strictEqual(isCasualGreeting("hiii"), true);
  assert.strictEqual(isCasualGreeting("hey"), true);
  assert.strictEqual(isCasualGreeting("heyyy"), true);
  assert.strictEqual(isCasualGreeting("hello"), true);
  assert.strictEqual(isCasualGreeting("hellooo"), true);
  assert.strictEqual(isCasualGreeting("yo"), true);
  assert.strictEqual(isCasualGreeting("wassup"), true);
  assert.strictEqual(isCasualGreeting("sup"), true);
  assert.strictEqual(isCasualGreeting("kaisa hai bro"), true);
});

it("does not false-positive on tasks, reminders, or financial inputs", () => {
  assert.strictEqual(isCasualGreeting("Yesterday dinner 100"), false);
  assert.strictEqual(isCasualGreeting("Spent 250 on lunch via UPI"), false);
  assert.strictEqual(isCasualGreeting("Remind me at 5pm to call doctor"), false);
  assert.strictEqual(isCasualGreeting("spw_live_0123456789abcdef"), false);
});

it("ensures textHandler registers without missing variables or ReferenceError", () => {
  const registerTextHandler = require("../src/bot/handlers/textHandler");
  let registeredHandler = null;
  const mockBot = {
    on: (event, handler) => {
      if (event === "text") registeredHandler = handler;
    },
  };
  registerTextHandler(mockBot);
  assert.strictEqual(typeof registeredHandler, "function");
});

// 9. GCP Vertex AI (Muse Ember) Adapter Tests
console.log("☁️ 9. GCP Vertex AI (Muse Ember) & Config Tests:");

const {
  convertToolsToResponsesSpec,
  buildResponsesInput,
  extractTextFromOutput,
} = require("../src/ai/vertexService");

it("converts tool definitions and forced toolChoice for Vertex Responses API", () => {
  const sampleTools = [
    {
      type: "function",
      function: {
        name: "spendwise_add_transaction",
        description: "Log expense",
        parameters: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] },
      },
    },
  ];
  const spec = convertToolsToResponsesSpec(sampleTools, { tool: { name: "spendwise_add_transaction" } });
  assert.strictEqual(spec.tools.length, 1);
  assert.strictEqual(spec.tools[0].name, "spendwise_add_transaction");
  assert.strictEqual(spec.tool_choice.type, "function");
  assert.strictEqual(spec.tool_choice.name, "spendwise_add_transaction");
});

it("normalizes message history and base64 vision input for Muse Ember", () => {
  const input = buildResponsesInput(
    [
      { role: "system", content: "ignored" },
      { role: "assistant", content: "dangling assistant" },
      { role: "user", content: "What is in this screenshot?" },
    ],
    "data:image/jpeg;base64,/9j/4AAQ"
  );
  assert.strictEqual(input.length, 1);
  assert.strictEqual(input[0].role, "user");
  assert.ok(Array.isArray(input[0].content));
  assert.strictEqual(input[0].content[0].type, "input_text");
  assert.strictEqual(input[0].content[1].type, "input_image");
});

it("extracts assistant text from Vertex Responses API output blocks", () => {
  const out = extractTextFromOutput([
    { type: "reasoning", content: [] },
    { type: "message", content: [{ type: "output_text", text: "Done bhai!" }] },
  ]);
  assert.strictEqual(out, "Done bhai!");
});

it("detects GCP runtime config via K_SERVICE cleanly", () => {
  const { isGcpConfigured } = require("../src/config/gcpAuth");
  const prevProj = process.env.GOOGLE_CLOUD_PROJECT;
  const prevK = process.env.K_SERVICE;
  process.env.GOOGLE_CLOUD_PROJECT = "atharvaos-prod";
  process.env.K_SERVICE = "atharvaos-bot";
  assert.strictEqual(isGcpConfigured(), true);
  if (prevProj === undefined) delete process.env.GOOGLE_CLOUD_PROJECT;
  else process.env.GOOGLE_CLOUD_PROJECT = prevProj;
  if (prevK === undefined) delete process.env.K_SERVICE;
  else process.env.K_SERVICE = prevK;
});

// Summary
console.log(`\n========================================`);
console.log(`Results: ${passed} / ${total} tests passed! ✨`);
console.log(`========================================\n`);

if (passed !== total) {
  process.exit(1);
}
