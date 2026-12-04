const { executeWithFailover } = require("./groqPool");
const { executeBedrockConverse, isBedrockConfigured } = require("./bedrockService");
const { executeVertexConverse, isVertexConfigured } = require("./vertexService");
const { tools, getToolsForUser } = require("./tools");
const { buildSystemPrompt } = require("./promptEngine");
const { parseUserDate } = require("../utils/dateHelper");
const { generateEmbedding } = require("../services/embeddingService");
const { retrieveRelevantMemories, formatRagContext } = require("../services/ragService");
const { maybeSaveAutoMemories } = require("../services/autoMemoryService");
const Memory = require("../models/Memory");
const User = require("../models/User");
const mongoose = require("mongoose");
const { getReminders } = require("../services/memoryService");

// Comprehensive sanitizer to strip any leaked reasoning, XML tags, ObjectIds, RAG artifacts, or bot POV scratchpads
function sanitizeOutput(text, userName = "bhai") {
  if (!text) return `Done ${userName}! Maine sab update kar diya hai! ✨`;

  let raw = String(text);

  // 1. Strip all XML reasoning & tool call tags (including unclosed tags if output was truncated)
  raw = raw
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "")
    .replace(/<thinking>[\s\S]*?(?:<\/thinking>|$)/gi, "")
    .replace(/<thought>[\s\S]*?(?:<\/thought>|$)/gi, "")
    .replace(/<reasoning>[\s\S]*?(?:<\/reasoning>|$)/gi, "")
    .replace(/<thought_process>[\s\S]*?(?:<\/thought_process>|$)/gi, "")
    .replace(/<scratchpad>[\s\S]*?(?:<\/scratchpad>|$)/gi, "")
    .replace(/<function=[\s\S]*?(?:<\/function>|$)/gi, "")
    .replace(/<\/?function>/gi, "")
    .replace(/<\/?tool_call>/gi, "")
    .replace(/<\/?(?:response|output|message|answer|reply|final_answer|model_output)>/gi, "");

  // 2. If the model output a structured thought block with a labeled final spoken response:
  const labeledMatch = raw.match(
    /(?:Final\s*(?:Response|Answer|Output|Polish|Reply)|Spoken\s*(?:Response|Text)|Assistant\s*(?:Response|Reply)|Response|Reply):\s*["']?([\s\S]+?)["']?$/i
  );
  if (labeledMatch && labeledMatch[1] && labeledMatch[1].trim().length > 3) {
    raw = labeledMatch[1].trim();
  }

  // 3. Strip explicit bot POV scratchpad headers if present at the beginning
  raw = raw
    .replace(/^(?:AtharvaOS\s*\(Bot POV\)|\[Bot POV\]|Bot POV:?)\s*/i, "")
    .trim();

  // 4. Scrub raw RAG metadata and status artifacts
  raw = raw.replace(/\[Similarity:\s*\d+%\s*\]/gi, "");
  raw = raw.replace(/\(Status:\s*(?:COMPLETED|ACTIVE|PENDING)[^)]*\)/gi, "");

  // 5. Scrub system/database ObjectIds and "Here are the IDs / task ID is ... for your reference" phrases
  raw = raw.replace(/\b(?:The\s+)?(?:task|item|project|goal|reminder)\s+ID\s*(?:is|:)?\s*[0-9a-fA-F]{24}\s*(?:for\s+your\s+reference\.?)?/gi, "");
  raw = raw.replace(/\b(?:ID:?\s*)?[0-9a-fA-F]{24}\b/gi, "");
  raw = raw.replace(/(?:task|item|project|goal|reminder)\s+ID\s*(?:is|:)?\s*/gi, "");
  raw = raw.replace(/Here are the IDs(?:\s*for\s*future\s*reference)?:?/gi, "");
  raw = raw.replace(/\bfor\s+your\s+reference\.?/gi, "");
  raw = raw.replace(/\(ref_id:[^)]*\)/gi, "");
  raw = raw.replace(/\[ref_id:[^\]]*\]/gi, "");

  // 6. Clean dangling colons from lines where IDs were stripped (e.g. "- Task Name: \n" -> "- Task Name\n")
  raw = raw.replace(/:\s*$/gm, "");

  // 7. Clean outer whitespace/quotes without damaging markdown formatting
  let cleaned = raw
    .replace(/^[\s"'”]+/, "")
    .replace(/[\s"'”]+$/, "")
    .trim();

  if (!cleaned || cleaned.length < 2) {
    return `Done ${userName}! Maine sab update kar diya hai! ✨`;
  }

  return cleaned;
}

const CASUAL_GREETINGS = new Set([
  "hi", "hello", "hey", "yo", "ho", "haan", "ha", "ok", "okay",
  "kya hal", "kya chal raha", "sup", "wassup", "good morning", "good night", "bye",
  "kesa he bro", "kaisa hai bro", "kaisa he", "who made you"
]);

function isCasualGreeting(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.trim().toLowerCase().replace(/[!?.,]+$/, "");
  if (CASUAL_GREETINGS.has(clean)) return true;
  // Support variations/elongations like "hii", "hiii", "heyy", "helloo", "wassup"
  if (/^(h+i+|h+e+y+|h+e+l+l+o+|y+o+|s+u+p+|w+a+s+s+u+p+)[!.]*$/i.test(clean)) return true;
  return false;
}

/**
 * Detects whether the user is attempting to log an expense or income transaction
 * in SpendWise (e.g. "30rs aggarbatti", "10rs surfexcel", "spent 250 on lunch via UPI").
 *
 * CRITICAL GUARDRAIL:
 * Must ONLY match standard expense/income transactions. Must NOT match other dedicated
 * SpendWise tools (e.g. split_expense, settle_debt, set_budget, add_recurring_transaction,
 * add_investment, add_salary) or financial queries/summaries so those tools are not hijacked.
 */
function isExpenseLoggingIntent(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.trim().toLowerCase();

  // 1. Never match reminders, tasks, projects, bookmarks, or general conversation
  if (/^(?:remind|reminder|alarm|set\s+reminder|yad\s+dilana)\b/i.test(clean)) return false;
  if (/^(?:bookmark|save\s+bookmark|save\s+link|link)\b/i.test(clean)) return false;
  if (/^(?:add\s+task|new\s+task|task:|todo:|project:|create\s+project)\b/i.test(clean)) return false;

  // 2. Never match other dedicated SpendWise actions / tools:
  // a) Bill splits: split, divide, hissa, share bill, or containing an email address
  if (/\b(?:split|divide|hissa|share\s+bill)\b/i.test(clean) || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(clean)) {
    return false;
  }
  // b) Debts / Debt settlements: debts, settle, paid debt, mark paid, udhar
  if (/\b(?:debt|debts|settle|settled|owed|owes|karz|udhar|udhary|lena\s+hai|dena\s+hai)\b/i.test(clean)) {
    return false;
  }
  // c) Monthly budget ceiling: set budget, monthly budget, budget limit
  if (/\b(?:budget|spending\s+limit|ceiling)\b/i.test(clean)) {
    return false;
  }
  // d) Recurring transactions / subscriptions / recurring bills
  if (/\b(?:recurring|subscription|har\s+mahine|every\s+month|per\s+month|yearly|weekly\s+bill)\b/i.test(clean)) {
    return false;
  }
  // e) Investments / Portfolio: SIP, mutual fund, stock, share market, gold, silver, fd, fixed deposit, crypto, portfolio, groww, zerodha
  if (/\b(?:sip|mutual\s+fund|stocks?|shares?|gold|silver|fd|fixed\s+deposit|crypto|portfolio|groww|zerodha)\b/i.test(clean)) {
    return false;
  }
  // f) Salary credits from employer / company: "salary of ... from Google", "add salary"
  if (/\b(?:add\s+salary|log\s+salary|salary\s+of)\b/i.test(clean) && /\b(?:from|company|employer|source|org)\b/i.test(clean)) {
    return false;
  }
  // g) Direct balance updates: "set online balance to ...", "update cash balance"
  if (/\b(?:set\s+(?:online|cash|wallet)?\s*balance|update\s+(?:online|cash|wallet)?\s*balance|balance\s+set|balance\s+update)\b/i.test(clean)) {
    return false;
  }

  // 3. Exclude queries / questions / summaries / views / analytics (unless explicitly asking to log/record/enter)
  if (
    /^(?:what|how\s+much|how\s+many|show|list|tell|check|view|get|mere|kya|kitna|dikhao|batao|analytics|report)\b/i.test(clean) &&
    !/^(?:log|add|record|enter|save)\b/i.test(clean)
  ) {
    return false;
  }

  // 4. Explicit logging verbs with amount/noun
  if (/\b(?:log|record|enter|track)\s+(?:an?\s+)?(?:expense|transaction|spending|kharcha|income|payment)\b/i.test(clean)) {
    return true;
  }
  if (
    /\b(?:spent|spend|paid|pay|kharch|kharcha|de\s+diya|diya|bought|purchased)\b/i.test(clean) &&
    /(?:₹|rs\.?|inr|rupees?|rupay|bucks|\d+)/i.test(clean)
  ) {
    return true;
  }
  if (
    /\b(?:received|got|credited|salary|freelance\s+income)\b/i.test(clean) &&
    /(?:₹|rs\.?|inr|rupees?|rupay|bucks|\d+)/i.test(clean)
  ) {
    return true;
  }

  // 5. Currency + amount patterns:
  // e.g. "30rs aggarbatti", "10 rs surfexcel", "20rs fast card", "500/- for petrol", "₹450 lunch", "rs 50 coffee"
  const hasCurrencyAmount = /(?:(?:₹|rs\.?|inr|rupees?|rupay)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:rs|rupees?|rupay|inr|\/-))/i.test(clean);
  if (hasCurrencyAmount) {
    if (/\?$/.test(clean) && /^(?:is|was|can|could|will|kya)\b/i.test(clean)) {
      return false;
    }
    return true;
  }

  // 6. Amount with preposition: "250 for lunch", "100 on groceries", "50 pe tea"
  if (/\b\d+(?:\.\d+)?\s*(?:for|on|pe|mein|in|ko|via)\s+[a-z0-9]/i.test(clean)) {
    if (/\bfor\s+\d+\s+(?:min|minutes|hours|days|weeks|sec|seconds)\b/i.test(clean)) {
      return false;
    }
    return true;
  }

  // 7. Shorthand "<amount> <item>" (e.g. "220 pizza", "50 coffee", "120 auto")
  const shorthandMatch = clean.match(/^\d+(?:\.\d+)?\s+([a-z][a-z0-9\s-]{1,40})$/i);
  if (shorthandMatch && !/\?$/.test(clean)) {
    const firstWordAfterNum = shorthandMatch[1].trim().split(/\s+/)[0].toLowerCase();
    const nonExpenseUnits = new Set([
      "min", "mins", "minute", "minutes", "sec", "secs", "second", "seconds",
      "hr", "hrs", "hour", "hours", "day", "days", "week", "weeks", "month", "months", "year", "years",
      "am", "pm", "km", "m", "cm", "mm", "kg", "g", "gm", "mg", "l", "ml", "gb", "mb", "kb", "tb",
      "px", "rem", "em", "percent", "times", "x", "ways", "people", "persons", "step", "steps",
    ]);
    if (!nonExpenseUnits.has(firstWordAfterNum)) {
      return true;
    }
  }

  return false;
}

async function executeToolHandler(functionName, args, chatId, user) {
  if (functionName === "add_memory") {
    const parsedDate = parseUserDate(args.date, user ? user.timezone : "Asia/Kolkata");
    let parentProjectId = null;
    let parentProjectName = "";

    if (args.projectName && args.type !== "project") {
      const trimmedName = args.projectName.trim();
      const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      let existingProj = await Memory.findOne({
        chatId,
        type: "project",
        content: new RegExp(`^${escapedName}$`, "i"),
      });

      if (!existingProj) {
        existingProj = await Memory.findOne({
          chatId,
          type: "project",
          content: new RegExp(escapedName, "i"),
        });
      }

      if (!existingProj) {
        existingProj = await Memory.create({
          chatId,
          type: "project",
          content: trimmedName,
          priority: "medium",
        });
      }

      parentProjectId = existingProj._id;
      parentProjectName = existingProj.content;
    }

    const isRecurring = Boolean(args.isRecurring || args.recurrenceInterval);
    const recurrenceInterval = args.recurrenceInterval || (isRecurring ? "daily" : "");
    const timeOfDay = args.timeOfDay || "";

    let effectiveDate = parsedDate;
    if (isRecurring && parsedDate && parsedDate <= new Date()) {
      const next = new Date(parsedDate);
      while (next <= new Date()) {
        next.setDate(next.getDate() + 1);
      }
      effectiveDate = next;
    }

    let embedding = [];
    try {
      const textToEmbed = `${args.type || "task"}: ${args.content}${parentProjectName ? ` (Project: ${parentProjectName})` : ""}${args.tags && args.tags.length ? ` (Tags: ${args.tags.join(", ")})` : ""}`;
      embedding = (await generateEmbedding(textToEmbed)) || [];
    } catch (embErr) {
      console.warn("Async embedding generation warning:", embErr.message);
    }

    const newMem = await Memory.create({
      chatId,
      type: args.type || "task",
      content: args.content,
      url: args.url || "",
      date: effectiveDate,
      priority: args.priority || "medium",
      tags: args.tags || [],
      projectId: parentProjectId,
      projectName: parentProjectName,
      isRecurring,
      recurrenceInterval,
      timeOfDay,
      embedding,
    });

    const parentNote = parentProjectName ? ` (inside project "${parentProjectName}")` : "";
    return `Successfully created ${newMem.type}: "${newMem.content}"${parentNote}.`;
  } else if (functionName === "complete_memory") {
    const updated = await Memory.findOneAndUpdate(
      { _id: args.id, chatId },
      { completed: true },
      { new: true }
    );
    return updated
      ? `Marked "${updated.content}" as COMPLETED.`
      : `Item not found.`;
  } else if (functionName === "delete_reminder") {
    const { id, query, deleteAll } = args;
    if (deleteAll) {
      const res = await Memory.deleteMany({ chatId, type: "reminder" });
      return `Successfully deleted all ${res.deletedCount} reminders for you.`;
    } else if (id && mongoose.Types.ObjectId.isValid(id)) {
      const deleted = await Memory.findOneAndDelete({ _id: id, chatId, type: "reminder" });
      return deleted
        ? `Deleted reminder: "${deleted.content}".`
        : `Reminder not found.`;
    } else if (query || (id && !mongoose.Types.ObjectId.isValid(id))) {
      const searchStr = (query || id).trim();
      const escaped = searchStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const deleted = await Memory.findOneAndDelete({
        chatId,
        type: "reminder",
        content: new RegExp(escaped, "i"),
      });
      return deleted
        ? `Deleted reminder: "${deleted.content}".`
        : `No reminder found matching "${searchStr}".`;
    } else {
      const active = await getReminders(chatId);
      if (active.length === 0) {
        return "No active reminders found to delete.";
      } else if (active.length === 1) {
        await Memory.findByIdAndDelete(active[0]._id);
        return `Deleted your reminder: "${active[0].content}".`;
      } else {
        return `Found multiple active reminders: ${active.map((r) => `"${r.content}"`).join(", ")}. Please specify which one to delete or say 'delete all reminders'.`;
      }
    }
  } else if (functionName === "delete_memory") {
    let deleted = null;
    if (args.id && mongoose.Types.ObjectId.isValid(args.id)) {
      deleted = await Memory.findOneAndDelete({ _id: args.id, chatId });
    }
    if (!deleted && (args.query || args.id)) {
      const searchStr = (args.query || args.id || "").trim();
      if (searchStr) {
        const escaped = searchStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        deleted = await Memory.findOneAndDelete({
          chatId,
          content: new RegExp(escaped, "i"),
        });
      }
    }
    return deleted
      ? `Deleted ${deleted.type || "item"} "${deleted.content}".`
      : `Item not found.`;
  } else if (functionName === "clear_all_memories") {
    const res = await Memory.deleteMany({ chatId });
    return `Cleared all ${res.deletedCount} items.`;
  } else if (functionName === "toggle_daily_briefings") {
    const user = await User.findOne({ telegramId: chatId });
    if (!user) return "User profile not found.";

    if (!user.preferences) user.preferences = {};

    let updates = [];
    if (args.morningSummaryEnabled !== undefined) {
      user.preferences.morningSummaryEnabled = args.morningSummaryEnabled;
      updates.push(`Morning 8 AM Briefings: ${args.morningSummaryEnabled ? "ENABLED" : "DISABLED"}`);
      if (args.morningSummaryEnabled && user.preferences.dailyRemindersEnabled === false) {
        user.preferences.dailyRemindersEnabled = true;
      }
    }

    if (args.nightlyReflectionEnabled !== undefined) {
      user.preferences.nightlyReflectionEnabled = args.nightlyReflectionEnabled;
      updates.push(`Nightly 10 PM Reflection: ${args.nightlyReflectionEnabled ? "ENABLED" : "DISABLED"}`);
      if (args.nightlyReflectionEnabled && user.preferences.dailyRemindersEnabled === false) {
        user.preferences.dailyRemindersEnabled = true;
      }
    }

    if (args.dailyRemindersEnabled !== undefined) {
      user.preferences.dailyRemindersEnabled = args.dailyRemindersEnabled;
      updates.push(`All Daily Reminders: ${args.dailyRemindersEnabled ? "ENABLED" : "DISABLED / MUTED"}`);
    }

    await user.save();
    return `Successfully updated reminder preferences: ${updates.join(", ")}.`;
  }

  if (functionName.startsWith("spendwise_")) {
    if (!user || !user.spendwiseApiKey) {
      return "SpendWise wallet is not connected! Tell the user to use /spendwise to link their SpendWise API key first.";
    }

    const {
      executeSpendWiseTool,
      formatTransactionReceipt,
      cleanExpenseDescription,
    } = require("../services/spendwiseService");
    const mcpToolName = functionName.replace(/^spendwise_/, "");

    // Sanitize description before tool execution (e.g. "Yesterday dinner" -> "Dinner", "Yesterday eggs" -> "Eggs")
    if ((mcpToolName === "add_transaction" || mcpToolName === "split_expense") && args && args.description) {
      args.description = cleanExpenseDescription(args.description, args.amount || args.totalAmount, args.category);
    }

    try {
      const result = await executeSpendWiseTool(user.spendwiseApiKey, mcpToolName, args);

      // Deterministic formatting for add_transaction to guarantee 100% balance & spending accuracy
      if (mcpToolName === "add_transaction" && result && (result.success !== false || result.transactionId)) {
        let monthTotalSpent = null;
        let monthName = null;
        let extraBalances = null;

        const needsMonthly = Boolean(user.preferences?.spendwiseShowMonthlySpend);
        const needsBalances = user.preferences?.spendwiseShowBalances !== false;
        const missingBalances = !result.updatedBalances && !result.balances;

        if (needsMonthly || (needsBalances && missingBalances)) {
          try {
            const summary = await executeSpendWiseTool(user.spendwiseApiKey, "get_summary", {});
            monthTotalSpent = summary?.currentMonth?.totalSpent ?? null;
            monthName = summary?.currentMonth?.month ?? null;
            if (missingBalances && summary?.balances) {
              extraBalances = summary.balances;
            }
          } catch (sumErr) {
            console.warn("Failed to fetch summary for receipt:", sumErr.message);
          }
        }

        const receipt = formatTransactionReceipt(result, user.preferences, {
          monthTotalSpent,
          monthName,
          balances: extraBalances,
        });

        return { isSpendwiseReceipt: true, text: receipt };
      }

      return typeof result === "string" ? result : JSON.stringify(result);
    } catch (err) {
      console.error(`SpendWise tool [${mcpToolName}] execution error:`, err.message);
      return `SpendWise error: ${err.message}`;
    }
  }

  return "Unknown tool";
}


async function askAI({
  message,
  chatId,
  historyContext = "",
  recentHistory = [],
  base64ImageUrl = null,
  isGroup = false,
  senderName = "Friend",
}) {
  const textPrompt =
    message || (base64ImageUrl ? "Analyze this image and extract any tasks or notes." : "");

  // Skip semantic RAG on direct status checks (e.g. "what's my reminder", "show tasks", "kya reminder hai")
  // because active items are already accurately represented in the active workspace!
  const isDirectStatusQuery = /^(what('?s|\s+is|\s+are)|show|list|tell\s+me|mere|kya|dikhao)\s+(my\s+)?(reminders?|tasks?|goals?|schedule|today'?s?\s*plan)/i.test(textPrompt.trim());

  // Parallelize database & RAG fetches to cut pre-inference latency by ~400-600ms
  const [user, activeReminders, otherMemories, pendingTasksCount, relevantMemories] = await Promise.all([
    User.findOne({ telegramId: chatId }),
    !isGroup
      ? Memory.find({ chatId, type: "reminder", completed: false })
      : Promise.resolve([]),
    !isGroup
      ? Memory.find({
          chatId,
          $or: [{ type: { $ne: "reminder" } }, { completed: true }],
        })
          .sort({ completed: 1, createdAt: -1 })
          .limit(30)
      : Promise.resolve([]),
    !isGroup
      ? Memory.countDocuments({
          chatId,
          type: { $in: ["task", "assignment", "project", "exam"] },
          completed: false,
        })
      : Promise.resolve(0),
    !isGroup && !isDirectStatusQuery && textPrompt && textPrompt.length > 2
      ? retrieveRelevantMemories({
          chatId,
          query: textPrompt,
          limit: 5,
          minSimilarity: 0.38,
        }).catch((ragErr) => {
          console.warn("RAG retrieval warning:", ragErr.message);
          return [];
        })
      : Promise.resolve([]),
  ]);

  const memories = isGroup ? [] : [...activeReminders, ...otherMemories];
  const isExpenseIntent = isExpenseLoggingIntent(textPrompt);
  const hasSpendwise = Boolean(user && user.spendwiseApiKey);
  const isolateExpenseTurn = isExpenseIntent && hasSpendwise;
  const ragContext =
    !isolateExpenseTurn && relevantMemories.length > 0
      ? formatRagContext(relevantMemories, user?.timezone)
      : "";

  if (!isGroup && !base64ImageUrl && !isExpenseIntent) {
    maybeSaveAutoMemories(chatId, textPrompt).catch(() => {});
  }

  const systemPrompt = buildSystemPrompt({
    user,
    memories,
    pendingTasksCount,
    historyText: isolateExpenseTurn ? "" : historyContext,
    ragContext,
    isGroupChat: isGroup,
    senderName,
  });

  const model = "qwen/qwen3.8-27b";

  let userContent = textPrompt;
  if (base64ImageUrl) {
    userContent = [
      { type: "text", text: textPrompt },
      {
        type: "image_url",
        image_url: { url: base64ImageUrl },
      },
    ];
  }

  // Construct structured multi-turn conversation messages with strict role alternation
  const messages = [
    { role: "system", content: systemPrompt },
  ];

  if (!isolateExpenseTurn && Array.isArray(recentHistory) && recentHistory.length > 0) {
    let lastRole = null;
    for (const h of recentHistory) {
      const role = h.role === "assistant" ? "assistant" : "user";
      const cleanContent = sanitizeOutput(h.content || "", user?.firstName || senderName || "bhai");
      if (!cleanContent || cleanContent.trim().length === 0) continue;

      // Disinfect transient system/database/SpendWise errors and receipt templates so they don't poison subsequent turns
      if (
        role === "assistant" &&
        (/firebase console indexes|index build process|technical (?:issue|problem) with spendwise|spendwise backend returned a server notice|spendwise service at the moment/i.test(
          cleanContent
        ) ||
          /(?:Expense|Income|Transaction)\s+Logged\s+Successfully|Updated\s+Balances:|Successfully\s+logged\s+(?:expense|income)/i.test(
            cleanContent
          ))
      ) {
        // Also drop the paired user expense turn so stale amounts/notes don't linger
        if (lastRole === "user" && messages.length > 1) {
          messages.pop();
          lastRole = messages.length > 1 ? messages[messages.length - 1].role : null;
        }
        continue;
      }

      // Bedrock Converse requires alternating roles: user, assistant, user, assistant...
      if (role === lastRole) {
        continue;
      }

      messages.push({ role, content: cleanContent });
      lastRole = role;
    }
  }

  // Ensure message right before the final turn is not a user message (so current userContent cleanly follows an assistant message or system)
  if (messages.length > 1 && messages[messages.length - 1].role === "user") {
    messages.pop();
  }

  messages.push({ role: "user", content: userContent });

  const cleanInput = (message || "").trim().toLowerCase();
  const isDirectChat = isCasualGreeting(cleanInput) || isGroup || !!base64ImageUrl;
  const activeTools = isDirectChat ? undefined : getToolsForUser(user);

  const bedrockToolChoice =
    isExpenseIntent && hasSpendwise
      ? { tool: { name: "spendwise_add_transaction" } }
      : undefined;

  const groqToolChoice =
    isExpenseIntent && hasSpendwise
      ? { type: "function", function: { name: "spendwise_add_transaction" } }
      : "auto";

  let responseMessage;

  const displayName = user?.firstName || senderName || "bhai";

  // 1. Primary (GCP): Vertex AI Muse Ember (fast, multimodal, 1M context, ultra-cheap)
  if (isVertexConfigured()) {
    try {
      const vertexOutput = await executeVertexConverse({
        messages,
        systemPrompt,
        tools: activeTools,
        base64ImageUrl,
        executeToolHandler: (fnName, toolArgs) =>
          executeToolHandler(fnName, toolArgs, chatId, user),
        chatId,
        toolChoice: bedrockToolChoice,
      });

      if (vertexOutput && vertexOutput.trim().length > 0) {
        return sanitizeOutput(vertexOutput, displayName);
      }
    } catch (vertexErr) {
      console.warn(
        "GCP Vertex AI execution error, falling back:",
        vertexErr.message
      );
    }
  }

  // 2. Secondary (AWS): Amazon Bedrock
  if (isBedrockConfigured()) {
    try {
      const bedrockOutput = await executeBedrockConverse({
        messages,
        systemPrompt,
        tools: activeTools,
        base64ImageUrl,
        executeToolHandler: (fnName, toolArgs) =>
          executeToolHandler(fnName, toolArgs, chatId, user),
        chatId,
        toolChoice: bedrockToolChoice,
      });

      if (bedrockOutput && bedrockOutput.trim().length > 0) {
        return sanitizeOutput(bedrockOutput, displayName);
      }
    } catch (bedrockErr) {
      console.warn(
        "Amazon Bedrock execution error, falling back to Groq:",
        bedrockErr.message
      );
    }
  }

  // 2. Fallback / Alternative: Groq AI engine
  // In groups, casual greetings, or vision requests: execute direct chat without tools
  if (isDirectChat) {
    const directResponse = await executeWithFailover({
      messages,
      model,
      temperature: 0.7,
      max_completion_tokens: base64ImageUrl ? 800 : 1000,
    });
    const rawContent = directResponse.choices[0]?.message?.content || "";
    return sanitizeOutput(rawContent, displayName);
  }

  // Otherwise, use tool calling in private DMs
  try {
    const response = await executeWithFailover({
      messages,
      model,
      temperature: 0.65,
      max_completion_tokens: 1500,
      tools: activeTools,
      tool_choice: groqToolChoice,
    });
    responseMessage = response.choices[0].message;
  } catch (err) {
    console.warn("Tool calling failed, falling back to direct chat:", err.message);
    const fallbackResponse = await executeWithFailover({
      messages,
      model,
      temperature: 0.65,
      max_completion_tokens: 1500,
    });
    responseMessage = fallbackResponse.choices[0].message;
  }

  // Process tool calls if triggered
  if (responseMessage.tool_calls && responseMessage.tool_calls.length > 0) {
    messages.push(responseMessage);

    for (const toolCall of responseMessage.tool_calls) {
      const functionName = toolCall.function.name;
      let args = {};
      try {
        args = JSON.parse(toolCall.function.arguments);
      } catch (e) {
        args = {};
      }

      let resultContent = "";
      try {
        const handlerRes = await executeToolHandler(functionName, args, chatId, user);
        if (handlerRes && typeof handlerRes === "object" && handlerRes.isSpendwiseReceipt) {
          return sanitizeOutput(handlerRes.text, displayName);
        }
        resultContent = handlerRes;
      } catch (err) {
        console.error(`Tool execution error [${functionName}]:`, err);
        resultContent = `Error: ${err.message}`;
      }

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        name: functionName,
        content: resultContent,
      });
    }

    try {
      const followUp = await executeWithFailover({
        messages,
        model,
        temperature: 0.65,
        max_completion_tokens: 1500,
      });
      responseMessage = followUp.choices[0].message;
    } catch (err) {
      console.warn("Follow-up error:", err.message);
    }
  }

  const finalRawText = responseMessage?.content || "";
  return sanitizeOutput(finalRawText, displayName);
}

module.exports = {
  askAI,
  sanitizeOutput,
  isExpenseLoggingIntent,
  isCasualGreeting,
  executeToolHandler,
};
