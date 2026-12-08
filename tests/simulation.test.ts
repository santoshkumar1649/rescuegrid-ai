import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import {
  createAuthenticatedOperator,
  testOperatorPassword,
} from './helpers/operatorTestClient.js';

describe('Stage 4: Interactive Disruption Simulator', () => {
  const app = createApp({ operatorPassword: testOperatorPassword });
  let operator: Awaited<ReturnType<typeof createAuthenticatedOperator>>;

  beforeEach(async () => {
    operator = await createAuthenticatedOperator(app);
    await operator.post('/api/simulation/reset');
  });

  it('blocks a road corridor, marks affected proposed plans stale, and avoids it on replan', async () => {
    const run1 = await operator.post('/api/agents/run');
    const riversidePlan = run1.body.proposedPlans.find(
      (p: { orderId: string }) => p.orderId === 'ord-101',
    );
    expect(riversidePlan).toBeDefined();

    const blockRes = await operator
      .post('/api/simulation/roads/block')
      .send({ roadId: 'rd-002' });

    expect(blockRes.status).toBe(200);
    expect(blockRes.body.stalePlansCount).toBeGreaterThanOrEqual(1);
    expect(blockRes.body.snapshot.summary.blockedRoads).toBe(2);

    const plansRes = await request(app).get('/api/relief-plans');
    const updatedPlan = plansRes.body.plans.find(
      (p: { id: string }) => p.id === riversidePlan.id,
    );
    expect(updatedPlan.feasibility).toBe('stale');

    const run2 = await operator.post('/api/agents/run');
    const replannedRiverside = run2.body.proposedPlans.find(
      (p: { orderId: string }) => p.orderId === 'ord-101',
    );
    expect(replannedRiverside).toBeUndefined();
  });

  it('disables an available vehicle and prevents it from being assigned on replanning', async () => {
    await operator.post('/api/agents/run');

    const disableRes = await operator
      .post('/api/simulation/vehicles/disable')
      .send({ vehicleId: 'veh-001' });

    expect(disableRes.status).toBe(200);
    const veh001 = disableRes.body.snapshot.vehicles.find(
      (v: { id: string }) => v.id === 'veh-001',
    );
    expect(veh001.status).toBe('maintenance');

    const runAfter = await operator.post('/api/agents/run');
    const assignedVehicles = runAfter.body.proposedPlans.map(
      (p: { vehicleId: string }) => p.vehicleId,
    );
    expect(assignedVehicles).not.toContain('veh-001');
  });

  it('depletes supplier stock without allowing negative inventory and rejects invalid quantities', async () => {
    const invalidRes = await operator
      .post('/api/simulation/suppliers/deplete')
      .send({ supplierId: 'sup-001', itemId: 'inv-water-1', quantity: -10 });

    expect(invalidRes.status).toBe(400);

    // Deplete more than 600 available -> clamps to 0
    const depleteRes = await operator
      .post('/api/simulation/suppliers/deplete')
      .send({ supplierId: 'sup-001', itemId: 'inv-water-1', quantity: 9999 });

    expect(depleteRes.status).toBe(200);
    const sup1 = depleteRes.body.snapshot.suppliers.find(
      (s: { id: string }) => s.id === 'sup-001',
    );
    const water = sup1.inventory.find((i: { id: string }) => i.id === 'inv-water-1');
    expect(water.quantity).toBe(0);
  });

  it('escalates emergency severity, increases priority on replan, and rejects escalating critical', async () => {
    const run1 = await operator.post('/api/agents/run');
    const northValleyBefore = run1.body.demandPriority.rankedLocations.find(
      (l: { emergencyId: string }) => l.emergencyId === 'em-003',
    );

    const escalateRes = await operator
      .post('/api/simulation/emergencies/escalate')
      .send({ emergencyId: 'em-003' });

    expect(escalateRes.status).toBe(200);
    const em003 = escalateRes.body.snapshot.emergencies.find(
      (e: { id: string }) => e.id === 'em-003',
    );
    expect(em003.severity).toBe('high');

    const run2 = await operator.post('/api/agents/run');
    const northValleyAfter = run2.body.demandPriority.rankedLocations.find(
      (l: { emergencyId: string }) => l.emergencyId === 'em-003',
    );
    expect(northValleyAfter.priorityScore).toBeGreaterThan(northValleyBefore.priorityScore);

    // Escalating an already critical emergency (em-001) fails without mutating
    const criticalRes = await operator
      .post('/api/simulation/emergencies/escalate')
      .send({ emergencyId: 'em-001' });
    expect(criticalRes.status).toBe(409);
  });

  it('adds a valid emergency and rejects invalid emergency input without mutating state', async () => {
    const invalidRes = await operator.post('/api/simulation/emergencies').send({
      title: 'A',
      region: '',
      severity: 'critical',
      affectedPopulation: -5,
      requiredSupply: { itemId: 'inv-water-1', quantity: 10 },
    });
    expect(invalidRes.status).toBe(400);

    const dashBefore = await request(app).get('/api/dashboard');
    expect(dashBefore.body.emergencies).toHaveLength(3);

    const validRes = await operator.post('/api/simulation/emergencies').send({
      title: 'Substation Flood & Outage',
      region: 'North Valley',
      severity: 'high',
      affectedPopulation: 5200,
      requiredSupply: { itemId: 'inv-water-1', quantity: 50 },
    });

    expect(validRes.status).toBe(201);
    expect(validRes.body.snapshot.emergencies).toHaveLength(4);
    expect(validRes.body.snapshot.summary.pendingOrders).toBe(3);
  });

  it('resets scenario and clears simulation events and plans', async () => {
    await operator
      .post('/api/simulation/roads/block')
      .send({ roadId: 'rd-002' });
    await operator.post('/api/agents/run');

    const resetRes = await operator.post('/api/simulation/reset');
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.summary.blockedRoads).toBe(1);
    expect(resetRes.body.emergencies).toHaveLength(3);

    const eventsRes = await request(app).get('/api/agents/events');
    expect(eventsRes.body.events).toHaveLength(0);

    const plansRes = await request(app).get('/api/relief-plans');
    expect(plansRes.body.plans).toHaveLength(0);
  });
});
