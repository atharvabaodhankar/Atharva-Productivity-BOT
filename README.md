# AtharvaOS — Serverless AI Productivity Copilot, RAG Second Brain & SpendWise MCP 🚀

[![Telegram Bot](https://img.shields.io/badge/Telegram-Bot-2CA5E0?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/Atharva_Produtivity_Bot)
[![Google Cloud Run](https://img.shields.io/badge/Google_Cloud-Run-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white)](https://cloud.google.com/run)
[![Vertex AI Muse Ember](https://img.shields.io/badge/Vertex_AI-Muse_Ember_1.0-0668E1?style=for-the-badge&logo=meta&logoColor=white)](https://cloud.google.com/vertex-ai)
[![Gemini Embeddings](https://img.shields.io/badge/Vertex_AI-Gemini_Embedding_001-4285F4?style=for-the-badge&logo=google&logoColor=white)](https://cloud.google.com/vertex-ai)
[![Google Cloud TTS](https://img.shields.io/badge/Google_Cloud-TTS_WaveNet-34A853?style=for-the-badge&logo=googlecloud&logoColor=white)](https://cloud.google.com/text-to-speech)
[![MongoDB Atlas Vector](https://img.shields.io/badge/MongoDB-Atlas_Vector_Search-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/atlas)
[![SpendWise MCP](https://img.shields.io/badge/Protocol-MCP_JSON--RPC_2.0-111111?style=for-the-badge)](https://spend-wise-money.vercel.app)

**AtharvaOS** is an enterprise-grade serverless AI personal productivity operating system, **RAG-powered second brain**, and **SpendWise MCP finance copilot** running on **Google Cloud Run (`asia-south1`, Mumbai)**, **Vertex AI (`meta/muse-ember-1.0` & `gemini-embedding-001`)**, **Google Cloud Text-to-Speech**, **Cloud Scheduler**, and **MongoDB Atlas** (with optional Groq & AWS Bedrock/Lambda fallbacks).

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    subgraph ClientLayer["📱 Client Layer"]
        TG["👤 Telegram Messenger (Direct DM & Groups)"]
        MINI["📱 Telegram Mini App (/webapp on Vercel)"]
        ADMIN["💻 Mission Control Console (/admin-console)"]
    end

    subgraph GCPCloud["☁️ Google Cloud Serverless (asia-south1 Mumbai)"]
        CR["🚀 Google Cloud Run (Node.js 22 HTTP Server)"]
        CS["⏰ Cloud Scheduler (1m Secured Cron)"]
    end

    subgraph VertexAISuite["🧠 Vertex AI & Google Cloud AI"]
        MUSE["⚡ Meta Muse Ember 1.0 (1M Context Reasoning, Tools & Vision)"]
        EMBED["🔍 Gemini Embedding 001 (512d RAG Vectors)"]
        TTS["🎙️ Google Cloud TTS (en-IN-Wavenet-B Voice)"]
    end

    subgraph DataAndMCP["📦 Data & External MCP"]
        MONGO[("📦 MongoDB Atlas (Users, History, Vector Store)")]
        SPW["💳 SpendWise MCP Server (/api/mcp on Vercel)"]
    end

    TG <-->|"Webhooks"| CR
    MINI <-->|"REST API"| CR
    ADMIN <-->|"REST API"| CR

    CS -->|"1m Trigger (x-cron-secret)"| CR
    CR -->|"Stateless Tools & Vision"| MUSE
    CR -->|"512d Embeddings"| EMBED
    CR -->|"OGG_OPUS Voice Notes"| TTS
    CR <-->|"Persistence & Cosine RAG"| MONGO
    CR <-->|"JSON-RPC 2.0 MCP Tools"| SPW
```

---

## 🌟 Superpowers & Core Features

### 🧠 1. Vertex AI Foundation Models & Multimodal Vision
* **Meta Muse Ember (`meta/muse-ember-1.0` via Vertex AI Global):** Ultra-fast agentic reasoning (`minimal` / tunable effort), 1M-token context window, structured tool execution, and native multimodal image analysis (snap a photo of handwritten notes, receipts, or a whiteboard checklist).
* **Groq & AWS Bedrock Failover:** Automatic failover chain supporting `groqPool` (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) and optional AWS Bedrock Nova Lite if configured.
* **Vertex AI `gemini-embedding-001` (512d):** High-precision normalized vector embeddings generated in `asia-south1` for long-term user memory and semantic recall.

### 🔍 2. RAG Second Brain & Semantic Vector Search
* Generates normalized 512-dimension embeddings for every task, note, goal, bookmark, and study plan.
* Performs parallelized MongoDB Atlas + cosine-similarity retrieval in `aiService` to ground responses in historical user records without bloated context or leaked metadata.

### 💳 3. SpendWise MCP Expense Tracker (`/spendwise`)
* Connects securely to [SpendWise](https://spend-wise-money.vercel.app) over **Anthropic Model Context Protocol (MCP) JSON-RPC 2.0**.
* Supports **all SpendWise MCP tools** including logging transactions, wallet balance summaries, monthly budgets (`set_budget`), bill splits (`split_expense`), and peer debt settlements (`get_debts`, `settle_debt`).
* **Deterministic Receipts & Forced Tool Execution:** Expense intents enforce strict tool execution and code-formatted receipts so balances are never hallucinated.
* **Customizable Display (`/spendwise settings`):** Toggle whether updated Online/Cash balances appear (`ON` by default) or monthly total spend appears (`OFF` by default).

### 🔖 4. Instant Zero-Censorship Bookmarking (`/bookmark` & `/bookmarks`)
* Save any link, tutorial, repository, article, or personal resource via `/bookmark <url> [title]`, `bookmark "https://..."`, or by replying `/bookmark` to any message containing a URL.
* View saved links anytime with `/bookmarks` and 1-tap open/delete inline buttons.

### 🎙️ 5. Natural AI Voice Notes (`/speak`)
* Generates native `OGG_OPUS` Telegram voice notes using **Google Cloud Text-to-Speech (`en-IN-Wavenet-B`)** — naturally handles both English and Hinglish phrasing (4M free characters/month free tier).
* Supports slash commands (`/speak <prompt>`, `/voice`, `/bol`) and natural triggers (*"bol ke batao"*, *"speak to me"*).
* Includes AWS Polly `Matthew` fallback if AWS credentials are provided.

### ⏰ 6. Automated Briefings & 1-Minute Precision Reminders (`/reminders`)
* **1-Minute Cloud Scheduler Cron (`/cron`):** Precision one-time and recurring (`daily`, `weekdays`, `weekly`, `monthly`) reminders delivered reliably in IST.
* **8:00 AM Morning Game Plan & 10:00 PM Nightly Check-In:** Interactive 1-tap toggle switches in `/reminders` or natural language controls (*"stop morning messages"*).

### 📱 7. Telegram Mini App & Group Privacy Guardrails
* Group chats automatically exclude private reminders/tasks and respond only to direct `/ask`, `/ai`, or bot mentions/replies.
* Includes a companion Telegram Mini App (`webapp/`) backed by the Cloud Run REST API.

---

## 📋 Complete Command Reference

| Command | Description | Example |
|---|---|---|
| `/start` | Activate AtharvaOS and initialize your profile | `/start` |
| `/tasks` | View pending tasks organized by priority and urgency | `/tasks` |
| `/today` | Generate today's personalized action plan | `/today` |
| `/ask <query>` | Ask any question directly in DMs or group chats | `/ask explain quicksort` |
| `/speak <prompt>` | Receive a spoken AI Voice Note (Google Cloud Indian Voice) | `/speak Summarize my focus for today!` |
| `/reminders` | Interactive dashboard to manage reminders & morning/night briefings | `/reminders` |
| `/goals` | Track long-term objectives and milestones | `/goals` |
| `/reflections` | View your 7-day retrospective growth log | `/reflections` |
| `/bookmark <url> [title]` | Save any link, video, or resource directly | `/bookmark https://github.com/my-repo Repo` |
| `/bookmarks` | View all saved bookmarks with 1-tap open & delete buttons | `/bookmarks` |
| `/spendwise` | Connect SpendWise MCP & toggle receipt balances/monthly spend | `/spendwise settings` |
| `/done [1 \| title]` | Mark a task completed by list number or keyword | `/done 1` |
| `/delete [item]` | Delete a specific task, reminder, or bookmark | `/delete reminders` |
| `/motivate` | Instant high-energy motivation shot 🔥 | `/motivate` |
| `/roast` | Playful Hinglish roast 😂 | `/roast` |
| `/admin` / `/stats` | Live system metrics & Vertex AI health (Owner only) | `/stats` |
| `/usage` / `/bill` | Estimated AI bill — today, this month, projected month-end & per-service breakdown (Owner only) | `/usage` |
| `/help` | Complete interactive command guide | `/help` |

---

## 🛠️ Local Development Setup

### 1. Clone & Install
```bash
git clone https://github.com/atharvabaodhankar/Atharva-Productivity-BOT.git
cd Atharva-Productivity-BOT
npm install
```

### 2. Configure Environment (`.env`)
Create a `.env` file in the root directory:
```ini
BOT_TOKEN=1234567890:ABCdefGHIjklMNOpqrsTUVwxyz
CHAT_ID=5275149287
MONGO_URI=mongodb+srv://user:pass@cluster0.mongodb.net/atharvaos?retryWrites=true&w=majority

# Google Cloud & Vertex AI
GOOGLE_CLOUD_PROJECT=atharvaos-prod
GCP_LOCATION=asia-south1
VERTEX_LLM_MODEL_ID=muse-ember-1.0
VERTEX_EMBEDDING_MODEL_ID=gemini-embedding-001
VERTEX_EMBEDDING_LOCATION=asia-south1
GCP_TTS_VOICE=en-IN-Wavenet-B
CRON_SECRET=your_random_cron_secret

# Optional Fallbacks (Groq / AWS)
GROQ_API_KEY=gsk_...
ADMIN_SECRET=your_admin_secret

# Optional: /usage bill estimates
USD_TO_INR=88                       # conversion rate shown next to USD totals
FREE_PROVIDERS=groq                 # providers on a free plan count as $0 (comma-separated)
PRICING_OVERRIDES={"vertex/muse-ember-1.0":{"input":0.1,"output":0.5}}  # USD per 1M tokens/chars
```

*`/usage` meters every Vertex AI / Groq / Bedrock LLM call, embedding, TTS character and Whisper second per IST day, then prices them with the rate card in `src/config/pricing.js`. Cloud Run compute, Cloud Scheduler and MongoDB Atlas are not metered — check the GCP Billing console for those.*

*(For local GCP Vertex AI / TTS testing, authenticate ADC once with `gcloud auth application-default login` and set `GCP_ENABLE_LOCAL=true`.)*

### 3. Run Embedding Backfill (If switching embedding models)
```bash
node scripts/backfillEmbeddings.js --force
```

### 4. Run Tests & Local Server
```bash
# Run unit & integration suite
npm test

# Start Telegram Polling Bot locally
npm start

# Start Cloud Run HTTP Server locally (port 8080)
npm run start:gcp

# Run Local Admin Console (optional)
npm run admin
```

---

## 🚀 Google Cloud Deployment (`asia-south1`)

AtharvaOS runs cleanly on **Cloud Run** with zero VPC overhead and budget/scaling caps:

```bash
gcloud run deploy atharvaos-bot \
  --source . \
  --region=asia-south1 \
  --platform=managed \
  --allow-unauthenticated \
  --service-account=atharvaos-runner@atharvaos-prod.iam.gserviceaccount.com \
  --max-instances=2 \
  --memory=512Mi \
  --cpu=1
```

Link Telegram webhook to your Cloud Run URL:
```bash
node setWebhook.js https://<your-cloud-run-url>/
```

*(Legacy AWS Lambda manual rollback workflow remains preserved in [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) via `workflow_dispatch`.)*

---

## 👤 Author

**Atharva Baodhankar**
* 🌐 GitHub: [@atharvabaodhankar](https://github.com/atharvabaodhankar)
* 💼 LinkedIn: [Atharva Baodhankar](https://linkedin.com/in/atharva-baodhankar/)
* 📸 Instagram: [@atharvabaodhankar](https://instagram.com/atharvabaodhankar/)
* 🤖 Telegram Bot: [@Atharva_Produtivity_Bot](https://t.me/Atharva_Produtivity_Bot)

---

## 📄 License
This project is open-source under the [ISC License](LICENSE).
