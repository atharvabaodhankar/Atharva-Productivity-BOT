const { executeWithFailover } = require("../ai/groqPool");
const { generateEmbedding } = require("./embeddingService");
const Memory = require("../models/Memory");

/**
 * Fast local pre-filter to avoid unnecessary LLM calls on short chatter,
 * commands, or pure greetings.
 */
function shouldAttemptAutoMemory(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.trim();
  if (clean.startsWith("/")) return false;
  if (clean.length < 18) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;

  // Skip pure greetings/acks
  if (/^(hi+|hello+|hey+|ok+|okay+|thanks+|thank you|thik hai|acha|haan|bro+)\b[!.]*$/i.test(clean)) {
    return false;
  }

  return true;
}

/**
 * Parse JSON safely from model output, handling markdown fences if present.
 */
function parseFactsJson(raw) {
  if (!raw || typeof raw !== "string") return [];
  const stripped = raw
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  try {
    const parsed = JSON.parse(stripped);
    if (Array.isArray(parsed?.facts)) {
      return parsed.facts
        .filter((f) => f && typeof f.content === "string" && f.content.trim().length >= 8)
        .slice(0, 2)
        .map((f) => ({
          content: f.content.trim().slice(0, 240),
          category: typeof f.category === "string" ? f.category.trim().toLowerCase().slice(0, 24) : "fact",
        }));
    }
  } catch (_) {
    // Ignore malformed JSON
  }
  return [];
}

/**
 * Extract durable personal facts, preferences, schedules, or relationships
 * from a casual user message.
 */
async function extractPersonalFacts(userMessage) {
  const prompt = `Analyze this user message and extract ONLY durable, long-term personal facts about the user (preferences, allergies, birthdays, travel dates, tech stack, goals, relationships, habits, or important personal details).
Ignore transient questions, coding help, greetings, one-off expenses, or generic chatter.
Return strict JSON: {"facts":[{"content":"concise third-person fact","category":"preference|date|health|work|personal"}]}
If there are NO durable personal facts, return {"facts":[]}.

User message: "${userMessage.replace(/"/g, '\\"').slice(0, 600)}"`;

  const response = await executeWithFailover({
    messages: [
      { role: "system", content: "You extract durable personal facts as strict JSON only." },
      { role: "user", content: prompt },
    ],
    temperature: 0.1,
    max_completion_tokens: 220,
    response_format: { type: "json_object" },
  });

  const raw = response?.choices?.[0]?.message?.content || "";
  return parseFactsJson(raw);
}

/**
 * Silently extract and store personal memories in MongoDB + vector embeddings.
 * Designed to run non-blockingly in the background without slowing down replies.
 */
async function maybeSaveAutoMemories(chatId, userMessage) {
  try {
    if (!chatId || !shouldAttemptAutoMemory(userMessage)) return 0;

    const facts = await extractPersonalFacts(userMessage);
    if (!facts || facts.length === 0) return 0;

    // Fetch recent notes to avoid duplicate facts
    const existingNotes = await Memory.find({
      chatId,
      type: { $in: ["note", "idea"] },
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .select("content")
      .lean();

    const existingSet = new Set(
      existingNotes.map((n) => String(n.content || "").toLowerCase().trim())
    );

    let savedCount = 0;
    for (const fact of facts) {
      const norm = fact.content.toLowerCase().trim();
      if (existingSet.has(norm)) continue;

      let embedding = [];
      try {
        embedding = (await generateEmbedding(fact.content)) || [];
      } catch (_) {}

      await Memory.create({
        chatId,
        type: "note",
        content: fact.content,
        tags: ["auto-memory", fact.category || "fact"],
        priority: "medium",
        completed: false,
        embedding,
      });
      existingSet.add(norm);
      savedCount++;
    }

    if (savedCount > 0) {
      console.log(`🧠 Auto-Memory saved ${savedCount} fact(s) for chatId ${chatId}`);
    }
    return savedCount;
  } catch (err) {
    console.warn("Auto-Memory background warning:", err.message);
    return 0;
  }
}

module.exports = {
  shouldAttemptAutoMemory,
  parseFactsJson,
  extractPersonalFacts,
  maybeSaveAutoMemories,
};
