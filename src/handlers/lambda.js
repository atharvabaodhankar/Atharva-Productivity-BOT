const bot = require("../bot");
const { connectToDatabase } = require("../config/db");
const { CHAT_ID, BOT_TOKEN } = require("../config/env");
const { verifyTelegramInitData } = require("../utils/telegramAuth");
const User = require("../models/User");
const Memory = require("../models/Memory");
const {
  isOwnerIdValid,
  getAdminStats,
  getAdminConversations,
  getAdminUserDetail,
  updateAdminUserPreferences,
  sendAdminMessage,
  sendAdminVoiceNote,
  editAdminMessage,
  deleteAdminMessage,
  broadcastAdminMessage,
  getAdminHealth,
} = require("../services/adminService");
const {
  checkUpcomingReminders,
  sendDailySummary,
  sendNightlyReflection,
} = require("../services/reminderService");

function parseJsonBody(body) {
  if (!body) return {};
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body || "{}");
  } catch (err) {
    const parseErr = new Error("Invalid JSON request body");
    parseErr.statusCode = 400;
    throw parseErr;
  }
}

// Standard CORS headers for Telegram Mini App
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With, x-admin-secret, X-Admin-Secret, x-telegram-init-data, X-Telegram-Init-Data",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Content-Type": "application/json",
};

exports.handler = async (event, context) => {
  if (context) {
    context.callbackWaitsForEmptyEventLoop = false;
  }

  // Handle CORS Preflight
  const httpMethod =
    event.httpMethod ||
    (event.requestContext && event.requestContext.http && event.requestContext.http.method) ||
    "GET";

  if (httpMethod === "OPTIONS") {
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ message: "OK" }),
    };
  }

  try {
    const rawPath = (event.path || event.rawPath || "/").replace(/\/$/, "");
    const queryParams = event.queryStringParameters || {};
    const headers = event.headers || {};

    // Pre-DB Admin Auth Gate: Reject unauthenticated admin requests before touching MongoDB
    if (
      rawPath.startsWith("/api") &&
      (rawPath.includes("/admin") ||
        rawPath.includes("/local-") ||
        rawPath === "/api/stats" ||
        rawPath === "/api/conversations")
    ) {
      const reqSecret =
        headers["x-admin-secret"] ||
        headers["X-Admin-Secret"] ||
        queryParams.admin_secret ||
        "";
      const { ADMIN_SECRET } = require("../config/env");
      const expectedSecret = process.env.ADMIN_SECRET || ADMIN_SECRET;

      if (!expectedSecret || reqSecret !== expectedSecret) {
        return {
          statusCode: 401,
          headers: CORS_HEADERS,
          body: JSON.stringify({ error: "Unauthorized. Invalid or missing x-admin-secret header." }),
        };
      }
    }

    // Pre-DB Mini App Auth Gate: Require verified Telegram WebApp initData or Admin Secret on /api/tasks & /api/preferences
    let verifiedMiniAppUserId = null;
    if (rawPath.startsWith("/api/tasks") || rawPath.startsWith("/api/preferences")) {
      const reqSecret =
        headers["x-admin-secret"] ||
        headers["X-Admin-Secret"] ||
        queryParams.admin_secret ||
        "";
      const { ADMIN_SECRET } = require("../config/env");
      const expectedSecret = process.env.ADMIN_SECRET || ADMIN_SECRET;
      const isAdminAuthed = Boolean(expectedSecret && reqSecret === expectedSecret);

      if (!isAdminAuthed) {
        const initData =
          headers["x-telegram-init-data"] ||
          headers["X-Telegram-Init-Data"] ||
          queryParams.initData ||
          "";
        const botToken = process.env.BOT_TOKEN || BOT_TOKEN;
        const verified = verifyTelegramInitData(initData, botToken);
        if (!verified.valid) {
          return {
            statusCode: 401,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized. Valid Telegram initData or x-admin-secret required." }),
          };
        }
        verifiedMiniAppUserId = verified.userId;
      }
    }

    await connectToDatabase();

    // -------------------------------------------------------------
    // 1. REST API ENDPOINTS FOR TELEGRAM MINI APP
    // -------------------------------------------------------------
    if (rawPath.startsWith("/api")) {

      // GET /api/tasks?chatId=12345
      if (rawPath === "/api/tasks" && httpMethod === "GET") {
        const chatId = verifiedMiniAppUserId || queryParams.chatId;
        if (!chatId) {
          return {
            statusCode: 400,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "chatId query parameter is required" }),
          };
        }

        const rawLimit = Number(queryParams.limit) || 200;
        const limit = Math.min(Math.max(rawLimit, 1), 200);
        const user = await User.findOne({ telegramId: chatId }).lean();
        const tasks = await Memory.find({ chatId })
          .select("-embedding")
          .sort({ completed: 1, date: 1, createdAt: -1 })
          .limit(limit)
          .lean();
        const total = tasks.length;
        const completed = tasks.filter((t) => t.completed).length;
        const pending = total - completed;

        // Fetch Telegram Avatar only when explicitly requested
        let photoUrl = null;
        if (queryParams.includeAvatar === "1" || queryParams.includeAvatar === "true") {
          try {
            const photos = await bot.telegram.getUserProfilePhotos(Number(chatId), 0, 1);
            if (photos && photos.total_count > 0 && photos.photos[0] && photos.photos[0].length > 0) {
              const fileId = photos.photos[0][photos.photos[0].length - 1].file_id;
              const fileLink = await bot.telegram.getFileLink(fileId);
              photoUrl = fileLink.href || String(fileLink);
            }
          } catch (e) {
            // Fallback
          }
        }

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({
            user: {
              firstName: user ? user.firstName : "Friend",
              telegramId: chatId,
              username: user ? user.username : "",
              photoUrl: photoUrl,
            },
            stats: {
              total,
              completed,
              pending,
              progress: total > 0 ? Math.round((completed / total) * 100) : 0,
            },
            tasks,
          }),
        };
      }

      // POST /api/tasks
      if (rawPath === "/api/tasks" && httpMethod === "POST") {
        const payload =
          typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
        if (verifiedMiniAppUserId) payload.chatId = verifiedMiniAppUserId;

        if (!payload.chatId || !payload.content) {
          return {
            statusCode: 400,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "chatId and content are required" }),
          };
        }

        let parentProjectId = payload.projectId || null;
        let parentProjectName = payload.projectName || "";

        if (payload.projectName && payload.type !== "project" && !parentProjectId) {
          const trimmed = payload.projectName.trim();
          const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          let p = await Memory.findOne({
            chatId: payload.chatId,
            type: "project",
            content: new RegExp(`^${escaped}$`, "i"),
          });
          if (!p) {
            p = await Memory.create({
              chatId: payload.chatId,
              type: "project",
              content: trimmed,
              priority: "medium",
            });
          }
          parentProjectId = p._id;
          parentProjectName = p.content;
        }

        const newTask = await Memory.create({
          chatId: payload.chatId,
          type: payload.type || "task",
          content: payload.content,
          url: payload.url || "",
          date: payload.date ? new Date(payload.date) : null,
          priority: payload.priority || "medium",
          tags: Array.isArray(payload.tags) ? payload.tags : [],
          projectId: parentProjectId,
          projectName: parentProjectName,
        });

        return {
          statusCode: 201,
          headers: CORS_HEADERS,
          body: JSON.stringify({ message: "Task created successfully", task: newTask }),
        };
      }

      // PATCH /api/tasks/toggle
      if (rawPath === "/api/tasks/toggle" && httpMethod === "PATCH") {
        const payload =
          typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
        const { id, completed } = payload;
        const chatId = verifiedMiniAppUserId || payload.chatId;

        const updated = await Memory.findOneAndUpdate(
          { _id: id, chatId },
          { completed: completed !== undefined ? completed : true },
          { new: true }
        );

        if (!updated) {
          return {
            statusCode: 404,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Task not found" }),
          };
        }

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({ message: "Task updated", task: updated }),
        };
      }

      // DELETE /api/tasks
      if (rawPath === "/api/tasks" && httpMethod === "DELETE") {
        const payload =
          typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
        const id = payload.id || queryParams.id;
        const chatId = verifiedMiniAppUserId || payload.chatId || queryParams.chatId;

        await Memory.findOneAndDelete({ _id: id, chatId });

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({ message: "Task deleted" }),
        };
      }

      // GET /api/preferences?chatId=12345
      if (rawPath === "/api/preferences" && httpMethod === "GET") {
        const chatId = verifiedMiniAppUserId || queryParams.chatId;
        if (!chatId) {
          return {
            statusCode: 400,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "chatId query parameter is required" }),
          };
        }
        const user = await User.findOne({ telegramId: chatId });
        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({
            preferences: user?.preferences || {
              morningSummaryEnabled: true,
              nightlyReflectionEnabled: true,
              dailyRemindersEnabled: true,
            },
          }),
        };
      }

      // PATCH /api/preferences
      if (rawPath === "/api/preferences" && httpMethod === "PATCH") {
        const payload =
          typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
        const { morningSummaryEnabled, nightlyReflectionEnabled, dailyRemindersEnabled } = payload;
        const chatId = verifiedMiniAppUserId || payload.chatId;
        if (!chatId) {
          return {
            statusCode: 400,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "chatId is required" }),
          };
        }

        const updateFields = {};
        if (morningSummaryEnabled !== undefined) updateFields["preferences.morningSummaryEnabled"] = morningSummaryEnabled;
        if (nightlyReflectionEnabled !== undefined) updateFields["preferences.nightlyReflectionEnabled"] = nightlyReflectionEnabled;
        if (dailyRemindersEnabled !== undefined) updateFields["preferences.dailyRemindersEnabled"] = dailyRemindersEnabled;

        const updatedUser = await User.findOneAndUpdate(
          { telegramId: chatId },
          { $set: updateFields },
          { new: true, upsert: true }
        );

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({
            message: "Preferences updated successfully",
            preferences: updatedUser.preferences,
          }),
        };
      }


      // GET /api/stats (Admin only)
      if (rawPath === "/api/stats" && httpMethod === "GET") {
        const reqChatId = String(queryParams.chatId || queryParams.ownerId || "").trim();
        if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
          return {
            statusCode: 403,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized access to admin analytics." }),
          };
        }

        const statsPayload = await getAdminStats({
          limit: queryParams.limit,
        });

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify(statsPayload),
        };
      }

      // GET /api/admin/conversations or /api/conversations (Owner Only)
      if (
        (rawPath === "/api/admin/conversations" || rawPath === "/api/conversations") &&
        httpMethod === "GET"
      ) {
        const reqChatId = String(queryParams.chatId || queryParams.ownerId || "").trim();
        if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
          return {
            statusCode: 403,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized" }),
          };
        }

        const result = await getAdminConversations({
          targetChatId: queryParams.targetChatId,
          limit: queryParams.limit,
          before: queryParams.before,
        });

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify(result),
        };
      }

      // GET /api/admin/user-detail (Owner Only)
      if (rawPath === "/api/admin/user-detail" && httpMethod === "GET") {
        const reqChatId = String(queryParams.chatId || queryParams.ownerId || "").trim();
        if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
          return {
            statusCode: 403,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized" }),
          };
        }

        const result = await getAdminUserDetail({
          targetChatId: queryParams.targetChatId,
          bot,
        });

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify(result),
        };
      }

      // PATCH or POST /api/admin/user-preferences (Owner Only)
      if (
        rawPath === "/api/admin/user-preferences" &&
        (httpMethod === "PATCH" || httpMethod === "POST")
      ) {
        const payload = parseJsonBody(event.body);
        const reqChatId = String(payload.ownerId || payload.chatId || "").trim();
        if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
          return {
            statusCode: 403,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized" }),
          };
        }

        const result = await updateAdminUserPreferences({
          targetChatId: payload.targetChatId,
          preferences: payload.preferences,
          groupEnabled: payload.groupEnabled,
        });

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify(result),
        };
      }

      // POST /api/admin/send-message OR /api/local-upload (Live Bot Proxy / Human Takeover with Media)
      if ((rawPath.endsWith("/send-message") || rawPath.endsWith("/local-upload")) && httpMethod === "POST") {
        const payload = parseJsonBody(event.body);
        const reqChatId = String(payload.ownerId || payload.chatId || "").trim();
        if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
          return {
            statusCode: 403,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized access to admin proxy." }),
          };
        }

        try {
          const result = await sendAdminMessage({
            bot,
            targetChatId: payload.targetChatId,
            text: payload.text,
            mediaBase64: payload.mediaBase64,
            mediaType: payload.mediaType,
            fileName: payload.fileName,
            caption: payload.caption,
            hasSpoiler: payload.hasSpoiler,
            replyToMessageId: payload.replyToMessageId,
          });

          return {
            statusCode: 200,
            headers: CORS_HEADERS,
            body: JSON.stringify(result),
          };
        } catch (botErr) {
          console.error("Failed to send message via bot:", botErr);
          return {
            statusCode: botErr.statusCode || 500,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: `Bot delivery failed: ${botErr.message}` }),
          };
        }
      }

      // POST /api/admin/send-voice (Synthesize AI TTS Voice Note and Send via Bot)
      if (rawPath === "/api/admin/send-voice" && httpMethod === "POST") {
        const payload = parseJsonBody(event.body);
        const reqChatId = String(payload.ownerId || payload.chatId || "").trim();
        if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
          return {
            statusCode: 403,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized access to voice dispatch." }),
          };
        }

        try {
          const result = await sendAdminVoiceNote({
            bot,
            targetChatId: payload.targetChatId,
            text: payload.text,
            replyToMessageId: payload.replyToMessageId,
          });

          return {
            statusCode: 200,
            headers: CORS_HEADERS,
            body: JSON.stringify(result),
          };
        } catch (voiceErr) {
          console.error("Failed to send voice note via bot:", voiceErr);
          return {
            statusCode: voiceErr.statusCode || 500,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: `Voice dispatch failed: ${voiceErr.message}` }),
          };
        }
      }

      // POST /api/admin/delete-message OR /api/local-delete-message
      if ((rawPath.endsWith("/delete-message") || rawPath.endsWith("/local-delete-message")) && httpMethod === "POST") {
        try {
          const body = parseJsonBody(event.body);
          const { ownerId, messageId, chatId, telegramMessageId } = body;

          if (!isOwnerIdValid(ownerId, CHAT_ID)) {
            return {
              statusCode: 403,
              headers: CORS_HEADERS,
              body: JSON.stringify({ error: "Unauthorized. Owner clearance required." }),
            };
          }

          const result = await deleteAdminMessage({
            bot,
            messageId,
            chatId,
            telegramMessageId,
          });

          return {
            statusCode: 200,
            headers: CORS_HEADERS,
            body: JSON.stringify(result),
          };
        } catch (delErr) {
          console.error("Failed to delete message:", delErr);
          return {
            statusCode: delErr.statusCode || 500,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: `Delete failed: ${delErr.message}` }),
          };
        }
      }

      // POST /api/admin/edit-message OR /api/local-edit-message
      if ((rawPath.endsWith("/edit-message") || rawPath.endsWith("/local-edit-message")) && httpMethod === "POST") {
        try {
          const body = parseJsonBody(event.body);
          const { ownerId, messageId, chatId, telegramMessageId, newText } = body;

          if (!isOwnerIdValid(ownerId, CHAT_ID)) {
            return {
              statusCode: 403,
              headers: CORS_HEADERS,
              body: JSON.stringify({ error: "Unauthorized. Owner clearance required." }),
            };
          }

          const result = await editAdminMessage({
            bot,
            messageId,
            chatId,
            telegramMessageId,
            newText,
          });

          return {
            statusCode: 200,
            headers: CORS_HEADERS,
            body: JSON.stringify(result),
          };
        } catch (editErr) {
          console.error("Failed to edit message:", editErr);
          return {
            statusCode: editErr.statusCode || 500,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: `Edit failed: ${editErr.message}` }),
          };
        }
      }

      // POST /api/admin/broadcast (Owner Only Announcement Dispatcher)
      if (rawPath === "/api/admin/broadcast" && httpMethod === "POST") {
        try {
          const body = parseJsonBody(event.body);
          const reqChatId = String(body.ownerId || body.chatId || "").trim();
          if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
            return {
              statusCode: 403,
              headers: CORS_HEADERS,
              body: JSON.stringify({ error: "Unauthorized. Owner clearance required." }),
            };
          }

          const result = await broadcastAdminMessage({
            bot,
            text: body.text,
            segment: body.segment,
            targetIds: body.targetIds,
            dryRun: Boolean(body.dryRun),
          });

          return {
            statusCode: 200,
            headers: CORS_HEADERS,
            body: JSON.stringify(result),
          };
        } catch (bcErr) {
          console.error("Broadcast error:", bcErr);
          return {
            statusCode: bcErr.statusCode || 500,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: bcErr.message }),
          };
        }
      }

      // GET /api/admin/health (Owner Only Diagnostics & Live AI Ping)
      if (rawPath === "/api/admin/health" && httpMethod === "GET") {
        const reqChatId = String(queryParams.chatId || queryParams.ownerId || "").trim();
        if (!isOwnerIdValid(reqChatId, CHAT_ID)) {
          return {
            statusCode: 403,
            headers: CORS_HEADERS,
            body: JSON.stringify({ error: "Unauthorized" }),
          };
        }

        const health = await getAdminHealth({
          pingAi: queryParams.pingAi === "true" || queryParams.pingAi === "1",
        });

        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify(health),
        };
      }
    }

    // -------------------------------------------------------------
    // 2. AWS EVENTBRIDGE TRIGGER (Scheduled Crons)
    // -------------------------------------------------------------
    if (
      event.source === "aws.events" ||
      event["detail-type"] === "Scheduled Event" ||
      event.cron
    ) {
      if (event.task === "dailySummary") {
        await sendDailySummary(bot);
      } else if (event.task === "nightlyReflection") {
        await sendNightlyReflection(bot);
      } else {
        await checkUpcomingReminders(bot);
      }

      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ message: "Scheduled task executed" }),
      };
    }

    // -------------------------------------------------------------
    // 3. TELEGRAM WEBHOOK (Incoming Telegram Messages)
    // -------------------------------------------------------------
    if (event.body) {
      let bodyStr = event.body;
      if (event.isBase64Encoded && typeof bodyStr === "string") {
        try {
          bodyStr = Buffer.from(bodyStr, "base64").toString("utf-8");
        } catch (b64err) {
          console.warn("Failed to decode base64 body:", b64err.message);
        }
      }

      let body;
      try {
        body = typeof bodyStr === "string" ? JSON.parse(bodyStr) : bodyStr;
      } catch (e) {
        body = null;
      }

      if (body && (body.update_id !== undefined || body.callback_query || body.message || body.channel_post || body.edited_message)) {
        await bot.handleUpdate(body);
        return {
          statusCode: 200,
          headers: CORS_HEADERS,
          body: JSON.stringify({ ok: true, message: "Update processed" }),
        };
      }
    }

    // Health check ping
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ status: "AtharvaOS Lambda & Web API is online 🚀" }),
    };
  } catch (error) {
    console.error("Lambda error:", error);
    return {
      statusCode: error.statusCode || 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: error.message }),
    };
  }
};
