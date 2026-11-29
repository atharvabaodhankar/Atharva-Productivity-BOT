require("dotenv").config();
const http = require("http");
const fs = require("fs");
const path = require("path");
const { connectToDatabase } = require("./src/config/db");
const { handler: coreHandler } = require("./src/handlers/lambda");

const PORT = Number(process.env.PORT) || 4000;
const ADMIN_DIR = path.join(__dirname, "admin-console");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function readRawBody(req, maxBytes = 35 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let receivedBytes = 0;

    req.on("data", (chunk) => {
      receivedBytes += chunk.length;
      if (receivedBytes > maxBytes) {
        req.destroy();
        const err = new Error("Payload Too Large (Exceeds 35MB limit)");
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", reject);
  });
}

function createAdminServer(customHandler = coreHandler) {
  return http.createServer(async (req, res) => {
    const origin = req.headers.origin || "*";
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-admin-secret, X-Admin-Secret");

    if (req.method === "OPTIONS") {
      res.writeHead(200);
      return res.end();
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    } catch (_) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Invalid request URL" }));
    }

    const pathname = parsedUrl.pathname.replace(/\/$/, "") || "/";
    const queryStringParameters = {};
    for (const [k, v] of parsedUrl.searchParams.entries()) {
      queryStringParameters[k] = v;
    }

    // Unified /api/* delegation (enforces x-admin-secret & shares exact Cloud Run behavior)
    if (pathname.startsWith("/api/") || pathname === "/api") {
      try {
        const body =
          req.method === "GET" || req.method === "HEAD" ? undefined : await readRawBody(req);

        const result = await customHandler(
          {
            httpMethod: req.method,
            path: pathname,
            queryStringParameters,
            headers: req.headers,
            body,
            isBase64Encoded: false,
          },
          { callbackWaitsForEmptyEventLoop: false }
        );

        res.writeHead(result.statusCode || 200, result.headers || { "Content-Type": "application/json" });
        return res.end(result.body || "");
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(err.statusCode || 500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err.message || "Internal server error" }));
        }
        return;
      }
    }

    // Static file server for admin-console/ with strict path traversal guard
    let staticUrlPath = pathname;
    if (staticUrlPath === "/admin" || staticUrlPath === "/admin-console") {
      staticUrlPath = "/";
    } else if (staticUrlPath.startsWith("/admin-console/")) {
      staticUrlPath = staticUrlPath.slice("/admin-console".length);
    } else if (staticUrlPath.startsWith("/admin/")) {
      staticUrlPath = staticUrlPath.slice("/admin".length);
    }
    const normalizedPath = path.normalize(staticUrlPath).replace(/^(\.\.[\/\\])+/, "");
    const relativeFile = normalizedPath === "/" || normalizedPath === "\\" ? "index.html" : normalizedPath;
    const filePath = path.resolve(ADMIN_DIR, `.${path.sep}${relativeFile}`);

    if (!filePath.startsWith(ADMIN_DIR + path.sep) && filePath !== ADMIN_DIR) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      return res.end("403 Forbidden");
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";

    fs.readFile(filePath, (err, content) => {
      if (err) {
        if (err.code === "ENOENT") {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("404 Not Found");
        } else {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end(`Server Error: ${err.code}`);
        }
      } else {
        res.writeHead(200, { "Content-Type": contentType });
        res.end(content);
      }
    });
  });
}

if (require.main === module) {
  connectToDatabase()
    .then(() => console.log("📦 MongoDB connected to Local Admin Server"))
    .catch((err) => console.warn("MongoDB connection error in admin server:", err.message));

  const server = createAdminServer();
  server.listen(PORT, () => {
    console.log("\n=======================================================");
    console.log("🚀 AtharvaOS Bot Studio & Admin Server is LIVE!");
    console.log(`🌐 Open in Browser: http://localhost:${PORT}`);
    console.log("=======================================================\n");
  });
}

module.exports = { createAdminServer };
