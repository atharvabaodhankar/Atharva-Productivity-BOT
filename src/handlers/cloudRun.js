require("dotenv").config();
const http = require("http");
const { handler: coreHandler } = require("./lambda");
const { connectToDatabase } = require("../config/db");

const PORT = Number(process.env.PORT) || 8080;

function readRequestBody(req, maxBytes = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        const err = new Error("Payload too large (exceeds 32MB limit)");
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

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = parsedUrl.pathname.replace(/\/$/, "") || "/";
    const queryStringParameters = {};
    for (const [k, v] of parsedUrl.searchParams.entries()) {
      queryStringParameters[k] = v;
    }

    // Fast health probe endpoint for Cloud Run
    if (req.method === "GET" && (pathname === "/health" || pathname === "/")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          status: "AtharvaOS Cloud Run Engine Online 🚀",
          runtime: "gcp-cloud-run",
          region: process.env.GCP_LOCATION || "asia-south1",
        })
      );
    }

    const body = req.method === "GET" || req.method === "HEAD" ? "" : await readRequestBody(req);

    // Secure Cloud Scheduler cron endpoints
    if (pathname === "/cron" || pathname.startsWith("/cron/")) {
      const expectedSecret = process.env.CRON_SECRET || "";
      const providedSecret = req.headers["x-cron-secret"] || queryStringParameters.cron_secret || "";
      if (expectedSecret && providedSecret !== expectedSecret) {
        res.writeHead(401, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "Unauthorized cron trigger" }));
      }

      let task;
      if (pathname.endsWith("/daily")) task = "dailySummary";
      else if (pathname.endsWith("/nightly")) task = "nightlyReflection";

      const cronResult = await coreHandler({ cron: true, task });
      res.writeHead(cronResult.statusCode || 200, cronResult.headers || { "Content-Type": "application/json" });
      return res.end(cronResult.body || JSON.stringify({ ok: true }));
    }

    const event = {
      httpMethod: req.method,
      path: pathname,
      queryStringParameters,
      headers: req.headers,
      body: body || undefined,
      isBase64Encoded: false,
    };

    const result = await coreHandler(event, { callbackWaitsForEmptyEventLoop: false });
    res.writeHead(result.statusCode || 200, result.headers || { "Content-Type": "application/json" });
    return res.end(result.body || "");
  } catch (err) {
    console.error("Cloud Run HTTP handler error:", err);
    if (!res.headersSent) {
      res.writeHead(err.statusCode || 500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message || "Internal server error" }));
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 AtharvaOS Cloud Run server listening on port ${PORT}`);
  // Pre-warm MongoDB connection asynchronously after binding port
  connectToDatabase()
    .then(() => console.log("📦 MongoDB Atlas pre-warmed"))
    .catch((err) => console.warn("⚠️ MongoDB pre-warm failed:", err.message));
});

process.on("SIGTERM", () => {
  console.log("Shutting down Cloud Run server gracefully...");
  server.close(() => process.exit(0));
});
