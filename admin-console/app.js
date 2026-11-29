// AtharvaOS Bot Studio — Telegram-Native Admin & Telemetry Controller

const REMOTE_API_BASE = "https://atharvaos-bot-855911287298.asia-south1.run.app/api";
const OWNER_CHAT_ID = "5275149287";
const MAX_MEDIA_BYTES = 22 * 1024 * 1024; // ~29MB base64, safely under Cloud Run 32MB HTTP/1 cap
const POLL_INTERVAL_MS = 3000;
const ERROR_BACKOFF_MS = 6000;

const AVATAR_PALETTE = [
  "#E17076",
  "#FAA774",
  "#A695E7",
  "#7BC862",
  "#6EC9CB",
  "#65AADD",
  "#EE7AAE",
];

const QUICK_EMOJIS = [
  "🚀", "🔥", "✅", "⚡", "💡", "🎯", "💪",
  "👏", "🙌", "😄", "😅", "🤔", "👀", "❤️",
  "📌", "⏰", "💳", "🔖", "📊", "🎙️", "🌟",
];

const IS_LOCAL_HOST =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1" ||
  window.location.hostname === "0.0.0.0" ||
  window.location.port === "4000" ||
  window.location.port === "5500";

// ---------------------------------------------------------------------------
// STATE
// ---------------------------------------------------------------------------
let statsData = null;
let allUsers = [];
let lastUsersSignature = "";
let activeView = "chats";
let threadFilter = "all";
let activeTargetUser = null;
let activeMessages = [];
let activeMessagesHasMore = false;
let activeUserDetail = null;
let inspectorWorkspaceTab = "tasks";
let isInspectorOpen = window.innerWidth > 1180;

let stagedMediaBase64 = null;
let stagedMediaFileName = "";
let stagedMediaType = "";
let isSpoilerActive = false;
let isVoiceModeActive = false;
let replyingToMessage = null;

let isAutoPollActive = true;
let pollTimeoutId = null;
let isSending = false;
let unreadWhileScrolled = 0;

let chatSearchQuery = "";
let chatSearchMatchedIndices = [];
let chatSearchCursor = -1;

let cmdSelectedIndex = 0;
let cmdFilteredActions = [];
let customBroadcastIds = new Set();

// ---------------------------------------------------------------------------
// DOM ELEMENTS
// ---------------------------------------------------------------------------
const authOverlay = document.getElementById("authOverlay");
const authForm = document.getElementById("authForm");
const authEndpointSelect = document.getElementById("authEndpointSelect");
const adminSecretInput = document.getElementById("adminSecretInput");
const toggleSecretVisBtn = document.getElementById("toggleSecretVisBtn");
const authErrorMsg = document.getElementById("authErrorMsg");
const unlockConsoleBtn = document.getElementById("unlockConsoleBtn");

const appShell = document.getElementById("appShell");
const railBrandBtn = document.getElementById("railBrandBtn");
const navChatsBtn = document.getElementById("navChatsBtn");
const navTelemetryBtn = document.getElementById("navTelemetryBtn");
const navBroadcastBtn = document.getElementById("navBroadcastBtn");
const railChatCount = document.getElementById("railChatCount");
const openCmdPaletteBtn = document.getElementById("openCmdPaletteBtn");
const themeToggleBtn = document.getElementById("themeToggleBtn");
const themeIcon = document.getElementById("themeIcon");
const themeLabel = document.getElementById("themeLabel");
const envStatusBtn = document.getElementById("envStatusBtn");
const envLabel = document.getElementById("envLabel");
const envFooterLabel = document.getElementById("envFooterLabel");
const lockSessionBtn = document.getElementById("lockSessionBtn");

const viewChats = document.getElementById("viewChats");
const viewTelemetry = document.getElementById("viewTelemetry");
const viewBroadcast = document.getElementById("viewBroadcast");

const threadsPane = document.getElementById("threadsPane");
const syncStatusChip = document.getElementById("syncStatusChip");
const syncStatusText = document.getElementById("syncStatusText");
const refreshUsersBtn = document.getElementById("refreshUsersBtn");
const userSearchInput = document.getElementById("userSearchInput");
const clearSearchBtn = document.getElementById("clearSearchBtn");
const countAll = document.getElementById("countAll");
const countDms = document.getElementById("countDms");
const countGroups = document.getElementById("countGroups");
const countSw = document.getElementById("countSw");
const usersListEl = document.getElementById("usersListEl");
const liveClock = document.getElementById("liveClock");

const chatStage = document.getElementById("chatStage");
const chatHeaderEl = document.getElementById("chatHeaderEl");
const mobileBackBtn = document.getElementById("mobileBackBtn");
const activeAvatar = document.getElementById("activeAvatar");
const activeUserName = document.getElementById("activeUserName");
const activeUserHandle = document.getElementById("activeUserHandle");
const activeSpendwiseBadge = document.getElementById("activeSpendwiseBadge");
const activeUserMetaBtn = document.getElementById("activeUserMetaBtn");
const activeUserMeta = document.getElementById("activeUserMeta");

const toggleChatSearchBtn = document.getElementById("toggleChatSearchBtn");
const autoPollToggleBtn = document.getElementById("autoPollToggleBtn");
const manualRefreshBtn = document.getElementById("manualRefreshBtn");
const toggleInspectorBtn = document.getElementById("toggleInspectorBtn");

const chatSearchBar = document.getElementById("chatSearchBar");
const chatSearchInput = document.getElementById("chatSearchInput");
const chatSearchMatches = document.getElementById("chatSearchMatches");
const chatSearchPrevBtn = document.getElementById("chatSearchPrevBtn");
const chatSearchNextBtn = document.getElementById("chatSearchNextBtn");
const closeChatSearchBtn = document.getElementById("closeChatSearchBtn");

const messagesViewport = document.getElementById("messagesViewport");
const dragDropOverlay = document.getElementById("dragDropOverlay");
const loadOlderWrap = document.getElementById("loadOlderWrap");
const loadOlderBtn = document.getElementById("loadOlderBtn");
const messagesStreamEl = document.getElementById("messagesStreamEl");
const scrollBottomBtn = document.getElementById("scrollBottomBtn");
const newMsgsBadge = document.getElementById("newMsgsBadge");

const replyPreviewBar = document.getElementById("replyPreviewBar");
const replyAuthorLabel = document.getElementById("replyAuthorLabel");
const replySnippetLabel = document.getElementById("replySnippetLabel");
const cancelReplyBtn = document.getElementById("cancelReplyBtn");

const voiceModeBanner = document.getElementById("voiceModeBanner");
const disableVoiceModeBtn = document.getElementById("disableVoiceModeBtn");

const mediaStagingBar = document.getElementById("mediaStagingBar");
const previewMediaWrapper = document.getElementById("previewMediaWrapper");
const mediaPreviewImg = document.getElementById("mediaPreviewImg");
const mediaPreviewVid = document.getElementById("mediaPreviewVid");
const mediaPreviewDoc = document.getElementById("mediaPreviewDoc");
const spoilerBadgeOverlay = document.getElementById("spoilerBadgeOverlay");
const mediaFileName = document.getElementById("mediaFileName");
const mediaReadyTag = document.getElementById("mediaReadyTag");
const toggleSpoilerBtn = document.getElementById("toggleSpoilerBtn");
const spoilerBtnText = document.getElementById("spoilerBtnText");
const clearMediaBtn = document.getElementById("clearMediaBtn");

const uploadProgressWrapper = document.getElementById("uploadProgressWrapper");
const uploadStatusText = document.getElementById("uploadStatusText");
const uploadPercentText = document.getElementById("uploadPercentText");
const progressBarFill = document.getElementById("progressBarFill");

const templatesPopover = document.getElementById("templatesPopover");
const emojiPopover = document.getElementById("emojiPopover");
const emojiGrid = document.getElementById("emojiGrid");
const attachMediaBtn = document.getElementById("attachMediaBtn");
const mediaFileInput = document.getElementById("mediaFileInput");
const templatesBtn = document.getElementById("templatesBtn");
const emojiBtn = document.getElementById("emojiBtn");
const chatMessageInput = document.getElementById("chatMessageInput");
const voiceModeBtn = document.getElementById("voiceModeBtn");
const sendBtn = document.getElementById("sendBtn");

const inspectorPane = document.getElementById("inspectorPane");
const closeInspectorBtn = document.getElementById("closeInspectorBtn");
const inspectorBody = document.getElementById("inspectorBody");

const refreshTelemetryBtn = document.getElementById("refreshTelemetryBtn");
const pingAiBtn = document.getElementById("pingAiBtn");
const pingResultBanner = document.getElementById("pingResultBanner");
const telemetryContent = document.getElementById("telemetryContent");

const broadcastSegmentSelect = document.getElementById("broadcastSegmentSelect");
const customRecipientsWrap = document.getElementById("customRecipientsWrap");
const customRecipientsList = document.getElementById("customRecipientsList");
const clearCustomRecipientsBtn = document.getElementById("clearCustomRecipientsBtn");
const broadcastInput = document.getElementById("broadcastInput");
const broadcastPreviewBtn = document.getElementById("broadcastPreviewBtn");
const broadcastSendBtn = document.getElementById("broadcastSendBtn");
const broadcastConfirmBar = document.getElementById("broadcastConfirmBar");
const broadcastConfirmText = document.getElementById("broadcastConfirmText");
const broadcastCancelConfirmBtn = document.getElementById("broadcastCancelConfirmBtn");
const broadcastConfirmSendBtn = document.getElementById("broadcastConfirmSendBtn");
const broadcastPreviewBubble = document.getElementById("broadcastPreviewBubble");
const broadcastResultsPanel = document.getElementById("broadcastResultsPanel");
const broadcastResultsBody = document.getElementById("broadcastResultsBody");

const cmdPaletteOverlay = document.getElementById("cmdPaletteOverlay");
const cmdPaletteInput = document.getElementById("cmdPaletteInput");
const cmdPaletteResults = document.getElementById("cmdPaletteResults");
const toastStack = document.getElementById("toastStack");

// ---------------------------------------------------------------------------
// ENVIRONMENT, AUTH & THEME UTILITIES
// ---------------------------------------------------------------------------
function getEndpointMode() {
  return sessionStorage.getItem("admin_endpoint_mode") || "auto";
}

function isUsingLocalApi() {
  const mode = getEndpointMode();
  if (mode === "local") return true;
  if (mode === "remote") return false;
  return IS_LOCAL_HOST;
}

function getApiUrl(path) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (isUsingLocalApi()) {
    const localHost = window.location.port === "5500" ? "http://localhost:4000" : "";
    return `${localHost}${cleanPath.startsWith("/api") ? cleanPath : `/api${cleanPath}`}`;
  }
  return `${REMOTE_API_BASE}${cleanPath.replace(/^\/api/, "")}`;
}

function updateEnvironmentUi() {
  const local = isUsingLocalApi();
  if (envLabel) envLabel.textContent = local ? "Local" : "Cloud";
  if (envFooterLabel) {
    envFooterLabel.textContent = local ? "Local Proxy • :4000" : "Cloud Run • asia-south1";
  }
  if (authEndpointSelect) {
    authEndpointSelect.value = getEndpointMode();
  }
}

function getStoredSecret() {
  return (sessionStorage.getItem("admin_secret") || "").trim();
}

function setStoredSecret(secret) {
  if (secret) {
    sessionStorage.setItem("admin_secret", secret.trim());
  } else {
    sessionStorage.removeItem("admin_secret");
  }
}

function showAuthOverlay(message = "") {
  stopPolling();
  updateEnvironmentUi();
  if (authErrorMsg) {
    if (message) {
      authErrorMsg.textContent = message;
      authErrorMsg.style.display = "block";
    } else {
      authErrorMsg.style.display = "none";
    }
  }
  if (authOverlay) {
    authOverlay.style.display = "flex";
    setTimeout(() => adminSecretInput?.focus(), 40);
  }
  refreshIcons();
}

function hideAuthOverlay() {
  if (authOverlay) authOverlay.style.display = "none";
}

async function authenticatedFetch(url, options = {}) {
  const secret = getStoredSecret();
  const headers = { ...(options.headers || {}) };
  if (secret) {
    headers["x-admin-secret"] = secret;
  }
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401 || res.status === 403) {
    setStoredSecret("");
    showAuthOverlay("Session locked or invalid Admin Secret. Please unlock to continue.");
    throw new Error("Unauthorized");
  }
  return res;
}

function applyTheme(theme) {
  const normalized = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", normalized);
  localStorage.setItem("atharvaos_admin_theme", normalized);

  if (themeIcon) {
    themeIcon.setAttribute("data-lucide", normalized === "light" ? "moon" : "sun");
  }
  if (themeLabel) {
    themeLabel.textContent = normalized === "light" ? "Night" : "Day";
  }
  refreshIcons();
}

function initTheme() {
  const saved = localStorage.getItem("atharvaos_admin_theme") || "dark";
  applyTheme(saved);
}

// ---------------------------------------------------------------------------
// GENERAL UI UTILITIES
// ---------------------------------------------------------------------------
function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

function escapeHtml(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getAvatarColor(telegramId) {
  const idx = Math.abs(Number(telegramId) || 0) % AVATAR_PALETTE.length;
  return AVATAR_PALETTE[idx];
}

function getInitials(name, isGroup = false) {
  const clean = String(name || "").trim();
  if (!clean) return isGroup ? "GR" : "U";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function formatTime(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}

function formatRelativeTime(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime()) || d.getTime() === 0) return "";
  const diffMs = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMin / 60);

  if (diffMin < 1) return "now";
  if (diffMin < 60) return `${diffMin}m`;
  if (diffHours < 24) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatDateDivider(dateStr) {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(d, today)) return "Today";
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function isRecentlyActive(dateStr) {
  if (!dateStr) return false;
  const ts = new Date(dateStr).getTime();
  return Number.isFinite(ts) && Date.now() - ts <= 15 * 60 * 1000;
}

function showToast(message, type = "info") {
  if (!toastStack) return;
  const toast = document.createElement("div");
  toast.className = `toast-item ${type}`;
  const iconName =
    type === "success" ? "check-circle-2" : type === "error" ? "alert-circle" : "info";
  toast.innerHTML = `<i data-lucide="${iconName}"></i><span>${escapeHtml(message)}</span>`;
  toastStack.appendChild(toast);
  refreshIcons();

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(8px)";
    setTimeout(() => toast.remove(), 220);
  }, 3400);
}

async function copyText(text, label = "Copied to clipboard") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label, "success");
  } catch (_) {
    showToast("Copy failed — clipboard unavailable", "error");
  }
}

function setSyncStatus(state, label) {
  if (!syncStatusChip || !syncStatusText) return;
  syncStatusChip.classList.remove("paused", "error");
  if (state === "paused") syncStatusChip.classList.add("paused");
  if (state === "error") syncStatusChip.classList.add("error");
  syncStatusText.textContent = label;
}

// ---------------------------------------------------------------------------
// MARKDOWN / TELEGRAM HTML MESSAGE RENDERER
// ---------------------------------------------------------------------------
function formatMessageContent(rawText) {
  if (!rawText) return { attachment: null, html: "" };
  let source = String(rawText);
  let attachment = null;

  const photoMatch = source.match(/^\[Photo\]\s*([\s\S]*)$/i);
  const videoMatch = source.match(/^\[Video\]\s*([\s\S]*)$/i);
  const docMatch = source.match(/^\[Document:\s*([^\]]+)\]\s*([\s\S]*)$/i);
  const voiceMatch = source.match(/^\[🎙️?\s*Voice Note:\s*([\s\S]*?)\]$/i);

  if (photoMatch) {
    attachment = { icon: "image", label: "Photo" };
    source = photoMatch[1].trim();
  } else if (videoMatch) {
    attachment = { icon: "film", label: "Video" };
    source = videoMatch[1].trim();
  } else if (docMatch) {
    attachment = { icon: "file-text", label: docMatch[1].trim() };
    source = docMatch[2].trim();
  } else if (voiceMatch) {
    attachment = { icon: "mic", label: "Voice Note" };
    source = voiceMatch[1].trim();
  }

  if (!source) {
    return { attachment, html: "" };
  }

  const codeBlocks = [];
  let text = source.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const id = codeBlocks.length;
    const escapedCode = escapeHtml(code.replace(/\n$/, ""));
    const langLabel = escapeHtml(lang || "code");
    codeBlocks.push(`
      <div class="code-block-wrap">
        <div class="code-block-bar">
          <span>${langLabel}</span>
          <button type="button" class="copy-code-btn" data-code-idx="${id}">
            <i data-lucide="copy"></i>
            <span>Copy</span>
          </button>
        </div>
        <pre><code>${escapedCode}</code></pre>
      </div>
    `);
    return `\x00CB_${id}\x00`;
  });

  const inlineCodes = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const id = inlineCodes.length;
    inlineCodes.push(`<code>${escapeHtml(code)}</code>`);
    return `\x00IC_${id}\x00`;
  });

  text = escapeHtml(text);

  // Restore intentional Telegram safe tags if stored in History HTML
  text = text
    .replace(/&lt;(\/?(?:b|strong|i|em|u|s|del|blockquote))&gt;/gi, "<$1>")
    .replace(/&lt;tg-spoiler&gt;([\s\S]*?)&lt;\/tg-spoiler&gt;/gi, '<span class="tg-spoiler-inline" title="Click to reveal">$1</span>')
    .replace(/&lt;a\s+href=&quot;(https?:\/\/[^&]+)&quot;&gt;([\s\S]*?)&lt;\/a&gt;/gi, '<a href="$1" target="_blank" rel="noopener noreferrer">$2</a>')
    .replace(/&lt;code&gt;([\s\S]*?)&lt;\/code&gt;/gi, "<code>$1</code>");

  // Markdown formatting
  text = text.replace(/\|\|([^\|\n]+?)\|\|/g, '<span class="tg-spoiler-inline" title="Click to reveal">$1</span>');
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[\s.,!?;:("'])\*([^*\n]+?)\*(?=[\s.,!?;:)"']|$)/g, "$1<strong>$2</strong>");
  text = text.replace(/(^|[\s.,!?;:("'])_([^_\n]+?)_(?=[\s.,!?;:)"']|$)/g, "$1<em>$2</em>");
  text = text.replace(/\n/g, "<br>");

  text = text.replace(/\x00IC_(\d+)\x00/g, (_, idx) => inlineCodes[Number(idx)] || "");
  text = text.replace(/\x00CB_(\d+)\x00/g, (_, idx) => codeBlocks[Number(idx)] || "");

  return { attachment, html: text, rawCodeSnippets: codeBlocks };
}

// ---------------------------------------------------------------------------
// WORKSPACE VIEW NAVIGATION
// ---------------------------------------------------------------------------
function switchView(viewName) {
  activeView = viewName;

  const views = [
    { name: "chats", el: viewChats, btn: navChatsBtn },
    { name: "telemetry", el: viewTelemetry, btn: navTelemetryBtn },
    { name: "broadcast", el: viewBroadcast, btn: navBroadcastBtn },
  ];

  views.forEach(({ name, el, btn }) => {
    const active = name === viewName;
    if (el) el.style.display = active ? "flex" : "none";
    if (btn) btn.classList.toggle("active", active);
  });

  if (viewName === "telemetry") {
    renderTelemetryView();
  } else if (viewName === "broadcast") {
    renderCustomRecipientsList();
    updateBroadcastPreview();
  }

  refreshIcons();
}

// ---------------------------------------------------------------------------
// THREADS DIRECTORY & STATS FETCH
// ---------------------------------------------------------------------------
async function fetchStatsAndUsers() {
  try {
    const res = await authenticatedFetch(getApiUrl(`/stats?chatId=${OWNER_CHAT_ID}`));
    const data = await res.json();

    if (data && Array.isArray(data.users)) {
      statsData = data;
      allUsers = data.users;
      updateThreadCounts();

      const newSignature = allUsers
        .map((u) => `${u.telegramId}-${u.messageCount}-${u.lastActive}-${u.lastMessageSnippet}-${u.spendwiseConnected}`)
        .join("|");

      if (newSignature !== lastUsersSignature) {
        lastUsersSignature = newSignature;
        renderUsersList();
      }

      if (activeView === "telemetry") {
        renderTelemetryView();
      }
      if (activeView === "broadcast" && broadcastSegmentSelect.value === "custom") {
        renderCustomRecipientsList();
      }

      if (isAutoPollActive) {
        setSyncStatus("live", "Live");
      }
    }
  } catch (err) {
    if (err.message !== "Unauthorized") {
      console.error("Failed loading stats/users:", err);
      setSyncStatus("error", "Offline");
    }
    throw err;
  }
}

function updateThreadCounts() {
  const total = allUsers.length;
  const dms = allUsers.filter((u) => !u.isGroup).length;
  const groups = allUsers.filter((u) => u.isGroup).length;
  const sw = allUsers.filter((u) => u.spendwiseConnected).length;

  if (countAll) countAll.textContent = total;
  if (countDms) countDms.textContent = dms;
  if (countGroups) countGroups.textContent = groups;
  if (countSw) countSw.textContent = sw;

  if (railChatCount) {
    if (total > 0) {
      railChatCount.textContent = total > 99 ? "99+" : String(total);
      railChatCount.style.display = "flex";
    } else {
      railChatCount.style.display = "none";
    }
  }
}

function renderUsersList() {
  const query = (userSearchInput?.value || "").toLowerCase().trim();
  if (clearSearchBtn) {
    clearSearchBtn.style.display = query ? "flex" : "none";
  }

  const filtered = allUsers.filter((u) => {
    if (threadFilter === "dm" && u.isGroup) return false;
    if (threadFilter === "group" && !u.isGroup) return false;
    if (threadFilter === "spendwise" && !u.spendwiseConnected) return false;

    if (!query) return true;
    const name = (u.firstName || "").toLowerCase();
    const handle = (u.username || "").toLowerCase();
    const id = String(u.telegramId || "");
    const snippet = (u.lastMessageSnippet || "").toLowerCase();
    return name.includes(query) || handle.includes(query) || id.includes(query) || snippet.includes(query);
  });

  if (filtered.length === 0) {
    usersListEl.innerHTML = `
      <div style="padding: 28px 16px; text-align:center; color:var(--text-muted); font-size:13px;">
        No matching conversations
      </div>
    `;
    return;
  }

  usersListEl.innerHTML = filtered
    .map((u) => {
      const displayName = u.firstName || (u.username ? `@${u.username}` : `User #${u.telegramId}`);
      const isActive = activeTargetUser && activeTargetUser.telegramId === u.telegramId;
      const initials = getInitials(displayName, u.isGroup);
      const avatarBg = getAvatarColor(u.telegramId);
      const online = !u.isGroup && isRecentlyActive(u.lastActive);
      const snippetPrefix = u.lastRole === "assistant" ? `<span class="user-snippet-prefix">You: </span>` : "";

      return `
        <button type="button" class="user-item ${isActive ? "active" : ""}" data-id="${u.telegramId}" role="option" aria-selected="${isActive}">
          <div class="user-avatar-wrap">
            <div class="user-avatar-mini" style="background:${avatarBg};">${escapeHtml(initials)}</div>
            ${online ? '<span class="online-dot" title="Active recently"></span>' : ""}
          </div>
          <div class="user-info-col">
            <div class="user-top-line">
              <div class="user-name-wrap">
                ${u.isGroup ? '<i data-lucide="users" class="thread-role-icon" aria-hidden="true"></i>' : ""}
                ${u.spendwiseConnected ? '<i data-lucide="wallet" class="thread-role-icon" aria-hidden="true"></i>' : ""}
                <span class="user-name-text">${escapeHtml(displayName)}</span>
              </div>
              <span class="user-last-time">${formatRelativeTime(u.lastActive)}</span>
            </div>
            <div class="user-sub-line">
              <span class="user-snippet-text">${snippetPrefix}${escapeHtml(u.lastMessageSnippet || "No messages yet")}</span>
              <span class="msg-count-tag">${u.messageCount || 0}</span>
            </div>
          </div>
        </button>
      `;
    })
    .join("");

  usersListEl.querySelectorAll(".user-item").forEach((card) => {
    card.addEventListener("click", () => {
      const targetId = Number(card.dataset.id);
      const targetUser = allUsers.find((u) => u.telegramId === targetId);
      if (targetUser) {
        selectUserThread(targetUser);
      }
    });
  });

  refreshIcons();
}

// ---------------------------------------------------------------------------
// SELECT THREAD & CONVERSATION STREAM
// ---------------------------------------------------------------------------
function selectUserThread(user) {
  activeTargetUser = user;
  activeMessages = [];
  activeMessagesHasMore = false;
  unreadWhileScrolled = 0;
  clearReplyTarget();
  clearChatSearch();
  renderUsersList();

  const displayName = user.firstName || (user.username ? `@${user.username}` : `User #${user.telegramId}`);
  activeAvatar.textContent = getInitials(displayName, user.isGroup);
  activeAvatar.style.background = getAvatarColor(user.telegramId);
  activeUserName.textContent = displayName;

  if (user.username) {
    activeUserHandle.textContent = `@${user.username}`;
    activeUserHandle.style.display = "inline-flex";
  } else if (user.isGroup) {
    activeUserHandle.textContent = "Group";
    activeUserHandle.style.display = "inline-flex";
  } else {
    activeUserHandle.style.display = "none";
  }

  if (activeSpendwiseBadge) {
    activeSpendwiseBadge.style.display = user.spendwiseConnected ? "inline-flex" : "none";
  }

  const lastSeen = user.lastActive ? `Last active ${formatRelativeTime(user.lastActive)}` : "No recent activity";
  activeUserMeta.textContent = `ID ${user.telegramId} • ${lastSeen}`;

  if (window.innerWidth <= 860 && viewChats) {
    viewChats.classList.add("mobile-chat-open");
  }

  loadConversationMessages(true);
  if (isInspectorOpen) {
    loadUserDetailInspector(user.telegramId);
  }
  chatMessageInput?.focus();
}

function isNearBottom() {
  if (!messagesViewport) return true;
  return messagesViewport.scrollHeight - messagesViewport.scrollTop - messagesViewport.clientHeight < 110;
}

function scrollToBottom(smooth = false) {
  if (!messagesViewport) return;
  messagesViewport.scrollTo({
    top: messagesViewport.scrollHeight,
    behavior: smooth ? "smooth" : "auto",
  });
  unreadWhileScrolled = 0;
  updateScrollBottomFab();
}

function updateScrollBottomFab() {
  if (!scrollBottomBtn || !messagesViewport) return;
  const show = !isNearBottom() && activeMessages.length > 0;
  scrollBottomBtn.style.display = show ? "flex" : "none";
  if (newMsgsBadge) {
    if (unreadWhileScrolled > 0 && show) {
      newMsgsBadge.textContent = String(unreadWhileScrolled);
      newMsgsBadge.style.display = "flex";
    } else {
      newMsgsBadge.style.display = "none";
    }
  }
}

function renderMessageList(messages, preserveScroll = false) {
  if (!messagesStreamEl) return;
  const prevScrollHeight = messagesViewport.scrollHeight;
  const prevScrollTop = messagesViewport.scrollTop;

  if (loadOlderWrap) {
    loadOlderWrap.style.display = activeMessagesHasMore ? "flex" : "none";
  }

  if (!messages || messages.length === 0) {
    messagesStreamEl.innerHTML = `
      <div class="empty-canvas">
        <div class="empty-canvas-mark"><i data-lucide="message-square"></i></div>
        <h3>No messages yet</h3>
        <p>Write a message below to initiate a conversation with ${escapeHtml(activeTargetUser?.firstName || "this user")} as AtharvaOS.</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  messagesStreamEl.innerHTML = "";
  let lastDateKey = "";

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const nextMsg = messages[i + 1];

    const dateKey = new Date(msg.createdAt).toDateString();
    if (dateKey !== lastDateKey) {
      lastDateKey = dateKey;
      const divider = document.createElement("div");
      divider.className = "date-divider";
      divider.textContent = formatDateDivider(msg.createdAt);
      messagesStreamEl.appendChild(divider);
    }

    const sameNextRole = nextMsg && nextMsg.role === msg.role;
    const sameNextDay = nextMsg && new Date(nextMsg.createdAt).toDateString() === dateKey;
    const closeInTime =
      nextMsg && Math.abs(new Date(nextMsg.createdAt).getTime() - new Date(msg.createdAt).getTime()) < 5 * 60 * 1000;
    const isGroupEnd = !(sameNextRole && sameNextDay && closeInTime);

    const prevMsg = messages[i - 1];
    const isGroupStart =
      !prevMsg ||
      prevMsg.role !== msg.role ||
      new Date(prevMsg.createdAt).toDateString() !== dateKey ||
      Math.abs(new Date(msg.createdAt).getTime() - new Date(prevMsg.createdAt).getTime()) >= 5 * 60 * 1000;

    messagesStreamEl.appendChild(createMessageNode(msg, { isGroupEnd, isGroupStart }));
  }

  refreshIcons();

  if (preserveScroll) {
    const delta = messagesViewport.scrollHeight - prevScrollHeight;
    messagesViewport.scrollTop = prevScrollTop + delta;
  }
  if (chatSearchQuery) {
    applyChatSearchHighlights();
  }
}

function createMessageNode(msg, { isGroupEnd = true, isGroupStart = true } = {}) {
  const isUser = msg.role === "user";
  const rowEl = document.createElement("div");
  rowEl.className = `msg-row ${isUser ? "user-msg" : "bot-msg"} ${isGroupEnd ? "group-end" : ""}`;
  rowEl.dataset.id = msg._id || "";

  const timeStr = formatTime(msg.createdAt);
  const { attachment, html } = formatMessageContent(msg.content);

  const senderLabel =
    isGroupStart && isUser && activeTargetUser?.isGroup
      ? `<div class="msg-sender-inline">${escapeHtml(activeTargetUser.firstName || "Member")}</div>`
      : "";

  const spoilerBadge = msg.hasSpoiler
    ? `<div class="spoiler-pill"><i data-lucide="eye-off"></i><span>Spoiler</span></div>`
    : "";

  const attachmentChip = attachment
    ? `<div class="msg-attachment-chip"><i data-lucide="${attachment.icon}"></i><span>${escapeHtml(attachment.label)}</span></div>`
    : "";

  const editAndDeleteBtns = !isUser
    ? `
      <button type="button" class="msg-action-btn edit-btn" title="Edit message" aria-label="Edit message">
        <i data-lucide="pencil"></i>
      </button>
      <button type="button" class="msg-action-btn delete-btn" title="Delete message" aria-label="Delete message">
        <i data-lucide="trash-2"></i>
      </button>
    `
    : "";

  rowEl.innerHTML = `
    <div class="msg-content-wrapper">
      <div class="msg-card">
        ${senderLabel}
        ${spoilerBadge}
        ${attachmentChip}
        ${html ? `<div class="msg-text">${html}</div>` : ""}
        <div class="msg-meta-inline">
          <span class="msg-time-label">${timeStr}</span>
          ${!isUser ? '<i data-lucide="check-check" class="msg-ticks" aria-hidden="true"></i>' : ""}
        </div>
      </div>
      <div class="msg-actions-bar">
        <button type="button" class="msg-action-btn reply-btn" title="Reply" aria-label="Reply">
          <i data-lucide="corner-up-left"></i>
        </button>
        <button type="button" class="msg-action-btn copy-btn" title="Copy text" aria-label="Copy text">
          <i data-lucide="copy"></i>
        </button>
        ${editAndDeleteBtns}
      </div>
    </div>
  `;

  // Wire spoiler click-to-reveal
  rowEl.querySelectorAll(".tg-spoiler-inline").forEach((el) => {
    el.addEventListener("click", () => el.classList.toggle("revealed"));
  });

  // Wire code block copy buttons
  rowEl.querySelectorAll(".copy-code-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pre = btn.closest(".code-block-wrap")?.querySelector("pre code");
      if (pre) copyText(pre.textContent || "", "Code copied");
    });
  });

  // Wire message actions
  rowEl.querySelector(".reply-btn")?.addEventListener("click", () => setReplyTarget(msg));
  rowEl.querySelector(".copy-btn")?.addEventListener("click", () => copyText(msg.content || "", "Message copied"));

  if (!isUser) {
    rowEl.querySelector(".edit-btn")?.addEventListener("click", () => openInlineEdit(msg, rowEl));
    rowEl.querySelector(".delete-btn")?.addEventListener("click", () => openInlineDeleteConfirm(msg, rowEl));
  }

  return rowEl;
}

function openInlineEdit(msg, rowEl) {
  const cardEl = rowEl.querySelector(".msg-card");
  if (!cardEl) return;
  const oldContent = msg.content || "";

  cardEl.innerHTML = `
    <div class="inline-edit-box">
      <textarea class="inline-edit-textarea" rows="3">${escapeHtml(oldContent)}</textarea>
      <div class="inline-edit-actions">
        <button type="button" class="btn btn-secondary btn-sm cancel-edit-btn">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm save-edit-btn">Save</button>
      </div>
    </div>
  `;

  const textarea = cardEl.querySelector(".inline-edit-textarea");
  const cancelBtn = cardEl.querySelector(".cancel-edit-btn");
  const saveBtn = cardEl.querySelector(".save-edit-btn");

  textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);

  const restore = () => renderMessageList(activeMessages, true);

  cancelBtn.addEventListener("click", restore);
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Escape") restore();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) saveBtn.click();
  });

  saveBtn.addEventListener("click", async () => {
    const newText = textarea.value.trim();
    if (!newText) {
      return showToast("Message text cannot be empty.", "error");
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";

    try {
      const res = await authenticatedFetch(getApiUrl("/admin/edit-message"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerId: OWNER_CHAT_ID,
          messageId: msg._id,
          chatId: activeTargetUser ? activeTargetUser.telegramId : null,
          telegramMessageId: msg.telegramMessageId,
          newText,
        }),
      });
      const data = await res.json();
      if (data.ok || data.success) {
        msg.content = newText;
        renderMessageList(activeMessages, true);
        showToast(
          data.telegramEdited ? "Updated in chat and on Telegram" : "Updated in chat history",
          "success"
        );
      } else {
        saveBtn.disabled = false;
        saveBtn.textContent = "Save";
        showToast(`Edit failed: ${data.error || "Unknown error"}`, "error");
      }
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save";
      showToast("Network error while saving edit.", "error");
    }
  });
}

function openInlineDeleteConfirm(msg, rowEl) {
  const cardEl = rowEl.querySelector(".msg-card");
  if (!cardEl || cardEl.querySelector(".inline-delete-confirm")) return;

  const confirmBar = document.createElement("div");
  confirmBar.className = "inline-delete-confirm";
  confirmBar.innerHTML = `
    <span>Delete from chat &amp; Telegram?</span>
    <button type="button" class="btn btn-secondary btn-sm cancel-del-btn">Cancel</button>
    <button type="button" class="btn btn-danger btn-sm confirm-del-btn">Delete</button>
  `;
  cardEl.appendChild(confirmBar);

  confirmBar.querySelector(".cancel-del-btn").addEventListener("click", () => confirmBar.remove());
  confirmBar.querySelector(".confirm-del-btn").addEventListener("click", async () => {
    rowEl.classList.add("deleting");
    try {
      const res = await authenticatedFetch(getApiUrl("/admin/delete-message"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerId: OWNER_CHAT_ID,
          messageId: msg._id,
          chatId: activeTargetUser ? activeTargetUser.telegramId : null,
          telegramMessageId: msg.telegramMessageId,
        }),
      });
      const data = await res.json();
      if (data.ok || data.success) {
        activeMessages = activeMessages.filter((m) => m._id !== msg._id);
        setTimeout(() => renderMessageList(activeMessages, true), 180);
        showToast("Message deleted", "success");
      } else {
        rowEl.classList.remove("deleting");
        confirmBar.remove();
        showToast(`Delete failed: ${data.error || "Error"}`, "error");
      }
    } catch (err) {
      rowEl.classList.remove("deleting");
      confirmBar.remove();
      showToast("Network error deleting message.", "error");
    }
  });
}

async function loadConversationMessages(isInitialSelect = false) {
  if (!activeTargetUser) return;
  const currentChatId = activeTargetUser.telegramId;

  if (isInitialSelect && messagesStreamEl) {
    messagesStreamEl.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:10px; padding:12px 0;">
        <div class="skeleton-thread" style="width:55%;"></div>
        <div class="skeleton-thread" style="width:62%; align-self:flex-end;"></div>
        <div class="skeleton-thread" style="width:48%;"></div>
      </div>
    `;
  }

  try {
    const res = await authenticatedFetch(
      getApiUrl(`/admin/conversations?chatId=${OWNER_CHAT_ID}&targetChatId=${currentChatId}&limit=200`)
    );
    const data = await res.json();

    if (!activeTargetUser || activeTargetUser.telegramId !== currentChatId) return;

    if (data && Array.isArray(data.messages)) {
      const incoming = data.messages.sort((a, b) => {
        const timeA = new Date(a.createdAt).getTime();
        const timeB = new Date(b.createdAt).getTime();
        if (timeA !== timeB) return timeA - timeB;
        if (a.role === "user" && b.role === "assistant") return -1;
        if (a.role === "assistant" && b.role === "user") return 1;
        return String(a._id || "").localeCompare(String(b._id || ""));
      });

      activeMessagesHasMore = Boolean(data.hasMore);

      if (isInitialSelect) {
        activeMessages = incoming;
        renderMessageList(activeMessages, false);
        scrollToBottom(false);
        return;
      }

      const existingIds = new Set(activeMessages.map((m) => m._id));
      const added = incoming.filter((m) => !existingIds.has(m._id));
      const oldestIncomingTime =
        incoming.length > 0 ? new Date(incoming[0].createdAt).getTime() : Infinity;
      const olderLoaded = activeMessages.filter(
        (m) => new Date(m.createdAt).getTime() < oldestIncomingTime
      );
      const nextMessages = [...olderLoaded, ...incoming];

      const prevSig = activeMessages.map((m) => `${m._id}:${m.content}`).join("|");
      const nextSig = nextMessages.map((m) => `${m._id}:${m.content}`).join("|");

      if (prevSig !== nextSig) {
        const wasNearBottom = isNearBottom();
        activeMessages = nextMessages;

        renderMessageList(activeMessages, !wasNearBottom);
        if (wasNearBottom) {
          scrollToBottom(true);
        } else {
          unreadWhileScrolled += added.length;
          updateScrollBottomFab();
        }
      }
    }
  } catch (err) {
    if (err.message === "Unauthorized") return;
    console.error("Failed loading conversation:", err);
    if (isInitialSelect && activeTargetUser?.telegramId === currentChatId && messagesStreamEl) {
      messagesStreamEl.innerHTML = `
        <div class="empty-canvas">
          <div class="empty-canvas-mark"><i data-lucide="wifi-off"></i></div>
          <h3>Could not load conversation</h3>
          <p>Check your connection and click reload above.</p>
        </div>
      `;
      refreshIcons();
    }
  }
}

async function loadOlderMessages() {
  if (!activeTargetUser || activeMessages.length === 0) return;
  const oldest = activeMessages[0];
  if (!oldest?.createdAt) return;

  loadOlderBtn.disabled = true;
  try {
    const res = await authenticatedFetch(
      getApiUrl(
        `/admin/conversations?chatId=${OWNER_CHAT_ID}&targetChatId=${activeTargetUser.telegramId}&limit=150&before=${encodeURIComponent(
          oldest.createdAt
        )}`
      )
    );
    const data = await res.json();
    if (data && Array.isArray(data.messages)) {
      activeMessagesHasMore = Boolean(data.hasMore);
      const existingIds = new Set(activeMessages.map((m) => m._id));
      const older = data.messages.filter((m) => !existingIds.has(m._id));
      if (older.length > 0) {
        activeMessages = [...older, ...activeMessages];
        renderMessageList(activeMessages, true);
      } else if (loadOlderWrap) {
        loadOlderWrap.style.display = "none";
      }
    }
  } catch (err) {
    showToast("Failed to load earlier messages.", "error");
  } finally {
    loadOlderBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// IN-CHAT SEARCH
// ---------------------------------------------------------------------------
function clearChatSearch() {
  chatSearchQuery = "";
  chatSearchMatchedIndices = [];
  chatSearchCursor = -1;
  if (chatSearchInput) chatSearchInput.value = "";
  if (chatSearchMatches) chatSearchMatches.textContent = "0 matches";
  if (chatSearchBar) chatSearchBar.style.display = "none";
  messagesStreamEl?.querySelectorAll(".msg-row").forEach((r) => {
    r.classList.remove("search-match", "search-active-match");
  });
}

function applyChatSearchHighlights() {
  const rows = Array.from(messagesStreamEl?.querySelectorAll(".msg-row") || []);
  chatSearchMatchedIndices = [];

  rows.forEach((r, idx) => {
    r.classList.remove("search-match", "search-active-match");
    if (!chatSearchQuery) return;
    const text = (r.querySelector(".msg-text")?.textContent || "").toLowerCase();
    if (text.includes(chatSearchQuery)) {
      r.classList.add("search-match");
      chatSearchMatchedIndices.push(idx);
    }
  });

  if (chatSearchMatchedIndices.length > 0) {
    if (chatSearchCursor < 0 || chatSearchCursor >= chatSearchMatchedIndices.length) {
      chatSearchCursor = chatSearchMatchedIndices.length - 1;
    }
    focusChatSearchMatch(chatSearchCursor);
  } else {
    chatSearchCursor = -1;
    if (chatSearchMatches) chatSearchMatches.textContent = "0 matches";
  }
}

function focusChatSearchMatch(cursorIdx) {
  const rows = Array.from(messagesStreamEl?.querySelectorAll(".msg-row") || []);
  rows.forEach((r) => r.classList.remove("search-active-match"));

  if (chatSearchMatchedIndices.length === 0) return;
  const rowIndex = chatSearchMatchedIndices[cursorIdx];
  const targetRow = rows[rowIndex];
  if (targetRow) {
    targetRow.classList.add("search-active-match");
    targetRow.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  if (chatSearchMatches) {
    chatSearchMatches.textContent = `${cursorIdx + 1} / ${chatSearchMatchedIndices.length}`;
  }
}

// ---------------------------------------------------------------------------
// REPLY, MEDIA STAGING, VOICE MODE & MESSAGE SENDING
// ---------------------------------------------------------------------------
function setReplyTarget(msg) {
  replyingToMessage = msg;
  const isUser = msg.role === "user";
  replyAuthorLabel.textContent = isUser
    ? activeTargetUser?.firstName || "User"
    : "AtharvaOS";
  replySnippetLabel.textContent = String(msg.content || "").replace(/\s+/g, " ").slice(0, 120);
  if (replyPreviewBar) replyPreviewBar.style.display = "flex";
  chatMessageInput?.focus();
}

function clearReplyTarget() {
  replyingToMessage = null;
  if (replyPreviewBar) replyPreviewBar.style.display = "none";
}

function stageMediaFile(file) {
  if (!file) return;

  if (file.size > MAX_MEDIA_BYTES) {
    return showToast("Attachment exceeds 22 MB limit.", "error");
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    stagedMediaBase64 = e.target.result;
    stagedMediaFileName = file.name || `pasted-${Date.now()}.png`;
    stagedMediaType = file.type || "application/octet-stream";
    isSpoilerActive = false;

    const isImg = stagedMediaType.startsWith("image/");
    const isVid = stagedMediaType.startsWith("video/");

    if (mediaFileName) mediaFileName.textContent = stagedMediaFileName;
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    if (mediaReadyTag) {
      mediaReadyTag.textContent = `${isVid ? "Video" : isImg ? "Photo" : "Document"} • ${sizeMb} MB`;
      mediaReadyTag.classList.remove("spoiler-active");
    }

    if (mediaPreviewImg) {
      mediaPreviewImg.style.display = isImg ? "block" : "none";
      if (isImg) mediaPreviewImg.src = stagedMediaBase64;
    }
    if (mediaPreviewVid) {
      mediaPreviewVid.style.display = isVid ? "block" : "none";
      if (isVid) mediaPreviewVid.src = stagedMediaBase64;
    }
    if (mediaPreviewDoc) {
      mediaPreviewDoc.style.display = !isImg && !isVid ? "flex" : "none";
    }

    previewMediaWrapper?.classList.remove("has-spoiler");
    if (spoilerBadgeOverlay) spoilerBadgeOverlay.style.display = "none";
    if (spoilerBtnText) spoilerBtnText.textContent = "Spoiler";
    toggleSpoilerBtn?.classList.remove("active");
    toggleSpoilerBtn?.setAttribute("aria-pressed", "false");
    if (toggleSpoilerBtn) {
      toggleSpoilerBtn.style.display = isImg || isVid ? "inline-flex" : "none";
    }

    if (mediaStagingBar) mediaStagingBar.style.display = "block";
    showToast(`Staged ${stagedMediaFileName}`, "success");
    refreshIcons();
  };

  reader.readAsDataURL(file);
}

function clearStagedMedia() {
  stagedMediaBase64 = null;
  stagedMediaFileName = "";
  stagedMediaType = "";
  isSpoilerActive = false;

  if (mediaFileInput) mediaFileInput.value = "";
  if (mediaPreviewImg) {
    mediaPreviewImg.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    mediaPreviewImg.style.display = "none";
  }
  if (mediaPreviewVid) {
    mediaPreviewVid.src = "";
    mediaPreviewVid.style.display = "none";
  }
  if (mediaPreviewDoc) mediaPreviewDoc.style.display = "none";
  previewMediaWrapper?.classList.remove("has-spoiler");
  if (spoilerBadgeOverlay) spoilerBadgeOverlay.style.display = "none";
  if (mediaStagingBar) mediaStagingBar.style.display = "none";
}

function toggleVoiceMode(forceState) {
  isVoiceModeActive = forceState !== undefined ? forceState : !isVoiceModeActive;
  if (voiceModeBtn) {
    voiceModeBtn.classList.toggle("active", isVoiceModeActive);
    voiceModeBtn.setAttribute("aria-pressed", String(isVoiceModeActive));
  }
  if (voiceModeBanner) {
    voiceModeBanner.style.display = isVoiceModeActive ? "flex" : "none";
  }
  if (chatMessageInput) {
    chatMessageInput.placeholder = isVoiceModeActive
      ? "Type text to synthesize & send as a Telegram Voice Note..."
      : "Write a message as AtharvaOS...";
  }
}

function sendWithXhrProgress(url, payload) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.setRequestHeader("Content-Type", "application/json");
    const secret = getStoredSecret();
    if (secret) xhr.setRequestHeader("x-admin-secret", secret);

    if (uploadProgressWrapper) uploadProgressWrapper.style.display = "flex";
    if (uploadStatusText) uploadStatusText.textContent = "Uploading media to Telegram...";
    if (uploadPercentText) uploadPercentText.textContent = "0%";
    if (progressBarFill) progressBarFill.style.width = "0%";

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.min(96, Math.round((e.loaded / e.total) * 100));
        if (uploadPercentText) uploadPercentText.textContent = `${pct}%`;
        if (progressBarFill) progressBarFill.style.width = `${pct}%`;
      }
    };

    xhr.onload = () => {
      if (uploadPercentText) uploadPercentText.textContent = "100%";
      if (progressBarFill) progressBarFill.style.width = "100%";
      setTimeout(() => {
        if (uploadProgressWrapper) uploadProgressWrapper.style.display = "none";
      }, 350);

      if (xhr.status === 401 || xhr.status === 403) {
        setStoredSecret("");
        showAuthOverlay("Session locked or invalid Admin Secret.");
        return reject(new Error("Unauthorized"));
      }
      try {
        resolve(JSON.parse(xhr.responseText || "{}"));
      } catch (e) {
        reject(new Error("Invalid server response"));
      }
    };

    xhr.onerror = () => {
      if (uploadProgressWrapper) uploadProgressWrapper.style.display = "none";
      reject(new Error("Network upload error"));
    };

    xhr.send(JSON.stringify(payload));
  });
}

async function sendMessage() {
  if (isSending) return;
  if (!activeTargetUser) {
    return showToast("Select a conversation first.", "error");
  }

  const text = chatMessageInput.value.trim();

  if (isVoiceModeActive && !stagedMediaBase64) {
    if (!text) return showToast("Type the script you want spoken as a voice note.", "error");
    isSending = true;
    sendBtn.disabled = true;
    sendBtn.innerHTML = `<i data-lucide="loader-2" class="spin-anim"></i>`;
    refreshIcons();

    try {
      const res = await authenticatedFetch(getApiUrl("/admin/send-voice"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerId: OWNER_CHAT_ID,
          targetChatId: activeTargetUser.telegramId,
          text,
          replyToMessageId: replyingToMessage?.telegramMessageId || null,
        }),
      });
      const data = await res.json();
      if (data.ok || data.success) {
        chatMessageInput.value = "";
        chatMessageInput.style.height = "auto";
        clearReplyTarget();
        toggleVoiceMode(false);
        showToast("Voice note delivered to Telegram", "success");
        await loadConversationMessages(false);
        await fetchStatsAndUsers();
      } else {
        showToast(data.error || "Voice note delivery failed", "error");
      }
    } catch (err) {
      if (err.message !== "Unauthorized") showToast("Failed to send voice note.", "error");
    } finally {
      isSending = false;
      sendBtn.disabled = false;
      sendBtn.innerHTML = `<i data-lucide="send"></i>`;
      refreshIcons();
    }
    return;
  }

  if (!text && !stagedMediaBase64) {
    return showToast("Enter a message or attach media.", "error");
  }

  isSending = true;
  sendBtn.disabled = true;
  sendBtn.innerHTML = `<i data-lucide="loader-2" class="spin-anim"></i>`;
  refreshIcons();

  const payload = {
    ownerId: OWNER_CHAT_ID,
    targetChatId: activeTargetUser.telegramId,
    text,
    caption: text,
    mediaBase64: stagedMediaBase64,
    mediaType: stagedMediaType,
    fileName: stagedMediaFileName,
    hasSpoiler: isSpoilerActive,
    replyToMessageId: replyingToMessage?.telegramMessageId || null,
  };

  try {
    let data;
    if (stagedMediaBase64) {
      data = await sendWithXhrProgress(getApiUrl("/admin/send-message"), payload);
    } else {
      const res = await authenticatedFetch(getApiUrl("/admin/send-message"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      data = await res.json();
    }

    if (data.ok || data.success) {
      chatMessageInput.value = "";
      chatMessageInput.style.height = "auto";
      clearStagedMedia();
      clearReplyTarget();
      showToast("Delivered to Telegram", "success");
      await loadConversationMessages(false);
      await fetchStatsAndUsers();
    } else {
      showToast(`Delivery failed: ${data.error || "Telegram API error"}`, "error");
    }
  } catch (err) {
    if (err.message !== "Unauthorized") {
      console.error("Send error:", err);
      showToast("Network error delivering message.", "error");
    }
  } finally {
    isSending = false;
    sendBtn.disabled = false;
    sendBtn.innerHTML = `<i data-lucide="send"></i>`;
    refreshIcons();
  }
}

// ---------------------------------------------------------------------------
// USER DETAIL INSPECTOR DRAWER
// ---------------------------------------------------------------------------
async function loadUserDetailInspector(targetChatId) {
  if (!inspectorBody) return;
  inspectorBody.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:12px;">
      <div class="skeleton-thread"></div>
      <div class="skeleton-block"></div>
      <div class="skeleton-block"></div>
    </div>
  `;

  try {
    const res = await authenticatedFetch(
      getApiUrl(`/admin/user-detail?chatId=${OWNER_CHAT_ID}&targetChatId=${targetChatId}`)
    );
    const data = await res.json();
    if (!activeTargetUser || activeTargetUser.telegramId !== Number(targetChatId)) return;

    if (data && data.ok) {
      activeUserDetail = data;
      renderUserInspector(data);
    }
  } catch (err) {
    if (err.message !== "Unauthorized") {
      inspectorBody.innerHTML = `<p style="color:var(--status-danger); font-size:13px;">Could not load profile details.</p>`;
    }
  }
}

function renderUserInspector(detail) {
  if (!inspectorBody || !detail?.user) return;
  const u = detail.user;
  const counts = detail.counts || {};
  const prefs = u.preferences || {};

  // Update header avatar if live Telegram photo arrived
  if (u.photoUrl && activeAvatar && activeTargetUser?.telegramId === u.telegramId) {
    activeAvatar.innerHTML = `<img src="${escapeHtml(u.photoUrl)}" alt="${escapeHtml(u.firstName)}">`;
  }

  const avatarHtml = u.photoUrl
    ? `<img src="${escapeHtml(u.photoUrl)}" alt="${escapeHtml(u.firstName)}">`
    : escapeHtml(getInitials(u.firstName, u.isGroup));

  const joined = u.createdAt
    ? new Date(u.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "—";

  inspectorBody.innerHTML = `
    <div class="profile-summary-block">
      <div class="inspector-avatar-lg" style="background:${getAvatarColor(u.telegramId)};">${avatarHtml}</div>
      <div>
        <div class="profile-name">${escapeHtml(u.firstName)} ${escapeHtml(u.lastName || "")}</div>
        <div class="profile-handle">${u.username ? `@${escapeHtml(u.username)}` : u.isGroup ? "Telegram Group" : "Private DM"}</div>
      </div>
    </div>

    <div class="profile-meta-list">
      <div class="meta-kv-row">
        <span class="meta-k">Telegram ID</span>
        <button type="button" class="copy-id-pill" id="inspectorCopyIdBtn">
          <span>${u.telegramId}</span>
          <i data-lucide="copy"></i>
        </button>
      </div>
      <div class="meta-kv-row">
        <span class="meta-k">Timezone</span>
        <span class="meta-v">${escapeHtml(u.timezone || "Asia/Kolkata")}</span>
      </div>
      <div class="meta-kv-row">
        <span class="meta-k">Joined</span>
        <span class="meta-v">${joined}</span>
      </div>
      <div class="meta-kv-row">
        <span class="meta-k">Messages (User / Bot)</span>
        <span class="meta-v">${counts.userMessages || 0} / ${counts.botMessages || 0}</span>
      </div>
      <div class="meta-kv-row">
        <span class="meta-k">Voice Notes Today</span>
        <span class="meta-v">${u.voiceUsage?.countToday || 0}</span>
      </div>
    </div>

    <div class="inspector-section">
      <div style="display:flex; align-items:center; justify-content:space-between;">
        <span class="inspector-section-title">SpendWise MCP</span>
        <span class="status-badge ${u.spendwiseConnected ? "connected" : "disconnected"}">
          ${u.spendwiseConnected ? "Connected" : "Not linked"}
        </span>
      </div>
      ${
        u.spendwiseConnected
          ? `
        <div class="meta-kv-row">
          <span class="meta-k">Key</span>
          <code style="font-family:var(--font-mono); font-size:11.5px;">${escapeHtml(u.spendwiseKeyMasked)}</code>
        </div>
        <div class="toggle-row">
          <span>Show Wallet Balances</span>
          <button type="button" class="tg-switch" role="switch" aria-checked="${prefs.spendwiseShowBalances !== false}" data-pref-key="spendwiseShowBalances"></button>
        </div>
        <div class="toggle-row">
          <span>Show Monthly Spend</span>
          <button type="button" class="tg-switch" role="switch" aria-checked="${Boolean(prefs.spendwiseShowMonthlySpend)}" data-pref-key="spendwiseShowMonthlySpend"></button>
        </div>
      `
          : ""
      }
    </div>

    <div class="inspector-section">
      <span class="inspector-section-title">${u.isGroup ? "Group Controls" : "Automations & Persona"}</span>
      ${
        u.isGroup
          ? `
        <div class="toggle-row">
          <span>Bot Active in Group</span>
          <button type="button" class="tg-switch" role="switch" aria-checked="${u.groupEnabled !== false}" id="groupEnabledSwitch"></button>
        </div>
      `
          : `
        <div class="toggle-row">
          <span>Morning 8 AM Briefing</span>
          <button type="button" class="tg-switch" role="switch" aria-checked="${prefs.morningSummaryEnabled !== false}" data-pref-key="morningSummaryEnabled"></button>
        </div>
        <div class="toggle-row">
          <span>Nightly 10 PM Check-In</span>
          <button type="button" class="tg-switch" role="switch" aria-checked="${prefs.nightlyReflectionEnabled !== false}" data-pref-key="nightlyReflectionEnabled"></button>
        </div>
        <div class="toggle-row">
          <span>Master Daily Reminders</span>
          <button type="button" class="tg-switch" role="switch" aria-checked="${prefs.dailyRemindersEnabled !== false}" data-pref-key="dailyRemindersEnabled"></button>
        </div>
        <div class="form-field" style="margin-top:4px;">
          <label for="inspectorPersonaSelect" class="field-label">Persona Style</label>
          <select id="inspectorPersonaSelect" class="field-control">
            <option value="desi-hype" ${prefs.personaStyle === "desi-hype" ? "selected" : ""}>Desi Hype</option>
            <option value="chill" ${prefs.personaStyle === "chill" ? "selected" : ""}>Chill</option>
            <option value="professional" ${prefs.personaStyle === "professional" ? "selected" : ""}>Professional</option>
          </select>
        </div>
      `
      }
    </div>

    <div class="inspector-section">
      <span class="inspector-section-title">Workspace Explorer</span>
      <div class="workspace-tabs">
        <button type="button" class="ws-tab-btn ${inspectorWorkspaceTab === "tasks" ? "active" : ""}" data-ws-tab="tasks">Tasks (${counts.tasks || 0})</button>
        <button type="button" class="ws-tab-btn ${inspectorWorkspaceTab === "reminders" ? "active" : ""}" data-ws-tab="reminders">Remind (${counts.reminders || 0})</button>
        <button type="button" class="ws-tab-btn ${inspectorWorkspaceTab === "bookmarks" ? "active" : ""}" data-ws-tab="bookmarks">Links (${counts.bookmarks || 0})</button>
      </div>
      <div class="inspector-items-list" id="inspectorItemsList"></div>
    </div>
  `;

  document.getElementById("inspectorCopyIdBtn")?.addEventListener("click", () => {
    copyText(String(u.telegramId), `Copied ID ${u.telegramId}`);
  });

  inspectorBody.querySelectorAll("[data-pref-key]").forEach((sw) => {
    sw.addEventListener("click", async () => {
      const key = sw.dataset.prefKey;
      const nextVal = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(nextVal));
      await saveUserPreferenceUpdate(u.telegramId, { preferences: { [key]: nextVal } });
    });
  });

  document.getElementById("groupEnabledSwitch")?.addEventListener("click", async (e) => {
    const sw = e.currentTarget;
    const nextVal = sw.getAttribute("aria-checked") !== "true";
    sw.setAttribute("aria-checked", String(nextVal));
    await saveUserPreferenceUpdate(u.telegramId, { groupEnabled: nextVal });
  });

  document.getElementById("inspectorPersonaSelect")?.addEventListener("change", async (e) => {
    await saveUserPreferenceUpdate(u.telegramId, {
      preferences: { personaStyle: e.target.value },
    });
  });

  inspectorBody.querySelectorAll("[data-ws-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      inspectorWorkspaceTab = btn.dataset.wsTab;
      inspectorBody.querySelectorAll("[data-ws-tab]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderInspectorWorkspaceList();
    });
  });

  renderInspectorWorkspaceList();
  refreshIcons();
}

function renderInspectorWorkspaceList() {
  const listEl = document.getElementById("inspectorItemsList");
  if (!listEl || !activeUserDetail?.workspace) return;

  const items = activeUserDetail.workspace[inspectorWorkspaceTab] || [];
  if (items.length === 0) {
    listEl.innerHTML = `<div style="font-size:12px; color:var(--text-muted); padding:8px 0;">No items in this category yet.</div>`;
    return;
  }

  listEl.innerHTML = items
    .slice(0, 25)
    .map((item) => {
      const dateLabel = item.date
        ? new Date(item.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })
        : "";
      const linkHtml = item.url
        ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" class="ws-link">Open link</a>`
        : "";

      return `
        <div class="ws-item ${item.completed ? "done" : ""}">
          <div class="ws-item-title">${escapeHtml(item.content)}</div>
          <div class="ws-item-meta">
            <span>${escapeHtml((item.type || "task").toUpperCase())}${item.priority ? ` • ${escapeHtml(item.priority)}` : ""}</span>
            <span>${linkHtml || dateLabel}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

async function saveUserPreferenceUpdate(targetChatId, patch) {
  try {
    const res = await authenticatedFetch(getApiUrl("/admin/user-preferences"), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ownerId: OWNER_CHAT_ID,
        targetChatId,
        ...patch,
      }),
    });
    const data = await res.json();
    if (data.ok) {
      showToast("User settings updated", "success");
    } else {
      showToast(data.error || "Could not update settings", "error");
    }
  } catch (err) {
    if (err.message !== "Unauthorized") {
      showToast("Failed saving user settings.", "error");
    }
  }
}

// ---------------------------------------------------------------------------
// SYSTEM & AI TELEMETRY VIEW
// ---------------------------------------------------------------------------
function renderTelemetryView() {
  if (!telemetryContent) return;
  if (!statsData) {
    telemetryContent.innerHTML = `<div class="skeleton-block"></div>`;
    return;
  }

  const s = statsData.system || {};
  const totalTok = Number(s.totalTokens || 0);
  const inTok = Number(s.totalInputTokens || 0);
  const outTok = Number(s.totalOutputTokens || 0);
  const inPct = totalTok > 0 ? Math.round((inTok / totalTok) * 100) : 50;
  const outPct = totalTok > 0 ? 100 - inPct : 50;

  const modelRows = (s.modelBreakdown || []).length
    ? s.modelBreakdown
        .map(
          (m) => `
        <div class="model-row">
          <span class="model-name">${escapeHtml(m.model)}</span>
          <strong style="font-variant-numeric:tabular-nums;">${m.calls.toLocaleString()} calls</strong>
        </div>
      `
        )
        .join("")
    : `<div class="model-row"><span class="model-name">${escapeHtml(s.llmModel || "meta/muse-ember-1.0")}</span><span>Active</span></div>`;

  const topUsersRows = allUsers
    .slice(0, 8)
    .map(
      (u) => `
      <tr class="clickable-row" data-jump-id="${u.telegramId}">
        <td>
          <strong>${escapeHtml(u.firstName)}</strong>
          ${u.username ? `<span style="color:var(--text-muted); font-size:12px;"> @${escapeHtml(u.username)}</span>` : ""}
        </td>
        <td>${u.isGroup ? "Group" : "DM"}</td>
        <td>${u.spendwiseConnected ? "Connected" : "—"}</td>
        <td class="num-col">${(u.messageCount || 0).toLocaleString()}</td>
        <td class="num-col">${u.pendingTasks || 0}</td>
        <td class="num-col">${formatRelativeTime(u.lastActive)}</td>
      </tr>
    `
    )
    .join("");

  telemetryContent.innerHTML = `
    <div class="metrics-strip">
      <div class="metric-cell">
        <span class="metric-label">Total Users</span>
        <span class="metric-val">${(statsData.totalUsers || 0).toLocaleString()}</span>
        <span class="metric-sub">${statsData.groupChatsCount || 0} groups</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">Active (24h)</span>
        <span class="metric-val">${(statsData.activeUsers24h || 0).toLocaleString()}</span>
        <span class="metric-sub">${statsData.activeUsers7d || 0} in last 7d</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">Messages (24h)</span>
        <span class="metric-val">${(statsData.messages24h || 0).toLocaleString()}</span>
        <span class="metric-sub">${(statsData.totalMessages || 0).toLocaleString()} lifetime</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">Task Completion</span>
        <span class="metric-val">${statsData.completionRate || 0}%</span>
        <span class="metric-sub">${statsData.completedTasks || 0} / ${statsData.totalTasks || 0}</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">Active Reminders</span>
        <span class="metric-val">${(statsData.activeReminders || 0).toLocaleString()}</span>
        <span class="metric-sub">${statsData.totalBookmarks || 0} bookmarks</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">SpendWise Links</span>
        <span class="metric-val">${(statsData.spendwiseConnectedUsers || 0).toLocaleString()}</span>
        <span class="metric-sub">${s.voiceNotesGenerated || 0} voice notes</span>
      </div>
    </div>

    <div class="telemetry-two-col">
      <div class="surface-panel">
        <h2 class="panel-heading">AI Token &amp; Model Usage</h2>
        <div class="meta-kv-row">
          <span class="meta-k">Total Tokens Consumed</span>
          <strong style="font-size:1.15rem; font-variant-numeric:tabular-nums;">${totalTok.toLocaleString()}</strong>
        </div>
        <div class="token-bar-track" aria-label="Prompt vs Output token ratio">
          <div class="token-bar-in" style="width:${inPct}%;"></div>
          <div class="token-bar-out" style="width:${outPct}%;"></div>
        </div>
        <div class="token-legend">
          <span><span class="legend-dot" style="background:var(--accent);"></span>Input: ${inTok.toLocaleString()} (${inPct}%)</span>
          <span><span class="legend-dot" style="background:var(--status-success);"></span>Output: ${outTok.toLocaleString()} (${outPct}%)</span>
          <span>Requests: ${(s.totalAiRequests || 0).toLocaleString()}</span>
        </div>
        <div style="margin-top:4px;">${modelRows}</div>
      </div>

      <div class="surface-panel">
        <h2 class="panel-heading">Runtime Stack</h2>
        <div class="profile-meta-list">
          <div class="meta-kv-row"><span class="meta-k">Compute</span><span class="meta-v">${escapeHtml(s.runtime || "gcp-cloud-run")}</span></div>
          <div class="meta-kv-row"><span class="meta-k">Region</span><span class="meta-v">${escapeHtml(s.region || "asia-south1")}</span></div>
          <div class="meta-kv-row"><span class="meta-k">Primary LLM</span><span class="meta-v" style="font-family:var(--font-mono); font-size:12px;">${escapeHtml(s.llmModel || "meta/muse-ember-1.0")}</span></div>
          <div class="meta-kv-row"><span class="meta-k">Embeddings</span><span class="meta-v" style="font-family:var(--font-mono); font-size:12px;">${escapeHtml(s.embeddingModel || "gemini-embedding-001")}</span></div>
          <div class="meta-kv-row"><span class="meta-k">TTS Voice</span><span class="meta-v">${escapeHtml(s.ttsVoice || "en-IN-Wavenet-B")}</span></div>
        </div>
      </div>
    </div>

    <div class="surface-panel">
      <h2 class="panel-heading">Most Active Conversations</h2>
      <div style="overflow-x:auto;">
        <table class="telemetry-table">
          <thead>
            <tr>
              <th>User / Thread</th>
              <th>Type</th>
              <th>SpendWise</th>
              <th class="num-col">Messages</th>
              <th class="num-col">Pending</th>
              <th class="num-col">Last Active</th>
            </tr>
          </thead>
          <tbody>${topUsersRows}</tbody>
        </table>
      </div>
    </div>
  `;

  telemetryContent.querySelectorAll("[data-jump-id]").forEach((row) => {
    row.addEventListener("click", () => {
      const targetId = Number(row.dataset.jumpId);
      const user = allUsers.find((u) => u.telegramId === targetId);
      if (user) {
        switchView("chats");
        selectUserThread(user);
      }
    });
  });
}

async function runLiveAiPing() {
  if (!pingAiBtn || !pingResultBanner) return;
  pingAiBtn.disabled = true;
  pingAiBtn.innerHTML = `<i data-lucide="loader-2" class="spin-anim"></i><span>Pinging...</span>`;
  refreshIcons();

  try {
    const res = await authenticatedFetch(getApiUrl(`/admin/health?chatId=${OWNER_CHAT_ID}&pingAi=true`));
    const data = await res.json();
    pingResultBanner.style.display = "flex";

    if (data.ping?.ok) {
      pingResultBanner.className = "ping-banner ok";
      pingResultBanner.innerHTML = `
        <div>
          <strong>${escapeHtml(data.ping.provider.toUpperCase())} (${escapeHtml(data.ping.model)})</strong> —
          "${escapeHtml(data.ping.reply)}"
        </div>
        <span style="font-family:var(--font-mono); font-weight:700; color:var(--status-success);">${data.ping.latencyMs} ms</span>
      `;
    } else {
      pingResultBanner.className = "ping-banner fail";
      pingResultBanner.innerHTML = `
        <div><strong>Health Check Warning:</strong> ${escapeHtml(data.ping?.error || "Database or AI check failed")}</div>
        <span>DB: ${data.dbConnected ? "Connected" : "Disconnected"}</span>
      `;
    }
  } catch (err) {
    if (err.message !== "Unauthorized") {
      showToast("Health check failed.", "error");
    }
  } finally {
    pingAiBtn.disabled = false;
    pingAiBtn.innerHTML = `<i data-lucide="activity"></i><span>Ping AI Engine</span>`;
    refreshIcons();
  }
}

// ---------------------------------------------------------------------------
// BROADCAST STUDIO
// ---------------------------------------------------------------------------
function renderCustomRecipientsList() {
  if (!customRecipientsList) return;
  const dmUsers = allUsers.filter((u) => !u.isGroup);
  customRecipientsList.innerHTML = dmUsers
    .map(
      (u) => `
      <label class="recipient-check-item">
        <input type="checkbox" value="${u.telegramId}" ${customBroadcastIds.has(u.telegramId) ? "checked" : ""}>
        <span>${escapeHtml(u.firstName)} ${u.username ? `(@${escapeHtml(u.username)})` : ""}</span>
      </label>
    `
    )
    .join("");

  customRecipientsList.querySelectorAll("input[type='checkbox']").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = Number(cb.value);
      if (cb.checked) customBroadcastIds.add(id);
      else customBroadcastIds.delete(id);
    });
  });
}

function updateBroadcastPreview() {
  if (!broadcastPreviewBubble) return;
  const raw = broadcastInput?.value.trim() || "";
  if (!raw) {
    broadcastPreviewBubble.innerHTML = `
      <div class="msg-text muted-placeholder">Start typing on the left to preview your Telegram broadcast...</div>
      <div class="msg-meta-inline"><span class="msg-time-label">Now</span><i data-lucide="check-check" class="msg-ticks"></i></div>
    `;
    refreshIcons();
    return;
  }

  const { html } = formatMessageContent(raw);
  broadcastPreviewBubble.innerHTML = `
    <div class="msg-text">${html}</div>
    <div class="msg-meta-inline"><span class="msg-time-label">${formatTime(new Date())}</span><i data-lucide="check-check" class="msg-ticks"></i></div>
  `;
  refreshIcons();
}

async function executeBroadcast({ dryRun }) {
  const segment = broadcastSegmentSelect?.value || "all_dms";
  const text = broadcastInput?.value.trim() || "";

  if (!dryRun && !text) {
    return showToast("Write a broadcast message before sending.", "error");
  }
  if (segment === "custom" && customBroadcastIds.size === 0) {
    return showToast("Select at least one recipient.", "error");
  }

  const targetIds = Array.from(customBroadcastIds);

  try {
    const res = await authenticatedFetch(getApiUrl("/admin/broadcast"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ownerId: OWNER_CHAT_ID,
        segment,
        targetIds,
        text,
        dryRun,
      }),
    });
    const data = await res.json();

    if (broadcastResultsPanel && broadcastResultsBody) {
      broadcastResultsPanel.style.display = "block";
      if (dryRun) {
        const names = (data.recipients || [])
          .slice(0, 20)
          .map((r) => `${escapeHtml(r.firstName)}${r.username ? ` (@${escapeHtml(r.username)})` : ""}`)
          .join(", ");
        broadcastResultsBody.innerHTML = `
          <p style="font-size:13px; margin-bottom:8px;"><strong>${data.recipientCount || 0}</strong> recipient(s) matched segment <code>${escapeHtml(segment)}</code>.</p>
          <p style="font-size:12px; color:var(--text-secondary);">${names || "No matching recipients."}</p>
        `;
      } else {
        broadcastResultsBody.innerHTML = `
          <p style="font-size:13px; color:var(--status-success); font-weight:600;">
            Delivered to ${data.sentCount || 0} of ${data.totalTargeted || 0} recipients.
          </p>
          ${
            data.failedCount
              ? `<p style="font-size:12px; color:var(--status-danger); margin-top:6px;">${data.failedCount} failed deliveries (e.g. user blocked bot).</p>`
              : ""
          }
        `;
        showToast(`Broadcast delivered to ${data.sentCount || 0} users`, "success");
        await fetchStatsAndUsers();
      }
    }
  } catch (err) {
    if (err.message !== "Unauthorized") {
      showToast("Broadcast request failed.", "error");
    }
  }
}

// ---------------------------------------------------------------------------
// COMMAND PALETTE (CTRL+K)
// ---------------------------------------------------------------------------
function openCmdPalette() {
  if (!cmdPaletteOverlay || !cmdPaletteInput) return;
  cmdPaletteOverlay.style.display = "flex";
  cmdPaletteInput.value = "";
  cmdSelectedIndex = 0;
  renderCmdPaletteResults();
  setTimeout(() => cmdPaletteInput.focus(), 20);
}

function closeCmdPalette() {
  if (cmdPaletteOverlay) cmdPaletteOverlay.style.display = "none";
}

function renderCmdPaletteResults() {
  if (!cmdPaletteResults) return;
  const q = (cmdPaletteInput?.value || "").toLowerCase().trim();

  const staticCommands = [
    { id: "view:chats", icon: "message-circle", title: "Go to Chats", sub: "Workspace", run: () => switchView("chats") },
    { id: "view:telemetry", icon: "bar-chart-3", title: "Go to System & AI Telemetry", sub: "Workspace", run: () => switchView("telemetry") },
    { id: "view:broadcast", icon: "megaphone", title: "Go to Broadcast Studio", sub: "Workspace", run: () => switchView("broadcast") },
    {
      id: "action:theme",
      icon: "sun-moon",
      title: "Toggle Telegram Night / Day Theme",
      sub: "Appearance",
      run: () => applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"),
    },
    {
      id: "action:ping",
      icon: "activity",
      title: "Run Live AI Health Ping",
      sub: "Diagnostics",
      run: () => {
        switchView("telemetry");
        runLiveAiPing();
      },
    },
    {
      id: "action:sync",
      icon: "radio",
      title: isAutoPollActive ? "Pause Auto-Sync Polling" : "Resume Auto-Sync Polling",
      sub: "Connection",
      run: () => toggleAutoPoll(),
    },
    {
      id: "action:lock",
      icon: "lock",
      title: "Lock Admin Console",
      sub: "Security",
      run: () => {
        setStoredSecret("");
        showAuthOverlay();
      },
    },
  ];

  const userActions = allUsers.map((u) => ({
    id: `user:${u.telegramId}`,
    icon: u.isGroup ? "users" : "user",
    title: u.firstName || `User #${u.telegramId}`,
    sub: u.username ? `@${u.username} • ${u.messageCount} msgs` : `ID ${u.telegramId}`,
    run: () => {
      switchView("chats");
      selectUserThread(u);
    },
  }));

  const combined = [...userActions, ...staticCommands];
  cmdFilteredActions = q
    ? combined.filter((item) => item.title.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q))
    : combined.slice(0, 12);

  if (cmdSelectedIndex >= cmdFilteredActions.length) cmdSelectedIndex = 0;

  if (cmdFilteredActions.length === 0) {
    cmdPaletteResults.innerHTML = `<div style="padding:18px; text-align:center; color:var(--text-muted); font-size:13px;">No matching users or commands</div>`;
    return;
  }

  cmdPaletteResults.innerHTML = cmdFilteredActions
    .map(
      (item, idx) => `
      <button type="button" class="cmd-item ${idx === cmdSelectedIndex ? "selected" : ""}" data-cmd-idx="${idx}" role="option">
        <span class="cmd-item-left">
          <i data-lucide="${item.icon}"></i>
          <span>${escapeHtml(item.title)}</span>
        </span>
        <span class="cmd-item-sub">${escapeHtml(item.sub)}</span>
      </button>
    `
    )
    .join("");

  cmdPaletteResults.querySelectorAll(".cmd-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = cmdFilteredActions[Number(btn.dataset.cmdIdx)];
      if (item) {
        closeCmdPalette();
        item.run();
      }
    });
  });

  refreshIcons();
}

// ---------------------------------------------------------------------------
// SMART VISIBILITY-AWARE POLLING LOOP
// ---------------------------------------------------------------------------
function stopPolling() {
  if (pollTimeoutId) {
    clearTimeout(pollTimeoutId);
    pollTimeoutId = null;
  }
}

function scheduleNextPoll(delay = POLL_INTERVAL_MS) {
  stopPolling();
  if (!isAutoPollActive || document.visibilityState !== "visible") return;

  pollTimeoutId = setTimeout(async () => {
    if (!isAutoPollActive || document.visibilityState !== "visible") return;
    try {
      if (activeTargetUser && activeView === "chats") {
        await loadConversationMessages(false);
      }
      await fetchStatsAndUsers();
      scheduleNextPoll(POLL_INTERVAL_MS);
    } catch (_) {
      scheduleNextPoll(ERROR_BACKOFF_MS);
    }
  }, delay);
}

function toggleAutoPoll() {
  isAutoPollActive = !isAutoPollActive;
  autoPollToggleBtn?.classList.toggle("active", isAutoPollActive);
  autoPollToggleBtn?.setAttribute("aria-pressed", String(isAutoPollActive));
  if (isAutoPollActive) {
    setSyncStatus("live", "Live");
    scheduleNextPoll(300);
  } else {
    stopPolling();
    setSyncStatus("paused", "Paused");
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    stopPolling();
    if (isAutoPollActive) setSyncStatus("paused", "Hidden");
  } else if (document.visibilityState === "visible" && isAutoPollActive && getStoredSecret()) {
    setSyncStatus("live", "Live");
    scheduleNextPoll(150);
  }
});

// ---------------------------------------------------------------------------
// COMPOSER POPOVERS & FORMATTING HELPERS
// ---------------------------------------------------------------------------
function wrapSelection(textarea, wrapper) {
  if (!textarea) return;
  const start = textarea.selectionStart || 0;
  const end = textarea.selectionEnd || 0;
  const val = textarea.value;
  const selected = val.slice(start, end) || "text";
  const closing = wrapper.startsWith("```") ? "\n```" : wrapper;
  textarea.value = val.slice(0, start) + wrapper + selected + closing + val.slice(end);
  textarea.focus();
  textarea.dispatchEvent(new Event("input"));
}

function initEmojiGrid() {
  if (!emojiGrid) return;
  emojiGrid.innerHTML = QUICK_EMOJIS.map(
    (em) => `<button type="button" class="emoji-btn" data-emoji="${em}">${em}</button>`
  ).join("");

  emojiGrid.querySelectorAll(".emoji-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const em = btn.dataset.emoji;
      const start = chatMessageInput.selectionStart || chatMessageInput.value.length;
      const val = chatMessageInput.value;
      chatMessageInput.value = val.slice(0, start) + em + val.slice(start);
      chatMessageInput.focus();
      emojiPopover.style.display = "none";
    });
  });
}

// ---------------------------------------------------------------------------
// EVENT BINDINGS & BOOTSTRAP
// ---------------------------------------------------------------------------
function bindEvents() {
  // Auth lock form
  toggleSecretVisBtn?.addEventListener("click", () => {
    const isPwd = adminSecretInput.type === "password";
    adminSecretInput.type = isPwd ? "text" : "password";
    toggleSecretVisBtn.innerHTML = `<i data-lucide="${isPwd ? "eye-off" : "eye"}"></i>`;
    refreshIcons();
  });

  authEndpointSelect?.addEventListener("change", () => {
    sessionStorage.setItem("admin_endpoint_mode", authEndpointSelect.value);
    updateEnvironmentUi();
  });

  authForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const secret = adminSecretInput.value.trim();
    if (!secret) return;
    unlockConsoleBtn.disabled = true;
    setStoredSecret(secret);
    try {
      await fetchStatsAndUsers();
      hideAuthOverlay();
      if (allUsers.length > 0 && !activeTargetUser) {
        selectUserThread(allUsers[0]);
      }
      scheduleNextPoll(POLL_INTERVAL_MS);
      showToast("Workspace unlocked", "success");
    } catch (err) {
      setStoredSecret("");
      showAuthOverlay("Invalid Admin Key or unreachable backend.");
    } finally {
      unlockConsoleBtn.disabled = false;
    }
  });

  // Rail Navigation
  railBrandBtn?.addEventListener("click", () => switchView("chats"));
  navChatsBtn?.addEventListener("click", () => switchView("chats"));
  navTelemetryBtn?.addEventListener("click", () => switchView("telemetry"));
  navBroadcastBtn?.addEventListener("click", () => switchView("broadcast"));
  openCmdPaletteBtn?.addEventListener("click", openCmdPalette);

  themeToggleBtn?.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
  });

  envStatusBtn?.addEventListener("click", () => {
    if (!IS_LOCAL_HOST) {
      return showToast("Connected to Google Cloud Run (asia-south1)", "info");
    }
    const nextMode = isUsingLocalApi() ? "remote" : "local";
    sessionStorage.setItem("admin_endpoint_mode", nextMode);
    updateEnvironmentUi();
    lastUsersSignature = "";
    fetchStatsAndUsers().catch(() => {});
    showToast(`Switched backend to ${nextMode === "local" ? "Local :4000" : "Cloud Run"}`, "info");
  });

  lockSessionBtn?.addEventListener("click", () => {
    setStoredSecret("");
    showAuthOverlay();
  });

  // Threads Pane
  userSearchInput?.addEventListener("input", renderUsersList);
  clearSearchBtn?.addEventListener("click", () => {
    userSearchInput.value = "";
    renderUsersList();
    userSearchInput.focus();
  });
  refreshUsersBtn?.addEventListener("click", () => fetchStatsAndUsers().catch(() => {}));

  document.querySelectorAll(".filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      threadFilter = pill.dataset.filter || "all";
      document.querySelectorAll(".filter-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      renderUsersList();
    });
  });

  // Chat Header & Navigation
  mobileBackBtn?.addEventListener("click", () => {
    viewChats?.classList.remove("mobile-chat-open");
  });

  activeUserMetaBtn?.addEventListener("click", () => {
    if (activeTargetUser) {
      copyText(String(activeTargetUser.telegramId), `Copied Telegram ID ${activeTargetUser.telegramId}`);
    }
  });

  autoPollToggleBtn?.addEventListener("click", toggleAutoPoll);
  manualRefreshBtn?.addEventListener("click", () => {
    loadConversationMessages(true);
    fetchStatsAndUsers().catch(() => {});
  });

  toggleInspectorBtn?.addEventListener("click", () => {
    isInspectorOpen = !isInspectorOpen;
    inspectorPane?.classList.toggle("collapsed", !isInspectorOpen);
    toggleInspectorBtn.classList.toggle("active", isInspectorOpen);
    toggleInspectorBtn.setAttribute("aria-pressed", String(isInspectorOpen));
    if (isInspectorOpen && activeTargetUser) {
      loadUserDetailInspector(activeTargetUser.telegramId);
    }
  });

  closeInspectorBtn?.addEventListener("click", () => {
    isInspectorOpen = false;
    inspectorPane?.classList.add("collapsed");
    toggleInspectorBtn?.classList.remove("active");
    toggleInspectorBtn?.setAttribute("aria-pressed", "false");
  });

  // In-Chat Search
  toggleChatSearchBtn?.addEventListener("click", () => {
    const isHidden = chatSearchBar.style.display === "none";
    if (isHidden) {
      chatSearchBar.style.display = "flex";
      chatSearchInput?.focus();
    } else {
      clearChatSearch();
    }
  });

  closeChatSearchBtn?.addEventListener("click", clearChatSearch);
  chatSearchInput?.addEventListener("input", () => {
    chatSearchQuery = chatSearchInput.value.toLowerCase().trim();
    chatSearchCursor = -1;
    applyChatSearchHighlights();
  });
  chatSearchPrevBtn?.addEventListener("click", () => {
    if (chatSearchMatchedIndices.length === 0) return;
    chatSearchCursor = (chatSearchCursor - 1 + chatSearchMatchedIndices.length) % chatSearchMatchedIndices.length;
    focusChatSearchMatch(chatSearchCursor);
  });
  chatSearchNextBtn?.addEventListener("click", () => {
    if (chatSearchMatchedIndices.length === 0) return;
    chatSearchCursor = (chatSearchCursor + 1) % chatSearchMatchedIndices.length;
    focusChatSearchMatch(chatSearchCursor);
  });

  // Viewport Scroll & Load Older
  messagesViewport?.addEventListener("scroll", updateScrollBottomFab);
  scrollBottomBtn?.addEventListener("click", () => scrollToBottom(true));
  loadOlderBtn?.addEventListener("click", loadOlderMessages);

  // Composer Controls
  cancelReplyBtn?.addEventListener("click", clearReplyTarget);
  attachMediaBtn?.addEventListener("click", () => mediaFileInput?.click());
  mediaFileInput?.addEventListener("change", (e) => {
    if (e.target.files?.[0]) stageMediaFile(e.target.files[0]);
  });
  clearMediaBtn?.addEventListener("click", clearStagedMedia);

  toggleSpoilerBtn?.addEventListener("click", () => {
    isSpoilerActive = !isSpoilerActive;
    previewMediaWrapper?.classList.toggle("has-spoiler", isSpoilerActive);
    if (spoilerBadgeOverlay) spoilerBadgeOverlay.style.display = isSpoilerActive ? "flex" : "none";
    if (spoilerBtnText) spoilerBtnText.textContent = isSpoilerActive ? "Spoiler On" : "Spoiler";
    if (mediaReadyTag) mediaReadyTag.classList.toggle("spoiler-active", isSpoilerActive);
    toggleSpoilerBtn.classList.toggle("active", isSpoilerActive);
    toggleSpoilerBtn.setAttribute("aria-pressed", String(isSpoilerActive));
  });

  voiceModeBtn?.addEventListener("click", () => toggleVoiceMode());
  disableVoiceModeBtn?.addEventListener("click", () => toggleVoiceMode(false));

  templatesBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    emojiPopover.style.display = "none";
    templatesPopover.style.display = templatesPopover.style.display === "none" ? "flex" : "none";
  });

  emojiBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    templatesPopover.style.display = "none";
    emojiPopover.style.display = emojiPopover.style.display === "none" ? "flex" : "none";
  });

  templatesPopover?.querySelectorAll(".format-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      wrapSelection(chatMessageInput, chip.dataset.wrap);
      templatesPopover.style.display = "none";
    });
  });

  templatesPopover?.querySelectorAll(".template-item").forEach((item) => {
    item.addEventListener("click", () => {
      chatMessageInput.value = item.dataset.template || "";
      chatMessageInput.focus();
      chatMessageInput.dispatchEvent(new Event("input"));
      templatesPopover.style.display = "none";
    });
  });

  // Clipboard image paste into chat composer
  chatMessageInput?.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          stageMediaFile(file);
          break;
        }
      }
    }
  });

  // Drag & Drop over viewport
  chatStage?.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (activeTargetUser && dragDropOverlay) dragDropOverlay.style.display = "flex";
  });
  dragDropOverlay?.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDropOverlay.style.display = "none";
  });
  chatStage?.addEventListener("drop", (e) => {
    e.preventDefault();
    if (dragDropOverlay) dragDropOverlay.style.display = "none";
    if (activeTargetUser && e.dataTransfer?.files?.[0]) {
      stageMediaFile(e.dataTransfer.files[0]);
    }
  });

  chatMessageInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  chatMessageInput?.addEventListener("input", () => {
    chatMessageInput.style.height = "auto";
    chatMessageInput.style.height = `${Math.min(chatMessageInput.scrollHeight, 132)}px`;
  });

  sendBtn?.addEventListener("click", sendMessage);

  // Telemetry & Broadcast
  refreshTelemetryBtn?.addEventListener("click", () => fetchStatsAndUsers().catch(() => {}));
  pingAiBtn?.addEventListener("click", runLiveAiPing);

  broadcastSegmentSelect?.addEventListener("change", () => {
    const isCustom = broadcastSegmentSelect.value === "custom";
    if (customRecipientsWrap) customRecipientsWrap.style.display = isCustom ? "flex" : "none";
    if (isCustom) renderCustomRecipientsList();
  });

  clearCustomRecipientsBtn?.addEventListener("click", () => {
    customBroadcastIds.clear();
    renderCustomRecipientsList();
  });

  document.querySelectorAll("[data-bc-wrap]").forEach((btn) => {
    btn.addEventListener("click", () => wrapSelection(broadcastInput, btn.dataset.bcWrap));
  });

  broadcastInput?.addEventListener("input", updateBroadcastPreview);
  broadcastPreviewBtn?.addEventListener("click", () => executeBroadcast({ dryRun: true }));
  broadcastSendBtn?.addEventListener("click", () => {
    const text = broadcastInput?.value.trim() || "";
    if (!text) return showToast("Enter broadcast text first.", "error");
    if (broadcastConfirmBar) {
      broadcastConfirmText.textContent = `Send broadcast to "${broadcastSegmentSelect.options[broadcastSegmentSelect.selectedIndex].text}"?`;
      broadcastConfirmBar.style.display = "flex";
    }
  });
  broadcastCancelConfirmBtn?.addEventListener("click", () => {
    if (broadcastConfirmBar) broadcastConfirmBar.style.display = "none";
  });
  broadcastConfirmSendBtn?.addEventListener("click", async () => {
    if (broadcastConfirmBar) broadcastConfirmBar.style.display = "none";
    await executeBroadcast({ dryRun: false });
  });

  // Command Palette & Global Shortcuts
  cmdPaletteOverlay?.addEventListener("click", (e) => {
    if (e.target === cmdPaletteOverlay) closeCmdPalette();
  });

  cmdPaletteInput?.addEventListener("input", () => {
    cmdSelectedIndex = 0;
    renderCmdPaletteResults();
  });

  cmdPaletteInput?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (cmdFilteredActions.length > 0) {
        cmdSelectedIndex = (cmdSelectedIndex + 1) % cmdFilteredActions.length;
        renderCmdPaletteResults();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (cmdFilteredActions.length > 0) {
        cmdSelectedIndex = (cmdSelectedIndex - 1 + cmdFilteredActions.length) % cmdFilteredActions.length;
        renderCmdPaletteResults();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = cmdFilteredActions[cmdSelectedIndex];
      if (item) {
        closeCmdPalette();
        item.run();
      }
    } else if (e.key === "Escape") {
      closeCmdPalette();
    }
  });

  document.addEventListener("click", () => {
    if (templatesPopover) templatesPopover.style.display = "none";
    if (emojiPopover) emojiPopover.style.display = "none";
  });

  const mobileQuery = window.matchMedia("(max-width: 1180px)");
  const syncInspectorForViewport = () => {
    if (mobileQuery.matches && isInspectorOpen) {
      isInspectorOpen = false;
      inspectorPane?.classList.add("collapsed");
      toggleInspectorBtn?.classList.remove("active");
      toggleInspectorBtn?.setAttribute("aria-pressed", "false");
    }
  };
  mobileQuery.addEventListener("change", syncInspectorForViewport);

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (cmdPaletteOverlay?.style.display === "flex") closeCmdPalette();
      else openCmdPalette();
    } else if (e.key === "Escape") {
      if (cmdPaletteOverlay?.style.display === "flex") closeCmdPalette();
      if (templatesPopover) templatesPopover.style.display = "none";
      if (emojiPopover) emojiPopover.style.display = "none";
    } else if (e.altKey && e.key === "1") {
      switchView("chats");
    } else if (e.altKey && e.key === "2") {
      switchView("telemetry");
    } else if (e.altKey && e.key === "3") {
      switchView("broadcast");
    }
  });
}

// Live clock
function updateClock() {
  if (liveClock) {
    liveClock.textContent = new Date().toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
}

// Initial Boot
async function bootApp() {
  initTheme();
  updateEnvironmentUi();
  initEmojiGrid();
  bindEvents();
  updateClock();
  setInterval(updateClock, 15000);

  if (!isInspectorOpen && inspectorPane) {
    inspectorPane.classList.add("collapsed");
    toggleInspectorBtn?.classList.remove("active");
    toggleInspectorBtn?.setAttribute("aria-pressed", "false");
  }

  refreshIcons();

  if (!getStoredSecret()) {
    showAuthOverlay();
    return;
  }

  try {
    await fetchStatsAndUsers();
    if (allUsers.length > 0) {
      selectUserThread(allUsers[0]);
    }
    scheduleNextPoll(POLL_INTERVAL_MS);
  } catch (err) {
    if (err.message !== "Unauthorized") {
      showAuthOverlay("Could not connect to backend. Verify endpoint & Admin Key.");
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootApp);
} else {
  bootApp();
}
