const { executeWithFailover } = require("../../ai/groqPool");
const { sanitizeOutput } = require("../../ai/aiService");
const Memory = require("../../models/Memory");

function escapeHtmlBasic(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildBookmarkInlineResult(bookmark, idx = 0) {
  const title = String(bookmark.content || bookmark.url || "Saved Link").slice(0, 80);
  const url = String(bookmark.url || "").trim();
  return {
    type: "article",
    id: `bm_${bookmark._id || idx}_${Date.now().toString(36)}`,
    title: `🔖 ${title}`,
    description: url.slice(0, 110),
    input_message_content: {
      message_text: `🔖 <b>${escapeHtmlBasic(title)}</b>\n${escapeHtmlBasic(url)}`,
      parse_mode: "HTML",
    },
  };
}

function buildAiInlineResult(query, answerText) {
  const clean = String(answerText || "").trim().slice(0, 3800);
  return {
    type: "article",
    id: `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: `🤖 ${String(query || "AtharvaOS Answer").slice(0, 65)}`,
    description: clean.replace(/\s+/g, " ").slice(0, 110),
    input_message_content: {
      message_text: `🤖 <b>AtharvaOS:</b>\n${escapeHtmlBasic(clean)}`,
      parse_mode: "HTML",
    },
  };
}

module.exports = (bot) => {
  bot.on("inline_query", async (ctx) => {
    try {
      const userId = ctx.from?.id;
      const rawQuery = (ctx.inlineQuery?.query || "").trim();
      const results = [];

      // 1. Empty query: show recent bookmarks + quick usage tip
      if (!rawQuery) {
        if (userId) {
          const recentBookmarks = await Memory.find({
            chatId: userId,
            $or: [
              { type: { $in: ["bookmark", "link", "video"] } },
              { url: { $ne: "" } },
            ],
          })
            .sort({ createdAt: -1 })
            .limit(4)
            .lean();

          recentBookmarks.forEach((bm, idx) => {
            if (bm.url) results.push(buildBookmarkInlineResult(bm, idx));
          });
        }

        results.push({
          type: "article",
          id: `tip_${Date.now().toString(36)}`,
          title: "⚡ Ask AtharvaOS anything inline!",
          description: "Type a question, math/currency conversion, or 'bm <keyword>' to share a bookmark.",
          input_message_content: {
            message_text: "🤖 Tip: Type <code>@Atharva_Produtivity_Bot your question</code> in any chat for instant AI answers!",
            parse_mode: "HTML",
          },
        });

        return await ctx.answerInlineQuery(results, {
          cache_time: 10,
          is_personal: true,
          switch_pm_text: "Open AtharvaOS",
          switch_pm_parameter: "inline",
        });
      }

      // 2. Check if user is searching bookmarks ("bm <kw>" or "bookmark <kw>")
      const bmMatch = rawQuery.match(/^(?:bm|bookmark|link)\s+(.+)$/i);
      const bmKeyword = bmMatch ? bmMatch[1].trim() : rawQuery;

      if (userId && bmKeyword.length >= 2) {
        const safeRegex = new RegExp(bmKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const matchedBookmarks = await Memory.find({
          chatId: userId,
          $and: [
            {
              $or: [
                { type: { $in: ["bookmark", "link", "video"] } },
                { url: { $ne: "" } },
              ],
            },
            {
              $or: [{ content: safeRegex }, { url: safeRegex }],
            },
          ],
        })
          .sort({ createdAt: -1 })
          .limit(4)
          .lean();

        matchedBookmarks.forEach((bm, idx) => {
          if (bm.url) results.push(buildBookmarkInlineResult(bm, idx));
        });
      }

      // If explicit bookmark search and we found matches, return immediately
      if (bmMatch && results.length > 0) {
        return await ctx.answerInlineQuery(results, {
          cache_time: 10,
          is_personal: true,
        });
      }

      // 3. Fast AI answer for any inline query (bounded to 6s so Telegram's 10s inline window never expires)
      if (rawQuery.length >= 2) {
        const senderName = ctx.from?.first_name || "Friend";
        let timer;
        const aiRes = await Promise.race([
          executeWithFailover({
            messages: [
              {
                role: "system",
                content:
                  "You are AtharvaOS Inline Assistant. Give a crisp, accurate, helpful answer in 1 to 6 lines suitable for pasting directly into a Telegram chat. Never output XML tags, <think> blocks, or internal IDs.",
              },
              { role: "user", content: rawQuery },
            ],
            temperature: 0.5,
            max_completion_tokens: 350,
          }),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("Inline AI timeout")), 6000);
          }),
        ]).finally(() => clearTimeout(timer));

        const rawAnswer = aiRes?.choices?.[0]?.message?.content || "";
        const cleanAnswer = sanitizeOutput(rawAnswer, senderName);
        results.unshift(buildAiInlineResult(rawQuery, cleanAnswer));
      }

      await ctx.answerInlineQuery(results.slice(0, 8), {
        cache_time: 10,
        is_personal: true,
      });
    } catch (err) {
      console.error("Inline query handler error:", err.message);
      await ctx.answerInlineQuery([], { cache_time: 5, is_personal: true }).catch(() => {});
    }
  });
};

module.exports.buildBookmarkInlineResult = buildBookmarkInlineResult;
module.exports.buildAiInlineResult = buildAiInlineResult;
