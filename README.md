# RescueGrid AI – Emergency Logistics Swarm

**PROMPTWARS – PS 02:** *Autonomous Emergency Response & Supply Chain Logistics Swarm*

RescueGrid AI is an emergency operations command center and multi-agent logistics coordination system designed for floods and major supply disruptions. Five specialised TypeScript agents collaborate in a deterministic, Zod-validated pipeline to assess incidents, rank priority, allocate regional inventory, plan safe non-blocked routes, and propose relief orders for human-in-the-loop operator approval.

---

## Architecture & Tech Stack

- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, optional Google Maps JS API (with interactive SVG fallback map)
- **Backend:** Express, TypeScript, Zod validation, Helmet security headers, operator-only opaque sessions, CSRF checks, and bounded sliding-window rate limiting
- **Multi-Agent Swarm (`server/agents/`):**
  1. `SituationAwarenessAgent` — scans active emergencies, weather, and hazardous/blocked corridors
  2. `DemandPriorityAgent` — deterministically scores (0–100) and ranks affected regions with transparent rationale
  3. `SupplyInventoryAgent` — allocates stock across feasible operational suppliers (supports multi-supplier splitting; never exceeds stock or mutates live state during planning)
  4. `FleetRouteAgent` — runs Dijkstra shortest-safe-path routing (excluding blocked roads, penalizing hazardous roads) within vehicle capacity and reservation constraints
  5. `LogisticsCoordinatorAgent` — synthesizes feasible `ProposedReliefPlan`s for operator approval/rejection with atomic revalidation
- **Testing:** Vitest, Supertest, Testing Library (`jsdom`)
- **Container:** Multi-stage Node 22 Alpine `Dockerfile` for Google Cloud Run

---

## Simulated vs. Live Google Services Modes

RescueGrid AI runs **100% deterministically in Demonstration Mode without external API keys**:

| Service | Unconfigured / Fallback Mode | Live Mode (Optional Env Var) |
| --- | --- | --- |
| **Maps** | Interactive SVG Operational Map | Google Maps JS API (`VITE_GOOGLE_MAPS_API_KEY`) |
| **Routing** | Undirected Dijkstra over scenario corridors | A Google Routes adapter exists, but the planner does not call it; a configured key is not reported as active. Enabling route calls requires an explicit billing review. |
| **AI Briefing** | Deterministic summary from scenario counts | Gemini 2.0 Flash (`GEMINI_API_KEY`, server-side) |

> **Demo Limitation:** Scenario data, plans, agent events, rate-limit buckets, and operator sessions are process-local and in-memory. A Cloud Run restart, replacement, or scale-to-zero resets the scenario and signs operators out. Multiple instances do not share state or sessions; configure one maximum instance and request concurrency of one for this demo. This is predictable demo behavior, not durable production storage.

With more than one Cloud Run instance, requests can reach divergent copies of scenario state and a login cookie may fail on another instance. Restarts and container replacement discard all mutations. A single instance with concurrency one queues simultaneous Cloud Run requests, but does not provide durable storage or cross-process transactions. A future durable deployment should put scenario, plan, and event operations behind a repository interface and use Firestore transactions/version checks; no persistence adapter or cloud resource is enabled for this demo.

### Optional service configuration checklist

- The simulated map, local route graph, and deterministic briefing work without keys.
- Set `OPERATOR_PASSWORD` on the server to enable mutations. Production startup fails unless it is at least 16 characters. Keep it in Secret Manager, not in frontend build variables.
- `VITE_GOOGLE_MAPS_API_KEY` is a browser-visible Maps JavaScript API key; restrict it by HTTP referrer and API before building with it.
- `GEMINI_API_KEY` is server-side and is used only when an operator requests a briefing. That request may incur provider charges.
- `GOOGLE_ROUTES_API_KEY` is server-side. A Routes adapter exists, but the planner does not call it; proposed plans and their route estimates remain scenario-graph simulation.
- Do not add a key, enable billing, or trigger provider calls without explicit approval.

---

## Local Development & Testing

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure local operator access and optional services:**
   ```bash
   cp .env.example .env
   ```
   Set `OPERATOR_PASSWORD` to a private password (16+ characters for production). Leave Google keys empty for fallback/simulation mode. Never commit `.env`.
3. **Run in development mode** (Express `:8080` + Vite `:5173`):
   ```bash
   npm run dev
   ```
4. **Run verification checks:**
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```

---

## Google Cloud Run Deployment Guide

Deployment is documented only; no Google Cloud resources or deployments have been created.

#### Required configuration

- `NODE_ENV=production`
- `OPERATOR_PASSWORD` from Secret Manager; at least 16 characters. Never put it in a Docker build argument or browser variable.
- Cloud Run supplies `PORT`; the server listens on `0.0.0.0`.
- Optional `GEMINI_API_KEY` and `GOOGLE_ROUTES_API_KEY` should also use Secret Manager. Gemini is called only for an operator-requested briefing. The route adapter is not used by the planner.
- Optional `VITE_GOOGLE_MAPS_API_KEY` is public by design. Supply it as a Docker build argument and restrict it to your Cloud Run HTTPS referrer and Maps JavaScript API. The same value may be set as a Cloud Run environment variable for accurate service-status reporting. Leaving it unset uses the simulated map.

#### APIs and permissions

For the documented image-based deployment, enable `run.googleapis.com`, `artifactregistry.googleapis.com`, `cloudbuild.googleapis.com`, `secretmanager.googleapis.com`, and `iam.googleapis.com` for runtime service-account setup. Cloud Build is needed only if using `gcloud builds submit`; Secret Manager is recommended for the operator password.

The deploying identity needs Cloud Run deployment and service-account impersonation permissions (typically `roles/run.admin` and `roles/iam.serviceAccountUser`), permission to submit builds (`roles/cloudbuild.builds.editor`), and permission to upload images (`roles/artifactregistry.writer`; `roles/artifactregistry.admin` only to create a repository). The Cloud Build service account must also be able to write to the repository. The Cloud Run runtime service account needs `roles/secretmanager.secretAccessor` on only the secrets it uses. Enabling APIs requires `roles/serviceusage.serviceUsageAdmin`.

Provisioning examples (run only after approving cloud resource creation):

```powershell
$PROJECT_ID = "YOUR_PROJECT_ID"
$REGION = "asia-south1"
$REPOSITORY = "rescuegrid"
gcloud auth login
gcloud config set project $PROJECT_ID
gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com iam.googleapis.com --project $PROJECT_ID
gcloud artifacts repositories create $REPOSITORY --repository-format=docker --location=$REGION --project $PROJECT_ID
gcloud iam service-accounts create rescuegrid-runtime --project $PROJECT_ID
gcloud secrets create rescuegrid-operator-password --replication-policy=automatic --project $PROJECT_ID
$operatorPassword = Read-Host "Enter a private 16+ character operator password"
$operatorPassword | gcloud secrets versions add rescuegrid-operator-password --data-file=- --project $PROJECT_ID
gcloud secrets add-iam-policy-binding rescuegrid-operator-password --member="serviceAccount:rescuegrid-runtime@$PROJECT_ID.iam.gserviceaccount.com" --role=roles/secretmanager.secretAccessor --project $PROJECT_ID
```

Maps JavaScript API, Routes API, and Gemini API are optional; do not enable them unless their integration is deliberately configured and billing reviewed. The planner currently uses simulated routing even if a Routes key exists.

#### Build, test, and deploy

Use a private Artifact Registry repository. The following commands are examples; substitute your project, region, repository, runtime service account, and previously created Secret Manager secret. For users and evaluators in India, `asia-south1` (Mumbai) is a reasonable starting region; otherwise use a region close to the operators and check local pricing.

```powershell
$PROJECT_ID = "YOUR_PROJECT_ID"
$REGION = "asia-south1"
$REPOSITORY = "rescuegrid"
$RUNTIME_SA = "rescuegrid-runtime@$PROJECT_ID.iam.gserviceaccount.com"
$IMAGE = "$REGION-docker.pkg.dev/$PROJECT_ID/$REPOSITORY/rescuegrid-ai:latest"

docker build -t rescuegrid-ai:local .
$env:OPERATOR_PASSWORD = Read-Host "Enter a private 16+ character local operator password"
docker run --rm -d --name rescuegrid-ai-local -p 8080:8080 -e NODE_ENV=production --env OPERATOR_PASSWORD rescuegrid-ai:local
try {
  Invoke-RestMethod http://localhost:8080/api/health
} finally {
  docker stop rescuegrid-ai-local
  Remove-Item Env:\OPERATOR_PASSWORD
}

gcloud builds submit --tag $IMAGE .
gcloud run deploy rescuegrid-ai `
  --image $IMAGE `
  --region $REGION `
  --allow-unauthenticated `
  --port 8080 `
  --service-account $RUNTIME_SA `
  --set-env-vars NODE_ENV=production `
  --set-secrets OPERATOR_PASSWORD=rescuegrid-operator-password:latest `
  --min 0 `
  --max 1 `
  --concurrency 1 `
  --memory 512Mi `
  --cpu 1
```

Expected local startup includes `Server listening on http://0.0.0.0:8080 (production)`; the health request returns an object with `status: ok` and `environment: production`. Do not reuse the local test password for deployment.

`--allow-unauthenticated` makes read-only scenario data available to evaluators; application-level operator sessions protect all state-changing API requests. `--max 1` avoids split in-memory state and `--concurrency 1` avoids overlapping requests to that state. `--min 0` permits scale-to-zero, which also resets the demo state and sessions. The service URL will resemble `https://rescuegrid-ai-<hash>-<region-code>.a.run.app`.

For local verification, expect `/api/health` to return `{"status":"ok","environment":"production",...}`. Sign in through the browser with the configured operator password; confirm the cookie is HttpOnly and Secure, run coordination, and verify an unauthenticated mutation receives `401` while a signed-in operator can mutate with the CSRF token. Restarting the local container should reset the scenario and require a new sign-in.

Cloud Run, Cloud Build, Artifact Registry, Secret Manager, and optional Google API usage may incur charges. `min 0` and one instance reduce idle/demo costs but do not guarantee zero cost. Review regional pricing, set a budget and billing alerts, and restrict optional API keys. No APIs, billing settings, keys, or resources were changed for this work.

#### Post-deployment verification

1. `GET /api/health` returns `status: ok` and `environment: production`.
2. Dashboard, map fallback, and agent/plans read endpoints load without operator login.
3. Operator login succeeds; browser cookie is `HttpOnly`, `Secure`, `SameSite=Strict`, and host-only.
4. An unauthenticated mutation returns `401`; missing/invalid CSRF and cross-origin mutations return `403`.
5. Authenticated coordination and a scenario disruption work; plan approval/rejection still requires deliberate operator action.
6. Reset the scenario and verify the seed state returns. Restart or scale-to-zero behavior should be treated as a fresh demo, not durable recovery.

---

## Competition Submission Checklist

- Public GitHub repository URL ending in `.git`
- Single branch (`main`)
- Repository size under 10 MB (`node_modules/` and `dist/` excluded via `.gitignore`)
- Valid Google Cloud Run URL

### Suggested LinkedIn Post Summary
> Built **RescueGrid AI** for **PROMPTWARS (PS 02: Autonomous Emergency Response & Supply Chain Logistics Swarm)** — a full-stack emergency logistics command center powered by a 5-agent TypeScript coordination pipeline (Situation Awareness, Demand Priority, Supply Inventory, Fleet & Route Optimisation, and Logistics Coordinator) with human-in-the-loop approval, interactive disruption simulation, fallback operational mapping, and Google Cloud Run readiness.
