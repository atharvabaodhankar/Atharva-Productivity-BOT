const { InvokeModelCommand } = require("@aws-sdk/client-bedrock-runtime");
const { getBedrockClient, isBedrockConfigured } = require("../ai/bedrockClient");
const { getGcpProjectId, isGcpConfigured, getGcpAccessToken } = require("../config/gcpAuth");
const { recordUsage } = require("./usageService");

const TITAN_EMBEDDING_MODEL_ID = process.env.BEDROCK_EMBEDDING_MODEL_ID || "amazon.titan-embed-text-v2:0";
const VERTEX_EMBEDDING_MODEL_ID = process.env.VERTEX_EMBEDDING_MODEL_ID || "gemini-embedding-001";
const VERTEX_EMBEDDING_LOCATION = process.env.VERTEX_EMBEDDING_LOCATION || "asia-south1";

function normalizeVector(vec) {
  if (!Array.isArray(vec) || vec.length === 0) return vec;
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

/**
 * Generate normalized text embeddings (Vertex AI Gemini Embedding 001 primary on GCP, Amazon Titan v2 fallback)
 * @param {string} text - The input text to embed
 * @param {number} dimensions - Embedding dimension (default: 512)
 * @returns {Promise<number[]|null>} - Normalized vector array or null if failed
 */
async function generateEmbedding(text, dimensions = 512) {
  if (!text || typeof text !== "string" || !text.trim()) {
    return null;
  }

  const cleanInput = text.trim().slice(0, 8000);

  // 1. Primary on GCP: Vertex AI gemini-embedding-001
  if (isGcpConfigured()) {
    try {
      const projectId = getGcpProjectId();
      const token = await getGcpAccessToken();
      const url = `https://${VERTEX_EMBEDDING_LOCATION}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${VERTEX_EMBEDDING_LOCATION}/publishers/google/models/${VERTEX_EMBEDDING_MODEL_ID}:predict`;

      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          instances: [{ content: cleanInput, task_type: "RETRIEVAL_DOCUMENT" }],
          parameters: { outputDimensionality: dimensions },
        }),
      });

      if (!res.ok) {
        throw new Error(`Vertex Embedding HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }

      const data = await res.json();
      const prediction = data?.predictions?.[0]?.embeddings;
      const values = prediction?.values;
      if (Array.isArray(values) && values.length > 0) {
        recordUsage({
          kind: "embedding",
          model: `vertex/${VERTEX_EMBEDDING_MODEL_ID}`,
          inputUnits: prediction?.statistics?.token_count || Math.ceil(cleanInput.length / 4),
        }).catch(() => {});
        return normalizeVector(values);
      }
    } catch (gcpErr) {
      console.warn("Vertex embedding warning, checking Bedrock fallback:", gcpErr.message);
    }
  }

  // 2. Fallback: AWS Bedrock Titan v2
  const client = getBedrockClient();
  if (!client) {
    return null;
  }

  try {
    const payload = {
      inputText: cleanInput,
      dimensions,
      normalize: true,
    };

    const command = new InvokeModelCommand({
      modelId: TITAN_EMBEDDING_MODEL_ID,
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify(payload),
    });

    const response = await client.send(command);
    const data = JSON.parse(new TextDecoder().decode(response.body));

    if (data && Array.isArray(data.embedding)) {
      recordUsage({
        kind: "embedding",
        model: `bedrock/${TITAN_EMBEDDING_MODEL_ID}`,
        inputUnits: data.inputTextTokenCount || Math.ceil(cleanInput.length / 4),
      }).catch(() => {});
      return data.embedding;
    }
    return null;
  } catch (error) {
    console.error("Embedding generation error (Titan v2):", error.message);
    return null;
  }
}

/**
 * Calculate Cosine Similarity between two normalized vectors
 * Since Titan v2 vectors are normalized (magnitude = 1), cosine similarity is the dot product.
 * @param {number[]} vecA
 * @param {number[]} vecB
 * @returns {number} - Similarity score between -1.0 and 1.0 (typically 0.0 to 1.0 for text)
 */
function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length === 0 || vecB.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }

  let dotProduct = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
  }
  return dotProduct;
}

module.exports = {
  generateEmbedding,
  cosineSimilarity,
  isBedrockConfigured,
  TITAN_EMBEDDING_MODEL_ID,
};
