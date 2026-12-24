# Ring Deployment Guide ($0 / No-Pause Showcase & Live Stack)

This guide covers deploying Ring on a **$0/month personal/portfolio architecture** that stays online without database pausing after months of inactivity:

- **Database**: [Prisma Postgres](https://www.prisma.io/postgres/free-postgresql-hosting) (Free tier: 2 GB storage, 200k SQL operations/month, `pgvector` included, zero database cold starts, **no inactivity pausing** for databases created in a signed-in workspace).
- **Frontend**: [Vercel Hobby](https://vercel.com/pricing) ($0 for personal, non-commercial use; static `/demo` runs entirely in the browser even if backend APIs are asleep).
- **Backend**: [Google Cloud Run](https://cloud.google.com/run/pricing) (Request-based billing, `--min-instances 0`, `--max-instances 1`, stays within Google Cloud monthly free allowances for low traffic).
- **Authentication**: Direct **Google OAuth 2.0 + PKCE** with HS256 JWT sessions (`PyJWT`). No Supabase dependency.

> [!NOTE]
> Prisma Postgres eliminates **database** cold starts and pausing. Cloud Run configured with `--min-instances 0` can still have a brief cold start on the first API call after idle. The `/demo` showcase route on Vercel is statically prerendered and loads instantaneously without calling the backend.

---

## 1. Create Prisma Postgres Database (with pgvector)

1. Sign in to [Prisma Data Platform](https://console.prisma.io/) (create the database inside your signed-in workspace so it has no 72-hour expiration or inactivity pause).
2. Create a new **Prisma Postgres** project on the **Free** plan in a region close to your Cloud Run region (for example, `us-east-1` / `us-central1`).
3. Copy the **direct PostgreSQL connection string** (`postgres://...` or `postgresql://...`, not a Prisma Accelerate `prisma+postgres://` proxy URL).
4. Apply the schema and `pgvector` extension from `backend/`:

```sh
cd backend
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS/Linux:        source .venv/bin/activate
python -m pip install -r requirements.txt
set DATABASE_URL=postgres://...   # use export DATABASE_URL=... on macOS/Linux
python -m app.db.migrate
```

This runs [backend/migrations/001_initial.sql](backend/migrations/001_initial.sql), enabling `vector` and creating `users`, `conversations`, `tasks`, `reminders`, `briefings`, `google_tokens`, `notion_tokens`, `pending_requests`, `memory_profiles`, `memory_vectors`, and `match_vectors(...)`.

---

## 2. Configure Google OAuth (Account Sign-In + Workspace Apps)

Ring uses **one** Google OAuth Web Client with **two** separate flows:

1. **Account Creation / Sign-In** (`/auth/callback`) — requests identity-only scopes (`openid`, `email`, `profile`).
2. **Google Workspace Connection** (`/connect/google`) — requests Calendar, Drive, and Gmail scopes only when the user clicks **Connect Google** in **My Apps**.

### Google Cloud Console setup

1. Open [Google Cloud Console → APIs & Services](https://console.cloud.google.com/apis/dashboard).
2. Enable **Google Calendar API**, **Google Drive API**, and **Gmail API** (only needed if you connect Workspace apps).
3. Configure the **OAuth consent screen** (External → Testing during personal/portfolio use, and add your Google account(s) under **Test users**).
4. Under **Credentials → Create Credentials → OAuth client ID → Web application**:
   - **Authorized JavaScript origins**:
     - `http://localhost:3000`
     - `https://YOUR-SITE.vercel.app`
   - **Authorized redirect URIs**:
     - `http://localhost:3000/auth/callback`
     - `http://localhost:3000/connect/google`
     - `https://YOUR-SITE.vercel.app/auth/callback`
     - `https://YOUR-SITE.vercel.app/connect/google`
5. Save your `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

> [!IMPORTANT]
> External Google OAuth apps in **Testing** mode issue Workspace refresh tokens that expire after **7 days** ([Google OAuth docs](https://developers.google.com/identity/protocols/oauth2)). Account sign-in works anytime, and Workspace can be reconnected in **My Apps**.

---

## 3. Generate Secrets & Gather Provider Keys

Generate a strong `AUTH_SECRET` (at least 32 random bytes):

```sh
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Gather free-tier API keys:
- `GROQ_API_KEY`: from [Groq Console](https://console.groq.com/) (free quota)
- `GEMINI_API_KEY`: from [Google AI Studio](https://aistudio.google.com/) (free embedding quota)
- Optional: `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET`, `BREVO_API_KEY`, `BREVO_SENDER`

---

## 4. Deploy Backend to Google Cloud Run

### First-time Google Cloud setup

1. Enable **Cloud Run**, **Cloud Build**, **Artifact Registry**, and **Secret Manager** APIs in your GCP project.
2. Set a GCP Billing Budget alert (e.g. \$1) for safety.
3. Store secrets in Secret Manager:

```sh
printf '%s' "$DATABASE_URL"         | gcloud secrets create ring-database-url --data-file=-
printf '%s' "$AUTH_SECRET"          | gcloud secrets create ring-auth-secret --data-file=-
printf '%s' "$GROQ_API_KEY"         | gcloud secrets create ring-groq --data-file=-
printf '%s' "$GEMINI_API_KEY"       | gcloud secrets create ring-gemini --data-file=-
printf '%s' "$GOOGLE_CLIENT_ID"     | gcloud secrets create ring-google-client-id --data-file=-
printf '%s' "$GOOGLE_CLIENT_SECRET" | gcloud secrets create ring-google-client-secret --data-file=-
```

4. Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on those secrets.
5. Deploy from the repository root:

```sh
gcloud run deploy ring-api \
  --source backend \
  --region us-central1 \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 1 \
  --cpu 1 \
  --memory 512Mi \
  --concurrency 10 \
  --timeout 120 \
  --cpu-throttling \
  --set-env-vars "FRONTEND_ORIGIN=https://YOUR-SITE.vercel.app,GOOGLE_LOGIN_REDIRECT_URI=https://YOUR-SITE.vercel.app/auth/callback,GOOGLE_REDIRECT_URI=https://YOUR-SITE.vercel.app/connect/google,NOTION_REDIRECT_URI=https://YOUR-SITE.vercel.app/connect/notion" \
  --set-secrets "DATABASE_URL=ring-database-url:latest,AUTH_SECRET=ring-auth-secret:latest,GROQ_API_KEY=ring-groq:latest,GEMINI_API_KEY=ring-gemini:latest,GOOGLE_CLIENT_ID=ring-google-client-id:latest,GOOGLE_CLIENT_SECRET=ring-google-client-secret:latest"
```

6. Verify the deployed service URL: `curl https://YOUR-CLOUD-RUN-URL/health` should return `{"status":"awake",...}`.

---

## 5. Deploy Frontend to Vercel

1. Import the repository in [Vercel](https://vercel.com/new).
2. Set **Root Directory** to `frontend`.
3. Set Environment Variables (only needed for the live app; `/demo` works with all variables blank):
   - `NEXT_PUBLIC_API_BASE_URL` = `https://YOUR-CLOUD-RUN-URL` (no trailing slash or `/api`)
   - Optional: `NEXT_PUBLIC_VAPI_PUBLIC_KEY`, `NEXT_PUBLIC_VAPI_ASSISTANT_ID`, `NEXT_PUBLIC_NOTION_PARENT_PAGE_ID`
4. Deploy. Update `FRONTEND_ORIGIN` (and Google OAuth redirect URIs) if your Vercel domain changed.

---

## 6. Configure GitHub Actions CI/CD

Two workflows are included in `.github/workflows/`:

- [deploy-backend.yml](.github/workflows/deploy-backend.yml): Runs `pytest` + PGlite/pgvector migration smoke test on PRs and pushes; on `main` (when `GCP_PROJECT_ID` is set), applies DB migrations and deploys `backend/` to Cloud Run.
- [deploy-frontend.yml](.github/workflows/deploy-frontend.yml): Runs `npm ci`, `npm run lint`, and `npm run build` on PRs and pushes; on `main` (when `VERCEL_TOKEN` is set), builds and deploys `frontend/` to Vercel.

### Required GitHub Repository Variables (`Settings → Secrets and variables → Actions → Variables`)

| Variable | Example | Used by |
| --- | --- | --- |
| `GCP_PROJECT_ID` | `my-ring-project` | Backend deploy |
| `GCP_REGION` | `us-central1` | Backend deploy (optional, defaults to `us-central1`) |
| `CLOUD_RUN_SERVICE` | `ring-api` | Backend deploy (optional, defaults to `ring-api`) |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/123/locations/global/workloadIdentityPools/github/providers/github` | Backend deploy (OIDC) |
| `GCP_SERVICE_ACCOUNT` | `github-deployer@my-ring-project.iam.gserviceaccount.com` | Backend deploy (OIDC) |
| `FRONTEND_ORIGIN` | `https://your-site.vercel.app` | Backend CORS & OAuth redirects |
| `NEXT_PUBLIC_API_BASE_URL` | `https://ring-api-xxxx.a.run.app` | Frontend build |
| `NEXT_PUBLIC_VAPI_PUBLIC_KEY` | *(optional)* | Frontend build |
| `NEXT_PUBLIC_VAPI_ASSISTANT_ID` | *(optional)* | Frontend build |
| `NEXT_PUBLIC_NOTION_PARENT_PAGE_ID` | *(optional)* | Frontend build |

### Required GitHub Repository Secrets (`Settings → Secrets and variables → Actions → Secrets`)

| Secret | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Backend deploy | Prisma Postgres direct TCP URL for `app.db.migrate` |
| `VERCEL_TOKEN` | Frontend deploy | Vercel Personal Access Token |
| `VERCEL_ORG_ID` | Frontend deploy | From `.vercel/project.json` or Vercel Team/Account settings |
| `VERCEL_PROJECT_ID` | Frontend deploy | From `.vercel/project.json` or Vercel Project settings |

> [!TIP]
> Grant the `GCP_SERVICE_ACCOUNT` used by GitHub Actions `roles/run.admin`, `roles/cloudbuild.builds.editor`, `roles/artifactregistry.writer`, `roles/iam.serviceAccountUser`, and `roles/storage.admin` (for `gcloud run deploy --source`). Leave `GCP_PROJECT_ID` or `VERCEL_TOKEN` unset while testing CI-only on forks.
