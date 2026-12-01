const crypto = require("crypto");

/**
 * Verifies Telegram Mini App `initData` using HMAC-SHA256 per Telegram WebApp spec.
 * Returns `{ valid: true, userId, user }` or `{ valid: false, reason }`.
 */
function verifyTelegramInitData(initData, botToken, maxAgeSeconds = 86400) {
  if (!initData || typeof initData !== "string" || !botToken) {
    return { valid: false, reason: "Missing initData or botToken" };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) {
    return { valid: false, reason: "Missing hash" };
  }

  const authDate = Number(params.get("auth_date") || 0);
  if (maxAgeSeconds > 0 && authDate > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - authDate > maxAgeSeconds) {
      return { valid: false, reason: "initData expired" };
    }
  }

  const pairs = [];
  for (const [key, val] of params.entries()) {
    if (key !== "hash") pairs.push(`${key}=${val}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const computedHash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const hashBuf = Buffer.from(hash, "hex");
  const compBuf = Buffer.from(computedHash, "hex");
  if (hashBuf.length !== compBuf.length || !crypto.timingSafeEqual(hashBuf, compBuf)) {
    return { valid: false, reason: "Invalid signature" };
  }

  let user = null;
  try {
    user = JSON.parse(params.get("user") || "null");
  } catch (_) {
    user = null;
  }

  const userId = user?.id ? String(user.id) : "";
  if (!userId) {
    return { valid: false, reason: "Missing user.id" };
  }

  return { valid: true, userId, user };
}

module.exports = { verifyTelegramInitData };
