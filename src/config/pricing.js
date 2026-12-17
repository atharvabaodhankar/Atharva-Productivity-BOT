/**
 * List-price rate card used to estimate what the bot costs to run.
 *
 * Rates are USD. Token/character models use USD per 1M units; speech-to-text uses USD per hour.
 * These are public list prices at the time of writing and can drift — override any of them
 * without a deploy-time code change via the PRICING_OVERRIDES env var (JSON), e.g.
 *
 *   PRICING_OVERRIDES='{"vertex/muse-ember-1.0":{"input":0.1,"output":0.5}}'
 *
 * Providers you use on a free plan can be zeroed out with FREE_PROVIDERS, e.g. FREE_PROVIDERS=groq
 */

const DEFAULT_RATES = {
  // ── LLMs (USD per 1M tokens) ────────────────────────────────────────────
  "vertex/muse-ember-1.0": { kind: "llm", input: 0.1, output: 0.5 },
  "groq/openai/gpt-oss-120b": { kind: "llm", input: 0.33, output: 0.71 },
  "groq/openai/gpt-oss-20b": { kind: "llm", input: 0.075, output: 0.3 },
  "groq/qwen/qwen3.8-27b": { kind: "llm", input: 0.8, output: 4.0 },
  "apac.amazon.nova-lite-v1:0": { kind: "llm", input: 0.06, output: 0.24 },
  "amazon.nova-lite-v1:0": { kind: "llm", input: 0.06, output: 0.24 },

  // ── Embeddings (USD per 1M input tokens) ────────────────────────────────
  "vertex/gemini-embedding-001": { kind: "embedding", input: 0.15 },
  "bedrock/amazon.titan-embed-text-v2:0": { kind: "embedding", input: 0.02 },

  // ── Text-to-speech (USD per 1M characters, monthly free allowance) ──────
  "gcp-tts/wavenet": { kind: "tts", input: 4.0, freePerMonth: 1_000_000 },
  "gcp-tts/neural2": { kind: "tts", input: 16.0, freePerMonth: 1_000_000 },
  "gcp-tts/standard": { kind: "tts", input: 4.0, freePerMonth: 4_000_000 },
  "aws-polly/standard": { kind: "tts", input: 4.0 },

  // ── Speech-to-text (USD per audio hour) ─────────────────────────────────
  "groq/whisper-large-v3-turbo": { kind: "stt", perHour: 0.04 },
  "groq/whisper-large-v3": { kind: "stt", perHour: 0.111 },
};

function parseOverrides(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    console.warn("⚠️ PRICING_OVERRIDES is not valid JSON, ignoring:", err.message);
    return {};
  }
}

function getRateCard(env = process.env) {
  const overrides = parseOverrides(env.PRICING_OVERRIDES);
  const card = { ...DEFAULT_RATES };
  for (const [model, rate] of Object.entries(overrides)) {
    card[model] = { ...(card[model] || {}), ...rate };
  }
  return card;
}

function getFreeProviders(env = process.env) {
  return String(env.FREE_PROVIDERS || "")
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
}

function providerOf(model) {
  const m = String(model || "").toLowerCase();
  if (m.includes("/")) return m.split("/")[0];
  if (m.includes("amazon.") || m.includes("anthropic.")) return "bedrock";
  return m;
}

/**
 * Find the rate for a model id. Exact match first, then a loose match so ids like
 * "vertex/muse-ember-1.0" and "muse-ember-1.0" resolve to the same entry.
 */
function findRate(model, card = getRateCard()) {
  if (!model) return null;
  if (card[model]) return card[model];
  const lower = String(model).toLowerCase();
  for (const [key, rate] of Object.entries(card)) {
    const k = key.toLowerCase();
    if (lower.endsWith(k) || k.endsWith(lower)) return rate;
  }
  return null;
}

/**
 * Estimate the USD cost of a usage bucket.
 * @param {string} model
 * @param {{inputUnits?: number, outputUnits?: number}} units - tokens, characters or seconds
 * @param {{freeAlreadyUsed?: number, env?: object}} opts - freeAlreadyUsed: input units already
 *   consumed earlier in the same month, so monthly free allowances are applied only once.
 * @returns {number|null} cost in USD, or null when no rate is known for the model
 */
function estimateCostUsd(model, { inputUnits = 0, outputUnits = 0 } = {}, opts = {}) {
  const env = opts.env || process.env;
  if (getFreeProviders(env).includes(providerOf(model))) return 0;

  const rate = findRate(model, getRateCard(env));
  if (!rate) return null;

  if (rate.perHour != null) {
    return (inputUnits / 3600) * rate.perHour;
  }

  let billableInput = inputUnits;
  if (rate.freePerMonth) {
    const freeLeft = Math.max(0, rate.freePerMonth - (opts.freeAlreadyUsed || 0));
    billableInput = Math.max(0, inputUnits - freeLeft);
  }

  return (billableInput / 1e6) * (rate.input || 0) + (outputUnits / 1e6) * (rate.output || 0);
}

function getUsdToInr(env = process.env) {
  const n = Number(env.USD_TO_INR);
  return Number.isFinite(n) && n > 0 ? n : 88;
}

module.exports = {
  DEFAULT_RATES,
  getRateCard,
  findRate,
  estimateCostUsd,
  getUsdToInr,
  providerOf,
};
