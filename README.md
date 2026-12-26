# Ring

Ring automatically indexes each completed chat turn for recall. New chat waits for pending saves and opens a fresh session. Tasks, reminders and memory graph entries require an explicit request and confirmation in chat. Saving or closing a conversation never creates those items. A signed-in user can also review a proposed action before Ring uses a connected Google Workspace account.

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
| Next.js 15 | Browser interface, Google sign-in callback, voice and action review |
| FastAPI on Python 3.12 | Google OAuth + PKCE login, HS256 JWT verification, provider execution |
| Prisma Postgres + pgvector | Application data, OAuth tokens, short-lived proposals and 768-d vector search (no inactivity pausing) |
| Groq | Dialogue, speech transcription and action planning |
| Gemini | 768-dimensional embeddings |
| Optional providers | Google Workspace, Vapi and Brevo |

The application runs without Supabase, Redis, Qdrant, SQLAlchemy, Alembic or a separate worker. The dashboard checks for due reminders every minute while visible. Closing it stops notifications. Briefs are available on demand.

### Local setup

1. Create a **Prisma Postgres** database in your workspace (Free plan includes 2 GB storage, `pgvector`, and no inactivity pausing). Copy its direct `postgres://` connection string.
2. Create a Google OAuth Web Client in Google Cloud Console with two authorized redirect URIs:
   - `http://localhost:3000/auth/callback` (account creation & sign-in, identity-only scopes)
   - `http://localhost:3000/connect/google` (optional Workspace access for Calendar, Drive, Gmail)
3. Copy [backend/.env.example](backend/.env.example) to `backend/.env` and set `DATABASE_URL`, `AUTH_SECRET`, `FRONTEND_ORIGIN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GROQ_API_KEY`, and `GEMINI_API_KEY`.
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

GET `/health` checks process liveness only. See [local API docs](http://localhost:8000/docs).

### Connected apps

Google account creation requests identity only (`openid`, `email`, `profile`). **My Apps → Connect Google** opens a separate Workspace consent flow. Enable Drive, Gmail and Calendar APIs in Google Cloud Console and register `http://localhost:3000/connect/google` (and the production URL). The API uses PKCE and single-use state bound to the signed-in user. Connection settings gate individual services; Disconnect removes the local token. External OAuth apps in Testing mode normally receive [seven-day refresh tokens](https://developers.google.com/identity/protocols/oauth2) for Workspace scopes.

`BREVO_API_KEY` and `BREVO_SENDER` are optional for on-demand email briefs.

| Assistant target | Supported operations |
| --- | --- |
| Memory | Search previously saved conversation chunks by meaning |
| Drive | Search by name, read text or Google Docs, create a text file, rename, move to trash |
| Gmail | Search, read, send, move to trash, list/read/create/replace/delete drafts |
| Primary calendar | List upcoming events, create, rename, delete |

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

- **Backend**: from `backend/`, run `python -m pytest -q` with `requirements-dev.txt` installed (provider calls are mocked).
- **Database & pgvector**: from the repository root, install `npm install --prefix db/tests --no-save @electric-sql/pglite @electric-sql/pglite-pgvector` and run `node db/tests/smoke.mjs`.
- **Frontend**: from `frontend/`, run `npm ci`, `npm audit`, `npm run lint`, and `npm run build`.
- **Demo**: open `/demo`, enter a subject, recipient and body, confirm the draft, and reload (it resets cleanly without network calls).


### Personalization and recall

Ring derives preferences from short first-person statements in saved chat messages. A matching statement must occur on at least three separate UTC days within 90 days. Only the most recent twelve qualifying statements are used. Previously inferred profiles are left in storage and excluded from new recommendations. Deleting the supporting chats changes the next lookup.

Search combines keyword and embedding matches from indexed chats and explicitly saved memories. Keyword fallback also covers unindexed user lines if embedding requests fail. Free hands-free mode uses browser audio and Groq quotas. Vapi calls are optional and billed separately.
