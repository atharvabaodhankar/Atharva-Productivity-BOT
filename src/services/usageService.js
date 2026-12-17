const UsageDaily = require("../models/UsageDaily");
const { estimateCostUsd, getUsdToInr } = require("../config/pricing");
const { escapeHtml } = require("../utils/telegramFormatter");

const TIMEZONE = "Asia/Kolkata";

function istDateKey(date = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return date.toLocaleDateString("en-CA", { timeZone: TIMEZONE });
}

// MongoDB field names cannot contain "." or start with "$"
function safeKey(model) {
  return String(model || "unknown").replace(/[.$]/g, "_");
}

/**
 * Record metered usage for billing estimates. Never throws.
 * @param {{kind: "llm"|"embedding"|"tts"|"stt", model: string, inputUnits?: number, outputUnits?: number}} usage
 */
async function recordUsage({ kind, model, inputUnits = 0, outputUnits = 0 }) {
  try {
    const key = safeKey(model);
    await UsageDaily.updateOne(
      { date: istDateKey() },
      {
        $set: { [`items.${key}.model`]: model, [`items.${key}.kind`]: kind },
        $inc: {
          [`items.${key}.calls`]: 1,
          [`items.${key}.inputUnits`]: Math.max(0, Number(inputUnits) || 0),
          [`items.${key}.outputUnits`]: Math.max(0, Number(outputUnits) || 0),
        },
      },
      { upsert: true }
    );
  } catch (err) {
    console.error("Failed to record usage:", err.message);
  }
}

/**
 * Pure aggregation over daily usage docs → cost totals. Monthly free allowances
 * (e.g. Cloud TTS free characters) are applied once per calendar month.
 */
function computeUsageSummary(docs, { todayKey = istDateKey(), env = process.env } = {}) {
  const monthKey = todayKey.slice(0, 7);
  const sorted = [...(docs || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const totals = { today: 0, month: 0, lifetime: 0 };
  const monthItems = {};
  const unpriced = new Set();
  const usedThisMonth = {}; // `${YYYY-MM}|${model}` → input units used so far
  let firstDate = null;

  for (const doc of sorted) {
    const date = String(doc.date);
    const docMonth = date.slice(0, 7);
    if (!firstDate) firstDate = date;

    for (const item of Object.values(doc.items || {})) {
      if (!item || !item.model) continue;
      const inputUnits = item.inputUnits || 0;
      const outputUnits = item.outputUnits || 0;
      const usedKey = `${docMonth}|${item.model}`;

      let cost = estimateCostUsd(
        item.model,
        { inputUnits, outputUnits },
        { freeAlreadyUsed: usedThisMonth[usedKey] || 0, env }
      );
      usedThisMonth[usedKey] = (usedThisMonth[usedKey] || 0) + inputUnits;

      if (cost === null) {
        unpriced.add(item.model);
        cost = 0;
      }

      totals.lifetime += cost;
      if (docMonth === monthKey) {
        totals.month += cost;
        const m = (monthItems[item.model] ||= {
          model: item.model,
          kind: item.kind,
          calls: 0,
          inputUnits: 0,
          outputUnits: 0,
          costUsd: 0,
          priced: true,
        });
        m.calls += item.calls || 0;
        m.inputUnits += inputUnits;
        m.outputUnits += outputUnits;
        m.costUsd += cost;
        if (unpriced.has(item.model)) m.priced = false;
      }
      if (date === todayKey) totals.today += cost;
    }
  }

  const [y, mo, d] = todayKey.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const projectedMonth = d > 0 ? (totals.month / d) * daysInMonth : totals.month;

  return {
    todayKey,
    firstDate,
    totals,
    projectedMonth,
    monthItems: Object.values(monthItems).sort((a, b) => b.costUsd - a.costUsd),
    unpriced: [...unpriced],
  };
}

function compact(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}

function money(usd, rate) {
  const v = Number(usd) || 0;
  const usdStr = v > 0 && v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`;
  return `${usdStr} (≈ ₹${(v * rate).toFixed(2)})`;
}

function describeUnits(item) {
  switch (item.kind) {
    case "tts":
      return `${compact(item.inputUnits)} chars`;
    case "stt":
      return `${(item.inputUnits / 60).toFixed(1)} min audio`;
    case "embedding":
      return `${compact(item.inputUnits)} tokens`;
    default:
      return `${compact(item.inputUnits)} in / ${compact(item.outputUnits)} out tokens`;
  }
}

const KIND_ICON = { llm: "⚡", embedding: "🧠", tts: "🎙️", stt: "👂" };

function formatUsageReport(summary, { env = process.env } = {}) {
  const rate = getUsdToInr(env);
  const { totals, projectedMonth, monthItems, unpriced, todayKey, firstDate } = summary;

  let report = `💸 <b>ATHARVAOS USAGE &amp; BILL ESTIMATE</b>\n`;
  report += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  report += `🧾 <b>ESTIMATED SPEND:</b>\n`;
  report += `• Today (${todayKey}): <b>${money(totals.today, rate)}</b>\n`;
  report += `• This Month: <b>${money(totals.month, rate)}</b>\n`;
  report += `• Projected Month-End: <b>${money(projectedMonth, rate)}</b>\n`;
  report += `• Lifetime${firstDate ? ` (since ${firstDate})` : ""}: <b>${money(totals.lifetime, rate)}</b>\n\n`;

  report += `📊 <b>THIS MONTH BY SERVICE:</b>\n`;
  if (monthItems.length === 0) {
    report += `  └ <i>No metered usage recorded yet this month.</i>\n`;
  } else {
    monthItems.forEach((it, i) => {
      const branch = i === monthItems.length - 1 ? "└" : "├";
      const icon = KIND_ICON[it.kind] || "•";
      const cost = it.priced ? money(it.costUsd, rate) : "<i>no rate set</i>";
      report += `  ${branch} ${icon} <code>${escapeHtml(it.model)}</code>\n`;
      report += `  ${i === monthItems.length - 1 ? " " : "│"}   ${it.calls} calls · ${describeUnits(it)} · <b>${cost}</b>\n`;
    });
  }
  report += `\n`;

  if (unpriced.length > 0) {
    report += `⚠️ <b>No price known for:</b> ${unpriced.map((m) => `<code>${escapeHtml(m)}</code>`).join(", ")}\n`;
    report += `<i>Add it via the PRICING_OVERRIDES env var.</i>\n\n`;
  }

  report += `ℹ️ <i>Estimates from public list prices (USD→INR @ ${rate}). `;
  report += `Not included: Cloud Run compute, Cloud Scheduler, MongoDB Atlas, network egress — `;
  report += `check the GCP Billing console for the exact invoice.</i>`;

  return report;
}

async function getUsageReport() {
  try {
    const docs = await UsageDaily.find({}).lean();
    return formatUsageReport(computeUsageSummary(docs));
  } catch (err) {
    console.error("Error generating usage report:", err);
    return `❌ Error generating usage report: ${escapeHtml(err.message)}`;
  }
}

module.exports = {
  istDateKey,
  safeKey,
  recordUsage,
  computeUsageSummary,
  formatUsageReport,
  getUsageReport,
};
