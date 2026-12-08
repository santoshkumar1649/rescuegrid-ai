import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { createRateLimiter } from '../server/middleware/rateLimit.js';
import {
  createAuthenticatedOperator,
  testOperatorPassword,
} from './helpers/operatorTestClient.js';

describe('Stage 6: End-to-End Workflow & Security Regression', () => {
  const app = createApp({ operatorPassword: testOperatorPassword });
  let operator: Awaited<ReturnType<typeof createAuthenticatedOperator>>;

  beforeEach(async () => {
    operator = await createAuthenticatedOperator(app);
    await operator.post('/api/simulation/reset');
  });

  it('executes the complete 12-step emergency coordination, approval, disruption, replan, briefing, and reset journey', async () => {
    // 1-2. Load dashboard and inspect scenario
    const dash1 = await request(app).get('/api/dashboard');
    expect(dash1.status).toBe(200);
    expect(dash1.body.mode).toBe('simulation');
    expect(dash1.body.summary.pendingOrders).toBe(2);

    // 3-4. Run emergency coordination and inspect proposed plans & events
    const run1 = await operator.post('/api/agents/run');
    expect(run1.status).toBe(200);
    expect(run1.body.proposedPlans).toHaveLength(2);

    const eventsRes = await request(app).get('/api/agents/events');
    expect(eventsRes.body.events.length).toBeGreaterThanOrEqual(10);

    const firstPlan = run1.body.proposedPlans[0];
    const secondPlan = run1.body.proposedPlans[1];

    // 5. Approve first feasible plan
    const approveRes = await operator
      .post(`/api/relief-plans/${firstPlan.id}/approve`)
      .send({ note: 'Operator cleared' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.plan.status).toBe('approved');

    // 6. Reject second plan with valid reason
    const rejectRes = await operator
      .post(`/api/relief-plans/${secondPlan.id}/reject`)
      .send({ reason: 'Holding vehicle in reserve' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.plan.status).toBe('rejected');

    // 7-8. Introduce disruption (add new high-severity emergency) and replan
    const addEmRes = await operator.post('/api/simulation/emergencies').send({
      title: 'Bridge Approach Washout',
      region: 'North Valley',
      severity: 'high',
      affectedPopulation: 6000,
      requiredSupply: { itemId: 'inv-water-1', quantity: 40 },
    });
    expect(addEmRes.status).toBe(201);

    // 9. Re-run coordination -> new plan for North Valley uses remaining available vehicle
    const run2 = await operator.post('/api/agents/run');
    expect(run2.status).toBe(200);
    expect(run2.body.proposedPlans.length).toBeGreaterThanOrEqual(1);

    // 10-11. Check service status & generate operational briefing
    const svcRes = await request(app).get('/api/services/status');
    expect(svcRes.status).toBe(200);

    const briefingRes = await operator.post('/api/agents/briefing');
    expect(briefingRes.status).toBe(200);
    expect(briefingRes.body.summary).toContain('Operational Briefing');

    // 12. Reset scenario and confirm initial state is restored
    const resetRes = await operator.post('/api/simulation/reset');
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.summary.pendingOrders).toBe(2);
    expect(resetRes.body.emergencies).toHaveLength(3);

    const plansAfterReset = await request(app).get('/api/relief-plans');
    expect(plansAfterReset.body.plans).toHaveLength(0);
  });

  it('coordinates after a road block and vehicle disable, approves the remaining feasible plan, and resets state', async () => {
    const initial = await request(app).get('/api/dashboard');
    const initialVehicle = initial.body.vehicles.find(
      (vehicle: { id: string }) => vehicle.id === 'veh-001',
    );
    expect(initialVehicle.status).toBe('available');

    const roadBlock = await operator.post('/api/simulation/roads/block').send({ roadId: 'rd-003' });
    expect(roadBlock.status).toBe(200);
    expect(roadBlock.body.snapshot.roads.find(
      (road: { id: string }) => road.id === 'rd-003',
    ).status).toBe('blocked');

    const vehicleDisable = await operator
      .post('/api/simulation/vehicles/disable')
      .send({ vehicleId: 'veh-001' });
    expect(vehicleDisable.status).toBe(200);
    expect(vehicleDisable.body.snapshot.vehicles.find(
      (vehicle: { id: string }) => vehicle.id === 'veh-001',
    ).status).toBe('maintenance');

    const run = await operator.post('/api/agents/run');
    expect(run.status).toBe(200);
    const feasiblePlans = run.body.proposedPlans.filter(
      (plan: { feasibility: string }) => plan.feasibility === 'feasible',
    );
    expect(feasiblePlans).toHaveLength(1);

    const events = await request(app).get('/api/agents/events');
    expect(events.status).toBe(200);
    expect(events.body.events.length).toBeGreaterThanOrEqual(10);

    const plan = feasiblePlans[0];
    expect(plan.routeRoadNames).not.toContain('Central–Harbor Arterial');
    const approval = await operator.post(`/api/relief-plans/${plan.id}/approve`).send({});
    expect(approval.status).toBe(200);
    expect(approval.body.plan.status).toBe('approved');

    const afterApproval = await request(app).get('/api/dashboard');
    expect(afterApproval.body.vehicles.find(
      (vehicle: { id: string }) => vehicle.id === plan.vehicleId,
    ).status).toBe('reserved');
    expect(afterApproval.body.orders.find(
      (order: { id: string }) => order.id === plan.orderId,
    ).status).toBe('approved');

    const reset = await operator.post('/api/simulation/reset');
    expect(reset.status).toBe(200);
    expect(reset.body.summary.pendingOrders).toBe(2);
    expect(reset.body.roads.find(
      (road: { id: string }) => road.id === 'rd-003',
    ).status).toBe('hazardous');
    expect(reset.body.vehicles.find(
      (vehicle: { id: string }) => vehicle.id === 'veh-001',
    ).status).toBe('available');
  });

  it('enforces rate limiting and returns 429 with Retry-After header when threshold exceeded', async () => {
    const limitedApp = express();
    limitedApp.use(
      '/limited',
      createRateLimiter({ windowMs: 60_000, maxRequests: 2, skipInTest: false }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );

    expect((await request(limitedApp).get('/limited')).status).toBe(200);
    expect((await request(limitedApp).get('/limited')).status).toBe(200);

    const blocked = await request(limitedApp).get('/limited');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(blocked.body.error).toBe('Too Many Requests');
  });

  it('bounds in-memory rate-limit buckets when new client addresses arrive', async () => {
    const limitedApp = express();
    limitedApp.set('trust proxy', true);
    limitedApp.use(
      '/limited',
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 10,
        maxBuckets: 1,
        skipInTest: false,
      }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );

    const first = await request(limitedApp)
      .get('/limited')
      .set('X-Forwarded-For', '192.0.2.1');
    expect(first.status).toBe(200);

    const excessClient = await request(limitedApp)
      .get('/limited')
      .set('X-Forwarded-For', '192.0.2.2');
    expect(excessClient.status).toBe(429);
    expect(excessClient.headers['retry-after']).toBeDefined();
  });
});
