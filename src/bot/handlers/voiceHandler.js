const { askAI } = require("../../ai/aiService");
const { transcribeAudioBuffer } = require("../../ai/groqPool");
const History = require("../../models/History");
const GroupConfig = require("../../models/GroupConfig");
const { sendTelegramFormatted } = require("../../utils/telegramFormatter");

function shouldProcessGroupVoice(ctx) {
  const isGroup = ctx.chat.type === "group" || ctx.chat.type === "supergroup";
  if (!isGroup) return true;

  const botId = ctx.botInfo?.id || 7987805958;
  const botUsername = (ctx.botInfo?.username || "Atharva_Produtivity_Bot").toLowerCase();
  const replyMsg = ctx.message?.reply_to_message;

  const isReplyToBot = Boolean(
    replyMsg?.from?.is_bot &&
    (replyMsg.from.id === botId ||
      (replyMsg.from.username && replyMsg.from.username.toLowerCase() === botUsername) ||
      /@?atharva/i.test(replyMsg.from.username || ""))
  );

  const caption = ctx.message?.caption || "";
  const isMentioned = /(?:^|\s)@(atharva_produtivity_bot|atharva_productivity_bot|atharvaos|atharva)/i.test(caption);

  return isReplyToBot || isMentioned;
}

function resolveAudioMeta(media) {
  const mimeType = media?.mime_type || "audio/ogg";
  let ext = "ogg";
  if (mimeType.includes("mpeg") || mimeType.includes("mp3")) ext = "mp3";
  else if (mimeType.includes("mp4") || mimeType.includes("m4a")) ext = "m4a";
  else if (mimeType.includes("wav")) ext = "wav";
  else if (mimeType.includes("webm")) ext = "webm";
  else if (mimeType.includes("flac")) ext = "flac";
  return { mimeType, filename: `voice.${ext}` };
}

module.exports = (bot) => {
  bot.on(["voice", "audio"], async (ctx) => {
    try {
      const chatId = ctx.chat.id;
      const chatType = ctx.chat.type;
      const isGroup = chatType === "group" || chatType === "supergroup";

      if (isGroup) {
        const config = await GroupConfig.findOne({ chatId });
        if (config && config.enabled === false) {
          return;
        }
        if (!shouldProcessGroupVoice(ctx)) {
          return;
        }
      }

      const media = ctx.message.voice || ctx.message.audio;
      if (!media || !media.file_id) return;

      if (media.file_size && media.file_size > 20 * 1024 * 1024) {
        return ctx.reply("Arre yaar, that audio file is over 20MB! 😅 Send a shorter voice note.");
      }

      await ctx.sendChatAction("typing").catch(() => {});

      const fileLink = await ctx.telegram.getFileLink(media.file_id);
      const fileUrl = fileLink.href || String(fileLink);
      const response = await fetch(fileUrl);
      if (!response.ok) {
        throw new Error(`Failed to download Telegram audio: HTTP ${response.status}`);
      }
      const buffer = Buffer.from(await response.arrayBuffer());

      const { mimeType, filename } = resolveAudioMeta(media);
      const transcript = await transcribeAudioBuffer(buffer, filename, mimeType, media.duration);

      if (!transcript) {
        return ctx.reply("🎙️ Couldn't catch any speech in that voice note — try speaking a bit clearer!");
      }

      const historyDocs = await History.find({ chatId })
        .sort({ createdAt: -1 })
        .limit(10);

      const historyList = historyDocs.reverse();
      const historyContext = historyList
        .map((h) => `${h.role}: ${h.content}`)
        .join("\n");

      const reply = await askAI({
        message: transcript,
        chatId,
        historyContext,
        recentHistory: historyList,
        isGroup,
        senderName: ctx.from?.first_name || "Friend",
      });

      const formattedReply = `🎙️ *Heard:* "${transcript}"\n\n${reply}`;
      const sentMsg = await sendTelegramFormatted(ctx, formattedReply, {
        reply_to_message_id: isGroup ? ctx.message.message_id : undefined,
      });

      await History.create({
        chatId,
        role: "user",
        content: `[Voice] ${transcript}`,
        telegramMessageId: ctx.message.message_id,
      });
      await History.create({
        chatId,
        role: "assistant",
        content: reply,
        telegramMessageId: sentMsg.message_id,
      });
    } catch (error) {
      console.error("Voice handler error:", error);
      ctx.reply("Arre yaar, I couldn't process that voice note right now! 😅 Try again or send it as text.");
    }
  });
};

module.exports.resolveAudioMeta = resolveAudioMeta;
