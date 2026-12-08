// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../client/src/App';
import { runCoordinationWorkflow } from '../server/agents/orchestrator';
import {
  getDashboardSnapshot,
  getScenarioSnapshotForAgents,
} from '../server/services/scenarioStore';

describe('Emergency Command Dashboard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders demo mode indicator, summary metrics, and emergency panels', async () => {
    const snapshot = getDashboardSnapshot();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/dashboard')) {
        return new Response(JSON.stringify(snapshot), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/agents/events')) {
        return new Response(JSON.stringify({ events: [] }), { status: 200 });
      }
      if (url.includes('/api/relief-plans')) {
        return new Response(JSON.stringify({ plans: [] }), { status: 200 });
      }
      if (url.includes('/api/services/status')) {
        return new Response(JSON.stringify({
          gemini: { configured: false, mode: 'fallback' },
          routes: { configured: false, mode: 'fallback' },
          maps: { configured: false, mode: 'fallback' },
        }), { status: 200 });
      }
      if (url.includes('/api/agents/run/latest')) {
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    });

    render(<App />);

    expect(screen.getByRole('heading', { name: /rescuegrid ai/i })).toBeInTheDocument();
    expect(screen.getByText(/demo mode · simulated data/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /skip to main content/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /active emergencies/i })).toBeInTheDocument();
    });

    expect(screen.getByText(/flash flooding & levee breach/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /central metro relief depot/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/RESCUE-TRK-01/).length).toBeGreaterThan(0);
    expect(screen.getByText(/ord-101/)).toBeInTheDocument();
  });

  it('keeps operator actions disabled until login and attaches the CSRF token', async () => {
    const snapshot = getDashboardSnapshot();
    const coordResult = runCoordinationWorkflow(getScenarioSnapshotForAgents());
    let authenticated = false;
    let hasRun = false;
    let receivedCsrfToken: string | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/operator/session')) {
        return new Response(
          JSON.stringify({
            authenticated,
            ...(authenticated ? { csrfToken: 'test-csrf-token' } : {}),
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/operator/login') && init?.method === 'POST') {
        authenticated = true;
        return new Response(
          JSON.stringify({ authenticated: true, csrfToken: 'test-csrf-token' }),
          { status: 200 },
        );
      }
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      if (url.includes('/api/dashboard')) {
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }
      if (url.includes('/api/agents/run') && init?.method === 'POST') {
        receivedCsrfToken = new Headers(init.headers).get('X-CSRF-Token');
        hasRun = true;
        return new Response(JSON.stringify(coordResult), { status: 200 });
      }
      if (url.includes('/api/agents/events')) {
        return new Response(JSON.stringify({ events: hasRun ? coordResult.events : [] }), {
          status: 200,
        });
      }
      if (url.includes('/api/relief-plans')) {
        return new Response(JSON.stringify({ plans: hasRun ? coordResult.proposedPlans : [] }), {
          status: 200,
        });
      }
      if (url.includes('/api/services/status')) {
        return new Response(
          JSON.stringify({
            gemini: { configured: false, mode: 'fallback' },
            routes: { configured: false, mode: 'fallback' },
            maps: { configured: false, mode: 'fallback' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/agents/run/latest')) {
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    });

    render(<App />);

    const runButton = await screen.findByRole('button', {
      name: /run emergency coordination/i,
    });
    await waitFor(() => expect(runButton).toBeDisabled());
    expect(screen.getByRole('heading', { name: /active emergencies/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/operator password/i), {
      target: { value: 'test operator password' },
    });
    fireEvent.click(screen.getByRole('button', { name: /operator sign in/i }));
    await waitFor(() => expect(runButton).toBeEnabled());

    fireEvent.click(runButton);
    await waitFor(() => expect(receivedCsrfToken).toBe('test-csrf-token'));
  });

  it('runs emergency coordination and displays timeline and proposed plans', async () => {
    const snapshot = getDashboardSnapshot();
    const coordResult = runCoordinationWorkflow(getScenarioSnapshotForAgents());
    let hasRun = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/operator/session')) {
        return new Response(JSON.stringify({ authenticated: true, csrfToken: 'test-csrf-token' }), {
          status: 200,
        });
      }
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      if (url.includes('/api/dashboard')) {
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }
      if (url.includes('/api/agents/run') && init?.method === 'POST') {
        hasRun = true;
        return new Response(JSON.stringify(coordResult), { status: 200 });
      }
      if (url.includes('/api/agents/events')) {
        return new Response(JSON.stringify({ events: hasRun ? coordResult.events : [] }), {
          status: 200,
        });
      }
      if (url.includes('/api/relief-plans')) {
        return new Response(JSON.stringify({ plans: hasRun ? coordResult.proposedPlans : [] }), {
          status: 200,
        });
      }
      if (url.includes('/api/services/status')) {
        return new Response(JSON.stringify({
          gemini: { configured: false, mode: 'fallback' },
          routes: { configured: false, mode: 'fallback' },
          maps: { configured: false, mode: 'fallback' },
        }), { status: 200 });
      }
      if (url.includes('/api/agents/run/latest')) {
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    });

    render(<App />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /run emergency coordination/i }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /run emergency coordination/i }));

    await waitFor(() => {
      expect(screen.getByText(/proposed for review/i)).toBeInTheDocument();
    });

    expect(screen.getAllByRole('button', { name: /approve plan/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/SituationAwarenessAgent/).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: /AI Swarm Activity/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Situation Awareness Agent/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Agent execution: \d+ ms/).length).toBeGreaterThan(0);
    expect(screen.getByText(/3 active incidents · 6 road corridors/i)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /view route/i })[0]!);
    expect(screen.getByText(/selected plan route/i)).toBeInTheDocument();
  });

  it('displays stale plan warning and disables approval when a plan requires replanning', async () => {
    const snapshot = getDashboardSnapshot();
    const coordResult = runCoordinationWorkflow(getScenarioSnapshotForAgents());
    const stalePlan = {
      ...coordResult.proposedPlans[0]!,
      feasibility: 'stale' as const,
      fulfilmentStatus: 'partial' as const,
      operatorNote: 'Planned route is no longer feasible.',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/operator/session')) {
        return new Response(JSON.stringify({ authenticated: true, csrfToken: 'test-csrf-token' }), {
          status: 200,
        });
      }
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      if (url.includes('/api/dashboard')) {
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }
      if (url.includes('/api/agents/events')) {
        return new Response(JSON.stringify({ events: coordResult.events }), { status: 200 });
      }
      if (url.includes('/api/relief-plans')) {
        return new Response(JSON.stringify({ plans: [stalePlan] }), { status: 200 });
      }
      if (url.includes('/api/services/status')) {
        return new Response(JSON.stringify({
          gemini: { configured: false, mode: 'fallback' },
          routes: { configured: false, mode: 'fallback' },
          maps: { configured: false, mode: 'fallback' },
        }), { status: 200 });
      }
      if (url.includes('/api/agents/run/latest')) {
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/plan is stale and cannot be approved/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/partial fulfilment/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /approve plan/i })).toBeDisabled();
  });

  it('renders Disruption Simulator controls and triggers road block disruption', async () => {
    const snapshot = getDashboardSnapshot();
    let blockedCalled = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/operator/session')) {
        return new Response(JSON.stringify({ authenticated: true, csrfToken: 'test-csrf-token' }), {
          status: 200,
        });
      }
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      if (url.includes('/api/dashboard')) {
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }
      if (url.includes('/api/agents/events')) {
        return new Response(JSON.stringify({ events: [] }), { status: 200 });
      }
      if (url.includes('/api/relief-plans')) {
        return new Response(JSON.stringify({ plans: [] }), { status: 200 });
      }
      if (url.includes('/api/services/status')) {
        return new Response(JSON.stringify({
          gemini: { configured: false, mode: 'fallback' },
          routes: { configured: false, mode: 'fallback' },
          maps: { configured: false, mode: 'fallback' },
        }), { status: 200 });
      }
      if (url.includes('/api/agents/run/latest')) {
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      if (url.includes('/api/simulation/roads/block') && init?.method === 'POST') {
        blockedCalled = true;
        return new Response(
          JSON.stringify({
            message: 'Blocked corridor: Westgate Elevated Bypass.',
            stalePlansCount: 0,
            snapshot,
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/simulation/emergencies') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ error: 'Validation Error', message: 'Emergency was not accepted.' }),
          { status: 400 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /disruption simulator/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /block road/i }));

    await waitFor(() => {
      expect(blockedCalled).toBe(true);
    });
    expect(screen.getByText(/Blocked corridor: Westgate Elevated Bypass/i)).toBeInTheDocument();

    const incidentTitle = screen.getByLabelText('Incident Title');
    fireEvent.change(incidentTitle, { target: { value: 'New simulation incident' } });
    fireEvent.click(screen.getByRole('button', { name: /add emergency/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Emergency was not accepted.');
    });
    expect(incidentTitle).toHaveValue('New simulation incident');
  });

  it('renders fallback operational map with interactive marker inspection and AI briefing', async () => {
    const snapshot = getDashboardSnapshot();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/operator/session')) {
        return new Response(JSON.stringify({ authenticated: true, csrfToken: 'test-csrf-token' }), {
          status: 200,
        });
      }
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      if (url.includes('/api/dashboard')) {
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }
      if (url.includes('/api/agents/events')) {
        return new Response(JSON.stringify({ events: [] }), { status: 200 });
      }
      if (url.includes('/api/relief-plans')) {
        return new Response(JSON.stringify({ plans: [] }), { status: 200 });
      }
      if (url.includes('/api/services/status')) {
        return new Response(
          JSON.stringify({
            gemini: { configured: false, mode: 'fallback' },
            routes: { configured: false, mode: 'fallback' },
            maps: { configured: false, mode: 'fallback' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/agents/run/latest')) {
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      if (url.includes('/api/agents/briefing') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            source: 'deterministic_fallback',
            summary: 'Operational Briefing: 3 active incidents.',
            generatedAt: new Date().toISOString(),
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    });

    render(<App />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /operational logistics map/i }),
      ).toBeInTheDocument();
    });

    expect(screen.getByText(/fallback map · simulated/i)).toBeInTheDocument();

    // Click an emergency marker on the SVG map
    const marker = screen.getByRole('button', {
      name: /emergency flash flooding & levee breach/i,
    });
    fireEvent.click(marker);
    expect(screen.getByText(/severity: critical/i)).toBeInTheDocument();

    // Trigger AI briefing
    fireEvent.click(screen.getByRole('button', { name: /generate ai briefing/i }));
    await waitFor(() => {
      expect(screen.getByText(/Operational Briefing: 3 active incidents/i)).toBeInTheDocument();
    });
  });

  it('shows accessible error alert when dashboard API fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      return new Response('Server error', { status: 500 });
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/unable to complete operation/i);
    });
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});
