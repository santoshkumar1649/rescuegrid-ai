import { useCallback, useEffect, useState } from 'react';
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
}

interface HealthState {
  status: 'loading' | 'healthy' | 'error';
  message: string;
}

export function App() {
  const [health, setHealth] = useState<HealthState>({
    status: 'loading',
    message: 'Checking backend...',
  });
  const [dashboard, setDashboard] = useState<DashboardSnapshot | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [plans, setPlans] = useState<ProposedReliefPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [coordinating, setCoordinating] = useState(false);
  const [coordMessage, setCoordMessage] = useState<string | null>(null);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [servicesStatus, setServicesStatus] = useState<ServicesStatus | null>(null);
  const [briefing, setBriefing] = useState<BriefingState | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);

  const loadAllData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const [dashRes, eventsRes, plansRes, svcRes] = await Promise.all([
        fetch('/api/dashboard', { signal }),
        fetch('/api/agents/events', { signal }),
        fetch('/api/relief-plans', { signal }),
        fetch('/api/services/status', { signal }),
      ]);

      if (!dashRes.ok) {
        throw new Error(`Dashboard request failed with status ${dashRes.status}`);
      }

      const dashData = (await dashRes.json()) as DashboardSnapshot;
      setDashboard(dashData);

      if (eventsRes.ok) {
        const evtData = (await eventsRes.json()) as { events: AgentEvent[] };
        setEvents(evtData.events);
      }

      if (plansRes.ok) {
        const planData = (await plansRes.json()) as { plans: ProposedReliefPlan[] };
        setPlans(planData.plans);
      }

      if (svcRes.ok) {
        const svcData = (await svcRes.json()) as ServicesStatus;
        setServicesStatus(svcData);
      }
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
          message: `API: ${data.status ?? 'ok'}`,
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

    return () => {
      controller.abort();
    };
  }, [loadAllData]);

  async function handleRunCoordination() {
    setCoordinating(true);
    setError(null);
    setCoordMessage(null);
    try {
      const response = await fetch('/api/agents/run', { method: 'POST' });
      const result = (await response.json()) as CoordinationRunResult;
      if (!response.ok || result.status === 'failed') {
        throw new Error(result.error ?? `Coordination failed with status ${response.status}`);
      }

      const [eventsRes, plansRes] = await Promise.all([
        fetch('/api/agents/events'),
        fetch('/api/relief-plans'),
      ]);
      if (eventsRes.ok) {
        const evtData = (await eventsRes.json()) as { events: AgentEvent[] };
        setEvents(evtData.events);
      }
      if (plansRes.ok) {
        const planData = (await plansRes.json()) as { plans: ProposedReliefPlan[] };
        setPlans(planData.plans);
      }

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
      const response = await fetch(`/api/relief-plans/${planId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        await loadAllData();
        throw new Error(body.message ?? `Failed to approve plan (${response.status})`);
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
      const response = await fetch(`/api/relief-plans/${planId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      if (!response.ok) {
        throw new Error(`Failed to reject plan (${response.status})`);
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
      const response = await fetch('/api/agents/briefing', { method: 'POST' });
      if (!response.ok) {
        throw new Error(`Briefing request failed (${response.status})`);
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
    setBriefing(null);
    try {
      const response = await fetch('/api/simulation/reset', { method: 'POST' });
      if (!response.ok) {
        throw new Error(`Reset failed with status ${response.status}`);
      }
      const data = (await response.json()) as DashboardSnapshot;
      setDashboard(data);
      setEvents([]);
      setPlans([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset scenario');
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-slate-900">RescueGrid AI</h1>
              <span
                className="inline-flex items-center rounded-md border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-amber-900"
                title="Data shown is simulated for demonstration; no live external dispatch is active"
              >
                Demo Mode · Simulated Data
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Emergency Logistics Command Dashboard
              {dashboard ? ` · ${dashboard.scenarioName}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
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
              <span>{health.message}</span>
            </div>

            <button
              type="button"
              onClick={() => void handleRunCoordination()}
              disabled={coordinating || loading}
              className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-800 focus:outline-2 focus:outline-offset-2 focus:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {coordinating ? 'Coordinating Swarm...' : 'Run Emergency Coordination'}
            </button>

            <button
              type="button"
              onClick={() => void handleResetScenario()}
              disabled={resetting || loading}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {resetting ? 'Resetting...' : 'Reset Scenario'}
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {coordMessage && (
          <div
            className="mb-4 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900"
            role="status"
            aria-live="polite"
          >
            {coordMessage}
          </div>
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
          <div className="space-y-6">
            <SummaryCards summary={dashboard.summary} />

            {/* Google Services Integration Status & AI Operational Briefing */}
            <section
              aria-labelledby="services-heading"
              className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <h2 id="services-heading" className="font-bold text-slate-900">
                    Google Services:
                  </h2>
                  <StatusBadge
                    label={`Maps: ${servicesStatus?.maps.mode ?? 'fallback'}`}
                    tone={servicesStatus?.maps.mode === 'live' ? 'normal' : 'warning'}
                  />
                  <StatusBadge
                    label={`Routes: ${servicesStatus?.routes.mode ?? 'fallback'}`}
                    tone={servicesStatus?.routes.mode === 'live' ? 'normal' : 'warning'}
                  />
                  <StatusBadge
                    label={`Gemini AI: ${servicesStatus?.gemini.mode ?? 'fallback'}`}
                    tone={servicesStatus?.gemini.mode === 'live' ? 'normal' : 'warning'}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleGenerateBriefing()}
                  disabled={briefingLoading}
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
                      label={
                        briefing.source === 'gemini' ? 'Gemini AI' : 'Deterministic Fallback'
                      }
                      tone={briefing.source === 'gemini' ? 'normal' : 'neutral'}
                    />
                  </div>
                  <p>{briefing.summary}</p>
                </div>
              )}
            </section>

            <EmergencyMap snapshot={dashboard} plans={plans} />

            <DisruptionSimulator
              snapshot={dashboard}
              onDisruptionApplied={async () => {
                await loadAllData();
              }}
            />

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <ReliefPlansPanel
                plans={plans}
                busyPlanId={busyPlanId}
                onApprove={handleApprovePlan}
                onReject={handleRejectPlan}
              />
              <AgentTimeline events={events} />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <EmergenciesPanel emergencies={dashboard.emergencies} />
              <OrdersPanel orders={dashboard.orders} />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <SuppliersPanel suppliers={dashboard.suppliers} />
              <FleetAndRoadsPanel vehicles={dashboard.vehicles} roads={dashboard.roads} />
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-3 text-xs text-slate-600">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
          <span>RescueGrid AI · Stage 2 Multi-Agent Coordination</span>
          <span>Simulated flood scenario for demonstration only</span>
        </div>
      </footer>
    </div>
  );
}
