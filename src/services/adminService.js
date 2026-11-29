const mongoose = require("mongoose");
const UserModel = require("../models/User");
const MemoryModel = require("../models/Memory");
const HistoryModel = require("../models/History");
const SystemStatsModel = require("../models/SystemStats");
const GroupConfigModel = require("../models/GroupConfig");
const {
  markdownToTelegramHtml,
  sendSafeTelegramMessage,
} = require("../utils/telegramFormatter");
const { maskApiKey } = require("./spendwiseService");
const { sendAiVoiceReply } = require("./voiceService");
const { isGcpConfigured, getGcpProjectId } = require("../config/gcpAuth");

const DEFAULT_OWNER_ID = "5275149287";

function getConfiguredOwnerId(envAdminId) {
  return String(envAdminId || process.env.CHAT_ID || DEFAULT_OWNER_ID).trim();
}

function isOwnerIdValid(candidateId, envAdminId) {
  const clean = String(candidateId || "").trim();
  if (!clean) return false;
  const configured = getConfiguredOwnerId(envAdminId);
  return clean === DEFAULT_OWNER_ID || (configured && clean === configured);
}

function sanitizeSnippet(content) {
  if (!content) return "No messages yet";
  const singleLine = String(content).replace(/\s+/g, " ").trim();
  return singleLine.length > 72 ? `${singleLine.slice(0, 72)}...` : singleLine;
}

async function getAdminStats(options = {}) {
  const {
    User = UserModel,
    Memory = MemoryModel,
    History = HistoryModel,
    SystemStats = SystemStatsModel,
    GroupConfig = GroupConfigModel,
    limit = 500,
  } = options;

  const now = new Date();
  const past24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const past7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [
    usersDocs,
    historyAgg,
    memoryAgg,
    messages24h,
    activeUsers24hList,
    activeUsers7dList,
    statsDoc,
    groupConfigs,
  ] = await Promise.all([
    User.find()
      .select(
        "telegramId firstName lastName username timezone preferences spendwiseApiKey spendwiseConnectedAt voiceUsage createdAt updatedAt"
      )
      .lean(),
    History.aggregate([
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $group: {
          _id: "$chatId",
          messageCount: { $sum: 1 },
          lastActive: { $first: "$createdAt" },
          lastMessageSnippet: { $first: "$content" },
          lastRole: { $first: "$role" },
          userMessages: {
            $sum: { $cond: [{ $eq: ["$role", "user"] }, 1, 0] },
          },
          botMessages: {
            $sum: { $cond: [{ $eq: ["$role", "assistant"] }, 1, 0] },
          },
        },
      },
    ]),
    Memory.aggregate([
      {
        $group: {
          _id: "$chatId",
          totalItems: { $sum: 1 },
          completedTasks: {
            $sum: { $cond: ["$completed", 1, 0] },
          },
          pendingTasks: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $in: ["$type", ["task", "assignment", "project", "exam"]] },
                    { $eq: ["$completed", false] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          activeReminders: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$type", "reminder"] },
                    { $eq: ["$completed", false] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          bookmarksCount: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $in: ["$type", ["bookmark", "link", "video"]] },
                    { $ne: ["$url", ""] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          goalsCount: {
            $sum: { $cond: [{ $eq: ["$type", "goal"] }, 1, 0] },
          },
          projectsCount: {
            $sum: { $cond: [{ $eq: ["$type", "project"] }, 1, 0] },
          },
        },
      },
    ]),
    History.countDocuments({ createdAt: { $gte: past24h } }),
    History.distinct("chatId", { createdAt: { $gte: past24h } }),
    History.distinct("chatId", { createdAt: { $gte: past7d } }),
    SystemStats.findOne({ key: "global_stats" }).lean(),
    GroupConfig.find().lean(),
  ]);

  const historyMap = new Map();
  let totalMessages = 0;
  for (const h of historyAgg || []) {
    const cid = Number(h._id);
    if (!Number.isFinite(cid)) continue;
    historyMap.set(cid, h);
    totalMessages += h.messageCount || 0;
  }

  const memoryMap = new Map();
  let totalTasks = 0;
  let completedTasks = 0;
  let pendingTasks = 0;
  let activeReminders = 0;
  let totalBookmarks = 0;
  let totalGoals = 0;

  for (const m of memoryAgg || []) {
    const cid = Number(m._id);
    if (!Number.isFinite(cid)) continue;
    memoryMap.set(cid, m);
    totalTasks += m.totalItems || 0;
    completedTasks += m.completedTasks || 0;
    pendingTasks += Math.max(0, (m.totalItems || 0) - (m.completedTasks || 0));
    activeReminders += m.activeReminders || 0;
    totalBookmarks += m.bookmarksCount || 0;
    totalGoals += m.goalsCount || 0;
  }

  const groupMap = new Map();
  for (const g of groupConfigs || []) {
    const cid = Number(g.chatId);
    if (Number.isFinite(cid)) {
      groupMap.set(cid, g);
    }
  }

  const userMap = new Map();
  for (const u of usersDocs || []) {
    const cid = Number(u.telegramId);
    if (!Number.isFinite(cid)) continue;
    userMap.set(cid, u);
  }

  // Merge any chatIds that exist in History, Memory, or GroupConfig even if not in User collection
  const allChatIds = new Set([
    ...userMap.keys(),
    ...historyMap.keys(),
    ...memoryMap.keys(),
    ...groupMap.keys(),
  ]);

  const todayStr = now.toISOString().slice(0, 10);
  let spendwiseConnectedUsers = 0;
  let groupChatsCount = 0;

  const enrichedUsers = [];
  for (const cid of allChatIds) {
    const u = userMap.get(cid);
    const h = historyMap.get(cid);
    const m = memoryMap.get(cid);
    const g = groupMap.get(cid);

    const isGroup = cid < 0;
    if (isGroup) groupChatsCount++;

    const hasSpendwise = Boolean(u?.spendwiseApiKey);
    if (hasSpendwise) spendwiseConnectedUsers++;

    const fallbackDate = u?.updatedAt || u?.createdAt || new Date(0);
    const lastActive = h?.lastActive || fallbackDate;

    const displayName = isGroup
      ? g?.title || u?.firstName || `Group #${Math.abs(cid)}`
      : u?.firstName || u?.username || `User #${cid}`;

    const voiceUsedToday =
      u?.voiceUsage?.lastUsedDate === todayStr ? u.voiceUsage.countToday || 0 : 0;

    enrichedUsers.push({
      _id: u?._id || `temp_${cid}`,
      telegramId: cid,
      firstName: displayName,
      lastName: u?.lastName || "",
      username: u?.username || "",
      isGroup,
      groupEnabled: isGroup ? g?.enabled !== false : null,
      timezone: u?.timezone || "Asia/Kolkata",
      createdAt: u?.createdAt || lastActive,
      lastActive,
      messageCount: h?.messageCount || 0,
      userMessages: h?.userMessages || 0,
      botMessages: h?.botMessages || 0,
      lastMessageSnippet: h ? sanitizeSnippet(h.lastMessageSnippet) : "No messages yet",
      lastRole: h?.lastRole || null,
      pendingTasks: m?.pendingTasks || 0,
      completedTasks: m?.completedTasks || 0,
      activeReminders: m?.activeReminders || 0,
      bookmarksCount: m?.bookmarksCount || 0,
      goalsCount: m?.goalsCount || 0,
      projectsCount: m?.projectsCount || 0,
      spendwiseConnected: hasSpendwise,
      voiceUsedToday,
      preferences: {
        personaStyle: u?.preferences?.personaStyle || "desi-hype",
        morningSummaryEnabled: u?.preferences?.morningSummaryEnabled !== false,
        nightlyReflectionEnabled: u?.preferences?.nightlyReflectionEnabled !== false,
        dailyRemindersEnabled: u?.preferences?.dailyRemindersEnabled !== false,
      },
    });
  }

  // Sort ALL users by most recent activity descending BEFORE capping limit
  enrichedUsers.sort(
    (a, b) => new Date(b.lastActive || 0).getTime() - new Date(a.lastActive || 0).getTime()
  );

  const maxLimit = Math.min(Math.max(Number(limit) || 500, 1), 1000);
  const returnedUsers = enrichedUsers.slice(0, maxLimit);

  const isGcp = isGcpConfigured();
  const region = isGcp
    ? process.env.GCP_LOCATION || "asia-south1"
    : process.env.BEDROCK_AWS_REGION || process.env.AWS_REGION || "ap-south-1";

  const rawBreakdown =
    statsDoc?.modelBreakdown instanceof Map
      ? Object.fromEntries(statsDoc.modelBreakdown.entries())
      : statsDoc?.modelBreakdown || {};

  const modelBreakdown = Object.entries(rawBreakdown)
    .map(([key, calls]) => ({
      model: key.replace(/_/g, "."),
      calls: Number(calls) || 0,
    }))
    .sort((a, b) => b.calls - a.calls);

  const inputTokens = statsDoc?.totalInputTokens || 0;
  const outputTokens = statsDoc?.totalOutputTokens || 0;
  const totalTokens = statsDoc?.totalTokens || inputTokens + outputTokens;

  return {
    ok: true,
    totalUsers: Math.max(usersDocs.length, enrichedUsers.length),
    dmUsersCount: enrichedUsers.filter((u) => !u.isGroup).length,
    groupChatsCount,
    activeUsers24h: (activeUsers24hList || []).length,
    activeUsers7d: (activeUsers7dList || []).length,
    spendwiseConnectedUsers,
    totalTasks,
    pendingTasks,
    completedTasks,
    completionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
    activeReminders,
    totalBookmarks,
    totalGoals,
    totalMessages,
    messages24h,
    system: {
      runtime: isGcp ? "gcp-cloud-run" : process.env.AWS_LAMBDA_FUNCTION_NAME ? "aws-lambda" : "local-node",
      region,
      gcpProjectId: isGcp ? getGcpProjectId() : null,
      llmModel: isGcp
        ? `meta/${process.env.VERTEX_LLM_MODEL_ID || "muse-ember-1.0"}`
        : process.env.BEDROCK_LLM_MODEL_ID || "apac.amazon.nova-lite-v1:0",
      embeddingModel: isGcp
        ? process.env.VERTEX_EMBEDDING_MODEL_ID || "gemini-embedding-001"
        : process.env.BEDROCK_EMBEDDING_MODEL_ID || "amazon.titan-embed-text-v2:0",
      ttsVoice: isGcp ? process.env.GCP_TTS_VOICE || "en-IN-Wavenet-B" : "Matthew (AWS Polly)",
      totalInputTokens: inputTokens,
      totalOutputTokens: outputTokens,
      totalTokens,
      totalAiRequests: statsDoc?.totalAiRequests || 0,
      voiceNotesGenerated: statsDoc?.voiceNotesGenerated || 0,
      modelBreakdown,
      updatedAt: statsDoc?.updatedAt || now.toISOString(),
    },
    users: returnedUsers,
  };
}

async function getAdminConversations(options = {}) {
  const {
    targetChatId,
    limit = 200,
    before = null,
    User = UserModel,
    History = HistoryModel,
    GroupConfig = GroupConfigModel,
  } = options;

  const numChatId = Number(targetChatId);
  if (!targetChatId || !Number.isFinite(numChatId)) {
    const err = new Error("Valid numeric targetChatId parameter is required.");
    err.statusCode = 400;
    throw err;
  }

  const parsedLimit = Math.min(Math.max(Number(limit) || 200, 1), 300);
  const query = { chatId: numChatId };
  if (before) {
    const beforeDate = new Date(before);
    if (!isNaN(beforeDate.getTime())) {
      query.createdAt = { $lt: beforeDate };
    }
  }

  const [targetUser, groupConfig, recentDesc, totalCount] = await Promise.all([
    User.findOne({ telegramId: numChatId })
      .select("telegramId firstName lastName username timezone preferences spendwiseApiKey createdAt")
      .lean(),
    numChatId < 0 ? GroupConfig.findOne({ chatId: numChatId }).lean() : Promise.resolve(null),
    History.find(query).sort({ createdAt: -1, _id: -1 }).limit(parsedLimit).lean(),
    History.countDocuments({ chatId: numChatId }),
  ]);

  const messages = (recentDesc || []).reverse();
  let hasMore = false;
  if (messages.length > 0) {
    if (before) {
      const oldestLoaded = messages[0].createdAt;
      const olderRemaining = await History.countDocuments({
        chatId: numChatId,
        createdAt: { $lt: oldestLoaded },
      });
      hasMore = olderRemaining > 0;
    } else {
      hasMore = totalCount > messages.length;
    }
  }

  const isGroup = numChatId < 0;
  const safeUser = targetUser
    ? {
        _id: targetUser._id,
        telegramId: targetUser.telegramId,
        firstName: isGroup
          ? groupConfig?.title || targetUser.firstName || `Group #${Math.abs(numChatId)}`
          : targetUser.firstName || targetUser.username || `User #${targetUser.telegramId}`,
        lastName: targetUser.lastName || "",
        username: targetUser.username || "",
        isGroup,
        groupEnabled: isGroup ? groupConfig?.enabled !== false : null,
        spendwiseConnected: Boolean(targetUser.spendwiseApiKey),
      }
    : {
        telegramId: numChatId,
        firstName: isGroup ? groupConfig?.title || `Group #${Math.abs(numChatId)}` : `User #${numChatId}`,
        username: "",
        isGroup,
        groupEnabled: isGroup ? groupConfig?.enabled !== false : null,
        spendwiseConnected: false,
      };

  return {
    ok: true,
    targetUser: safeUser,
    messages,
    totalCount,
    hasMore,
  };
}

async function fetchTelegramAvatarSafe(bot, chatId, timeoutMs = 1500) {
  if (!bot?.telegram || Number(chatId) <= 0) return null;
  try {
    const task = (async () => {
      const photos = await bot.telegram.getUserProfilePhotos(Number(chatId), 0, 1);
      if (photos?.total_count > 0 && photos.photos?.[0]?.length > 0) {
        const fileId = photos.photos[0][photos.photos[0].length - 1].file_id;
        const fileLink = await bot.telegram.getFileLink(fileId);
        return fileLink?.href || String(fileLink);
      }
      return null;
    })();

    return await Promise.race([
      task,
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch (_) {
    return null;
  }
}

async function getAdminUserDetail(options = {}) {
  const {
    targetChatId,
    bot = null,
    User = UserModel,
    Memory = MemoryModel,
    History = HistoryModel,
    GroupConfig = GroupConfigModel,
  } = options;

  const numChatId = Number(targetChatId);
  if (!targetChatId || !Number.isFinite(numChatId)) {
    const err = new Error("Valid numeric targetChatId parameter is required.");
    err.statusCode = 400;
    throw err;
  }

  const [userDoc, groupConfig, memories, totalMessages, userMessages, botMessages, photoUrl] =
    await Promise.all([
      User.findOne({ telegramId: numChatId }).lean(),
      numChatId < 0 ? GroupConfig.findOne({ chatId: numChatId }).lean() : Promise.resolve(null),
      Memory.find({ chatId: numChatId })
        .select("-embedding")
        .sort({ completed: 1, createdAt: -1 })
        .limit(120)
        .lean(),
      History.countDocuments({ chatId: numChatId }),
      History.countDocuments({ chatId: numChatId, role: "user" }),
      History.countDocuments({ chatId: numChatId, role: "assistant" }),
      fetchTelegramAvatarSafe(bot, numChatId),
    ]);

  const isGroup = numChatId < 0;
  const tasks = [];
  const reminders = [];
  const bookmarks = [];
  const goals = [];
  const notes = [];

  for (const m of memories || []) {
    if (m.type === "reminder") {
      reminders.push(m);
    } else if (m.type === "bookmark" || m.type === "link" || m.type === "video" || m.url) {
      bookmarks.push(m);
    } else if (m.type === "goal") {
      goals.push(m);
    } else if (m.type === "note" || m.type === "reflection" || m.type === "idea") {
      notes.push(m);
    } else {
      tasks.push(m);
    }
  }

  const todayStr = new Date().toISOString().slice(0, 10);

  return {
    ok: true,
    user: {
      telegramId: numChatId,
      firstName: isGroup
        ? groupConfig?.title || userDoc?.firstName || `Group #${Math.abs(numChatId)}`
        : userDoc?.firstName || userDoc?.username || `User #${numChatId}`,
      lastName: userDoc?.lastName || "",
      username: userDoc?.username || "",
      isGroup,
      groupEnabled: isGroup ? groupConfig?.enabled !== false : null,
      timezone: userDoc?.timezone || "Asia/Kolkata",
      photoUrl,
      createdAt: userDoc?.createdAt || null,
      updatedAt: userDoc?.updatedAt || null,
      spendwiseConnected: Boolean(userDoc?.spendwiseApiKey),
      spendwiseKeyMasked: userDoc?.spendwiseApiKey ? maskApiKey(userDoc.spendwiseApiKey) : "",
      spendwiseConnectedAt: userDoc?.spendwiseConnectedAt || null,
      voiceUsage: {
        countToday:
          userDoc?.voiceUsage?.lastUsedDate === todayStr ? userDoc.voiceUsage.countToday || 0 : 0,
        lastUsedDate: userDoc?.voiceUsage?.lastUsedDate || "",
      },
      preferences: {
        personaStyle: userDoc?.preferences?.personaStyle || "desi-hype",
        morningSummaryEnabled: userDoc?.preferences?.morningSummaryEnabled !== false,
        nightlyReflectionEnabled: userDoc?.preferences?.nightlyReflectionEnabled !== false,
        dailyRemindersEnabled: userDoc?.preferences?.dailyRemindersEnabled !== false,
        spendwiseShowBalances: userDoc?.preferences?.spendwiseShowBalances !== false,
        spendwiseShowMonthlySpend: Boolean(userDoc?.preferences?.spendwiseShowMonthlySpend),
      },
    },
    counts: {
      totalMessages,
      userMessages,
      botMessages,
      tasks: tasks.length,
      completedTasks: tasks.filter((t) => t.completed).length,
      reminders: reminders.filter((r) => !r.completed).length,
      bookmarks: bookmarks.length,
      goals: goals.length,
      notes: notes.length,
    },
    workspace: {
      tasks,
      reminders,
      bookmarks,
      goals,
      notes,
    },
  };
}

async function updateAdminUserPreferences(options = {}) {
  const {
    targetChatId,
    preferences = {},
    groupEnabled,
    User = UserModel,
    GroupConfig = GroupConfigModel,
  } = options;

  const numChatId = Number(targetChatId);
  if (!targetChatId || !Number.isFinite(numChatId)) {
    const err = new Error("Valid numeric targetChatId is required.");
    err.statusCode = 400;
    throw err;
  }

  const updateFields = {};
  const boolKeys = [
    "morningSummaryEnabled",
    "nightlyReflectionEnabled",
    "dailyRemindersEnabled",
    "spendwiseShowBalances",
    "spendwiseShowMonthlySpend",
  ];

  for (const key of boolKeys) {
    if (preferences[key] !== undefined) {
      updateFields[`preferences.${key}`] = Boolean(preferences[key]);
    }
  }

  if (
    preferences.personaStyle !== undefined &&
    ["desi-hype", "chill", "professional"].includes(preferences.personaStyle)
  ) {
    updateFields["preferences.personaStyle"] = preferences.personaStyle;
  }

  let updatedUser = null;
  if (Object.keys(updateFields).length > 0) {
    updatedUser = await User.findOneAndUpdate(
      { telegramId: numChatId },
      { $set: updateFields },
      { new: true, upsert: numChatId > 0 }
    ).lean();
  }

  let updatedGroup = null;
  if (numChatId < 0 && groupEnabled !== undefined) {
    updatedGroup = await GroupConfig.findOneAndUpdate(
      { chatId: numChatId },
      { $set: { enabled: Boolean(groupEnabled) } },
      { new: true, upsert: true }
    ).lean();
  }

  return {
    ok: true,
    message: "Preferences updated successfully",
    preferences: updatedUser?.preferences || null,
    groupEnabled: updatedGroup ? updatedGroup.enabled : null,
  };
}

async function sendAdminMessage(options = {}) {
  const {
    bot,
    targetChatId,
    text = "",
    mediaBase64 = null,
    mediaType = "",
    fileName = "",
    caption = "",
    hasSpoiler = false,
    replyToMessageId = null,
    History = HistoryModel,
  } = options;

  const numChatId = Number(targetChatId);
  if (!targetChatId || !Number.isFinite(numChatId)) {
    const err = new Error("Valid numeric targetChatId is required.");
    err.statusCode = 400;
    throw err;
  }

  const trimmedText = String(text || "").trim();
  const effectiveCaption = String(caption || trimmedText).trim();

  if (!mediaBase64 && !trimmedText) {
    const err = new Error("Either text, photo, or video is required.");
    err.statusCode = 400;
    throw err;
  }

  const replyOpts =
    replyToMessageId && Number.isFinite(Number(replyToMessageId))
      ? {
          reply_parameters: {
            message_id: Number(replyToMessageId),
            allow_sending_without_reply: true,
          },
        }
      : {};

  let sentMsg = null;
  let recordedContent = trimmedText;

  if (mediaBase64) {
    const cleanBase64 = String(mediaBase64).replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(cleanBase64, "base64");
    if (!buffer || buffer.length === 0) {
      const err = new Error("Invalid media attachment payload.");
      err.statusCode = 400;
      throw err;
    }

    const isVideo =
      mediaType.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi)$/i.test(fileName);
    const isImage =
      mediaType.startsWith("image/") || /\.(png|jpg|jpeg|gif|webp)$/i.test(fileName);

    const mediaOptions = { ...replyOpts };
    if (effectiveCaption) {
      mediaOptions.caption = markdownToTelegramHtml(effectiveCaption);
      mediaOptions.parse_mode = "HTML";
    }
    if (hasSpoiler && (isVideo || isImage)) {
      mediaOptions.has_spoiler = true;
    }

    const sendMedia = async (opts) => {
      if (isVideo) {
        return await bot.telegram.sendVideo(
          numChatId,
          { source: buffer, filename: fileName || "video.mp4" },
          opts
        );
      }
      if (isImage) {
        return await bot.telegram.sendPhoto(
          numChatId,
          { source: buffer, filename: fileName || "image.jpg" },
          opts
        );
      }
      return await bot.telegram.sendDocument(
        numChatId,
        { source: buffer, filename: fileName || "file" },
        opts
      );
    };

    try {
      sentMsg = await sendMedia(mediaOptions);
    } catch (tgFormatErr) {
      // Retry without HTML parse_mode if caption triggered Telegram entity error
      if (effectiveCaption && /parse|entities|tag/i.test(tgFormatErr.message || "")) {
        const fallbackOpts = {
          ...replyOpts,
          caption: effectiveCaption,
          ...(hasSpoiler && (isVideo || isImage) ? { has_spoiler: true } : {}),
        };
        sentMsg = await sendMedia(fallbackOpts);
      } else {
        throw tgFormatErr;
      }
    }

    if (isVideo) {
      recordedContent = `[Video] ${effectiveCaption}`.trim();
    } else if (isImage) {
      recordedContent = `[Photo] ${effectiveCaption}`.trim();
    } else {
      recordedContent = `[Document: ${fileName || "file"}] ${effectiveCaption}`.trim();
    }
  } else {
    try {
      sentMsg = await bot.telegram.sendMessage(numChatId, markdownToTelegramHtml(trimmedText), {
        parse_mode: "HTML",
        ...replyOpts,
      });
    } catch (tgFormatErr) {
      sentMsg = await bot.telegram.sendMessage(numChatId, trimmedText, replyOpts);
    }
  }

  const historyDoc = await History.create({
    chatId: numChatId,
    role: "assistant",
    content: recordedContent,
    telegramMessageId: sentMsg?.message_id || null,
    hasSpoiler: Boolean(hasSpoiler),
  });

  return {
    ok: true,
    success: true,
    message: "Delivered via Bot",
    history: historyDoc,
    telegramMessageId: sentMsg?.message_id || null,
  };
}

async function sendAdminVoiceNote(options = {}) {
  const {
    bot,
    targetChatId,
    text = "",
    replyToMessageId = null,
    voiceSender = sendAiVoiceReply,
  } = options;

  const numChatId = Number(targetChatId);
  if (!targetChatId || !Number.isFinite(numChatId)) {
    const err = new Error("Valid numeric targetChatId is required.");
    err.statusCode = 400;
    throw err;
  }

  const cleanText = String(text || "").trim();
  if (!cleanText) {
    const err = new Error("Voice text cannot be empty.");
    err.statusCode = 400;
    throw err;
  }

  const sentMsg = await voiceSender(bot, numChatId, cleanText, {
    replyToMessageId:
      replyToMessageId && Number.isFinite(Number(replyToMessageId))
        ? Number(replyToMessageId)
        : undefined,
  });

  return {
    ok: true,
    success: true,
    message: "Voice note delivered via Bot",
    telegramMessageId: sentMsg?.message_id || null,
  };
}

async function editAdminMessage(options = {}) {
  const {
    bot,
    messageId,
    chatId,
    telegramMessageId,
    newText,
    History = HistoryModel,
  } = options;

  const cleanText = String(newText || "").trim();
  if (!cleanText) {
    const err = new Error("newText is required.");
    err.statusCode = 400;
    throw err;
  }

  let updatedDoc = null;
  if (messageId) {
    updatedDoc = await History.findByIdAndUpdate(
      messageId,
      { content: cleanText },
      { new: true }
    );
  }

  let tgEdited = false;
  if (chatId && telegramMessageId && bot?.telegram) {
    const formatted = markdownToTelegramHtml(cleanText);
    try {
      await bot.telegram.editMessageText(Number(chatId), Number(telegramMessageId), undefined, formatted, {
        parse_mode: "HTML",
      });
      tgEdited = true;
    } catch (htmlErr) {
      try {
        await bot.telegram.editMessageText(Number(chatId), Number(telegramMessageId), undefined, cleanText);
        tgEdited = true;
      } catch (plainErr) {
        try {
          await bot.telegram.editMessageCaption(Number(chatId), Number(telegramMessageId), undefined, formatted, {
            parse_mode: "HTML",
          });
          tgEdited = true;
        } catch (captionErr) {
          try {
            await bot.telegram.editMessageCaption(Number(chatId), Number(telegramMessageId), undefined, cleanText);
            tgEdited = true;
          } catch (finalErr) {
            console.warn("Could not edit Telegram message text/caption:", finalErr.message);
          }
        }
      }
    }
  }

  return {
    ok: true,
    success: true,
    message: "Message edited successfully",
    telegramEdited: tgEdited,
    history: updatedDoc,
  };
}

async function deleteAdminMessage(options = {}) {
  const {
    bot,
    messageId,
    chatId,
    telegramMessageId,
    History = HistoryModel,
  } = options;

  if (messageId) {
    await History.findByIdAndDelete(messageId);
  }

  let tgDeleted = false;
  if (chatId && telegramMessageId && bot?.telegram) {
    try {
      await bot.telegram.deleteMessage(Number(chatId), Number(telegramMessageId));
      tgDeleted = true;
    } catch (tgErr) {
      console.warn("Could not delete message on Telegram:", tgErr.message);
    }
  }

  return {
    ok: true,
    success: true,
    message: "Message deleted successfully",
    telegramDeleted: tgDeleted,
  };
}

async function broadcastAdminMessage(options = {}) {
  const {
    bot,
    text = "",
    segment = "all_dms",
    targetIds = [],
    dryRun = false,
    User = UserModel,
    History = HistoryModel,
    senderFn = sendSafeTelegramMessage,
  } = options;

  const cleanText = String(text || "").trim();
  if (!dryRun && !cleanText) {
    const err = new Error("Broadcast message text cannot be empty.");
    err.statusCode = 400;
    throw err;
  }

  const allDmUsers = await User.find({ telegramId: { $gt: 0 } })
    .select("telegramId firstName username spendwiseApiKey")
    .lean();

  let recipients = [];

  if (segment === "custom") {
    const idSet = new Set(
      (Array.isArray(targetIds) ? targetIds : [])
        .map((id) => Number(id))
        .filter((n) => Number.isFinite(n) && n !== 0)
    );
    const userById = new Map(allDmUsers.map((u) => [Number(u.telegramId), u]));
    for (const tid of idSet) {
      const matched = userById.get(tid);
      recipients.push(
        matched || {
          telegramId: tid,
          firstName: tid < 0 ? `Group #${Math.abs(tid)}` : `User #${tid}`,
          username: "",
        }
      );
    }
  } else if (segment === "spendwise_users") {
    recipients = allDmUsers.filter((u) => Boolean(u.spendwiseApiKey));
  } else if (segment === "active_7d") {
    const past7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const activeIds = await History.distinct("chatId", {
      createdAt: { $gte: past7d },
      chatId: { $gt: 0 },
    });
    const activeSet = new Set((activeIds || []).map((id) => Number(id)));
    recipients = allDmUsers.filter((u) => activeSet.has(Number(u.telegramId)));
  } else {
    recipients = allDmUsers;
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      segment,
      recipientCount: recipients.length,
      recipients: recipients.slice(0, 50).map((u) => ({
        telegramId: u.telegramId,
        firstName: u.firstName || "User",
        username: u.username || "",
      })),
    };
  }

  let sentCount = 0;
  let failedCount = 0;
  const failures = [];

  const batchSize = 10;
  for (let i = 0; i < recipients.length; i += batchSize) {
    const batch = recipients.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (recipient) => {
        try {
          const sentMsg = await senderFn(bot, recipient.telegramId, cleanText);
          await History.create({
            chatId: Number(recipient.telegramId),
            role: "assistant",
            content: cleanText,
            telegramMessageId: sentMsg?.message_id || null,
          });
          sentCount++;
        } catch (err) {
          failedCount++;
          failures.push({
            telegramId: recipient.telegramId,
            firstName: recipient.firstName || "User",
            error: err.message,
          });
        }
      })
    );
    if (i + batchSize < recipients.length) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  return {
    ok: true,
    dryRun: false,
    segment,
    totalTargeted: recipients.length,
    sentCount,
    failedCount,
    failures: failures.slice(0, 20),
  };
}

async function getAdminHealth(options = {}) {
  const { pingAi = false } = options;
  const isGcp = isGcpConfigured();
  const { isBedrockConfigured } = require("../ai/bedrockService");
  const { GROQ_API_KEYS } = require("../config/env");

  const mem = process.memoryUsage();
  const health = {
    ok: true,
    timestamp: new Date().toISOString(),
    runtime: isGcp ? "gcp-cloud-run" : process.env.AWS_LAMBDA_FUNCTION_NAME ? "aws-lambda" : "local-node",
    region: isGcp
      ? process.env.GCP_LOCATION || "asia-south1"
      : process.env.BEDROCK_AWS_REGION || process.env.AWS_REGION || "ap-south-1",
    nodeVersion: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    memoryMb: Math.round(mem.rss / (1024 * 1024)),
    heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
    dbConnected: mongoose.connection.readyState === 1,
    vertexConfigured: isGcp,
    bedrockConfigured: isBedrockConfigured(),
    groqKeysCount: Array.isArray(GROQ_API_KEYS) ? GROQ_API_KEYS.length : 0,
    llmModel: isGcp
      ? `meta/${process.env.VERTEX_LLM_MODEL_ID || "muse-ember-1.0"}`
      : process.env.BEDROCK_LLM_MODEL_ID || "apac.amazon.nova-lite-v1:0",
    embeddingModel: isGcp
      ? process.env.VERTEX_EMBEDDING_MODEL_ID || "gemini-embedding-001"
      : process.env.BEDROCK_EMBEDDING_MODEL_ID || "amazon.titan-embed-text-v2:0",
    ttsVoice: isGcp ? process.env.GCP_TTS_VOICE || "en-IN-Wavenet-B" : "Matthew (AWS Polly)",
  };

  if (pingAi) {
    const start = Date.now();
    try {
      let provider = "vertex";
      let reply = "";
      if (isGcp) {
        const { executeVertexConverse } = require("../ai/vertexService");
        reply = await executeVertexConverse({
          messages: [{ role: "user", content: "Ping! Confirm operational status in 6 words." }],
          systemPrompt: "You are AtharvaOS health monitor.",
        });
      } else if (isBedrockConfigured()) {
        provider = "bedrock";
        const { executeBedrockConverse } = require("../ai/bedrockService");
        reply = await executeBedrockConverse({
          messages: [{ role: "user", content: "Ping! Confirm operational status in 6 words." }],
          systemPrompt: "You are AtharvaOS health monitor.",
        });
      } else {
        provider = "groq";
        const { executeWithFailover } = require("../ai/groqPool");
        const resp = await executeWithFailover({
          messages: [{ role: "user", content: "Ping! Confirm operational status in 6 words." }],
          model: "qwen/qwen3.8-27b",
          max_completion_tokens: 40,
        });
        reply = resp.choices?.[0]?.message?.content || "Online";
      }

      health.ping = {
        ok: true,
        provider,
        model: health.llmModel,
        latencyMs: Date.now() - start,
        reply: String(reply || "").trim().slice(0, 140),
      };
    } catch (pingErr) {
      health.ping = {
        ok: false,
        latencyMs: Date.now() - start,
        error: pingErr.message,
      };
    }
  }

  return health;
}

module.exports = {
  DEFAULT_OWNER_ID,
  getConfiguredOwnerId,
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
};
