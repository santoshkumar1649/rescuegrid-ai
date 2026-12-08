import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { createRateLimiter } from '../server/middleware/rateLimit.js';

describe('Stage 6: End-to-End Workflow & Security Regression', () => {
  const app = createApp();

  beforeEach(async () => {
    await request(app).post('/api/simulation/reset');
  });

  it('executes the complete 12-step emergency coordination, approval, disruption, replan, briefing, and reset journey', async () => {
    // 1-2. Load dashboard and inspect scenario
    const dash1 = await request(app).get('/api/dashboard');
    expect(dash1.status).toBe(200);
    expect(dash1.body.mode).toBe('simulation');
    expect(dash1.body.summary.pendingOrders).toBe(2);

    // 3-4. Run emergency coordination and inspect proposed plans & events
    const run1 = await request(app).post('/api/agents/run');
    expect(run1.status).toBe(200);
    expect(run1.body.proposedPlans).toHaveLength(2);

    const eventsRes = await request(app).get('/api/agents/events');
    expect(eventsRes.body.events.length).toBeGreaterThanOrEqual(10);

    const firstPlan = run1.body.proposedPlans[0];
    const secondPlan = run1.body.proposedPlans[1];

    // 5. Approve first feasible plan
    const approveRes = await request(app)
      .post(`/api/relief-plans/${firstPlan.id}/approve`)
      .send({ note: 'Operator cleared' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.plan.status).toBe('approved');

    // 6. Reject second plan with valid reason
    const rejectRes = await request(app)
      .post(`/api/relief-plans/${secondPlan.id}/reject`)
      .send({ reason: 'Holding vehicle in reserve' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.plan.status).toBe('rejected');

    // 7-8. Introduce disruption (add new high-severity emergency) and replan
    const addEmRes = await request(app).post('/api/simulation/emergencies').send({
      title: 'Bridge Approach Washout',
      region: 'North Valley',
      severity: 'high',
      affectedPopulation: 6000,
      requiredSupply: { itemId: 'inv-water-1', quantity: 40 },
    });
    expect(addEmRes.status).toBe(201);

    // 9. Re-run coordination -> new plan for North Valley uses remaining available vehicle
    const run2 = await request(app).post('/api/agents/run');
    expect(run2.status).toBe(200);
    expect(run2.body.proposedPlans.length).toBeGreaterThanOrEqual(1);

    // 10-11. Check service status & generate operational briefing
    const svcRes = await request(app).get('/api/services/status');
    expect(svcRes.status).toBe(200);

    const briefingRes = await request(app).post('/api/agents/briefing');
    expect(briefingRes.status).toBe(200);
    expect(briefingRes.body.summary).toContain('Operational Briefing');

    // 12. Reset scenario and confirm initial state is restored
    const resetRes = await request(app).post('/api/simulation/reset');
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.summary.pendingOrders).toBe(2);
    expect(resetRes.body.emergencies).toHaveLength(3);

    const plansAfterReset = await request(app).get('/api/relief-plans');
    expect(plansAfterReset.body.plans).toHaveLength(0);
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
});
