const { privateOnly } = require("../middlewares/privateOnly");
const Memory = require("../../models/Memory");
const { retrieveRelevantMemories } = require("../../services/ragService");

function escapeHtmlBasic(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildMemoriesView(memories = [], searchQuery = "") {
  let message = searchQuery
    ? `🧠 <b>Second Brain Search: "${escapeHtmlBasic(searchQuery)}"</b>\n`
    : `🧠 <b>Second Brain &amp; Auto-Memories</b>\n`;
  message += "━━━━━━━━━━━━━━━━━━━━━\n\n";

  if (!memories || memories.length === 0) {
    message += searchQuery
      ? `<i>No memories matched "${escapeHtmlBasic(searchQuery)}".</i>\n`
      : `<i>Your Second Brain is empty right now. Just chat naturally (e.g. "My flight is Friday 6 AM" or "I prefer dark mode") and I'll remember important details automatically!</i>\n`;
    return {
      message,
      reply_markup: {
        inline_keyboard: [[{ text: "🔄 Refresh", callback_data: "mem_refresh" }]],
      },
    };
  }

  const inline_keyboard = [];
  let row = [];

  memories.forEach((m, idx) => {
    const num = idx + 1;
    const isAuto = Array.isArray(m.tags) && m.tags.includes("auto-memory");
    const icon = isAuto ? "🧠" : "📝";
    const categoryTag = Array.isArray(m.tags)
      ? m.tags.find((t) => t && t !== "auto-memory")
      : "";
    const tagBadge = categoryTag ? ` <code>[${escapeHtmlBasic(categoryTag)}]</code>` : "";

    message += `${num}. ${icon} ${escapeHtmlBasic(m.content)}${tagBadge}\n`;

    if (m._id) {
      row.push({ text: `🗑️ Forget #${num}`, callback_data: `mem_del_${m._id}` });
      if (row.length === 2) {
        inline_keyboard.push(row);
        row = [];
      }
    }
  });

  if (row.length > 0) inline_keyboard.push(row);
  inline_keyboard.push([{ text: "🔄 Refresh", callback_data: "mem_refresh" }]);

  message += `\n💡 <i>Use <code>/memories &lt;keyword&gt;</code> to search, or tap Forget to remove any item.</i>`;

  return {
    message,
    reply_markup: { inline_keyboard },
  };
}

module.exports = (bot) => {
  bot.command("memories", privateOnly, async (ctx) => {
    try {
      const chatId = ctx.chat.id;
      const rawText = ctx.message?.text || "";
      const searchQuery = rawText.replace(/^\/memories(?:@\w+)?\s*/i, "").trim();

      let memories = [];
      if (searchQuery) {
        try {
          memories = await retrieveRelevantMemories({
            chatId,
            query: searchQuery,
            limit: 8,
            minSimilarity: 0.30,
          });
        } catch (_) {}

        if (!memories || memories.length === 0) {
          const safeRegex = new RegExp(searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
          memories = await Memory.find({
            chatId,
            type: { $in: ["note", "idea", "goal"] },
            content: safeRegex,
          })
            .sort({ createdAt: -1 })
            .limit(8)
            .lean();
        }
      } else {
        memories = await Memory.find({
          chatId,
          type: { $in: ["note", "idea"] },
        })
          .sort({ createdAt: -1 })
          .limit(10)
          .lean();
      }

      const { message, reply_markup } = buildMemoriesView(memories, searchQuery);
      await ctx.reply(message, { parse_mode: "HTML", reply_markup });
    } catch (err) {
      console.error("/memories command error:", err);
      ctx.reply("❌ Could not load your Second Brain memories right now.");
    }
  });

  bot.action(/^mem_del_(.+)$/, async (ctx) => {
    try {
      const memId = ctx.match[1];
      const chatId = ctx.chat?.id || ctx.from?.id;
      const deleted = await Memory.findOneAndDelete({ _id: memId, chatId });
      if (!deleted) {
        return ctx.answerCbQuery("Memory already removed.");
      }

      await ctx.answerCbQuery("🗑️ Memory forgotten!");
      const remaining = await Memory.find({
        chatId,
        type: { $in: ["note", "idea"] },
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();

      const { message, reply_markup } = buildMemoriesView(remaining, "");
      await ctx.editMessageText(message, { parse_mode: "HTML", reply_markup }).catch(() => {});
    } catch (err) {
      console.error("mem_del error:", err);
      await ctx.answerCbQuery("Failed to delete memory.", { show_alert: true }).catch(() => {});
    }
  });

  bot.action("mem_refresh", async (ctx) => {
    try {
      const chatId = ctx.chat?.id || ctx.from?.id;
      const memories = await Memory.find({
        chatId,
        type: { $in: ["note", "idea"] },
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();

      const { message, reply_markup } = buildMemoriesView(memories, "");
      await ctx.answerCbQuery("🔄 Refreshed!");
      await ctx.editMessageText(message, { parse_mode: "HTML", reply_markup }).catch(() => {});
    } catch (err) {
      console.error("mem_refresh error:", err);
      await ctx.answerCbQuery("Could not refresh.").catch(() => {});
    }
  });
};

module.exports.buildMemoriesView = buildMemoriesView;
