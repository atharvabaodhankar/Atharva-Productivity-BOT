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

// 7. Bookmark Extraction & SFW Cleanup Verification
console.log("🔖 7. Bookmark Extraction, Zero-Censorship & Legacy NSFW Purge:");

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { extractUrlAndTitle } = require("../src/bot/commands/bookmark");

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

it("confirms legacy NSFW, meme, and easter-egg files/commands are completely removed", () => {
  const rootDir = path.resolve(__dirname, "..");
  assert.strictEqual(fs.existsSync(path.join(rootDir, "src/bot/commands/easterEggs.js")), false);
  assert.strictEqual(fs.existsSync(path.join(rootDir, "src/utils/easterEggDetector.js")), false);
  assert.strictEqual(fs.existsSync(path.join(rootDir, "src/models/Alert.js")), false);
  assert.strictEqual(fs.existsSync(path.join(rootDir, "src/services/memeService.js")), false);
  assert.strictEqual(fs.existsSync(path.join(rootDir, "src/models/MemeRequest.js")), false);

  const botIndexSrc = fs.readFileSync(path.join(rootDir, "src/bot/index.js"), "utf8");
  assert.ok(!botIndexSrc.includes("easterEggs"));

  const textHandlerSrc = fs.readFileSync(path.join(rootDir, "src/bot/handlers/textHandler.js"), "utf8");
  assert.ok(!textHandlerSrc.includes("easterEggDetector"));
  assert.ok(!textHandlerSrc.includes("checkEasterEggOrNsfw"));
});

it("retains strict SFW guardrail and private link vault in system prompt", () => {
  const prompt = buildSystemPrompt({
    user: { telegramId: 5275149287, firstName: "Atharva" },
    memories: [],
    historyText: "",
  });
  assert.ok(prompt.includes("STRICT SFW POLICY"));
  assert.ok(prompt.includes("100% SFW"));
  assert.ok(prompt.includes("PRIVATE LINK VAULT"));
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

// 10. Admin Console Frontend Integrity Tests
console.log("\n🎨 10. Admin Console UI & DOM Consistency Tests:");

it("verifies admin-console/app.js parses cleanly with zero syntax errors", () => {
  const appJs = fs.readFileSync(path.resolve(__dirname, "../admin-console/app.js"), "utf8");
  new vm.Script(appJs);
});

it("verifies every getElementById in admin-console/app.js exists in index.html or dynamic templates", () => {
  const indexHtml = fs.readFileSync(path.resolve(__dirname, "../admin-console/index.html"), "utf8");
  const appJs = fs.readFileSync(path.resolve(__dirname, "../admin-console/app.js"), "utf8");

  const htmlIds = new Set(Array.from(indexHtml.matchAll(/\bid="([^"]+)"/g)).map((m) => m[1]));
  const dynamicIds = new Set(Array.from(appJs.matchAll(/\bid="([^"]+)"/g)).map((m) => m[1]));
  const jsIds = Array.from(appJs.matchAll(/document\.getElementById\("([^"]+)"\)/g)).map((m) => m[1]);

  assert.ok(jsIds.length >= 40, "Expected at least 40 bound DOM IDs in app.js");
  for (const id of jsIds) {
    assert.ok(
      htmlIds.has(id) || dynamicIds.has(id),
      `DOM ID "${id}" referenced in app.js is missing from index.html and dynamic templates`
    );
  }
});

it("ensures admin-console avoids native prompt/confirm/alert and legacy strings", () => {
  const indexHtml = fs.readFileSync(path.resolve(__dirname, "../admin-console/index.html"), "utf8");
  const appJs = fs.readFileSync(path.resolve(__dirname, "../admin-console/app.js"), "utf8");

  assert.ok(!/\b(?:window\.)?(?:prompt|confirm|alert)\s*\(/.test(appJs), "Native prompt/confirm/alert must not be used");
  assert.ok(!indexHtml.includes("MISSION CONTROL // LOCAL"));
  assert.ok(!indexHtml.includes("EASTER EGG"));
  assert.ok(!appJs.includes("/admin/alerts"));
});

// 11. Async Admin Service, Auth & Serve-Admin HTTP Tests
async function itAsync(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}`);
    console.error(`     Error: ${err.message}`);
  }
}

(async () => {
  console.log("\n🛡️ 11. Admin Service, Auth Gate & HTTP Server Tests:");

  const {
    getAdminStats,
    getAdminConversations,
    getAdminUserDetail,
    updateAdminUserPreferences,
    sendAdminMessage,
    editAdminMessage,
    deleteAdminMessage,
    broadcastAdminMessage,
  } = require("../src/services/adminService");

  await itAsync("getAdminStats avoids 100-user truncation, uses aggregation (no N+1), and hides raw SpendWise keys", async () => {
    // Generate 125 users where user #125 is the most recently active
    const mockUsers = Array.from({ length: 125 }, (_, i) => ({
      _id: `u_${i + 1}`,
      telegramId: 1000 + i + 1,
      firstName: `User${i + 1}`,
      username: `user${i + 1}`,
      spendwiseApiKey: i === 124 ? "spw_live_secret_do_not_leak_123456" : "",
      createdAt: new Date(Date.now() - (200 - i) * 60000),
      preferences: { morningSummaryEnabled: true, nightlyReflectionEnabled: true, dailyRemindersEnabled: true },
    }));

    let historyAggCalled = 0;
    let memoryAggCalled = 0;

    const mockUserModel = {
      find: () => ({
        select: () => ({
          lean: async () => mockUsers,
        }),
      }),
    };
    const mockHistoryModel = {
      aggregate: async () => {
        historyAggCalled++;
        return [
          {
            _id: 1125,
            messageCount: 15,
            lastActive: new Date(),
            lastMessageSnippet: "Latest message from user 125",
            lastRole: "user",
            userMessages: 8,
            botMessages: 7,
          },
          {
            _id: 1001,
            messageCount: 3,
            lastActive: new Date(Date.now() - 86400000),
            lastMessageSnippet: "Old message",
            lastRole: "assistant",
            userMessages: 1,
            botMessages: 2,
          },
        ];
      },
      countDocuments: async () => 5,
      distinct: async () => [1125],
    };
    const mockMemoryModel = {
      aggregate: async () => {
        memoryAggCalled++;
        return [
          {
            _id: 1125,
            totalItems: 4,
            completedTasks: 2,
            pendingTasks: 1,
            activeReminders: 1,
            bookmarksCount: 1,
            goalsCount: 0,
            projectsCount: 0,
          },
        ];
      },
    };
    const mockStatsModel = {
      findOne: () => ({
        lean: async () => ({
          totalInputTokens: 1200,
          totalOutputTokens: 800,
          totalTokens: 2000,
          totalAiRequests: 14,
          voiceNotesGenerated: 3,
          modelBreakdown: { vertex_muse_ember_1_0: 14 },
        }),
      }),
    };
    const mockGroupConfig = { find: () => ({ lean: async () => [] }) };

    const result = await getAdminStats({
      User: mockUserModel,
      History: mockHistoryModel,
      Memory: mockMemoryModel,
      SystemStats: mockStatsModel,
      GroupConfig: mockGroupConfig,
    });

    assert.strictEqual(historyAggCalled, 1);
    assert.strictEqual(memoryAggCalled, 1);
    assert.strictEqual(result.totalUsers, 125);
    assert.strictEqual(result.users[0].telegramId, 1125);
    assert.strictEqual(result.users[0].spendwiseConnected, true);
    assert.strictEqual(result.users[0].spendwiseApiKey, undefined);
    assert.strictEqual(result.system.totalTokens, 2000);
    assert.strictEqual(result.system.voiceNotesGenerated, 3);
    assert.strictEqual(result.spendwiseConnectedUsers, 1);
  });

  await itAsync("getAdminConversations returns latest messages in chronological order with hasMore pagination", async () => {
    const descBatch = [
      { _id: "m3", chatId: 123, role: "assistant", content: "Newest reply", createdAt: new Date("2026-11-29T10:02:00Z") },
      { _id: "m2", chatId: 123, role: "user", content: "Second msg", createdAt: new Date("2026-11-29T10:01:00Z") },
    ];

    const mockHistory = {
      find: () => ({
        sort: () => ({
          limit: () => ({
            lean: async () => [...descBatch],
          }),
        }),
      }),
      countDocuments: async () => 10,
    };
    const mockUser = {
      findOne: () => ({
        select: () => ({
          lean: async () => ({ telegramId: 123, firstName: "Atharva", username: "op_athu" }),
        }),
      }),
    };

    const res = await getAdminConversations({
      targetChatId: "123",
      limit: 2,
      History: mockHistory,
      User: mockUser,
      GroupConfig: { findOne: () => ({ lean: async () => null }) },
    });

    assert.strictEqual(res.totalCount, 10);
    assert.strictEqual(res.hasMore, true);
    assert.strictEqual(res.messages[0]._id, "m2");
    assert.strictEqual(res.messages[1]._id, "m3");
  });

  await itAsync("getAdminUserDetail masks SpendWise key, excludes embeddings, and categorizes workspace", async () => {
    let excludedEmbedding = false;
    const res = await getAdminUserDetail({
      targetChatId: "5275149287",
      User: {
        findOne: () => ({
          lean: async () => ({
            telegramId: 5275149287,
            firstName: "Atharva",
            spendwiseApiKey: "spw_live_68fcc5bf72baf6e87af25afd751e3cc1087dc1d1cd3f6667",
            preferences: { personaStyle: "desi-hype" },
          }),
        }),
      },
      Memory: {
        find: () => ({
          select: (sel) => {
            excludedEmbedding = sel === "-embedding";
            return {
              sort: () => ({
                limit: () => ({
                  lean: async () => [
                    { _id: "1", type: "task", content: "Ship admin redesign", completed: false },
                    { _id: "2", type: "reminder", content: "Drink water", completed: false },
                    { _id: "3", type: "bookmark", content: "Repo", url: "https://github.com" },
                  ],
                }),
              }),
            };
          },
        }),
      },
      History: { countDocuments: async () => 5 },
      GroupConfig: { findOne: () => ({ lean: async () => null }) },
    });

    assert.strictEqual(excludedEmbedding, true);
    assert.strictEqual(res.user.spendwiseConnected, true);
    assert.ok(res.user.spendwiseKeyMasked.includes("••••••••"));
    assert.strictEqual(res.user.spendwiseApiKey, undefined);
    assert.strictEqual(res.workspace.tasks.length, 1);
    assert.strictEqual(res.workspace.reminders.length, 1);
    assert.strictEqual(res.workspace.bookmarks.length, 1);
  });

  await itAsync("updateAdminUserPreferences updates user prefs and group active flag safely", async () => {
    let savedGroup = null;
    const res = await updateAdminUserPreferences({
      targetChatId: -100123456,
      preferences: { morningSummaryEnabled: false, personaStyle: "professional" },
      groupEnabled: false,
      User: {
        findOneAndUpdate: () => ({
          lean: async () => ({ preferences: { morningSummaryEnabled: false, personaStyle: "professional" } }),
        }),
      },
      GroupConfig: {
        findOneAndUpdate: (_q, update) => ({
          lean: async () => {
            savedGroup = update.$set.enabled;
            return { enabled: savedGroup };
          },
        }),
      },
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(savedGroup, false);
  });

  await itAsync("handles empty DB and boundary error inputs cleanly across adminService", async () => {
    const emptyStats = await getAdminStats({
      User: { find: () => ({ select: () => ({ lean: async () => [] }) }) },
      History: {
        aggregate: async () => [],
        countDocuments: async () => 0,
        distinct: async () => [],
      },
      Memory: { aggregate: async () => [] },
      SystemStats: { findOne: () => ({ lean: async () => null }) },
      GroupConfig: { find: () => ({ lean: async () => [] }) },
    });
    assert.strictEqual(emptyStats.totalUsers, 0);
    assert.strictEqual(emptyStats.completionRate, 0);
    assert.deepStrictEqual(emptyStats.users, []);

    await assert.rejects(
      () => getAdminConversations({ targetChatId: "not_a_number" }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => getAdminUserDetail({ targetChatId: "" }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => sendAdminMessage({ bot: {}, targetChatId: 123, text: "   " }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => editAdminMessage({ bot: {}, chatId: 123, telegramMessageId: 1, newText: "" }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => broadcastAdminMessage({ bot: {}, text: "   ", dryRun: false }),
      (err) => err.statusCode === 400
    );
  });

  await itAsync("sendAdminMessage, editAdminMessage, and deleteAdminMessage support replyTo, HTML edit, and delete", async () => {
    let lastSent = null;
    let lastEdited = null;
    let lastDeleted = null;
    const mockBot = {
      telegram: {
        sendMessage: async (cid, html, opts) => {
          lastSent = { cid, html, opts };
          return { message_id: 901 };
        },
        editMessageText: async (cid, mid, inline, html, opts) => {
          lastEdited = { cid, mid, html, opts };
        },
        deleteMessage: async (cid, mid) => {
          lastDeleted = { cid, mid };
        },
      },
    };
    const mockHistory = {
      create: async (doc) => ({ _id: "h1", ...doc }),
      findByIdAndUpdate: async (id, upd) => ({ _id: id, ...upd }),
      findByIdAndDelete: async () => ({ _id: "h1" }),
    };

    const sent = await sendAdminMessage({
      bot: mockBot,
      targetChatId: 5275149287,
      text: "Hello **boss**",
      replyToMessageId: 55,
      History: mockHistory,
    });
    assert.strictEqual(sent.telegramMessageId, 901);
    assert.strictEqual(lastSent.opts.reply_parameters.message_id, 55);
    assert.ok(lastSent.html.includes("<b>boss</b>"));

    const edited = await editAdminMessage({
      bot: mockBot,
      messageId: "h1",
      chatId: 5275149287,
      telegramMessageId: 901,
      newText: "Updated **message**",
      History: mockHistory,
    });
    assert.strictEqual(edited.telegramEdited, true);
    assert.ok(lastEdited.html.includes("<b>message</b>"));

    const deleted = await deleteAdminMessage({
      bot: mockBot,
      messageId: "h1",
      chatId: 5275149287,
      telegramMessageId: 901,
      History: mockHistory,
    });
    assert.strictEqual(deleted.telegramDeleted, true);
    assert.deepStrictEqual(lastDeleted, { cid: 5275149287, mid: 901 });
  });

  await itAsync("broadcastAdminMessage supports dryRun preview and segmented delivery", async () => {
    const sentTargets = [];
    const mockUsers = [
      { telegramId: 101, firstName: "A", spendwiseApiKey: "spw_live_123" },
      { telegramId: 102, firstName: "B", spendwiseApiKey: "" },
    ];
    const mockUserModel = {
      find: () => ({
        select: () => ({
          lean: async () => mockUsers,
        }),
      }),
    };
    const mockHistory = {
      create: async () => ({}),
      distinct: async () => [101, 102],
    };

    const dry = await broadcastAdminMessage({
      segment: "spendwise_users",
      text: "Feature update!",
      dryRun: true,
      User: mockUserModel,
      History: mockHistory,
    });
    assert.strictEqual(dry.dryRun, true);
    assert.strictEqual(dry.recipientCount, 1);
    assert.strictEqual(dry.recipients[0].telegramId, 101);

    const live = await broadcastAdminMessage({
      bot: {},
      segment: "spendwise_users",
      text: "Feature update!",
      dryRun: false,
      User: mockUserModel,
      History: mockHistory,
      senderFn: async (_bot, cid) => {
        sentTargets.push(cid);
        return { message_id: 777 };
      },
    });
    assert.strictEqual(live.sentCount, 1);
    assert.deepStrictEqual(sentTargets, [101]);
  });

  await itAsync("lambda handler rejects missing/invalid x-admin-secret before touching DB", async () => {
    const prevSecret = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = "test_secret_abc";
    const { handler } = require("../src/handlers/lambda");

    const r1 = await handler({ httpMethod: "GET", path: "/api/stats", queryStringParameters: { chatId: "5275149287" }, headers: {} });
    assert.strictEqual(r1.statusCode, 401);

    const r2 = await handler({
      httpMethod: "POST",
      path: "/api/admin/broadcast",
      headers: { "x-admin-secret": "wrong" },
      body: JSON.stringify({ ownerId: "5275149287", text: "hi" }),
    });
    assert.strictEqual(r2.statusCode, 401);

    if (prevSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = prevSecret;
  });

  await itAsync("serve-admin HTTP server enforces auth on /api/stats, serves static UI, and blocks path traversal", async () => {
    const prevSecret = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = "local_test_secret_99";
    const { createAdminServer } = require("../serve-admin");
    const server = createAdminServer();

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const unauthStats = await fetch(`${base}/api/stats?chatId=5275149287`);
      assert.strictEqual(unauthStats.status, 401);

      const unauthConvo = await fetch(`${base}/api/admin/conversations?chatId=5275149287&targetChatId=5275149287`);
      assert.strictEqual(unauthConvo.status, 401);

      const indexRes = await fetch(`${base}/`);
      assert.strictEqual(indexRes.status, 200);
      const html = await indexRes.text();
      assert.ok(html.includes("AtharvaOS Bot Studio"));

      const cssRes = await fetch(`${base}/admin/style.css`);
      assert.strictEqual(cssRes.status, 200);

      const traversalRes = await fetch(`${base}/..%2Fpackage.json`);
      assert.ok(traversalRes.status === 403 || traversalRes.status === 404);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      if (prevSecret === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = prevSecret;
    }
  });

  // 10. Voice Note Handler & 1-Tap Reminder Alert Actions
  console.log("🎙️ 10. Voice Handler & 1-Tap Reminder Actions Tests:");

  await itAsync("exports transcribeAudioBuffer from groqPool and rejects empty buffers", async () => {
    const { transcribeAudioBuffer } = require("../src/ai/groqPool");
    assert.strictEqual(typeof transcribeAudioBuffer, "function");
    let threw = false;
    try {
      await transcribeAudioBuffer(Buffer.alloc(0));
    } catch (e) {
      threw = /empty/i.test(e.message);
    }
    assert.strictEqual(threw, true);
  });

  await itAsync("registers voiceHandler for voice & audio and resolves audio metadata", async () => {
    const registerVoiceHandler = require("../src/bot/handlers/voiceHandler");
    let registeredEvents = null;
    let registeredFn = null;
    const mockBot = {
      on: (events, fn) => {
        registeredEvents = events;
        registeredFn = fn;
      },
    };
    registerVoiceHandler(mockBot);
    assert.deepStrictEqual(registeredEvents, ["voice", "audio"]);
    assert.strictEqual(typeof registeredFn, "function");

    const oggMeta = registerVoiceHandler.resolveAudioMeta({ mime_type: "audio/ogg" });
    assert.strictEqual(oggMeta.filename, "voice.ogg");
    const mp3Meta = registerVoiceHandler.resolveAudioMeta({ mime_type: "audio/mpeg" });
    assert.strictEqual(mp3Meta.filename, "voice.mp3");
  });

  await itAsync("builds 1-tap reminder alert keyboard with valid callback data", async () => {
    const { buildReminderAlertKeyboard } = require("../src/services/reminderService");
    const sampleId = "507f1f77bcf86cd799439011";
    const kb = buildReminderAlertKeyboard(sampleId);
    assert.ok(Array.isArray(kb.inline_keyboard));
    assert.strictEqual(kb.inline_keyboard[0].length, 3);
    assert.strictEqual(kb.inline_keyboard[0][0].callback_data, `rem_done_${sampleId}`);
    assert.strictEqual(kb.inline_keyboard[0][1].callback_data, `rem_snooze15_${sampleId}`);
    assert.strictEqual(kb.inline_keyboard[0][2].callback_data, `rem_tomorrow_${sampleId}`);
    for (const btn of kb.inline_keyboard[0]) {
      assert.ok(Buffer.byteLength(btn.callback_data, "utf8") <= 64);
    }
  });

  await itAsync("computes tomorrow 9:00 AM accurately in Asia/Kolkata", async () => {
    const { getTomorrowNineAm } = require("../src/bot/commands/reminders");
    // 2026-11-29 12:00 UTC -> 2026-11-29 17:30 IST -> tomorrow 9:00 AM IST = 2026-11-30 03:30 UTC
    const res = getTomorrowNineAm("Asia/Kolkata", new Date("2026-11-29T12:00:00.000Z"));
    assert.strictEqual(res.toISOString(), "2026-11-30T03:30:00.000Z");
  });

  // 11. Silent Auto-Memory (/memories) & Telegram Inline Mode Tests
  console.log("🧠 11. Silent Auto-Memory & Inline Mode Tests:");

  await itAsync("filters chatter vs durable personal messages in autoMemoryService", async () => {
    const { shouldAttemptAutoMemory, parseFactsJson } = require("../src/services/autoMemoryService");
    assert.strictEqual(shouldAttemptAutoMemory("hi"), false);
    assert.strictEqual(shouldAttemptAutoMemory("/memories"), false);
    assert.strictEqual(shouldAttemptAutoMemory("ok bro"), false);
    assert.strictEqual(shouldAttemptAutoMemory("My sister's birthday is October 12 and she loves coffee"), true);

    const parsed = parseFactsJson("```json\n{\"facts\":[{\"content\":\"Sister's birthday is Oct 12\",\"category\":\"date\"}]}\n```");
    assert.strictEqual(parsed.length, 1);
    assert.strictEqual(parsed[0].content, "Sister's birthday is Oct 12");
    assert.strictEqual(parsed[0].category, "date");
    assert.deepStrictEqual(parseFactsJson("not-json"), []);
  });

  await itAsync("builds /memories view with auto-memory badges, forget buttons, and HTML escaping", async () => {
    const { buildMemoriesView } = require("../src/bot/commands/memories");
    const emptyView = buildMemoriesView([]);
    assert.ok(emptyView.message.includes("Second Brain is empty"));

    const view = buildMemoriesView([
      { _id: "507f1f77bcf86cd799439011", content: "Allergic to <peanuts>", tags: ["auto-memory", "health"] },
      { _id: "507f1f77bcf86cd799439012", content: "Manual note", tags: [] },
    ]);
    assert.ok(view.message.includes("&lt;peanuts&gt;"));
    assert.ok(view.message.includes("🧠"));
    assert.ok(view.message.includes("📝"));
    assert.strictEqual(view.reply_markup.inline_keyboard[0][0].callback_data, "mem_del_507f1f77bcf86cd799439011");
    assert.strictEqual(view.reply_markup.inline_keyboard[0][1].callback_data, "mem_del_507f1f77bcf86cd799439012");
  });

  await itAsync("registers inlineHandler and builds valid Telegram inline article results", async () => {
    const registerInlineHandler = require("../src/bot/handlers/inlineHandler");
    let registeredEvent = null;
    let registeredFn = null;
    const mockBot = {
      on: (event, fn) => {
        registeredEvent = event;
        registeredFn = fn;
      },
    };
    registerInlineHandler(mockBot);
    assert.strictEqual(registeredEvent, "inline_query");
    assert.strictEqual(typeof registeredFn, "function");

    const bmRes = registerInlineHandler.buildBookmarkInlineResult({
      _id: "507f1f77bcf86cd799439013",
      content: "SpendWise <Docs>",
      url: "https://example.com",
    });
    assert.strictEqual(bmRes.type, "article");
    assert.ok(bmRes.input_message_content.message_text.includes("SpendWise &lt;Docs&gt;"));

    const aiRes = registerInlineHandler.buildAiInlineResult("2+2", "4 <exact>");
    assert.strictEqual(aiRes.type, "article");
    assert.strictEqual(aiRes.input_message_content.parse_mode, "HTML");
    assert.ok(aiRes.input_message_content.message_text.includes("4 &lt;exact&gt;"));
  });

  await itAsync("detects shorthand expense phrases like 440 rs pizza and 50rs personal use", async () => {
    const { isExpenseLoggingIntent } = require("../src/ai/aiService");
    assert.strictEqual(isExpenseLoggingIntent("440 rs pizza"), true);
    assert.strictEqual(isExpenseLoggingIntent("220 pizza"), true);
    assert.strictEqual(isExpenseLoggingIntent("50rs personal use"), true);
  });

  // 12. Audit Security & Reliability Tests
  console.log("🔐 12. Audit Security & Reliability Tests:");

  await itAsync("verifies Telegram WebApp initData HMAC-SHA256 signatures and rejects tampering", async () => {
    const crypto = require("crypto");
    const { verifyTelegramInitData } = require("../src/utils/telegramAuth");
    const botToken = "123456:TEST_BOT_TOKEN";
    const authDate = Math.floor(Date.now() / 1000);
    const userJson = JSON.stringify({ id: 5275149287, first_name: "Atharva" });
    const params = new URLSearchParams({ auth_date: String(authDate), user: userJson });
    const pairs = Array.from(params.entries())
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
    const hash = crypto.createHmac("sha256", secret).update(pairs).digest("hex");
    params.set("hash", hash);

    const ok = verifyTelegramInitData(params.toString(), botToken);
    assert.strictEqual(ok.valid, true);
    assert.strictEqual(ok.userId, "5275149287");

    params.set("hash", "0".repeat(64));
    const bad = verifyTelegramInitData(params.toString(), botToken);
    assert.strictEqual(bad.valid, false);
  });

  await itAsync("lambda handler rejects unauthenticated /api/tasks and /api/preferences before touching DB", async () => {
    const { handler } = require("../src/handlers/lambda");
    const rTasks = await handler({
      httpMethod: "GET",
      path: "/api/tasks",
      queryStringParameters: { chatId: "5275149287" },
      headers: {},
    });
    assert.strictEqual(rTasks.statusCode, 401);

    const rPrefs = await handler({
      httpMethod: "PATCH",
      path: "/api/preferences",
      headers: {},
      body: JSON.stringify({ chatId: "5275149287", dailyRemindersEnabled: false }),
    });
    assert.strictEqual(rPrefs.statusCode, 401);
  });

  await itAsync("enforces fail-closed CRON_SECRET on Cloud Run /cron and History 90-day TTL index", async () => {
    const { isCronAuthorized } = require("../src/handlers/cloudRun");
    assert.strictEqual(isCronAuthorized({}, {}, ""), false);
    assert.strictEqual(isCronAuthorized({ "x-cron-secret": "wrong" }, {}, "sec123"), false);
    assert.strictEqual(isCronAuthorized({ "x-cron-secret": "sec123" }, {}, "sec123"), true);
    assert.strictEqual(isCronAuthorized({}, { cron_secret: "sec123" }, "sec123"), true);

    const History = require("../src/models/History");
    const indexes = History.schema.indexes();
    const hasTtl = indexes.some(([fields, opts]) => fields.createdAt === 1 && opts?.expireAfterSeconds === 60 * 60 * 24 * 90);
    assert.strictEqual(hasTtl, true);

    const { escapeHtml } = require("../src/utils/telegramFormatter");
    assert.strictEqual(escapeHtml("<script>&"), "&lt;script&gt;&amp;");
  });

  console.log("\n💸 Usage & Bill Estimates:");

  await itAsync("prices LLM tokens, TTS free tier, Whisper seconds and FREE_PROVIDERS", async () => {
    const { estimateCostUsd } = require("../src/config/pricing");
    const env = {};
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

    // 1M in + 1M out on Muse Ember = $0.10 + $0.50
    near(estimateCostUsd("vertex/muse-ember-1.0", { inputUnits: 1e6, outputUnits: 1e6 }, { env }), 0.6);
    // Loose match: bare id resolves to the vertex entry
    near(estimateCostUsd("muse-ember-1.0", { inputUnits: 1e6 }, { env }), 0.1);
    // WaveNet: first 1M chars/month free
    near(estimateCostUsd("gcp-tts/wavenet", { inputUnits: 500000 }, { env }), 0);
    near(estimateCostUsd("gcp-tts/wavenet", { inputUnits: 500000 }, { env, freeAlreadyUsed: 800000 }), 4 * 0.3);
    // Whisper turbo: $0.04 per hour
    near(estimateCostUsd("groq/whisper-large-v3-turbo", { inputUnits: 3600 }, { env }), 0.04);
    // Unknown model → null, free provider → 0, override wins
    assert.strictEqual(estimateCostUsd("mystery/model", { inputUnits: 1e6 }, { env }), null);
    assert.strictEqual(
      estimateCostUsd("groq/openai/gpt-oss-120b", { inputUnits: 1e6 }, { env: { FREE_PROVIDERS: "groq" } }),
      0
    );
    near(
      estimateCostUsd("vertex/muse-ember-1.0", { inputUnits: 1e6 }, {
        env: { PRICING_OVERRIDES: '{"vertex/muse-ember-1.0":{"input":2}}' },
      }),
      2
    );
  });

  await itAsync("aggregates daily usage into today / month / lifetime totals and HTML report", async () => {
    const { computeUsageSummary, formatUsageReport, safeKey } = require("../src/services/usageService");
    const env = { USD_TO_INR: "80" };
    assert.strictEqual(safeKey("apac.amazon.nova-lite-v1:0"), "apac_amazon_nova-lite-v1:0");

    const llm = (inp, out) => ({ model: "vertex/muse-ember-1.0", kind: "llm", calls: 2, inputUnits: inp, outputUnits: out });
    const tts = (chars) => ({ model: "gcp-tts/wavenet", kind: "tts", calls: 1, inputUnits: chars });
    const docs = [
      { date: "2026-11-30", items: { a: llm(1e6, 0) } },                  // previous month: $0.10
      { date: "2026-12-01", items: { a: llm(1e6, 1e6), t: tts(900000) } }, // $0.60, TTS free
      { date: "2026-12-10", items: { t: tts(300000), x: { model: "mystery/model", kind: "llm", calls: 1, inputUnits: 5 } } }, // 200K billable chars = $0.80
    ];
    const s = computeUsageSummary(docs, { todayKey: "2026-12-10", env });
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
    near(s.totals.today, 0.8);
    near(s.totals.month, 1.4);
    near(s.totals.lifetime, 1.5);
    near(s.projectedMonth, (1.4 / 10) * 31);
    assert.deepStrictEqual(s.unpriced, ["mystery/model"]);
    assert.strictEqual(s.firstDate, "2026-11-30");
    assert.strictEqual(s.monthItems[0].model, "gcp-tts/wavenet");

    const html = formatUsageReport(s, { env });
    assert.ok(html.includes("USAGE &amp; BILL ESTIMATE"));
    assert.ok(html.includes("$0.80 (≈ ₹64.00)"));
    assert.ok(html.includes("no rate set"));
  });

  // Summary
  console.log(`\n========================================`);
  console.log(`Results: ${passed} / ${total} tests passed! ✨`);
  console.log(`========================================\n`);

  if (passed !== total) {
    process.exit(1);
  }
})();
