/**
 * SpendWise Model Context Protocol (MCP) Integration Service
 * Connects AtharvaOS to SpendWise API: https://spend-wise-money.vercel.app/api/mcp
 */

const SPENDWISE_MCP_ENDPOINT =
  process.env.SPENDWISE_MCP_URL || "https://spend-wise-money.vercel.app/api/mcp";

/**
 * Masks an API key for safe user display
 * e.g. "spw_live_68fcc5bf72baf6e87af25afd751e3cc1087dc1d1cd3f6667" -> "spw_live_68fc••••••••6667"
 */
function maskApiKey(key) {
  if (!key || typeof key !== "string") return "";
  const clean = key.trim();
  if (clean.length < 16) return clean;
  const prefix = clean.slice(0, 13);
  const suffix = clean.slice(-4);
  return `${prefix}••••••••${suffix}`;
}

/**
 * Executes a JSON-RPC 2.0 MCP request against SpendWise API
 */
async function callSpendWiseMcp(apiKey, method, params = {}) {
  if (!apiKey || !apiKey.startsWith("spw_live_")) {
    throw new Error("Invalid or missing SpendWise API key. Keys must start with 'spw_live_'.");
  }

  const response = await fetch(SPENDWISE_MCP_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    let parsedMsg = errorText;
    try {
      const errJson = JSON.parse(errorText);
      parsedMsg = errJson.error?.message || errJson.message || errorText;
    } catch (_) {}
    throw new Error(`SpendWise MCP HTTP ${response.status}: ${parsedMsg}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(data.error.message || JSON.stringify(data.error));
  }

  return data.result;
}

/**
 * Validates a user's SpendWise API key format and tests connectivity.
 * @param {string} apiKey
 * @returns {Promise<{ valid: boolean, message: string, summary?: Object }>}
 */
async function verifySpendWiseKey(apiKey) {
  if (!apiKey || typeof apiKey !== "string") {
    return { valid: false, message: "Please provide a valid SpendWise API key." };
  }

  const cleanKey = apiKey.trim();
  if (!cleanKey.startsWith("spw_live_") || cleanKey.length < 24) {
    return {
      valid: false,
      message: "Invalid API key format. SpendWise keys must start with 'spw_live_' (e.g. spw_live_68fc...).",
    };
  }

  try {
    // Try get_summary tool call to verify authentication
    const result = await executeSpendWiseTool(cleanKey, "get_summary", {});
    return {
      valid: true,
      message: "SpendWise connected successfully!",
      summary: result,
    };
  } catch (err) {
    const errMsg = err.message || "";
    // If unauthorized (-32001) or invalid key
    if (errMsg.includes("Unauthorized") || errMsg.includes("-32001") || errMsg.includes("Invalid")) {
      return {
        valid: false,
        message: "API key was rejected by SpendWise. Please verify your secret key in SpendWise Settings → API Keys & MCP.",
      };
    }

    // If server error on Vercel (e.g. default credentials / Firebase setup), accept format with notice
    return {
      valid: true,
      message: "SpendWise key saved. Note: SpendWise backend returned a server notice: " + errMsg,
    };
  }
}

/**
 * Sanitizes and cleans an expense/income description by stripping temporal indicators,
 * dates, payment methods, currency amounts, and filler prepositions.
 * E.g.: "Yesterday dinner" -> "Dinner", "Yesterday eggs" -> "Eggs", "kal dinner 100" -> "Dinner"
 * @param {string} rawDescription
 * @param {number|string} [amount]
 * @param {string} [fallbackCategory]
 * @returns {string} Clean, title-cased item/reason description
 */
function cleanExpenseDescription(rawDescription, amount = null, fallbackCategory = "") {
  if (!rawDescription || typeof rawDescription !== "string") {
    return fallbackCategory || "Expense";
  }

  let desc = rawDescription.trim();
  desc = desc.replace(/^["'“”]+|["'“”]+$/gu, "").trim();

  // 1. Strip exact amount if provided and matches (with or without currency symbols)
  if (amount !== null && amount !== undefined && !isNaN(Number(amount))) {
    const num = Number(amount);
    const amtRegex = new RegExp(
      `(?:₹|rs\\.?|inr|rupees?|rupay)?\\s*\\b${num}(?:\\.0+)?\\b(?:\\s*(?:rs\\.?|rupees?|rupay|inr|\\/-))?`,
      "gi"
    );
    desc = desc.replace(amtRegex, " ");
  } else {
    // If amount was not passed, strip trailing bare number
    desc = desc.replace(/\s+\d+(?:\.\d+)?$/g, " ");
  }

  // 2. Strip explicit currency amounts (e.g. "₹500", "500rs", "500/-", "rs. 50")
  desc = desc.replace(
    /(?:(?:₹|rs\.?|inr|rupees?|rupay)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:rs\.?|rupees?|rupay|inr|\/-))/gi,
    " "
  );

  // 3. Strip payment methods & channels
  const paymentPatterns = [
    /\b(?:via|by|through|on|in|using|se|pe)\s+(?:upi|gpay|google\s*pay|phonepe|paytm|cash|card|debit\s*card|credit\s*card|netbanking|bank(?:\s*transfer)?)\b/gi,
    /\b(?:in\s+cash|by\s+cash|via\s+cash|cash\s+se|via\s+online|online\s+se)\b/gi,
    /\b(?:cash|online)\s+wallet\b/gi,
    /\b(?:upi|gpay|phonepe|paytm)\b/gi,
  ];
  for (const p of paymentPatterns) {
    desc = desc.replace(p, " ");
  }

  // 4. Strip temporal / date words (English and Hinglish)
  const temporalPatterns = [
    /\b(?:yesterday'?s?|today'?s?|tomorrow'?s?)\b/gi,
    /\b(?:last\s+night'?s?|last\s+evening|last\s+week|last\s+month)\b/gi,
    /\b(?:this\s+morning|this\s+evening|this\s+afternoon|tonight)\b/gi,
    /\b(?:on\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:'?s)?\b/gi,
    /\b\d+\s+days?\s+ago\b/gi,
    /\b(?:kal\s+raat|kal\s+shaam|kal\s+subah|kal\s+dopahar)(?:\s+(?:ka|ki|ke))?\b/gi,
    /\bkal(?:\s+(?:ka|ki|ke))?\b/gi,
    /\b(?:aaj\s+raat|aaj\s+subah|aaj\s+shaam|aaj\s+dopahar)(?:\s+(?:ka|ki|ke))?\b/gi,
    /\baaj(?:\s+(?:ka|ki|ke))?\b/gi,
    /\bparso(?:n)?(?:\s+(?:ka|ki|ke))?\b/gi,
    /\b(?:beete\s+kal|pichle\s+(?:hafte|mahine))\b/gi,
    /\b(?:subah|shaam|raat|dopahar)(?:\s+(?:ka|ki|ke))?\b/gi,
  ];
  for (const t of temporalPatterns) {
    desc = desc.replace(t, " ");
  }

  // 5. Strip leading & trailing verbs / prepositions
  let prev;
  do {
    prev = desc;
    desc = desc
      .replace(/^(?:spent|spend|paid|pay|bought|purchased|kharch|kharcha|for|on|pe|mein|in|ko|ka|ki|ke|ke\s+liye)\s+/gi, "")
      .replace(/\s+(?:pe|mein|in|ko|ka|ki|ke|ke\s+liye|de\s+diya|diya|spent|paid)$/gi, "")
      .trim();
  } while (desc !== prev);

  desc = desc.replace(/[–—:,\-_]+/g, " ").replace(/\s+/g, " ").trim();
  desc = desc.replace(/^["'“”]+|["'“”]+$/gu, "").trim();

  if (!desc || desc.length === 0) {
    return fallbackCategory || "Expense";
  }

  return desc.charAt(0).toUpperCase() + desc.slice(1);
}

/**
 * Executes a named SpendWise MCP tool
 * Available tools:
 * - add_transaction: { amount, type, category, paymentMethod, description, date, affectCurrentBalance }
 * - get_summary: {}
 * - list_transactions: { limit, category, type, search }
 * - split_expense: { totalAmount, description, friendEmails, paymentMethod, category, date }
 * - get_debts: { filter }
 * - settle_debt: { debtId, action }
 */
async function executeSpendWiseTool(apiKey, toolName, toolArgs = {}) {
  // Sanitize description before passing to SpendWise MCP
  if ((toolName === "add_transaction" || toolName === "split_expense") && toolArgs) {
    if (toolArgs.description) {
      toolArgs.description = cleanExpenseDescription(
        toolArgs.description,
        toolArgs.amount || toolArgs.totalAmount,
        toolArgs.category
      );
    }
  }

  const result = await callSpendWiseMcp(apiKey, "tools/call", {
    name: toolName,
    arguments: toolArgs,
  });

  // Extract MCP text content from result
  if (result?.content && Array.isArray(result.content)) {
    const textItem = result.content.find((c) => c.type === "text");
    if (textItem && textItem.text) {
      try {
        return JSON.parse(textItem.text);
      } catch (_) {
        return textItem.text;
      }
    }
  }

  return result;
}

/**
 * Formats get_summary output into a clean Telegram HTML message
 */
function formatSpendWiseSummary(summaryData) {
  if (!summaryData) return "No summary data returned from SpendWise.";

  // Handle if summaryData is a string or parsed object
  let data = summaryData;
  if (typeof summaryData === "string") {
    try {
      data = JSON.parse(summaryData);
    } catch (_) {
      data = { raw: summaryData };
    }
  }

  const online = data.onlineBalance ?? data.currentOnlineBalance ?? data.online ?? data.balances?.online ?? null;
  const cash = data.cashBalance ?? data.currentCashBalance ?? data.cash ?? data.balances?.cash ?? null;
  const total = data.totalBalance ?? data.balances?.total ?? (online !== null && cash !== null ? Number(online) + Number(cash) : null);
  const monthly = data.monthlySpend ?? data.currentMonthSpending ?? data.monthlySpent ?? data.currentMonth?.totalSpent ?? null;
  const budget = data.budget ?? data.monthlyBudget ?? data.currentMonth?.budgetLimit ?? null;
  const monthName = data.currentMonth?.month || "";

  let text = `💳 <b>SpendWise Financial Summary</b>\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

  if (online !== null) {
    const formattedOnline = Number(online) < 0 ? `-₹${Math.abs(Number(online)).toLocaleString("en-IN")}` : `₹${Number(online).toLocaleString("en-IN")}`;
    text += `🌐 <b>Online Balance (UPI/Bank):</b> ${formattedOnline}\n`;
  }
  if (cash !== null) {
    const formattedCash = Number(cash) < 0 ? `-₹${Math.abs(Number(cash)).toLocaleString("en-IN")}` : `₹${Number(cash).toLocaleString("en-IN")}`;
    text += `💵 <b>Cash Balance:</b> ${formattedCash}\n`;
  }

  if (total !== null) {
    const formattedTotal = Number(total) < 0 ? `-₹${Math.abs(Number(total)).toLocaleString("en-IN")}` : `₹${Number(total).toLocaleString("en-IN")}`;
    text += `💰 <b>Total Net Balance:</b> ${formattedTotal}\n`;
  }

  text += `\n`;

  if (monthly !== null) {
    const monthPrefix = monthName ? `${monthName} ` : "This Month's ";
    text += `📊 <b>${monthPrefix}Spending:</b> ₹${Number(monthly).toLocaleString("en-IN")}\n`;
  }
  if (budget !== null) {
    text += `🎯 <b>Monthly Budget:</b> ₹${Number(budget).toLocaleString("en-IN")}\n`;
    if (monthly !== null && budget > 0) {
      const pct = Math.min(100, Math.round((monthly / budget) * 100));
      const barFilled = Math.round(pct / 10);
      const bar = "█".repeat(barFilled) + "░".repeat(10 - barFilled);
      text += `📈 <b>Progress:</b> [${bar}] ${pct}%\n`;
    }
  }

  if (data.raw) {
    text += `\n<i>${data.raw}</i>\n`;
  }

  text += `\n💡 <i>To log an expense, just say: "Spent ₹250 on lunch via UPI"</i>`;
  return text;
}

/**
 * Formats list_transactions output into a clean Telegram HTML message
 */
function formatSpendWiseTransactions(transactions) {
  if (!transactions) return "No transactions found.";

  const list = Array.isArray(transactions)
    ? transactions
    : (transactions.transactions || transactions.items || []);

  if (list.length === 0) {
    return "💳 <b>SpendWise Transactions</b>\n\nNo transactions found matching your criteria.";
  }

  let text = `💳 <b>Recent SpendWise Transactions (${list.length})</b>\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

  list.forEach((t, i) => {
    const isIncome = t.type === "income";
    const sign = isIncome ? "+" : "-";
    const emoji = isIncome ? "🟢" : "🔴";
    const amountStr = `₹${Number(t.amount || 0).toLocaleString("en-IN")}`;
    const dateStr = t.date || (t.createdAt ? new Date(t.createdAt).toLocaleDateString("en-IN") : "");
    const methodStr = t.paymentMethod ? ` [${t.paymentMethod.toUpperCase()}]` : "";
    const categoryStr = t.category ? ` • <i>${t.category}</i>` : "";
    const descStr = t.description ? `\n   └─ "${t.description}"` : "";

    text += `${i + 1}. ${emoji} <b>${sign}${amountStr}</b>${categoryStr}${methodStr} (<code>${dateStr}</code>)${descStr}\n`;
  });

  return text;
}

/**
 * Formats a transaction execution result into a deterministic Telegram HTML receipt
 * based on user preferences.
 * @param {Object|string} txResult - Result from executeSpendWiseTool('add_transaction')
 * @param {Object} [userPreferences] - user.preferences ({ spendwiseShowBalances, spendwiseShowMonthlySpend })
 * @param {Object} [extra] - optional extra data { monthTotalSpent, monthName, budgetLimit }
 * @returns {string} Clean HTML formatted receipt
 */
function formatTransactionReceipt(txResult, userPreferences = {}, extra = {}) {
  let data = txResult;
  if (typeof txResult === "string") {
    try {
      data = JSON.parse(txResult);
    } catch (_) {
      data = { raw: txResult };
    }
  }

  if (!data) return "Transaction recorded.";
  if (data.raw && !data.amount) return String(data.raw);

  const isIncome = String(data.type || "").toLowerCase() === "income";
  const title = isIncome
    ? "💰 <b>Income Logged Successfully!</b>"
    : "💳 <b>Expense Logged Successfully!</b>";

  const amountNum = Number(data.amount || 0);
  const formattedAmount = `₹${amountNum.toLocaleString("en-IN")}`;
  const category = data.category || (isIncome ? "Income" : "General");
  const methodRaw = String(data.paymentMethod || "online").toLowerCase();
  const paymentMethodStr = methodRaw === "cash" ? "Cash" : "Online";
  const dateStr = data.date || new Date().toISOString().split("T")[0];
  const rawDesc = data.description ? String(data.description).trim() : "";
  const description = rawDesc
    ? cleanExpenseDescription(rawDesc, data.amount, data.category)
    : "";

  let text = `${title}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `💵 <b>Amount:</b> ${formattedAmount}\n`;
  text += `🔗 <b>Category:</b> ${category}\n`;
  text += `🌐 <b>Payment Method:</b> ${paymentMethodStr}\n`;
  text += `📅 <b>Date:</b> <code>${dateStr}</code>\n`;
  if (description) {
    text += `📝 <b>Note:</b> "${description}"\n`;
  }

  // Updated Balances: Enabled by default (unless explicitly false)
  const showBalances = userPreferences?.spendwiseShowBalances !== false;
  const balances = data.updatedBalances || data.balances || extra?.balances;
  if (showBalances && balances) {
    const online = balances.online ?? null;
    const cash = balances.cash ?? null;
    if (online !== null || cash !== null) {
      text += `\n💡 <i>Updated Balances:</i>\n`;
      if (online !== null) {
        const formattedOnline =
          Number(online) < 0
            ? `-₹${Math.abs(Number(online)).toLocaleString("en-IN")}`
            : `₹${Number(online).toLocaleString("en-IN")}`;
        text += `🌐 <b>Online Balance:</b> ${formattedOnline}\n`;
      }
      if (cash !== null) {
        const formattedCash =
          Number(cash) < 0
            ? `-₹${Math.abs(Number(cash)).toLocaleString("en-IN")}`
            : `₹${Number(cash).toLocaleString("en-IN")}`;
        text += `💵 <b>Cash Balance:</b> ${formattedCash}\n`;
      }
    }
  }

  // Month Spending: Disabled by default (only if user preference is true)
  const showMonthlySpend = Boolean(userPreferences?.spendwiseShowMonthlySpend);
  const monthlySpent =
    extra?.monthTotalSpent ??
    data.monthTotalSpent ??
    data.currentMonth?.totalSpent ??
    userPreferences?.monthTotalSpent ??
    null;
  const monthName = extra?.monthName ?? data.monthName ?? data.currentMonth?.month ?? "";
  if (showMonthlySpend && monthlySpent !== null) {
    const monthPrefix = monthName ? `${monthName} ` : "This Month's ";
    const formattedSpent = `₹${Number(monthlySpent).toLocaleString("en-IN")}`;
    text += `\n📊 <b>${monthPrefix}Spending:</b> ${formattedSpent}\n`;
  }

  if (data.message) {
    let msg = String(data.message);
    if (description && rawDesc && rawDesc !== description) {
      msg = msg.replace(new RegExp(`"${rawDesc}"`, "g"), `"${description}"`);
    }
    text += `\n<i>${msg}</i>`;
  }

  return text;
}

module.exports = {
  SPENDWISE_MCP_ENDPOINT,
  maskApiKey,
  callSpendWiseMcp,
  verifySpendWiseKey,
  executeSpendWiseTool,
  cleanExpenseDescription,
  formatSpendWiseSummary,
  formatSpendWiseTransactions,
  formatTransactionReceipt,
};
