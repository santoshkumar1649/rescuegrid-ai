import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AgentTimeline } from './components/AgentTimeline';
import {
  EmergenciesPanel,
  FleetAndRoadsPanel,
  OrdersPanel,
  SuppliersPanel,
} from './components/DashboardPanels';
import { DisruptionSimulator } from './components/DisruptionSimulator';
import { EmergencyMap } from './components/EmergencyMap';
import { ReliefPlansPanel } from './components/ReliefPlansPanel';
import { StatusBadge } from './components/StatusBadge';
import { SummaryCards } from './components/SummaryCards';
import type { AgentEvent, CoordinationRunResult, ProposedReliefPlan } from './types/agent';
import type { DashboardSnapshot } from './types/domain';

interface ServicesStatus {
  gemini: { configured: boolean; mode: 'live' | 'fallback' };
  routes: { configured: boolean; mode: 'live' | 'fallback' };
  maps: { configured: boolean; mode: 'live' | 'fallback' };
}

interface BriefingState {
  source: 'gemini' | 'deterministic_fallback';
  summary: string;
  generatedAt: string;
  warning?: string;
}

const browserMapsKeyConfigured = Boolean(
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim(),
);

interface HealthState {
  status: 'loading' | 'healthy' | 'error';
  message: string;
}

interface OperatorSessionState {
  status: 'loading' | 'authenticated' | 'unauthenticated';
  csrfToken: string | null;
}

interface OperatorSessionResponse {
  authenticated: boolean;
  csrfToken?: string;
}

async function responseError(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as {
    error?: unknown;
    message?: unknown;
  };
  if (typeof body.error === 'string') return body.error;
  if (typeof body.message === 'string') return body.message;
  return fallback;
}

function buildReplanMessages(
  previousPlans: ProposedReliefPlan[],
  result: CoordinationRunResult,
): string[] {
  if (result.status === 'failed') {
    return [`Coordination failed: ${result.error ?? 'No error detail returned.'}`];
  }

  const previousByOrder = new Map<string, ProposedReliefPlan[]>();
  const currentByOrder = new Map<string, ProposedReliefPlan[]>();
  for (const plan of previousPlans) {
    const group = previousByOrder.get(plan.orderId) ?? [];
    group.push(plan);
    previousByOrder.set(plan.orderId, group);
  }
  for (const plan of result.proposedPlans) {
    const group = currentByOrder.get(plan.orderId) ?? [];
    group.push(plan);
    currentByOrder.set(plan.orderId, group);
  }

  const describePlans = (plansForOrder: ProposedReliefPlan[]) =>
    plansForOrder
      .map(
        (plan) =>
          `${plan.supplierName} / ${plan.vehicleCallSign}: ${plan.plannedRoute.join(' → ')} (~${plan.estimatedMinutes} min)`,
      )
      .join('; ');
  const messages: string[] = [];

  for (const [orderId, previous] of previousByOrder) {
    const current = currentByOrder.get(orderId) ?? [];
    if (current.length > 0) {
      const currentSummary = describePlans(current);
      const previousSummary = describePlans(previous);
      messages.push(
        currentSummary === previousSummary
          ? `${orderId}: proposal still uses ${currentSummary}.`
          : `${orderId}: proposal changed from ${previousSummary} to ${currentSummary}.`,
      );
      continue;
    }

    const route = result.fleetRoute?.recommendations.find(
      (recommendation) => recommendation.orderId === orderId,
    );
    const unmet = result.supplyInventory?.unmetItems
      .filter((item) => item.orderId === orderId)
      .map((item) => `${item.itemName}: short ${item.shortfallQuantity} ${item.unit}`)
      .join('; ');
    const reason =
      route?.rejectionReason ??
      (unmet ? `Unmet demand: ${unmet}` : 'No plan was generated for this order during the run.');
    messages.push(`${orderId}: no replacement proposal. ${reason}`);
  }

  for (const [orderId, current] of currentByOrder) {
    if (!previousByOrder.has(orderId)) {
      messages.push(`${orderId}: new proposal generated — ${describePlans(current)}.`);
    }
  }

  return messages;
}

export function App() {
  const [health, setHealth] = useState<HealthState>({
    status: 'loading',
    message: 'Checking backend...',
  });
  const [dashboard, setDashboard] = useState<DashboardSnapshot | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [lastCoordinationResult, setLastCoordinationResult] =
    useState<CoordinationRunResult | null>(null);
  const [plans, setPlans] = useState<ProposedReliefPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [coordinating, setCoordinating] = useState(false);
  const [coordMessage, setCoordMessage] = useState<string | null>(null);
  const [replanMessages, setReplanMessages] = useState<string[]>([]);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [servicesStatus, setServicesStatus] = useState<ServicesStatus | null>(null);
  const [briefing, setBriefing] = useState<BriefingState | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [operatorSession, setOperatorSession] = useState<OperatorSessionState>({
    status: 'loading',
    csrfToken: null,
  });
  const [operatorPassword, setOperatorPassword] = useState('');
  const [operatorBusy, setOperatorBusy] = useState(false);
  const [operatorMessage, setOperatorMessage] = useState<string | null>(null);
  const operatorAuthenticated = operatorSession.status === 'authenticated';

  const operatorFetch = useCallback(
    async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (operatorSession.csrfToken) {
        headers.set('X-CSRF-Token', operatorSession.csrfToken);
      }
      const response = await fetch(input, { ...init, headers });
      if (response.status === 401) {
        setOperatorSession({ status: 'unauthenticated', csrfToken: null });
        setOperatorMessage('Operator session expired. Sign in again to continue.');
      }
      return response;
    },
    [operatorSession.csrfToken],
  );

  const loadAllData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const responses = await Promise.all([
        fetch('/api/dashboard', { signal }),
        fetch('/api/agents/events', { signal }),
        fetch('/api/relief-plans', { signal }),
        fetch('/api/services/status', { signal }),
        fetch('/api/agents/run/latest', { signal }),
      ]);
      const responseLabels = ['Dashboard', 'Agent events', 'Relief plans', 'Service status', 'Latest coordination run'];
      const failedResponseIndex = responses.findIndex((response) => !response.ok);
      if (failedResponseIndex !== -1) {
        const failedResponse = responses[failedResponseIndex];
        if (failedResponse) {
          throw new Error(
            `${responseLabels[failedResponseIndex]} request failed with status ${failedResponse.status}`,
          );
        }
      }

      const [dashData, evtData, planData, svcData, latestRunData] = await Promise.all([
        responses[0]!.json() as Promise<DashboardSnapshot>,
        responses[1]!.json() as Promise<{ events: AgentEvent[] }>,
        responses[2]!.json() as Promise<{ plans: ProposedReliefPlan[] }>,
        responses[3]!.json() as Promise<ServicesStatus>,
        responses[4]!.json() as Promise<{ result: CoordinationRunResult | null }>,
      ]);
      setDashboard(dashData);
      setEvents(evtData.events);
      setPlans(planData.plans);
      setServicesStatus(svcData);
      setLastCoordinationResult(latestRunData.result);
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : 'Unable to load emergency dashboard');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const response = await fetch('/api/health', { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Health check failed (${response.status})`);
        }
        const data = (await response.json()) as { status?: string };
        setHealth({
          status: 'healthy',
          message: data.status ?? 'ok',
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        setHealth({
          status: 'error',
          message: err instanceof Error ? err.message : 'API unreachable',
        });
      }
    }

    void checkHealth();
    void loadAllData(controller.signal);
    void fetch('/api/operator/session', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Operator session check failed.');
        const session = (await response.json()) as OperatorSessionResponse;
        setOperatorSession({
          status: session.authenticated && session.csrfToken ? 'authenticated' : 'unauthenticated',
          csrfToken: session.authenticated ? session.csrfToken ?? null : null,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOperatorSession({ status: 'unauthenticated', csrfToken: null });
        }
      });

    return () => {
      controller.abort();
    };
  }, [loadAllData]);

  async function handleOperatorLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOperatorBusy(true);
    setOperatorMessage(null);
    try {
      const response = await fetch('/api/operator/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: operatorPassword }),
      });
      if (!response.ok) {
        throw new Error(await responseError(response, 'Operator sign-in failed.'));
      }
      const session = (await response.json()) as OperatorSessionResponse;
      if (!session.authenticated || !session.csrfToken) {
        throw new Error('Operator sign-in response was incomplete.');
      }
      setOperatorSession({ status: 'authenticated', csrfToken: session.csrfToken });
      setOperatorPassword('');
      setOperatorMessage('Operator session active.');
    } catch (err) {
      setOperatorMessage(err instanceof Error ? err.message : 'Operator sign-in failed.');
    } finally {
      setOperatorBusy(false);
    }
  }

  async function handleOperatorLogout() {
    setOperatorBusy(true);
    setOperatorMessage(null);
    try {
      const response = await operatorFetch('/api/operator/logout', { method: 'POST' });
      if (!response.ok) {
        throw new Error(await responseError(response, 'Operator sign-out failed.'));
      }
      setOperatorSession({ status: 'unauthenticated', csrfToken: null });
      setOperatorMessage('Signed out. Dashboard data remains available in read-only mode.');
    } catch (err) {
      setOperatorMessage(err instanceof Error ? err.message : 'Operator sign-out failed.');
    } finally {
      setOperatorBusy(false);
    }
  }

  async function handleRunCoordination() {
    setCoordinating(true);
    setError(null);
    setCoordMessage(null);
    try {
      const response = await operatorFetch('/api/agents/run', { method: 'POST' });
      if (!response.ok) {
        throw new Error(await responseError(response, `Coordination failed with status ${response.status}`));
      }
      const result = (await response.json()) as CoordinationRunResult;
      const disruptionSinceLastRun =
        lastCoordinationResult !== null &&
        events.some(
          (event) =>
            event.agentName === 'Operator' &&
            event.eventType.startsWith('disruption_') &&
            Date.parse(event.timestamp) > Date.parse(lastCoordinationResult.completedAt),
        );
      setReplanMessages(
        disruptionSinceLastRun
          ? buildReplanMessages(
              plans.filter((plan) => plan.status === 'proposed'),
              result,
            )
          : [],
      );
      setLastCoordinationResult(result);
      setEvents(result.events ?? []);
      if (result.status === 'failed') {
        throw new Error(result.error ?? `Coordination failed with status ${response.status}`);
      }

      const [eventsRes, plansRes] = await Promise.all([
        fetch('/api/agents/events'),
        fetch('/api/relief-plans'),
      ]);
      if (!eventsRes.ok) {
        throw new Error(`Agent events request failed with status ${eventsRes.status}`);
      }
      if (!plansRes.ok) {
        throw new Error(`Relief plans request failed with status ${plansRes.status}`);
      }
      const [evtData, planData] = await Promise.all([
        eventsRes.json() as Promise<{ events: AgentEvent[] }>,
        plansRes.json() as Promise<{ plans: ProposedReliefPlan[] }>,
      ]);
      setEvents(evtData.events);
      setPlans(planData.plans);

      setCoordMessage(
        `Coordination run ${result.runId} completed: ${result.proposedPlans.length} plan(s) proposed for review.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run emergency coordination');
    } finally {
      setCoordinating(false);
    }
  }

  async function handleApprovePlan(planId: string) {
    setBusyPlanId(planId);
    setError(null);
    try {
      const response = await operatorFetch(`/api/relief-plans/${planId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        await loadAllData();
        throw new Error(await responseError(response, `Failed to approve plan (${response.status})`));
      }
      await loadAllData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve plan');
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handleRejectPlan(planId: string, reason: string) {
    setBusyPlanId(planId);
    setError(null);
    try {
      const response = await operatorFetch(`/api/relief-plans/${planId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      if (!response.ok) {
        throw new Error(await responseError(response, `Failed to reject plan (${response.status})`));
      }
      await loadAllData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject plan');
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handleGenerateBriefing() {
    setBriefingLoading(true);
    setError(null);
    try {
      const response = await operatorFetch('/api/agents/briefing', { method: 'POST' });
      if (!response.ok) {
        throw new Error(await responseError(response, `Briefing request failed (${response.status})`));
      }
      const data = (await response.json()) as BriefingState;
      setBriefing(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate operational briefing');
    } finally {
      setBriefingLoading(false);
    }
  }

  async function handleResetScenario() {
    setResetting(true);
    setError(null);
    setCoordMessage(null);
    setReplanMessages([]);
    setBriefing(null);
    try {
      const response = await operatorFetch('/api/simulation/reset', { method: 'POST' });
      if (!response.ok) {
        throw new Error(await responseError(response, `Reset failed with status ${response.status}`));
      }
      const data = (await response.json()) as DashboardSnapshot;
      setDashboard(data);
      setEvents([]);
      setLastCoordinationResult(null);
      setPlans([]);
      setSelectedPlanId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset scenario');
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="command-center flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className="grid h-8 w-8 place-items-center rounded-md bg-red-700 text-sm font-black text-white"
                aria-hidden="true"
              >
                R
              </span>
              <h1 className="text-lg font-bold tracking-tight text-slate-900">RescueGrid AI</h1>
              <span
                className="inline-flex items-center rounded-md border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-amber-900"
                title="Data shown is simulated for demonstration; no live external dispatch is active"
              >
                Demo Mode · Simulated Data
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Emergency Operations Command Center
              {dashboard ? ` · ${dashboard.scenarioName}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
                health.status === 'healthy'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : health.status === 'error'
                    ? 'border-red-300 bg-red-50 text-red-900'
                    : 'border-blue-300 bg-blue-50 text-blue-900'
              }`}
              role="status"
              aria-live="polite"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health.status === 'healthy'
                    ? 'bg-emerald-600'
                    : health.status === 'error'
                      ? 'bg-red-600'
                      : 'bg-blue-600'
                }`}
                aria-hidden="true"
              />
              <span>Backend API · {health.message}</span>
            </div>

            {operatorSession.status === 'loading' ? (
              <span className="text-xs text-slate-600" role="status">
                Checking operator session…
              </span>
            ) : operatorAuthenticated ? (
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-emerald-700">Operator signed in</span>
                <button
                  type="button"
                  onClick={() => void handleOperatorLogout()}
                  disabled={operatorBusy}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-blue-600 disabled:opacity-50"
                >
                  {operatorBusy ? 'Signing out…' : 'Operator sign out'}
                </button>
              </div>
            ) : (
              <form onSubmit={(event) => void handleOperatorLogin(event)} className="flex flex-wrap items-end gap-2">
                <label className="sr-only" htmlFor="operator-password">
                  Operator password
                </label>
                <input
                  id="operator-password"
                  type="password"
                  autoComplete="current-password"
                  value={operatorPassword}
                  onChange={(event) => setOperatorPassword(event.target.value)}
                  placeholder="Operator password"
                  required
                  maxLength={256}
                  disabled={operatorBusy}
                  className="w-40 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={operatorBusy || operatorPassword.length === 0}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-blue-600 disabled:opacity-50"
                >
                  {operatorBusy ? 'Signing in…' : 'Operator sign in'}
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => void handleRunCoordination()}
              disabled={!operatorAuthenticated || coordinating || loading}
              className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-800 focus:outline-2 focus:outline-offset-2 focus:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {coordinating ? 'Coordinating Swarm...' : 'Run Emergency Coordination'}
            </button>

            <button
              type="button"
              onClick={() => void handleResetScenario()}
              disabled={!operatorAuthenticated || resetting || loading}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {resetting ? 'Resetting...' : 'Reset Scenario'}
            </button>
            {operatorMessage && (
              <span
                className="basis-full text-right text-xs text-slate-600"
                role="status"
                aria-live="polite"
              >
                {operatorMessage}
              </span>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6">
        {coordMessage && (
          <div
            className="mb-4 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900"
            role="status"
            aria-live="polite"
          >
            {coordMessage}
          </div>
        )}
        {replanMessages.length > 0 && (
          <section
            aria-labelledby="replan-summary-heading"
            className="mb-4 rounded-md border border-sky-800 bg-sky-950/40 px-4 py-3"
            role="status"
          >
            <h2 id="replan-summary-heading" className="text-xs font-bold uppercase tracking-wide text-sky-200">
              Replanning comparison · simulated
            </h2>
            <ul className="mt-2 space-y-1 text-xs text-slate-200">
              {replanMessages.map((message) => <li key={message}>{message}</li>)}
            </ul>
          </section>
        )}

        {loading && !dashboard ? (
          <div
            className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-700"
            role="status"
          >
            Loading emergency operations snapshot...
          </div>
        ) : error ? (
          <div
            className="mb-6 rounded-lg border border-red-300 bg-red-50 p-6 text-sm text-red-900"
            role="alert"
          >
            <p className="font-semibold">Unable to complete operation</p>
            <p className="mt-1">{error}</p>
            <button
              type="button"
              onClick={() => void loadAllData()}
              className="mt-3 rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 focus:outline-2 focus:outline-offset-2 focus:outline-red-700"
            >
              Retry
            </button>
          </div>
        ) : null}

        {dashboard && (
          <div className="space-y-5">
            <section
              aria-label="Current emergency situation"
              className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-red-900/70 bg-red-950/45 px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-red-500/60 bg-red-900/60 text-sm font-black text-red-100"
                  aria-hidden="true"
                >
                  !
                </span>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-red-300">
                    Critical incident status
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-100">
                    {dashboard.summary.criticalEmergencies > 0
                      ? `${dashboard.summary.criticalEmergencies} critical incident(s) require operator attention`
                      : 'No critical incidents reported'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge
                  label={`${dashboard.summary.activeEmergencies} active incidents`}
                  tone={dashboard.summary.criticalEmergencies > 0 ? 'critical' : 'warning'}
                />
                <span className="text-slate-400">
                  Scenario:{' '}
                  <span className="font-semibold text-slate-200">{dashboard.scenarioName}</span>
                </span>
              </div>
            </section>

            <SummaryCards summary={dashboard.summary} plans={plans} />

            {/* Google Services Integration Status & AI Operational Briefing */}
            <section
              aria-labelledby="services-heading"
              className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <h2 id="services-heading" className="font-bold text-slate-900">
                    Integrations:
                  </h2>
                  <StatusBadge
                    label={
                      servicesStatus?.routes.configured
                        ? 'Routes: configured · planner uses simulation'
                        : 'Routes: simulation'
                    }
                    tone="warning"
                  />
                  <StatusBadge
                    label={
                      servicesStatus?.gemini.configured
                        ? 'Gemini: configured · briefing source shown per run'
                        : 'Gemini: deterministic fallback'
                    }
                    tone="warning"
                  />
                  <StatusBadge
                    label={
                      browserMapsKeyConfigured
                        ? 'Maps: browser key configured · load status on map'
                        : 'Maps: simulated'
                    }
                    tone="warning"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleGenerateBriefing()}
                  disabled={!operatorAuthenticated || briefingLoading}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-blue-600 disabled:opacity-50"
                >
                  {briefingLoading ? 'Generating Briefing...' : 'Generate AI Briefing'}
                </button>
              </div>
              {briefing && (
                <div
                  className="mt-3 rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800"
                  role="status"
                  aria-live="polite"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">Operational Briefing</span>
                    <StatusBadge
                      label={briefing.source === 'gemini' ? 'Gemini AI' : 'Deterministic Fallback'}
                      tone={briefing.source === 'gemini' ? 'normal' : 'neutral'}
                    />
                  </div>
                  <p>{briefing.summary}</p>
                  {briefing.warning && (
                    <p className="mt-2 text-amber-700" role="status">
                      {briefing.warning}
                    </p>
                  )}
                </div>
              )}
            </section>

            <EmergencyMap snapshot={dashboard} plans={plans} selectedPlanId={selectedPlanId} />

            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.2fr_0.8fr]">
              <EmergenciesPanel
                emergencies={dashboard.emergencies}
                orders={dashboard.orders}
                roads={dashboard.roads}
              />
              <AgentTimeline
                events={events}
                coordinating={coordinating}
                result={lastCoordinationResult}
              />
            </div>

            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.2fr_0.8fr]">
              <ReliefPlansPanel
                plans={plans}
                orders={dashboard.orders}
                busyPlanId={busyPlanId}
                operatorAuthenticated={operatorAuthenticated}
                onApprove={handleApprovePlan}
                onReject={handleRejectPlan}
                selectedPlanId={selectedPlanId}
                onSelectPlan={setSelectedPlanId}
              />
              <DisruptionSimulator
                snapshot={dashboard}
                csrfToken={operatorSession.csrfToken}
                operatorAuthenticated={operatorAuthenticated}
                onDisruptionApplied={async () => {
                  await loadAllData();
                }}
              />
            </div>
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <SuppliersPanel suppliers={dashboard.suppliers} />
              <FleetAndRoadsPanel vehicles={dashboard.vehicles} roads={dashboard.roads} />
            </div>
            <OrdersPanel orders={dashboard.orders} />
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-3 text-xs text-slate-600">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
          <span>RescueGrid AI · Stage 2 Multi-Agent Coordination</span>
          <span>Simulated flood scenario for demonstration only</span>
        </div>
      </footer>
    </div>
  );
}
