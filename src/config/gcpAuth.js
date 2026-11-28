const { GoogleAuth } = require("google-auth-library");

let authInstance = null;

function getGoogleAuth() {
  if (!authInstance) {
    authInstance = new GoogleAuth({
      scopes: ["https://www.googleapis.com/auth/cloud-platform"],
    });
  }
  return authInstance;
}

function getGcpProjectId() {
  return (
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCP_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    ""
  ).trim();
}

/**
 * Checks whether GCP Vertex AI / Cloud APIs are enabled for this runtime.
 * Running inside Cloud Run automatically sets K_SERVICE and attaches the Service Account via Metadata server.
 */
function isGcpConfigured() {
  const projectId = getGcpProjectId();
  if (!projectId) return false;
  if (process.env.DISABLE_GCP === "true") return false;
  return Boolean(
    process.env.K_SERVICE ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.GCP_ENABLE_LOCAL === "true" ||
      process.env.VERTEX_LLM_MODEL_ID
  );
}

async function getGcpAccessToken() {
  const auth = getGoogleAuth();
  const client = await auth.getClient();
  const tokenRes = await client.getAccessToken();
  const token = typeof tokenRes === "string" ? tokenRes : tokenRes?.token;
  if (!token) {
    throw new Error("Could not acquire Google Cloud access token.");
  }
  return token;
}

module.exports = {
  getGcpProjectId,
  isGcpConfigured,
  getGcpAccessToken,
};
