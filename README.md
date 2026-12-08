# RescueGrid AI – Emergency Logistics Swarm

**PROMPTWARS – PS 02:** *Autonomous Emergency Response & Supply Chain Logistics Swarm*

RescueGrid AI is an emergency operations command center and multi-agent logistics coordination system designed for floods and major supply disruptions. Five specialised TypeScript agents collaborate in a deterministic, Zod-validated pipeline to assess incidents, rank priority, allocate regional inventory, plan safe non-blocked routes, and propose relief orders for human-in-the-loop operator approval.

---

## Architecture & Tech Stack

- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, optional Google Maps JS API (with interactive SVG fallback map)
- **Backend:** Express, TypeScript, Zod validation, Helmet security headers, sliding-window rate limiting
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
| **Routing** | Undirected Dijkstra over scenario corridors | Google Routes API (`GOOGLE_ROUTES_API_KEY`, server-side) |
| **AI Briefing** | Deterministic summary from scenario counts | Gemini 2.0 Flash (`GEMINI_API_KEY`, server-side) |

> **Demo Limitation:** Scenario data, relief plans, and agent events are stored in-memory for the competition demonstration. On Cloud Run, container restarts or horizontal scaling to multiple instances will not share or persist in-memory state.

---

## Local Development & Testing

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Optional environment configuration:**
   ```bash
   cp .env.example .env
   ```
   Leave optional API keys empty to run in safe fallback/simulation mode. Never commit `.env`.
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

### Prerequisites
- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) installed and authenticated:
  ```bash
  gcloud auth login
  gcloud config set project YOUR_PROJECT_ID
  ```
- Cloud Run & Cloud Build APIs enabled on your GCP project.

### Option A: Deploy Without Optional API Keys (Recommended for Zero-Cost Demo)
The application starts and runs all swarm, simulator, and fallback map features without external keys:

```bash
gcloud run deploy rescuegrid-ai \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --port 8080 \
  --set-env-vars NODE_ENV=production
```

### Option B: Deploy With Optional Google Services
If enabling Gemini or Google Routes, pass server-side keys as Cloud Run environment variables (or Secret Manager) — **never** bake them into `Dockerfile` or commit them to Git:

```bash
gcloud run deploy rescuegrid-ai \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --port 8080 \
  --set-env-vars NODE_ENV=production,GEMINI_API_KEY=YOUR_GEMINI_KEY,GOOGLE_ROUTES_API_KEY=YOUR_ROUTES_KEY
```

> **Google Maps Browser Key Restriction:** If you set `VITE_GOOGLE_MAPS_API_KEY` at build time, restrict the key in Google Cloud Console under **APIs & Services → Credentials** to **HTTP referrers** matching your Cloud Run URL (`https://*.run.app/*`) and limit it strictly to the **Maps JavaScript API**.

### Verify Deployed Service
1. Check the Cloud Run health endpoint:
   ```bash
   curl https://YOUR_SERVICE_URL/api/health
   ```
   Expected: `{"status":"ok","environment":"production","timestamp":"..."}`
2. Open `https://YOUR_SERVICE_URL` in a browser and confirm:
   - The `Demo Mode · Simulated Data` badge is visible.
   - Clicking **Run Emergency Coordination** populates the **Agent Activity Timeline** and **Proposed Relief Plans**.

---

## Competition Submission Checklist

- Public GitHub repository URL ending in `.git`
- Single branch (`main`)
- Repository size under 10 MB (`node_modules/` and `dist/` excluded via `.gitignore`)
- Valid Google Cloud Run URL

### Suggested LinkedIn Post Summary
> Built **RescueGrid AI** for **PROMPTWARS (PS 02: Autonomous Emergency Response & Supply Chain Logistics Swarm)** — a full-stack emergency logistics command center powered by a 5-agent TypeScript coordination pipeline (Situation Awareness, Demand Priority, Supply Inventory, Fleet & Route Optimisation, and Logistics Coordinator) with human-in-the-loop approval, interactive disruption simulation, fallback operational mapping, and Google Cloud Run readiness.
