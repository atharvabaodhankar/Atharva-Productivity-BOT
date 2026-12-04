const { getGcpProjectId, isGcpConfigured, getGcpAccessToken } = require("../config/gcpAuth");

const DEFAULT_VERTEX_MODEL = "muse-ember-1.0";

/**
 * Converts OpenAI/Groq-style tool declarations into Vertex Meta Responses API format.
 */
function convertToolsToResponsesSpec(tools, toolChoice) {
  if (!Array.isArray(tools) || tools.length === 0) {
    return { tools: undefined, tool_choice: undefined };
  }

  const formattedTools = tools.map((t) => ({
    type: "function",
    name: t.function.name,
    description: t.function.description,
    parameters: t.function.parameters || { type: "object", properties: {} },
  }));

  let formattedChoice = "auto";
  if (toolChoice && typeof toolChoice === "object") {
    if (toolChoice.tool?.name) {
      formattedChoice = { type: "function", name: toolChoice.tool.name };
    } else if (toolChoice.function?.name) {
      formattedChoice = { type: "function", name: toolChoice.function.name };
    } else if (toolChoice.type === "function" && toolChoice.name) {
      formattedChoice = toolChoice;
    }
  } else if (typeof toolChoice === "string") {
    formattedChoice = toolChoice;
  }

  return { tools: formattedTools, tool_choice: formattedChoice };
}

/**
 * Normalizes chat history + current prompt for the Responses API input array,
 * keeping text + optional base64 vision image cleanly structured.
 */
function buildResponsesInput(messages, base64ImageUrl = null) {
  const cleaned = [];

  for (const m of messages) {
    if (m.role === "system") continue;
    const role = m.role === "assistant" ? "assistant" : "user";

    let text = "";
    if (typeof m.content === "string") {
      text = m.content.trim();
    } else if (Array.isArray(m.content)) {
      text = m.content
        .filter((c) => c.type === "text" && c.text)
        .map((c) => c.text)
        .join("\n")
        .trim();
    }

    if (text) {
      cleaned.push({ role, content: text });
    }
  }

  // Ensure strictly alternating/valid input starting with user
  while (cleaned.length > 0 && cleaned[0].role !== "user") {
    cleaned.shift();
  }

  if (cleaned.length === 0) {
    cleaned.push({ role: "user", content: "Hello" });
  }

  // Attach vision image to the final user turn if present
  if (base64ImageUrl) {
    const lastIdx = cleaned.length - 1;
    if (cleaned[lastIdx].role === "user") {
      cleaned[lastIdx] = {
        role: "user",
        content: [
          { type: "input_text", text: String(cleaned[lastIdx].content || "Analyze this image.") },
          { type: "input_image", image_url: base64ImageUrl },
        ],
      };
    }
  }

  return cleaned;
}

function extractTextFromOutput(outputItems = []) {
  if (!Array.isArray(outputItems)) return "";
  const chunks = [];
  for (const item of outputItems) {
    if (item.type === "message" && Array.isArray(item.content)) {
      for (const block of item.content) {
        if ((block.type === "output_text" || block.type === "text") && block.text) {
          chunks.push(block.text);
        }
      }
    }
  }
  return chunks.join("\n").trim();
}

async function callMuseEmber({ projectId, modelId, token, body }) {
  const endpoint = `https://aiplatform.googleapis.com/v1/projects/${projectId}/locations/global/publishers/meta/v1/responses`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ model: modelId, ...body }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Vertex AI Muse Ember HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  return await res.json();
}

async function executeVertexConverse({
  messages,
  systemPrompt,
  tools,
  base64ImageUrl,
  executeToolHandler,
  chatId,
  toolChoice,
}) {
  if (!isGcpConfigured()) {
    throw new Error("GCP Vertex AI is not configured.");
  }

  const projectId = getGcpProjectId();
  const modelId = process.env.VERTEX_LLM_MODEL_ID || DEFAULT_VERTEX_MODEL;
  const reasoningEffort = process.env.VERTEX_REASONING_EFFORT || "minimal";
  const token = await getGcpAccessToken();

  const input = buildResponsesInput(messages, base64ImageUrl);
  const { tools: formattedTools, tool_choice: formattedChoice } = convertToolsToResponsesSpec(
    tools,
    toolChoice
  );

  const reqBody = {
    instructions: systemPrompt || undefined,
    input,
    reasoning: { effort: reasoningEffort },
    max_output_tokens: 1500,
    ...(formattedTools ? { tools: formattedTools, tool_choice: formattedChoice } : {}),
  };

  const turn1 = await callMuseEmber({ projectId, modelId, token, body: reqBody });
  const usage1 = turn1.usage || {};
  const output1 = Array.isArray(turn1.output) ? turn1.output : [];
  const functionCalls = output1.filter((item) => item.type === "function_call");

  if (functionCalls.length > 0 && executeToolHandler) {
    const toolOutputs = [];

    for (const fc of functionCalls) {
      let args = {};
      try {
        args = typeof fc.arguments === "string" ? JSON.parse(fc.arguments || "{}") : fc.arguments || {};
      } catch (_) {
        args = {};
      }

      let resultContent = "";
      try {
        const handlerRes = await executeToolHandler(fc.name, args, chatId);
        if (handlerRes && typeof handlerRes === "object" && handlerRes.isSpendwiseReceipt) {
          const { recordTokenUsage } = require("../services/statsService");
          recordTokenUsage({
            model: `vertex/${modelId}`,
            inputTokens: usage1.input_tokens || 0,
            outputTokens: usage1.output_tokens || 0,
            totalTokens: usage1.total_tokens || 0,
          }).catch(() => {});

          return handlerRes.text;
        }
        resultContent = handlerRes;
      } catch (err) {
        resultContent = `Error: ${err.message}`;
      }

      toolOutputs.push({
        type: "function_call_output",
        call_id: fc.call_id,
        output: typeof resultContent === "string" ? resultContent : JSON.stringify(resultContent),
      });
    }

    // Stateless Turn 2: feed prior output items + tool execution results back to model
    const input2 = [...input, ...output1, ...toolOutputs];
    const turn2 = await callMuseEmber({
      projectId,
      modelId,
      token,
      body: {
        instructions: systemPrompt || undefined,
        input: input2,
        reasoning: { effort: reasoningEffort },
        max_output_tokens: 1500,
        ...(formattedTools ? { tools: formattedTools, tool_choice: "auto" } : {}),
      },
    });

    const usage2 = turn2.usage || {};
    const { recordTokenUsage } = require("../services/statsService");
    const totalIn = (usage1.input_tokens || 0) + (usage2.input_tokens || 0);
    const totalOut = (usage1.output_tokens || 0) + (usage2.output_tokens || 0);
    recordTokenUsage({
      model: `vertex/${modelId}`,
      inputTokens: totalIn,
      outputTokens: totalOut,
      totalTokens: totalIn + totalOut,
    }).catch(() => {});

    return extractTextFromOutput(turn2.output);
  }

  const { recordTokenUsage } = require("../services/statsService");
  recordTokenUsage({
    model: `vertex/${modelId}`,
    inputTokens: usage1.input_tokens || 0,
    outputTokens: usage1.output_tokens || 0,
    totalTokens: usage1.total_tokens || 0,
  }).catch(() => {});

  return extractTextFromOutput(output1);
}

module.exports = {
  executeVertexConverse,
  convertToolsToResponsesSpec,
  buildResponsesInput,
  extractTextFromOutput,
  isVertexConfigured: isGcpConfigured,
};
