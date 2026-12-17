const Groq = require("groq-sdk");
const { GROQ_API_KEYS } = require("../config/env");

let currentKeyIndex = 0;

const TEXT_MODELS = [
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
];

const VISION_MODELS = [
  "qwen/qwen3.8-27b",
];

function getNextClient() {
  if (!GROQ_API_KEYS || GROQ_API_KEYS.length === 0) {
    throw new Error("No Groq API keys configured. Set GROQ_API_KEY environment variable.");
  }

  const key = GROQ_API_KEYS[currentKeyIndex];
  currentKeyIndex = (currentKeyIndex + 1) % GROQ_API_KEYS.length;
  return new Groq({ apiKey: key });
}

function recordGroqTokens(model, usage) {
  if (!usage) return;
  const { recordTokenUsage } = require("../services/statsService");
  recordTokenUsage({
    model: `groq/${model}`,
    inputTokens: usage.prompt_tokens || 0,
    outputTokens: usage.completion_tokens || 0,
    totalTokens: usage.total_tokens || 0,
  }).catch(() => {});
}

async function executeWithFailover(createParams) {
  // Detect if prompt contains image content
  const hasImage = createParams.messages?.some(
    (m) =>
      Array.isArray(m.content) &&
      m.content.some((c) => c.type === "image_url")
  );

  const fallbackList = hasImage ? VISION_MODELS : TEXT_MODELS;
  const primaryModel =
    createParams.model ||
    (hasImage ? "qwen/qwen3.8-27b" : "qwen/qwen3.8-27b");

  // Build model fallback sequence
  const modelsToTry = [
    primaryModel,
    ...fallbackList.filter((m) => m !== primaryModel),
  ];

  let lastError = null;

  for (const model of modelsToTry) {
    const params = { ...createParams, model };
    const totalKeys = Math.max(1, GROQ_API_KEYS.length);

    for (let attempt = 0; attempt < totalKeys; attempt++) {
      try {
        const client = getNextClient();
        const completion = await client.chat.completions.create(params);
        recordGroqTokens(model, completion?.usage);
        return completion;
      } catch (err) {
        lastError = err;
        const isRateLimit =
          err.status === 429 ||
          (err.message &&
            (err.message.includes("429") ||
              err.message.includes("rate_limit") ||
              err.message.includes("tokens per day")));

        const isModelError =
          err.status === 400 ||
          err.status === 404 ||
          (err.message &&
            (err.message.includes("model_not_found") ||
              err.message.includes("model_decommissioned") ||
              err.message.includes("does not exist") ||
              err.message.includes("not supported") ||
              err.message.includes("Image URL is only supported")));

        console.warn(
          `Groq request failed on model '${model}' (key attempt ${attempt + 1}/${totalKeys}): ${err.message}. ${
            isRateLimit
              ? "Rate limit detected. Rotating model/key..."
              : isModelError
              ? "Model error. Switching model immediately..."
              : "Rotating..."
          }`
        );

        // If the model is decommissioned, invalid, or doesn't support the input type, skip to next model immediately
        if (isModelError) {
          break;
        }

        // If rate limit (429 / TPD limit) occurs, switch models faster after 2 key attempts
        if (isRateLimit && attempt >= 1) {
          console.warn(`Model '${model}' rate limited across keys. Switching to next fallback model...`);
          break;
        }
      }
    }
  }

  throw lastError || new Error("All Groq API keys and fallback models failed.");
}

const WHISPER_MODELS = [
  "whisper-large-v3-turbo",
  "whisper-large-v3",
];

/**
 * Transcribe an audio buffer (e.g. Telegram OGG Opus voice note) using Groq Whisper
 * with automatic API key rotation and model fallback.
 */
async function transcribeAudioBuffer(buffer, filename = "voice.ogg", mimeType = "audio/ogg", durationSec = 0) {
  if (!buffer || buffer.length === 0) {
    throw new Error("Audio buffer is empty.");
  }

  let lastError = null;
  const totalKeys = Math.max(1, GROQ_API_KEYS.length);

  for (const model of WHISPER_MODELS) {
    for (let attempt = 0; attempt < totalKeys; attempt++) {
      try {
        const client = getNextClient();
        const file = new File([buffer], filename, { type: mimeType });
        const result = await client.audio.transcriptions.create({
          file,
          model,
          response_format: "json",
        });
        // Groq bills Whisper per audio second with a 10s minimum per request
        const { recordUsage } = require("../services/usageService");
        recordUsage({
          kind: "stt",
          model: `groq/${model}`,
          inputUnits: Math.max(10, Number(durationSec) || 0),
        }).catch(() => {});
        return (result?.text || "").trim();
      } catch (err) {
        lastError = err;
        const isRateLimit =
          err.status === 429 ||
          (err.message &&
            (err.message.includes("429") ||
              err.message.includes("rate_limit") ||
              err.message.includes("Too Many Requests")));
        console.warn(`Groq Whisper failed (${model}, key attempt ${attempt + 1}/${totalKeys}):`, err.message);
        if (isRateLimit && attempt >= 1) break;
      }
    }
  }

  throw lastError || new Error("All Groq Whisper keys and models failed.");
}

module.exports = {
  getNextClient,
  executeWithFailover,
  transcribeAudioBuffer,
};
