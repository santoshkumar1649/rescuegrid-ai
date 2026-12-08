import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { CoordinationRunResultSchema } from '../server/models/agent.js';
import { DashboardSnapshotSchema } from '../server/models/domain.js';
import { setRoadStatus } from '../server/services/scenarioStore.js';

describe('Server API', () => {
  const app = createApp();

  beforeEach(async () => {
    await request(app).post('/api/simulation/reset');
  });

  it('GET /api/health returns 200 with ok status', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'ok',
    });
    expect(typeof response.body.timestamp).toBe('string');
  });

  it('GET /api/dashboard returns a valid simulated flood snapshot', async () => {
    const response = await request(app).get('/api/dashboard');

    expect(response.status).toBe(200);
    const parsed = DashboardSnapshotSchema.safeParse(response.body);
    expect(parsed.success).toBe(true);

    if (parsed.success) {
      expect(parsed.data.mode).toBe('simulation');
      expect(parsed.data.summary.activeEmergencies).toBe(3);
      expect(parsed.data.summary.affectedRegions).toBe(3);
      expect(parsed.data.summary.availableVehicles).toBe(2);
      expect(parsed.data.summary.pendingOrders).toBe(2);
      expect(parsed.data.summary.deliveriesInProgress).toBe(1);
      expect(parsed.data.summary.completedDeliveries).toBe(1);
      expect(parsed.data.summary.blockedRoads).toBe(1);
    }
  });

  it('POST /api/agents/run executes swarm workflow and populates events & plans', async () => {
    const runRes = await request(app).post('/api/agents/run');
    expect(runRes.status).toBe(200);

    const parsed = CoordinationRunResultSchema.safeParse(runRes.body);
    expect(parsed.success).toBe(true);
    expect(runRes.body.proposedPlans.length).toBeGreaterThan(0);

    const eventsRes = await request(app).get('/api/agents/events');
    expect(eventsRes.status).toBe(200);
    expect(eventsRes.body.events.length).toBeGreaterThanOrEqual(10);

    const plansRes = await request(app).get('/api/relief-plans');
    expect(plansRes.status).toBe(200);
    expect(plansRes.body.plans.length).toBe(runRes.body.proposedPlans.length);
  });

  it('POST /api/relief-plans/:id/approve updates plan and order status', async () => {
    const runRes = await request(app).post('/api/agents/run');
    const firstPlanId = runRes.body.proposedPlans[0]?.id as string;
    const firstOrderId = runRes.body.proposedPlans[0]?.orderId as string;

    const approveRes = await request(app)
      .post(`/api/relief-plans/${firstPlanId}/approve`)
      .send({ note: 'Cleared for dispatch' });

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.plan.status).toBe('approved');

    const dashRes = await request(app).get('/api/dashboard');
    const updatedOrder = dashRes.body.orders.find(
      (o: { id: string }) => o.id === firstOrderId,
    );
    expect(updatedOrder.status).toBe('approved');
  });

  it('POST /api/relief-plans/:id/reject validates reason and records rejection', async () => {
    const runRes = await request(app).post('/api/agents/run');
    const firstPlanId = runRes.body.proposedPlans[0]?.id as string;

    const invalidReject = await request(app)
      .post(`/api/relief-plans/${firstPlanId}/reject`)
      .send({ reason: 'no' });
    expect(invalidReject.status).toBe(400);

    const validReject = await request(app)
      .post(`/api/relief-plans/${firstPlanId}/reject`)
      .send({ reason: 'Vehicle reassigned to higher priority sector' });
    expect(validReject.status).toBe(200);
    expect(validReject.body.plan.status).toBe('rejected');
    expect(validReject.body.plan.operatorNote).toBe(
      'Vehicle reassigned to higher priority sector',
    );
  });

  it('prevents duplicate approval of an already approved plan', async () => {
    const runRes = await request(app).post('/api/agents/run');
    const firstPlanId = runRes.body.proposedPlans[0]?.id as string;

    const firstApprove = await request(app).post(`/api/relief-plans/${firstPlanId}/approve`).send({});
    expect(firstApprove.status).toBe(200);

    const secondApprove = await request(app).post(`/api/relief-plans/${firstPlanId}/approve`).send({});
    expect(secondApprove.status).toBe(409);
  });

  it('blocks stale plan approval when a road becomes blocked after plan generation and allows replanning', async () => {
    const runRes = await request(app).post('/api/agents/run');
    const riversidePlan = runRes.body.proposedPlans.find(
      (p: { orderId: string }) => p.orderId === 'ord-101',
    );
    expect(riversidePlan).toBeDefined();

    // Block Westgate Elevated Bypass after plan was generated
    setRoadStatus('rd-002', 'blocked');

    const staleApprove = await request(app)
      .post(`/api/relief-plans/${riversidePlan.id}/approve`)
      .send({});

    expect(staleApprove.status).toBe(409);
    expect(staleApprove.body.error).toBe('Stale Plan');
    expect(staleApprove.body.plan.feasibility).toBe('stale');

    // Re-running coordination adapts and does not propose an infeasible Riverside plan
    const replanRes = await request(app).post('/api/agents/run');
    expect(replanRes.status).toBe(200);
    const newRiversidePlan = replanRes.body.proposedPlans.find(
      (p: { orderId: string }) => p.orderId === 'ord-101',
    );
    expect(newRiversidePlan).toBeUndefined();
  });

  it('GET /api/services/status and POST /api/agents/briefing work in fallback mode without keys', async () => {
    const statusRes = await request(app).get('/api/services/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.gemini.mode).toBe('fallback');
    expect(statusRes.body.routes.mode).toBe('fallback');
    expect(statusRes.body.maps.mode).toBe('fallback');

    const briefingRes = await request(app).post('/api/agents/briefing');
    expect(briefingRes.status).toBe(200);
    expect(briefingRes.body.source).toBe('deterministic_fallback');
    expect(briefingRes.body.summary).toContain('Operational Briefing');
  });

  it('GET /api/unknown returns 404 JSON error', async () => {
    const response = await request(app).get('/api/unknown');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      error: 'Not Found',
    });
  });
});
