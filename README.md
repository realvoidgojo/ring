# Ring

Ring automatically indexes each completed chat turn for recall. New chat waits for pending saves and opens a fresh session. Tasks, reminders and memory graph entries require an explicit request and confirmation in chat. Saving or closing a conversation never creates those items. A signed-in user can also review a proposed action before Ring uses a connected Google Workspace account.

## Search and usage

Ring ranks authorized memory candidates and selected Drive passages with BM25 and cosine similarity. Reciprocal rank fusion combines the two lists. Exact identifiers narrow the result set and comparison queries can use more evidence within the caller's cap. Developer, business and HR vocabulary expansion is query-specific. Whole-document summaries still read all selected passages.

Drive uses LangChain recursive splitting at 800 tokens with up to 100 tokens of overlap. Chat uses source-preserving recursive boundaries at 900 characters with up to 100 characters of overlap. Every fifth eligible passage can use a batch of Gemini embeddings to choose a topic boundary. Short text and embedding failures use the recursive path. Refresh an existing Drive source to apply new boundaries.

Run the backend migrations including 009_usage.sql before deploying. Set USAGE_OWNER_ID to the account UUID that owns the provider key. The Cloud Run workflow reads it from a GitHub Actions repository variable of the same name. Leave it unset to hide organization quotas from everyone. DAILY_TOKEN_WARNING optionally sets a UTC daily chat target. Warnings start at 80% and never block requests.

Open /dashboard/usage for personal history starting at deployment. One chat request groups model calls made during one Ring request. A session ends after 30 idle minutes. Counts reflect provider-reported tokens, with missing usage flagged. List-price estimates exclude other services, free allowances and discounts. Only the configured owner sees shared Groq tokens per minute and requests per day, as observed on recent provider responses. Countdown expiry requires another response to confirm capacity. No daily token balance is inferred from those headers.

## Google Drive documents

From **Add sources**, select up to 20 documents. Ring filters the picker and rechecks file type, download permission and version on the server. Use **Show more files** to continue a search. A failed document can be retried or removed individually.

| Input | Location in an answer |
| --- | --- |
| Google Docs, DOCX, Markdown, ODT | Section heading when available |
| Google Slides, PPTX, ODP | Slide number |
| Google Sheets, XLSX, XLS, ODS | Worksheet and cell range |
| CSV, TSV | Data row range |
| PDF | Physical page |
| TXT, RTF | Document |

Native Docs, Sheets and Slides export to DOCX, XLSX and PPTX. Spreadsheet indexing includes nonempty worksheets and cached values. Ring does not calculate formulas or guarantee exact spreadsheet aggregations. Refresh older sources to rebuild their index with the new parser.

Uploads are limited to 25 MiB, PDFs to 5 MiB and 50 pages, and Workspace exports to 10 MiB. Other limits include 50,000 rows per workbook, 512 columns, 24,000 tokens and 64 chunks per document. The first limit reached applies. The parser subprocess has a 60-second timeout within the existing 90-second indexing deadline. Only two indexing jobs run per backend process. No additional vector store or migration is needed.

### Optional legacy conversion

On a dedicated Docker-capable worker, build the local image with `docker build -t ring-office-converter:1 backend/legacy-converter`. Set `RING_OFFLINE_OFFICE=1` before starting the backend. The picker only offers binary DOC and PPT when the image is installed. A disposable container uses a read-only root filesystem, a temporary working directory and no network. Never expose a Docker socket to the conversion container. Standard Cloud Run deployments leave this feature off. XLS uses a separate reader and does not need Docker.

## Portfolio demo

Deploy **frontend** as a Next.js project on Vercel and share **/demo**. No environment variables, database, microphone, OAuth client, billing account or API key are required for the typed walkthrough. The page is prerendered. It asks for an email subject, recipient and body, then previews a draft. Replies are scripted. Confirmation keeps the sample in component state until navigation or reload. No mail is sent. Use fictional details. Optional browser speech can use an online recognition provider.

To run it locally with Node 22 or 24:

```sh
cd frontend
npm ci
npm run dev
```

Open [the demo](http://localhost:3000/demo). The dashboard also shows sample records for guests. Live operations require an account.

## Live architecture

| Component | Responsibility |
| --- | --- |
| Next.js 15 | First-party `/api/[...path]` `HttpOnly` cookie session proxy, Google sign-in callback, voice & modular chat UI |
| FastAPI on Python 3.12 | Google OAuth + PKCE login, HS256 JWT + `HttpOnly` cookie verification, encrypted OAuth token storage, structured JSON logging & `/metrics` |
| Prisma Postgres + pgvector | Application data, Fernet-encrypted OAuth tokens, short-lived proposals and 768-d vector search (no inactivity pausing) |
| Groq | Autonomous butler dialogue, speech transcription, PDF/email summarization, and action planning |
| Gemini | 768-dimensional embeddings |
| Optional providers | Google Workspace, Vapi and Brevo |

The application runs without Supabase, Redis, Qdrant, SQLAlchemy, Alembic or a separate worker. The dashboard checks for due reminders every minute while visible. Closing it stops notifications. Briefs are available on demand.

### Local setup

1. Create a **Prisma Postgres** database in your workspace (Free plan includes 2 GB storage, `pgvector`, and no inactivity pausing). Copy its direct `postgres://` connection string.
2. Create a Google OAuth Web Client in Google Cloud Console with two authorized redirect URIs:
   - `http://localhost:3000/auth/callback` (account creation & sign-in, identity-only scopes)
   - `http://localhost:3000/connect/google` (optional Workspace access for Calendar, Drive, Gmail, Tasks)
3. Copy [backend/.env.example](backend/.env.example) to `backend/.env` and set `DATABASE_URL`, `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `FRONTEND_ORIGIN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GROQ_API_KEY`, and `GEMINI_API_KEY`.
4. Apply the schema migration and start the backend:

```sh
cd backend
python -m venv .venv
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
# macOS / Linux alternative
# source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m app.db.migrate
python -m uvicorn app.main:app --port 8000 --reload
```

5. Copy [frontend/.env.example](frontend/.env.example) to `frontend/.env.local`, set `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000`, and start the frontend (`npm run dev`).

GET `/health` checks process liveness and `GET /metrics` exposes per-route request/error counters. See [local API docs](http://localhost:8000/docs).

### Security & architecture

- **Encrypted Workspace tokens at rest:** Google OAuth `access_token` and `refresh_token` rows in `google_tokens` are encrypted via Fernet (`TOKEN_ENCRYPTION_KEY` in production, `enc:v1:...` format) before persistence and rotated seamlessly with `MultiFernet`.
- **First-party `HttpOnly` cookie sessions:** Browser requests go through Next.js same-origin [frontend/app/api/[...path]/route.ts](frontend/app/api/%5B...path%5D/route.ts), which stores the 24-hour HS256 JWT inside an `HttpOnly; SameSite=Lax; Secure` `ring_session` cookie and never writes JWTs to `localStorage`.
- **Modular assistant domain split:** Planning, prompting, and Google Workspace/PDF execution live in `backend/app/services/assistant/{planning,prompting,tools_google}.py`, and the frontend UI is split across `frontend/components/assistant/{useVoiceSession,ChatMessageList,ChatComposer}`.
- **Structured telemetry:** Unhandled exceptions log full structured JSON tracebacks with `request_id` (`X-Request-ID`) and update `/metrics`.

### Connected apps

Google account creation requests identity only (`openid`, `email`, `profile`). **My Apps → Connect Google** opens a separate Workspace consent flow. Enable Drive, Gmail, Calendar, and Tasks APIs in Google Cloud Console and register `http://localhost:3000/connect/google` (and the production URL). The API uses PKCE and single-use state bound to the signed-in user. Connection settings gate individual services; Disconnect removes the local token (preserving local tasks). External OAuth apps in Testing mode normally receive [seven-day refresh tokens](https://developers.google.com/identity/protocols/oauth2) for Workspace scopes.

`BREVO_API_KEY` and `BREVO_SENDER` are optional for on-demand email briefs.

| Assistant target | Supported operations |
| --- | --- |
| Memory | Search previously saved conversation chunks by meaning |
| Drive | Search by name, read text or Google Docs, create a text file, rename, move to trash |
| Gmail | Search, read, send, move to trash, list/read/create/replace/delete drafts |
| Primary calendar | List upcoming events, create, rename, delete |
| Tasks | List/search tasks & Google Task lists, sync two-way with Google Tasks, create, update, complete, reopen, move lists, delete |

Use **Talk to Ring**. Ask for a search first, then copy the returned ID into the follow-up request. A missing recipient, ID or other required field prompts a question. The model proposes a single operation. Review every field before confirming, especially recipients and deletions. Confirm and Cancel consume the server-side proposal once (10-minute expiry).

### Voice and memory

Browser voice uses speech recognition and speech synthesis in supported browsers over HTTPS or localhost. It listens again after a spoken answer and pauses at action review. Text works without microphone access. Live dialogue uses Groq even when browser speech is free.

For optional Vapi calls, set `NEXT_PUBLIC_VAPI_PUBLIC_KEY` and `NEXT_PUBLIC_VAPI_ASSISTANT_ID` and configure an assistant with `{{system_context}}` in its system prompt. [Vapi charges](https://vapi.ai/pricing) are separate.

## Deployment & CI/CD

See [DEPLOYMENT.md](DEPLOYMENT.md) for complete step-by-step instructions covering:
- **$0/month no-pause architecture** (Prisma Postgres + Vercel Hobby + Cloud Run scale-to-zero)
- Manual Cloud Run and Vercel deployment commands
- Automated GitHub Actions CI/CD pipelines:
  - [.github/workflows/deploy-backend.yml](.github/workflows/deploy-backend.yml) (pytest + PGlite/pgvector smoke test + Prisma Postgres migration + Cloud Run deploy)
  - [.github/workflows/deploy-frontend.yml](.github/workflows/deploy-frontend.yml) (lint + build + Vercel production deploy)

## Verification

- **Backend unit & contract tests**: from `backend/`, run `python -m pytest -q` with `requirements-dev.txt` installed. Tests cover JWT/cookie auth, token encryption & key rotation, PKCE OAuth login/Workspace flows (with HTTP client calls mocked), structured JSON exception logging & `/metrics`, ordinal reference resolution, Drive PDF & Gmail tool contracts, and Hybrid RAG retrieval.
- **Database & pgvector**: from the repository root, install `npm install --prefix db/tests --no-save @electric-sql/pglite @electric-sql/pglite-pgvector` and run `node db/tests/smoke.mjs` against real SQL migrations and pgvector indexes.
- **Frontend**: from `frontend/`, run `npm ci`, `npm run lint`, `node --experimental-strip-types --test voice.test.mjs`, and `npm run build`.
- **Live E2E**: OAuth consent, Gmail/Drive/Calendar mutations, and Vapi voice against real Google credentials remain manually/browser-verified against staging/production deploys rather than executed in offline CI.
- **Demo**: open `/demo`, enter a subject, recipient and body, confirm the draft, and reload (it resets cleanly without network calls).


### Personalization and recall

Ring learns enduring facts, preferences, named people, and projects into a silent background `persona` profile (`memory_profiles`) while keeping casual conversation separate from explicit task/reminder creation.

Search combines keyword and embedding matches (`memory_vectors`) from indexed chats and explicitly saved memories. Keyword fallback also covers unindexed user lines if embedding requests fail. Free hands-free mode uses browser audio and Groq quotas. Vapi calls are optional and billed separately.
