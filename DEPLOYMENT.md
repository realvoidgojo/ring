# Deploy Ring from Windows

Use Windows PowerShell. Start with the frontend so you know the production domain before configuring Google. The current checkout uses Prisma Postgres, pgvector and direct Google OAuth. No Supabase project is needed.

## 1. Publish the portfolio first

1. Sign in to [Vercel](https://vercel.com/new) and import the GitHub repository on branch `main`.
2. Choose Next.js, set **Root Directory** to `frontend`, leave environment variables empty and deploy. Use the default build settings.
3. Copy the stable production origin from **Domains**, such as `https://ring-example.vercel.app`. Avoid a per-commit preview URL. Open `/demo` in a private window and confirm you can create and cancel a sample draft.

**Stop here for a showcase only.** The scripted demo requires no live accounts, database or paid APIs. For live functionality, continue below. [Vercel Hobby](https://vercel.com/pricing) is for personal, noncommercial use.

## 2. Create the live database

Create a free database in a signed-in [Prisma workspace](https://console.prisma.io/). Choose a region near your API. Copy the **direct TCP** PostgreSQL URL including SSL parameters. It must start with postgres:// or postgresql://. Avoid an unclaimed temporary database or an Accelerate URL.

From your computer, use the uv installation already on this machine. This applies the SQL in [001_initial.sql](backend/migrations/001_initial.sql) to the database you enter. Use an empty project for the first deployment. Back up existing data before applying schema changes. The migration runner executes all SQL files on every invocation.

```powershell
Set-Location C:\Users\Dirha\Desktop\ring\backend
$secureUrl = Read-Host "Prisma direct URL" -AsSecureString
$env:DATABASE_URL = [System.Net.NetworkCredential]::new("", $secureUrl).Password
try {
    uv run --no-project --python 3.12 --with-requirements requirements.txt python -m app.db.migrate
    if ($LASTEXITCODE -ne 0) { throw "Migration failed" }
} finally {
    Remove-Item Env:DATABASE_URL
    Remove-Variable secureUrl
}
```

Continue after seeing `Applied 001_initial.sql`. Keep the URL in a password manager for step 5.

## 3. Prepare Google Cloud

Create or choose a [Google Cloud project](https://console.cloud.google.com/), link a billing account and set a budget alert. Alerts are not a spending cap. Install the [Google Cloud CLI for Windows](https://docs.cloud.google.com/sdk/docs/install-sdk), then reopen PowerShell. Use the same terminal for steps 3–7. Replace the two example values below.

```powershell
Set-Location C:\Users\Dirha\Desktop\ring
$Project = "YOUR-GCP-PROJECT-ID"
$Site = "https://YOUR-SITE.vercel.app"
$Region = "us-central1"
gcloud auth login
gcloud config set project $Project
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com iam.googleapis.com calendar-json.googleapis.com drive.googleapis.com gmail.googleapis.com
gcloud iam service-accounts create ring-runtime --display-name="Ring API"
$Runtime = "ring-runtime@$Project.iam.gserviceaccount.com"
```

Use the project ID, not the display name. Keep the site origin free of trailing slashes. Create the runtime account only once. For a restricted project, ask its admin to grant the [source deployment permissions](https://docs.cloud.google.com/run/docs/deploying-source-code) including Cloud Run Builder on the actual build service account. The runtime account is separate.

## 4. Configure Google account creation and Workspace

In the same project, open [Google Auth Platform](https://console.cloud.google.com/auth/overview). Configure Branding with your support email. Set Audience to External and Testing and add yourself as a test user. Under Data Access configure identity, Calendar, Drive and Gmail permissions for the features you use. Create a **Web application** OAuth client under Clients.

Print the three exact values below. Add the first to **Authorized JavaScript origins** and the last two to **Authorized redirect URIs**.

```powershell
$Site
"$Site/auth/callback"
"$Site/connect/google"
```

For local development only, repeat with http://localhost:3000. Both callbacks belong to the frontend. Sign-in requests identity only. Connecting Workspace in My Apps requests separate permissions. Keep the client ID and secret for step 5. External testing grants for Workspace normally [expire after seven days](https://developers.google.com/identity/protocols/oauth2). Reconnect when needed.

## 5. Store the six backend secrets

Generate a random session signing key locally. Keep the output private and reuse it across revisions.

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

In [Secret Manager](https://console.cloud.google.com/security/secret-manager), create each secret in the same project. Paste only its value, without quotes or a variable name. The deployment below expects all six.

| Secret name | Value |
| --- | --- |
| ring-database-url | Direct PostgreSQL URL from step 2 |
| ring-auth-secret | Random signing key generated above |
| ring-google-client-id | Google web client ID |
| ring-google-client-secret | Google web client secret |
| ring-groq | API key from [Groq](https://console.groq.com/keys) |
| ring-gemini | API key from [Google AI Studio](https://aistudio.google.com/apikey) |

Grant [secret access](https://docs.cloud.google.com/run/docs/configuring/services/secrets) only on these secrets.

```powershell
$Secrets = @("ring-database-url","ring-auth-secret","ring-google-client-id","ring-google-client-secret","ring-groq","ring-gemini")
foreach ($Name in $Secrets) {
    gcloud secrets add-iam-policy-binding $Name --member="serviceAccount:$Runtime" --role="roles/secretmanager.secretAccessor"
    if ($LASTEXITCODE -ne 0) { throw "Secret permission failed for $Name" }
}
```

## 6. Deploy the API from the local repository root

The source upload uses backend/.gcloudignore and backend/.dockerignore. Keep credentials out of the source tree. Confirm both app and migrations are included. This initial deployment sets the service environment and secret bindings. Preserve any extra settings when redeploying an existing service.

```powershell
Set-Location C:\Users\Dirha\Desktop\ring
$Config = "FRONTEND_ORIGIN=$Site,GOOGLE_LOGIN_REDIRECT_URI=$Site/auth/callback,GOOGLE_REDIRECT_URI=$Site/connect/google,NOTION_REDIRECT_URI=$Site/connect/notion"
$Bindings = "DATABASE_URL=ring-database-url:latest,AUTH_SECRET=ring-auth-secret:latest,GROQ_API_KEY=ring-groq:latest,GEMINI_API_KEY=ring-gemini:latest,GOOGLE_CLIENT_ID=ring-google-client-id:latest,GOOGLE_CLIENT_SECRET=ring-google-client-secret:latest"
gcloud run deploy ring-api --source backend --project $Project --region $Region --service-account $Runtime --allow-unauthenticated --min-instances 0 --max-instances 1 --cpu 1 --memory 512Mi --concurrency 10 --timeout 120 --cpu-throttling --set-env-vars $Config --set-secrets $Bindings
if ($LASTEXITCODE -ne 0) { throw "Deployment failed" }
$Api = gcloud run services describe ring-api --project $Project --region $Region --format="value(status.url)"
$Api
Invoke-RestMethod "$Api/health"
```

Allow creation of the source deployment repository if prompted. Expect status awake. This checks process liveness only. Public HTTP access lets browsers reach login. Protected routes still require a session.

## 7. Connect Vercel and verify the live app

In Vercel → Project → Settings → [Environment Variables](https://vercel.com/docs/environment-variables), add **NEXT_PUBLIC_API_BASE_URL** for Production. Paste the printed Cloud Run URL without /api or a trailing slash. Redeploy the latest production deployment. Never put private credentials in NEXT_PUBLIC variables.

1. Open the production domain in a private window. Try /demo, then /login. Sign in with your Google test account.
2. Create a task, reload the page and verify it persists. Save a conversation and check memory search.
3. In My Apps connect Google. Search for a test file, preview a draft and cancel before testing real writes. Check that disconnecting prevents access.
4. If Google reports redirect_uri_mismatch, compare the exact production domain and callback paths in steps 4 and 6. For browser CORS errors compare FRONTEND_ORIGIN with the address bar. A failed database query can coexist with a healthy /health endpoint.

Optional after the first successful deployment: Vapi uses NEXT_PUBLIC_VAPI_PUBLIC_KEY and NEXT_PUBLIC_VAPI_ASSISTANT_ID on Vercel. Notion needs backend NOTION_CLIENT_ID and NOTION_CLIENT_SECRET plus the frontend /connect/notion callback. Brevo needs BREVO_API_KEY and BREVO_SENDER. Leave unused integrations unset.

[Prisma](https://www.prisma.io/postgres/free-postgresql-hosting) advertises no database wake-up delay for idle databases. [Cloud Run](https://cloud.google.com/run/pricing) with zero minimum instances can start cold and usage beyond free allowances can cost money. The static /demo avoids both dependencies.

## 8. Optional automation after manual verification

Vercel Git integration already redeploys pushes. Avoid enabling a second frontend deployment path. Before enabling backend automation, push the local Docker ignore fix and ensure the workflow uses the same runtime service account and secrets. Skip this entire section for manual deployments.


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
