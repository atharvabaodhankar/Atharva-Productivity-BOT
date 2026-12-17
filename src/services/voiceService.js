const { PollyClient, SynthesizeSpeechCommand } = require("@aws-sdk/client-polly");
const User = require("../models/User");
const History = require("../models/History");
const { getGcpProjectId, isGcpConfigured, getGcpAccessToken } = require("../config/gcpAuth");

const accessKeyId =
  process.env.BEDROCK_AWS_ACCESS_KEY_ID ||
  process.env.AWS_ACCESS_KEY_ID;
const secretAccessKey =
  process.env.BEDROCK_AWS_SECRET_ACCESS_KEY ||
  process.env.AWS_SECRET_ACCESS_KEY;

const credentials = accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined;

const polly = new PollyClient({
  region: process.env.BEDROCK_AWS_REGION || process.env.AWS_REGION || "ap-south-1",
  credentials,
});

const OWNER_ID = "5275149287";
const DAILY_VOICE_LIMIT = 5;

// Clean text for speech synthesis (strip markdown, asterisks, URLs, formatting clutter)
function cleanTextForSpeech(text) {
  if (!text) return "";
  let clean = text
    .replace(/```[\s\S]*?```/g, "Code block omitted.")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[#*~`><]/g, "")
    .trim();

  // Keep speech prompt concise and snappy for voice notes (up to 1000 characters)
  if (clean.length > 1000) {
    clean = clean.slice(0, 997) + "...";
  }
  return clean;
}

// Check and increment daily voice note quota (Owner: unlimited, Others: 5/day)
async function checkVoiceQuota(chatId) {
  const isOwner = String(chatId) === OWNER_ID;
  if (isOwner) {
    return { allowed: true, remaining: 999, isOwner: true };
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  let user = await User.findOne({ telegramId: Number(chatId) });
  if (!user) {
    user = await User.create({ telegramId: Number(chatId), firstName: "Friend" });
  }

  if (!user.voiceUsage || user.voiceUsage.lastUsedDate !== todayStr) {
    user.voiceUsage = { countToday: 0, lastUsedDate: todayStr };
  }

  if (user.voiceUsage.countToday >= DAILY_VOICE_LIMIT) {
    return {
      allowed: false,
      remaining: 0,
      limit: DAILY_VOICE_LIMIT,
      isOwner: false,
    };
  }

  user.voiceUsage.countToday += 1;
  await user.save();

  return {
    allowed: true,
    remaining: DAILY_VOICE_LIMIT - user.voiceUsage.countToday,
    used: user.voiceUsage.countToday,
    limit: DAILY_VOICE_LIMIT,
    isOwner: false,
  };
}

// Map a Google Cloud TTS voice name (e.g. "en-IN-Wavenet-B") to its pricing tier
function gcpTtsTier(voiceName = "") {
  const v = voiceName.toLowerCase();
  if (v.includes("wavenet")) return "wavenet";
  if (v.includes("neural2")) return "neural2";
  if (v.includes("standard")) return "standard";
  return v.split("-").slice(2, -1).join("-") || "unknown";
}

function recordTtsUsage(model, chars) {
  const { recordUsage } = require("./usageService");
  recordUsage({ kind: "tts", model, inputUnits: chars }).catch(() => {});
}

// Synthesize audio using Google Cloud Text-to-Speech (WaveNet 4M free chars/mo) or AWS Polly fallback
async function synthesizeSpeech(text, voiceId = "Matthew", format = "mp3") {
  const clean = cleanTextForSpeech(text);
  if (!clean) {
    throw new Error("No readable text found to synthesize.");
  }

  if (isGcpConfigured()) {
    try {
      const projectId = getGcpProjectId();
      const token = await getGcpAccessToken();
      const gcpVoiceName = process.env.GCP_TTS_VOICE || "en-IN-Wavenet-B";
      const languageCode = gcpVoiceName.split("-").slice(0, 2).join("-") || "en-IN";
      const audioEncoding = format === "mp3" ? "MP3" : "OGG_OPUS";

      const res = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "x-goog-user-project": projectId,
        },
        body: JSON.stringify({
          input: { text: clean },
          voice: { languageCode, name: gcpVoiceName },
          audioConfig: { audioEncoding },
        }),
      });

      if (!res.ok) {
        throw new Error(`Google TTS HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }

      const data = await res.json();
      if (data && data.audioContent) {
        recordTtsUsage(`gcp-tts/${gcpTtsTier(gcpVoiceName)}`, clean.length);
        return Buffer.from(data.audioContent, "base64");
      }
    } catch (gcpTtsErr) {
      console.warn("Google Cloud TTS error, checking Polly fallback:", gcpTtsErr.message);
    }
  }

  const command = new SynthesizeSpeechCommand({
    Engine: "standard",
    VoiceId: voiceId, // Standard Matthew Voice
    OutputFormat: format, // "mp3" or "ogg_vorbis"
    Text: clean,
  });

  const response = await polly.send(command);
  const stream = response.AudioStream;
  recordTtsUsage("aws-polly/standard", clean.length);

  if (!stream) {
    throw new Error("Polly did not return an audio stream.");
  }

  // Handle standard stream / buffer / Uint8Array across AWS SDK v3 versions
  if (Buffer.isBuffer(stream)) {
    return stream;
  }
  if (stream instanceof Uint8Array) {
    return Buffer.from(stream);
  }
  if (typeof stream.transformToByteArray === "function") {
    const bytes = await stream.transformToByteArray();
    return Buffer.from(bytes);
  }

  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

// Send AI Voice Reply via Telegram bot
async function sendAiVoiceReply(bot, chatId, text, options = {}) {
  const useGcp = isGcpConfigured();
  const voiceId = options.voiceId || "Matthew";
  const audioBuffer = await synthesizeSpeech(text, voiceId, useGcp ? "ogg" : "mp3");
  const filename = useGcp ? "voice_reply.ogg" : "voice_reply.mp3";
  const defaultCaption = useGcp
    ? "🎙️ <i>Spoken by AtharvaOS (Google Cloud Indian Voice)</i>"
    : "🎙️ <i>Spoken by AtharvaOS (Matthew AI Voice)</i>";

  const { recordVoiceGeneration } = require("./statsService");
  recordVoiceGeneration().catch(() => {});

  const sentMsg = await bot.telegram.sendVoice(
    chatId,
    { source: audioBuffer, filename },
    {
      caption: options.caption || defaultCaption,
      parse_mode: "HTML",
      reply_to_message_id: options.replyToMessageId || undefined,
    }
  );

  await History.create({
    chatId: Number(chatId),
    role: "assistant",
    content: `[🎙️ Voice Note: ${text.slice(0, 100)}...]`,
    telegramMessageId: sentMsg?.message_id || null,
  });

  return sentMsg;
}

module.exports = {
  cleanTextForSpeech,
  checkVoiceQuota,
  synthesizeSpeech,
  sendAiVoiceReply,
  DAILY_VOICE_LIMIT,
};
