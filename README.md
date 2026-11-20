# Minimal AI Knowledge Inbox

A lightweight full-stack RAG knowledge inbox built with **Node.js + Express 5 + TypeScript + SQLite + Google Gemini** on the backend and **React 19 + Vite + Tailwind CSS v4** on the frontend.

Save plain-text notes or webpage URLs, index them asynchronously into overlapping vector chunks, and ask natural-language questions answered strictly from your saved content with inline source citations.

---

## Architecture Overview

```text
knowledge_base/
├── knowledge_base_server/          # Express 5 + TypeScript API & RAG pipeline
│   ├── index.ts                    # App setup, request logger, error middleware, shutdown
│   ├── src/
│   │   ├── db.ts                   # SQLite schema (items + chunks with WAL & FK cascade)
│   │   ├── chunker.ts              # Paragraph & sentence-aware overlapping chunker
│   │   ├── scraper.ts              # SSRF-guarded URL fetcher & Cheerio HTML extractor
│   │   ├── gemini.ts               # Gemini embeddings (768-dim) & grounded RAG answers
│   │   ├── services/inboxServices.ts # Async ingestion queue, 2-step vector scan, citation matching
│   │   └── routes/inbox.ts         # Zod-validated REST routes
│   └── test/                       # Unit tests (node:test via tsx)
└── knowledge_base_web/             # React 19 + Vite + Tailwind v4 UI
    └── src/
        ├── lib/api.ts              # Typed REST client
        ├── hooks/                  # useInbox (with status polling) & useAsk
        └── components/             # IngestForm, ItemList, AskPanel
```

### End-to-End Flow

1. **Ingest (`POST /ingest`):** Validates `{ type: 'note' | 'url', title?, content | url }` with Zod, rejects private/local SSRF URLs immediately (`400`) and exact duplicates of a saved note or URL (`409`), saves an `items` row with `status: 'pending'`, returns `202 Accepted`, and queues background processing (max concurrency `2`).
2. **Process & Embed:** URLs are fetched server-side (`redirect: 'manual'`, hostname + DNS-resolved address check on every hop, 10s timeout, 2 MB streamed cap), decoded with the charset the page declares, and cleaned with Cheerio; pages with under 200 characters of readable text are rejected. Embedding calls wait and retry on rate limits (the free tier allows 100 embedding requests a minute, one per chunk). Text is split into paragraph-preserving, sentence-aware overlapping chunks (`1,200` chars max / `200` overlap, Latin + CJK punctuation + UTF-16 surrogate-pair safe), embedded via `gemini-embedding-2` (768 dims with `title: ... | text: ...` prefix), L2-normalized to unit length, and stored as compact `Float32Array` `BLOB`s inside a SQLite transaction (`status: 'complete'`). Unfinished items automatically resume on server restart.
3. **Query (`POST /query`):** Embeds the question with `task: search result | query: ...`, performs a 2-step retrieval scan (score vector `BLOB`s via dot product across `complete` chunks, keep top-*k* matches above a `0.6` cosine similarity cutoff, and hydrate text metadata only for the winners — skipping the chat call if nothing passes), prompts `gemini-3.5-flash-lite` (with automatic fallback to `gemini-3.6-flash` on transient `429`/`503`/`504`) to answer strictly from numbered sources with inline `[1]`, `[2]` citations, and marks `answerFound` from verified in-range citations.

---

## Local Setup & Run

**Prerequisites:** Node.js `>= 22.12` and a Google Gemini API key.

### 1. Start the Backend (`knowledge_base_server`)

```bash
cd knowledge_base_server
npm install
cp .env.example .env
# Edit .env and set your GEMINI_API_KEY
npm run dev
```

The API listens on `http://localhost:3000`.

Useful backend commands:

```bash
npm run build   # Compile TypeScript -> dist/
npm start       # Run compiled dist/index.js
npm test        # Run unit tests (tsx --test test/*.test.ts)
```

### 2. Start the Frontend (`knowledge_base_web`)

In a second terminal:

```bash
cd knowledge_base_web
npm install
npm run dev
```

Open `http://localhost:5173`. (Optional: copy `.env.example` to `.env` if the backend runs on a non-default URL via `VITE_API_URL`.)

Useful frontend commands:

```bash
npm run typecheck
npm run lint
npm run build
```

---

## API Endpoints

| Method | Path | Purpose | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Health check | `200` |
| `POST` | `/ingest` | Queue a note or URL for indexing | `202`, `400`, `409`, `413` |
| `GET` | `/items` | List saved items with `chunk_count` | `200` |
| `GET` | `/items/:id` | Fetch single item status & metadata | `200`, `404` |
| `DELETE` | `/items/:id` | Delete item and cascade-delete chunks | `204`, `404` |
| `POST` | `/query` | Semantic retrieval + cited RAG answer | `200`, `400`, `502`, `503` |

All errors share a consistent JSON envelope with request tracing:

```json
{
  "error": {
    "code": "BAD_REQUEST",
    "message": "Private or local network URLs are not allowed.",
    "requestId": "a1b2c3d4"
  }
}
```

---

## Design Decisions & Tradeoffs

### 1. Chunking Approach Rationale
* **Choice:** Paragraph-preserving, sentence-boundary packing (`chunker.ts`) targeting **1,200 characters** (~300 tokens) per chunk with up to **200 characters** of whole-sentence trailing overlap, Latin + CJK punctuation support (`/(?<=[.!?])\s+|(?<=[。！？])\s*/`), and UTF-16 surrogate-pair safety. 1,200 is a hard limit: overlap is dropped when it would not fit, and a single sentence longer than a chunk (e.g., code or raw logs) is cut at the last space/newline before the limit.
* **Why:** Fixed-character slicing breaks words, paragraph structure, and ideas mid-sentence, hurting embedding quality. Preserving paragraph breaks and whole sentences keeps each chunk semantically coherent, while 200-character overlap bridges facts that span consecutive sentences.
* **Known limitation:** The sentence regex can split early on abbreviations like `Dr.` or `e.g.`, and character counts only approximate token counts.

### 2. Vector Store Choice
* **Choice:** Store L2-normalized `Float32Array` vectors as raw binary `BLOB`s (`3,072` bytes per 768-dim vector) directly in **SQLite** alongside `items` and `chunks`, and rank via exact dot-product scan in Node.
* **Why:** Zero external infrastructure (no Docker, Pinecone, or Qdrant needed for local evaluation), full ACID transactions when replacing/deleting chunks, and negligible memory/CPU overhead for a single-user inbox (~1–2 ms per 1,000 chunks). Pre-normalizing vectors at ingest time turns cosine similarity into a single multiply-accumulate loop.

### 3. What Breaks at Scale
* **O(N) vector scan:** Loading and scoring every chunk in Node memory slows down noticeably past ~50k–100k chunks and wastes RAM.
* **SQLite concurrency:** Single-writer locks bottleneck if many users ingest simultaneously.
* **In-process queue:** `pendingQueue` lives in memory inside one Node process; horizontal scaling across multiple containers would duplicate work or miss live queue depth.
* **Static HTML scraping:** Cheerio + `fetch` extracts clean text from server-rendered pages quickly, but JavaScript-only SPAs or paywalled pages return minimal text and fail ingestion cleanly with an explicit error.

### 4. Production Changes
* **Database & ANN search:** Move to **PostgreSQL + `pgvector`** (HNSW index) or a dedicated vector store (Qdrant), filtering by `user_id` / `tenant_id`.
* **Durable ingestion pipeline:** Replace the in-memory array queue with a persistent job queue (BullMQ + Redis or Cloud Tasks) and dedicated worker processes, adding a headless browser fallback (Playwright) for JS-rendered pages. The fetcher resolves DNS and checks the addresses before each hop, but `fetch` resolves the name again, so a hostile DNS server could still switch answers in between (DNS rebinding); production would pin the connection to the checked IP and run fetches from an isolated network.
* **Retrieval quality & UX:** Add hybrid retrieval (BM25 full-text + dense vector search with Reciprocal Rank Fusion and a reranker), stream LLM answers over SSE for lower perceived latency, and add authentication, rate limiting, and per-model re-indexing jobs.
