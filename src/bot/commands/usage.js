const { Markup } = require("telegraf");
const { getUsageReport } = require("../../services/usageService");
const { isOwner } = require("./admin");

function getUsageKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback("🔄 Refresh Usage", "cb_usage_refresh")],
  ]);
}

module.exports = (bot) => {
  bot.command(["usage", "bill", "billing", "cost"], async (ctx) => {
    if (!isOwner(ctx)) {
      return ctx.reply("⛔ Unauthorized! Usage & billing is reserved for Atharva.");
    }

    try {
      const report = await getUsageReport();
      await ctx.reply(report, {
        parse_mode: "HTML",
        reply_markup: getUsageKeyboard().reply_markup,
      });
    } catch (err) {
      console.error("Usage command error:", err);
      ctx.reply("❌ Error fetching usage: " + err.message);
    }
  });

  // Opened from /usage refresh button or the /admin dashboard
  bot.action(["cb_usage_refresh", "cb_creator_usage"], async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery("⛔ Owner access only.");
    try {
      await ctx.answerCbQuery("Crunching the bill... 💸");
      const report = await getUsageReport();
      const extra = { parse_mode: "HTML", reply_markup: getUsageKeyboard().reply_markup };

      if (ctx.callbackQuery?.data === "cb_usage_refresh") {
        try {
          await ctx.editMessageText(report, extra);
        } catch (_) {
          // Message unchanged
        }
      } else {
        await ctx.reply(report, extra);
      }
    } catch (err) {
      console.error("cb_usage error:", err);
    }
  });
};
