import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { CoordinationRunResultSchema } from '../server/models/agent.js';
import { DashboardSnapshotSchema } from '../server/models/domain.js';
import { getReliefPlanById } from '../server/services/agentEventService.js';
import { setRoadStatus } from '../server/services/scenarioStore.js';
import {
  createAuthenticatedOperator,
  testOperatorPassword,
} from './helpers/operatorTestClient.js';

describe('Server API', () => {
  const app = createApp({ operatorPassword: testOperatorPassword });
  let operator: Awaited<ReturnType<typeof createAuthenticatedOperator>>;

  beforeEach(async () => {
    operator = await createAuthenticatedOperator(app);
    await operator.post('/api/simulation/reset');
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
      expect(parsed.data.summary.reservedVehicles).toBe(0);
      expect(parsed.data.summary.pendingOrders).toBe(2);
      expect(parsed.data.summary.approvedOrders).toBe(0);
      expect(parsed.data.summary.deliveriesInProgress).toBe(1);
      expect(parsed.data.summary.completedDeliveries).toBe(1);
      expect(parsed.data.summary.blockedRoads).toBe(1);
    }
  });

  it('POST /api/agents/run executes swarm workflow and populates events & plans', async () => {
    const runRes = await operator.post('/api/agents/run');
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

    const latestRunRes = await request(app).get('/api/agents/run/latest');
    expect(latestRunRes.status).toBe(200);
    expect(latestRunRes.body.result.runId).toBe(runRes.body.runId);
    expect(latestRunRes.body.result.inputSummary).toMatchObject({
      scenarioName: expect.any(String),
      activeIncidents: 3,
      pendingOrders: 2,
      operationalSuppliers: 3,
      availableVehicles: 2,
    });
    expect(
      latestRunRes.body.result.events
        .filter((event: { status: string }) => event.status !== 'started')
        .every((event: { durationMs?: number }) => Number.isInteger(event.durationMs)),
    ).toBe(true);
  });

  it('POST /api/relief-plans/:id/approve updates plan and order status', async () => {
    const runRes = await operator.post('/api/agents/run');
    const firstPlanId = runRes.body.proposedPlans[0]?.id as string;
    const firstOrderId = runRes.body.proposedPlans[0]?.orderId as string;

    const approveRes = await operator
      .post(`/api/relief-plans/${firstPlanId}/approve`)
      .send({ note: 'Cleared for dispatch' });

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.plan.status).toBe('approved');

    const dashRes = await request(app).get('/api/dashboard');
    expect(dashRes.body.summary.pendingOrders).toBe(1);
    expect(dashRes.body.summary.approvedOrders).toBe(1);
    const updatedOrder = dashRes.body.orders.find(
      (o: { id: string }) => o.id === firstOrderId,
    );
    expect(updatedOrder.status).toBe('approved');
    const assignedVehicle = dashRes.body.vehicles.find(
      (vehicle: { id: string }) => vehicle.id === updatedOrder.assignedVehicleId,
    );
    expect(assignedVehicle.status).toBe('reserved');
    expect(dashRes.body.summary.reservedVehicles).toBe(1);
  });

  it('keeps partially approved demand pending and replans only its remaining stock', async () => {
    await operator
      .post('/api/simulation/suppliers/deplete')
      .send({ supplierId: 'sup-001', itemId: 'inv-water-1', quantity: 560 });

    const firstRun = await operator.post('/api/agents/run');
    const partialPlan = firstRun.body.proposedPlans.find(
      (plan: { orderId: string }) => plan.orderId === 'ord-101',
    );
    expect(partialPlan.fulfilmentStatus).toBe('partial');
    expect(partialPlan.selectedSupplies.find((item: { itemId: string }) => item.itemId === 'inv-water-1').quantity).toBe(
      40,
    );

    const approval = await operator
      .post(`/api/relief-plans/${partialPlan.id}/approve`)
      .send({});
    expect(approval.status).toBe(200);

    const afterApproval = await request(app).get('/api/dashboard');
    const order = afterApproval.body.orders.find(
      (candidate: { id: string }) => candidate.id === 'ord-101',
    );
    expect(order.status).toBe('pending');
    expect(afterApproval.body.vehicles.find(
      (vehicle: { id: string }) => vehicle.id === partialPlan.vehicleId,
    ).status).toBe('reserved');

    const disableReserved = await operator
      .post('/api/simulation/vehicles/disable')
      .send({ vehicleId: partialPlan.vehicleId });
    expect(disableReserved.status).toBe(409);

    const secondRun = await operator.post('/api/agents/run');
    expect(secondRun.status).toBe(200);
    expect(
      secondRun.body.supplyInventory.unmetItems.find(
        (item: { orderId: string }) => item.orderId === 'ord-101',
      ).shortfallQuantity,
    ).toBe(80);

    const plansAfterReplan = await request(app).get('/api/relief-plans');
    expect(
      plansAfterReplan.body.plans.find(
        (plan: { id: string }) => plan.id === partialPlan.id,
      ).status,
    ).toBe('approved');
  });

  it('POST /api/relief-plans/:id/reject validates reason and records rejection', async () => {
    const runRes = await operator.post('/api/agents/run');
    const firstPlanId = runRes.body.proposedPlans[0]?.id as string;

    const invalidReject = await operator
      .post(`/api/relief-plans/${firstPlanId}/reject`)
      .send({ reason: 'no' });
    expect(invalidReject.status).toBe(400);

    const validReject = await operator
      .post(`/api/relief-plans/${firstPlanId}/reject`)
      .send({ reason: 'Vehicle reassigned to higher priority sector' });
    expect(validReject.status).toBe(200);
    expect(validReject.body.plan.status).toBe('rejected');
    expect(validReject.body.plan.operatorNote).toBe(
      'Vehicle reassigned to higher priority sector',
    );
  });

  it('prevents duplicate approval of an already approved plan', async () => {
    const runRes = await operator.post('/api/agents/run');
    const firstPlanId = runRes.body.proposedPlans[0]?.id as string;

    const firstApprove = await operator.post(`/api/relief-plans/${firstPlanId}/approve`).send({});
    expect(firstApprove.status).toBe(200);

    const secondApprove = await operator.post(`/api/relief-plans/${firstPlanId}/approve`).send({});
    expect(secondApprove.status).toBe(409);
  });

  it('blocks stale plan approval when a road becomes blocked after plan generation and allows replanning', async () => {
    const runRes = await operator.post('/api/agents/run');
    const riversidePlan = runRes.body.proposedPlans.find(
      (p: { orderId: string }) => p.orderId === 'ord-101',
    );
    expect(riversidePlan).toBeDefined();

    // Block Westgate Elevated Bypass after plan was generated
    setRoadStatus('rd-002', 'blocked');

    const staleApprove = await operator
      .post(`/api/relief-plans/${riversidePlan.id}/approve`)
      .send({});

    expect(staleApprove.status).toBe(409);
    expect(staleApprove.body.error).toBe('Stale Plan');
    expect(staleApprove.body.plan.feasibility).toBe('stale');

    // Re-running coordination adapts and does not propose an infeasible Riverside plan
    const replanRes = await operator.post('/api/agents/run');
    expect(replanRes.status).toBe(200);
    const newRiversidePlan = replanRes.body.proposedPlans.find(
      (p: { orderId: string }) => p.orderId === 'ord-101',
    );
    expect(newRiversidePlan).toBeUndefined();
  });

  it('does not approve a stale displayed route when a safer alternate path still exists', async () => {
    const runRes = await operator.post('/api/agents/run');
    const plan = runRes.body.proposedPlans.find(
      (candidate: { orderId: string }) => candidate.orderId === 'ord-101',
    );
    expect(plan).toBeDefined();
    expect(plan.routeRoadNames).toContain('Westgate Elevated Bypass');

    setRoadStatus('rd-002', 'blocked');
    setRoadStatus('rd-001', 'open');

    const response = await operator.post(`/api/relief-plans/${plan.id}/approve`).send({});
    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/displayed route .* has changed/i);

    const dashboard = await request(app).get('/api/dashboard');
    expect(dashboard.body.orders.find((order: { id: string }) => order.id === 'ord-101').status).toBe(
      'pending',
    );
    expect(dashboard.body.vehicles.find((vehicle: { id: string }) => vehicle.id === plan.vehicleId).status).toBe(
      'available',
    );
  });

  it('rejects duplicate supply lines that would overdraw inventory before mutating stock', async () => {
    await operator
      .post('/api/simulation/suppliers/deplete')
      .send({ supplierId: 'sup-001', itemId: 'inv-water-1', quantity: 500 });

    const runRes = await operator.post('/api/agents/run');
    const plan = runRes.body.proposedPlans.find(
      (candidate: { orderId: string }) => candidate.orderId === 'ord-101',
    );
    expect(plan).toBeDefined();
    const storedPlan = getReliefPlanById(plan.id);
    expect(storedPlan).toBeDefined();

    const water = storedPlan!.selectedSupplies.find((item) => item.itemId === 'inv-water-1');
    expect(water?.quantity).toBe(100);
    storedPlan!.selectedSupplies = [
      ...storedPlan!.selectedSupplies.filter((item) => item.itemId !== 'inv-water-1'),
      { ...water!, quantity: 60 },
      { ...water!, quantity: 60 },
    ];
    storedPlan!.totalWeightKg += 240;

    const response = await operator
      .post(`/api/relief-plans/${storedPlan!.id}/approve`)
      .send({});
    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/exceeds the remaining order demand|insufficient stock/i);

    const dashboard = await request(app).get('/api/dashboard');
    const supplier = dashboard.body.suppliers.find(
      (candidate: { id: string }) => candidate.id === 'sup-001',
    );
    expect(supplier.inventory.find((item: { id: string }) => item.id === 'inv-water-1').quantity).toBe(
      100,
    );
  });

  it('returns 400 for malformed JSON instead of an internal server error', async () => {
    const response = await operator
      .post('/api/simulation/roads/block')
      .set('Content-Type', 'application/json')
      .send('{"roadId":');

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Malformed JSON request body');
  });

  it('GET /api/services/status and POST /api/agents/briefing work in fallback mode without keys', async () => {
    const statusRes = await request(app).get('/api/services/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.gemini.mode).toBe('fallback');
    expect(statusRes.body.routes.mode).toBe('fallback');
    expect(statusRes.body.maps.mode).toBe('fallback');

    const briefingRes = await operator.post('/api/agents/briefing');
    expect(briefingRes.status).toBe(200);
    expect(briefingRes.body.source).toBe('deterministic_fallback');
    expect(briefingRes.body.summary).toContain('Operational Briefing');
  });

  it('does not report Google Routes as active when the planner only uses simulated routing', async () => {
    const statusRes = await request(app).get('/api/services/status');
    expect(statusRes.body.routes.mode).toBe('fallback');
  });

  it('GET /api/unknown returns 404 JSON error', async () => {
    const response = await request(app).get('/api/unknown');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      error: 'Not Found',
    });
  });
});
