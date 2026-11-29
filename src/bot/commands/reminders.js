const { getReminders } = require("../../services/memoryService");
const { privateOnly } = require("../middlewares/privateOnly");
const Memory = require("../../models/Memory");
const User = require("../../models/User");

function buildRemindersView(reminders, user, userTimezone) {
  const prefs = user?.preferences || {};
  const isMorningOn = prefs.morningSummaryEnabled !== false && prefs.dailyRemindersEnabled !== false;
  const isNightOn = prefs.nightlyReflectionEnabled !== false && prefs.dailyRemindersEnabled !== false;
  const isMasterOn = prefs.dailyRemindersEnabled !== false;

  let message = "🔔 <b>Reminders & Daily Schedules Hub</b>\n";
  message += "━━━━━━━━━━━━━━━━━━━━━\n\n";

  // Section 1: Automated Daily Routines
  message += "⚙️ <b>Automated Daily Messages:</b>\n";
  message += `• 🌅 <b>Morning Briefing (8 AM):</b> ${isMorningOn ? "✅ <b>Active</b>" : "❌ <i>Disabled</i>"}\n`;
  message += `• 🌙 <b>Nightly Check-In (10 PM):</b> ${isNightOn ? "✅ <b>Active</b>" : "❌ <i>Disabled</i>"}\n`;
  message += `• 🔕 <b>Master Notifications:</b> ${isMasterOn ? "✅ <b>Enabled</b>" : "❌ <i>All Muted</i>"}\n\n`;

  // Section 2: Custom Reminders
  if (reminders.length === 0) {
    message += "📌 <i>No custom reminders active. Tell me 'Remind me daily at 8 PM to...' or 'Remind me in 30 mins' to add one!</i>\n";
  } else {
    message += `📋 <b>Your Custom Reminders (${reminders.length}):</b>\n`;
    reminders.forEach((r, i) => {
      const recurTag = r.isRecurring ? ` <i>[🔁 ${r.recurrenceInterval || "Daily"}]</i>` : "";
      message += `${i + 1}. <b>${r.content}</b>${recurTag}\n`;
      if (r.date) {
        message += `   ⏰ Next: ${new Date(r.date).toLocaleString("en-US", {
          timeZone: userTimezone,
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        })}\n`;
      }
    });
  }

  const inlineKeyboard = [
    [
      {
        text: isMorningOn ? "🌅 Turn OFF Morning (8 AM)" : "🌅 Turn ON Morning (8 AM)",
        callback_data: "toggle_morning_summary",
      },
    ],
    [
      {
        text: isNightOn ? "🌙 Turn OFF Night (10 PM)" : "🌙 Turn ON Night (10 PM)",
        callback_data: "toggle_night_reflection",
      },
    ],
    [
      {
        text: isMasterOn ? "🔕 Mute All Daily Messages" : "🔔 Unmute All Daily Messages",
        callback_data: "toggle_master_reminders",
      },
    ],
  ];

  if (reminders.length > 0) {
    reminders.forEach((r, i) => {
      const titleSnippet = r.content.length > 18 ? `${r.content.substring(0, 18)}…` : r.content;
      inlineKeyboard.push([
        {
          text: `🗑️ Delete #${i + 1}: ${titleSnippet}`,
          callback_data: `del_rem_${r._id}`,
        },
      ]);
    });

    if (reminders.length > 1) {
      inlineKeyboard.push([
        {
          text: "🗑️ Delete All Custom Reminders",
          callback_data: "del_rem_all",
        },
      ]);
    }
  }

  return { message, reply_markup: { inline_keyboard: inlineKeyboard } };
}

module.exports = (bot) => {
  bot.command(["reminders", "reminder", "daily", "briefings"], privateOnly(async (ctx) => {
    const chatId = ctx.chat.id;
    const user = await User.findOne({ telegramId: chatId });
    const userTimezone = user ? user.timezone : "Asia/Kolkata";
    const reminders = await getReminders(chatId);

    const { message, reply_markup } = buildRemindersView(reminders, user, userTimezone);
    ctx.reply(message, { parse_mode: "HTML", reply_markup });
  }));

  // Toggle Morning Summary
  bot.action("toggle_morning_summary", async (ctx) => {
    try {
      const chatId = ctx.chat?.id || ctx.from?.id;
      const user = await User.findOne({ telegramId: chatId });
      if (!user) return ctx.answerCbQuery("User not found");

      const currentStatus = user.preferences?.morningSummaryEnabled !== false;
      const newStatus = !currentStatus;

      user.preferences.morningSummaryEnabled = newStatus;
      if (newStatus && user.preferences.dailyRemindersEnabled === false) {
        user.preferences.dailyRemindersEnabled = true;
      }
      await user.save();

      await ctx.answerCbQuery(newStatus ? "🌅 Morning Briefing ENABLED!" : "🌅 Morning Briefing DISABLED!");

      const reminders = await getReminders(chatId);
      const { message, reply_markup } = buildRemindersView(reminders, user, user.timezone || "Asia/Kolkata");
      try {
        await ctx.editMessageText(message, { parse_mode: "HTML", reply_markup });
      } catch (e) {}
    } catch (err) {
      console.error("toggle_morning_summary error:", err);
      try { await ctx.answerCbQuery("Error updating setting"); } catch (e) {}
    }
  });

  // Toggle Nightly Reflection
  bot.action("toggle_night_reflection", async (ctx) => {
    try {
      const chatId = ctx.chat?.id || ctx.from?.id;
      const user = await User.findOne({ telegramId: chatId });
      if (!user) return ctx.answerCbQuery("User not found");

      const currentStatus = user.preferences?.nightlyReflectionEnabled !== false;
      const newStatus = !currentStatus;

      user.preferences.nightlyReflectionEnabled = newStatus;
      if (newStatus && user.preferences.dailyRemindersEnabled === false) {
        user.preferences.dailyRemindersEnabled = true;
      }
      await user.save();

      await ctx.answerCbQuery(newStatus ? "🌙 Nightly Check-In ENABLED!" : "🌙 Nightly Check-In DISABLED!");

      const reminders = await getReminders(chatId);
      const { message, reply_markup } = buildRemindersView(reminders, user, user.timezone || "Asia/Kolkata");
      try {
        await ctx.editMessageText(message, { parse_mode: "HTML", reply_markup });
      } catch (e) {}
    } catch (err) {
      console.error("toggle_night_reflection error:", err);
      try { await ctx.answerCbQuery("Error updating setting"); } catch (e) {}
    }
  });

  // Toggle Master Reminders
  bot.action("toggle_master_reminders", async (ctx) => {
    try {
      const chatId = ctx.chat?.id || ctx.from?.id;
      const user = await User.findOne({ telegramId: chatId });
      if (!user) return ctx.answerCbQuery("User not found");

      const currentStatus = user.preferences?.dailyRemindersEnabled !== false;
      const newStatus = !currentStatus;

      user.preferences.dailyRemindersEnabled = newStatus;
      await user.save();

      await ctx.answerCbQuery(newStatus ? "🔔 Daily Notifications UNMUTED!" : "🔕 All Daily Messages MUTED!");

      const reminders = await getReminders(chatId);
      const { message, reply_markup } = buildRemindersView(reminders, user, user.timezone || "Asia/Kolkata");
      try {
        await ctx.editMessageText(message, { parse_mode: "HTML", reply_markup });
      } catch (e) {}
    } catch (err) {
      console.error("toggle_master_reminders error:", err);
      try { await ctx.answerCbQuery("Error updating setting"); } catch (e) {}
    }
  });

  // Handle individual reminder deletion button
  bot.action(/^del_rem_(.+)$/, async (ctx) => {
    try {
      const reminderId = ctx.match[1];
      const chatId = ctx.chat?.id || ctx.from?.id;
      const user = await User.findOne({ telegramId: chatId });
      const userTimezone = user ? user.timezone : "Asia/Kolkata";

      const deleted = await Memory.findOneAndDelete({ _id: reminderId, chatId });
      if (deleted) {
        await ctx.answerCbQuery(`🗑️ Deleted: "${deleted.content}"`);
      } else {
        await ctx.answerCbQuery("Reminder already deleted.");
      }

      const reminders = await getReminders(chatId);
      const { message, reply_markup } = buildRemindersView(reminders, user, userTimezone);
      try {
        await ctx.editMessageText(message, { parse_mode: "HTML", reply_markup });
      } catch (e) {}
    } catch (err) {
      console.error("del_rem action error:", err);
      try {
        await ctx.answerCbQuery("Error deleting reminder");
      } catch (e) {}
    }
  });

  // Handle delete all reminders button
  bot.action("del_rem_all", async (ctx) => {
    try {
      const chatId = ctx.chat?.id || ctx.from?.id;
      const user = await User.findOne({ telegramId: chatId });
      const userTimezone = user ? user.timezone : "Asia/Kolkata";

      const res = await Memory.deleteMany({ chatId, type: "reminder" });
      await ctx.answerCbQuery(`🗑️ Deleted all ${res.deletedCount} reminders!`);

      const reminders = await getReminders(chatId);
      const { message, reply_markup } = buildRemindersView(reminders, user, userTimezone);
      try {
        await ctx.editMessageText(message, { parse_mode: "HTML", reply_markup });
      } catch (e) {}
    } catch (err) {
      console.error("del_rem_all action error:", err);
      try {
        await ctx.answerCbQuery("Error clearing reminders");
      } catch (e) {}
    }
  });

  // 1-Tap Reminder Alert Actions: Done, Snooze 15m, Tomorrow 9 AM
  bot.action(/^rem_done_(.+)$/, async (ctx) => {
    try {
      const remId = ctx.match[1];
      const chatId = ctx.chat?.id || ctx.from?.id;
      const updated = await Memory.findOneAndUpdate(
        { _id: remId, chatId },
        { completed: true, reminderSent: true },
        { new: true }
      );
      if (!updated) {
        return ctx.answerCbQuery("Reminder not found or already removed.");
      }

      await ctx.answerCbQuery("✅ Marked as done!");
      const origText = escapeHtmlBasic(ctx.callbackQuery?.message?.text || updated.content);
      await ctx.editMessageText(`${origText}\n\n✅ <b>Completed</b>`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [] },
      }).catch(() => {});
    } catch (err) {
      console.error("rem_done error:", err);
      await ctx.answerCbQuery("Could not mark as done.", { show_alert: true }).catch(() => {});
    }
  });

  bot.action(/^rem_snooze15_(.+)$/, async (ctx) => {
    try {
      const remId = ctx.match[1];
      const chatId = ctx.chat?.id || ctx.from?.id;
      const item = await Memory.findOne({ _id: remId, chatId });
      if (!item) {
        return ctx.answerCbQuery("Reminder not found or already removed.");
      }

      const snoozeDate = new Date(Date.now() + 15 * 60 * 1000);
      if (item.isRecurring) {
        await Memory.create({
          chatId,
          type: "reminder",
          content: item.content,
          date: snoozeDate,
          isRecurring: false,
          reminderSent: false,
          completed: false,
        });
      } else {
        await Memory.findOneAndUpdate(
          { _id: remId, chatId },
          { date: snoozeDate, reminderSent: false, completed: false }
        );
      }

      const user = await User.findOne({ telegramId: chatId }).lean();
      const tz = user?.timezone || "Asia/Kolkata";
      const timeStr = snoozeDate.toLocaleTimeString("en-IN", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });

      await ctx.answerCbQuery(`⏰ Snoozed until ${timeStr}`);
      const origText = escapeHtmlBasic(ctx.callbackQuery?.message?.text || item.content);
      await ctx.editMessageText(`${origText}\n\n⏰ <i>Snoozed 15m (until ${escapeHtmlBasic(timeStr)})</i>`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [] },
      }).catch(() => {});
    } catch (err) {
      console.error("rem_snooze15 error:", err);
      await ctx.answerCbQuery("Could not snooze reminder.", { show_alert: true }).catch(() => {});
    }
  });

  bot.action(/^rem_tomorrow_(.+)$/, async (ctx) => {
    try {
      const remId = ctx.match[1];
      const chatId = ctx.chat?.id || ctx.from?.id;
      const item = await Memory.findOne({ _id: remId, chatId });
      if (!item) {
        return ctx.answerCbQuery("Reminder not found or already removed.");
      }

      const user = await User.findOne({ telegramId: chatId }).lean();
      const tz = user?.timezone || "Asia/Kolkata";
      const tomorrow9Am = getTomorrowNineAm(tz);

      if (item.isRecurring) {
        await Memory.create({
          chatId,
          type: "reminder",
          content: item.content,
          date: tomorrow9Am,
          isRecurring: false,
          reminderSent: false,
          completed: false,
        });
      } else {
        await Memory.findOneAndUpdate(
          { _id: remId, chatId },
          { date: tomorrow9Am, reminderSent: false, completed: false }
        );
      }

      await ctx.answerCbQuery("📅 Moved to tomorrow 9:00 AM");
      const origText = escapeHtmlBasic(ctx.callbackQuery?.message?.text || item.content);
      await ctx.editMessageText(`${origText}\n\n📅 <i>Rescheduled for tomorrow at 9:00 AM</i>`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [] },
      }).catch(() => {});
    } catch (err) {
      console.error("rem_tomorrow error:", err);
      await ctx.answerCbQuery("Could not reschedule reminder.", { show_alert: true }).catch(() => {});
    }
  });
};

function escapeHtmlBasic(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getTomorrowNineAm(tz = "Asia/Kolkata", now = new Date()) {
  const localDateStr = now.toLocaleDateString("en-CA", { timeZone: tz });
  const [y, m, d] = localDateStr.split("-").map(Number);
  const tomorrowNaiveUtc = Date.UTC(y, m - 1, d + 1, 9, 0, 0, 0);
  const probe = new Date(tomorrowNaiveUtc);
  const tzTime = new Date(probe.toLocaleString("en-US", { timeZone: tz }));
  const utcTime = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
  const offsetMs = tzTime.getTime() - utcTime.getTime();
  return new Date(tomorrowNaiveUtc - offsetMs);
}

module.exports.getTomorrowNineAm = getTomorrowNineAm;

