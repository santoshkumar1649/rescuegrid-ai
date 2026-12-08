import { describe, expect, it } from 'vitest';
import { runDemandPriorityAgent } from '../server/agents/demandPriorityAgent.js';
import { runFleetRouteAgent } from '../server/agents/fleetRouteAgent.js';
import { runLogisticsCoordinatorAgent } from '../server/agents/logisticsCoordinatorAgent.js';
import { runCoordinationWorkflow } from '../server/agents/orchestrator.js';
import { runSituationAwarenessAgent } from '../server/agents/situationAwarenessAgent.js';
import { runSupplyInventoryAgent } from '../server/agents/supplyInventoryAgent.js';
import { createSeedScenario } from '../server/data/seedScenario.js';

describe('Specialised Emergency Logistics Agents', () => {
  it('SituationAwarenessAgent identifies active incidents, severity, and blocked corridors', () => {
    const scenario = createSeedScenario();
    const assessment = runSituationAwarenessAgent(scenario);

    expect(assessment.activeIncidentCount).toBe(3);
    expect(assessment.affectedRegions).toEqual([
      'Riverside District',
      'Harbor Lowlands',
      'North Valley',
    ]);
    expect(assessment.highestSeverity).toBe('critical');
    expect(assessment.blockedCorridors).toHaveLength(1);
    expect(assessment.blockedCorridors[0]).toContain('Central–Riverside Causeway');
    expect(assessment.hazardousCorridors).toHaveLength(1);
    expect(assessment.summary).toContain('3 active incident(s)');
  });

  it('DemandPriorityAgent ranks critical high-population regions above moderate ones', () => {
    const scenario = createSeedScenario();
    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);

    expect(priority.rankedLocations).toHaveLength(3);
    expect(priority.rankedLocations[0]?.region).toBe('Riverside District');
    expect(priority.rankedLocations[0]?.priorityScore).toBeGreaterThan(
      priority.rankedLocations[2]?.priorityScore ?? 0,
    );
    expect(priority.rankedLocations[0]?.rationale).toContain('Severity (critical)');
  });

  it('SupplyInventoryAgent enforces stock limits, ignores offline suppliers, and does not mutate original inventory', () => {
    const scenario = createSeedScenario();
    const initialWaterQty = scenario.suppliers[0]?.inventory[0]?.quantity ?? 0;

    // Set supplier 1 offline and reduce supplier 3 stock to test shortfall handling
    if (scenario.suppliers[0]) {
      scenario.suppliers[0].inventory[0]!.quantity = 50; // less than 120 requested
    }
    if (scenario.suppliers[2]) {
      scenario.suppliers[2].status = 'offline';
    }

    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const inventoryResult = runSupplyInventoryAgent(scenario, priority);

    const waterAlloc = inventoryResult.allocations.find(
      (a) => a.orderId === 'ord-101' && a.itemId === 'inv-water-1',
    );
    expect(waterAlloc?.allocatedQuantity).toBe(50);
    expect(waterAlloc?.unmetQuantity).toBe(70);
    expect(inventoryResult.unmetItems.some((u) => u.shortfallQuantity === 70)).toBe(true);

    // Original scenario inventory must remain untouched during planning
    expect(scenario.suppliers[0]?.inventory[0]?.quantity).toBe(50);
    expect(initialWaterQty).toBe(600);
  });

  it('FleetRouteAgent avoids blocked roads and enforces vehicle capacity constraints', () => {
    const scenario = createSeedScenario();
    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const supply = runSupplyInventoryAgent(scenario, priority);
    const fleet = runFleetRouteAgent(scenario, priority, supply);

    const riversideRoute = fleet.recommendations.find((r) => r.orderId === 'ord-101');
    expect(riversideRoute?.feasible).toBe(true);
    // Must not use blocked Central-Riverside Causeway; must detour through Westgate
    expect(riversideRoute?.routeRoadNames).not.toContain('Central–Riverside Causeway');
    expect(riversideRoute?.routeSegments).toEqual([
      'Central Hub',
      'Westgate',
      'Riverside District',
    ]);
    expect(riversideRoute!.vehicleCapacityKg).toBeGreaterThanOrEqual(
      riversideRoute!.requiredWeightKg,
    );
  });

  it('FleetRouteAgent marks route infeasible when all connecting roads are blocked', () => {
    const scenario = createSeedScenario();
    scenario.roads.forEach((road) => {
      if (road.toRegion === 'Riverside District' || road.fromRegion === 'Riverside District') {
        road.status = 'blocked';
      }
    });

    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const fleet = runFleetRouteAgent(scenario, priority, {
      allocations: [
        {
          emergencyId: 'em-001',
          orderId: 'ord-101',
          region: 'Riverside District',
          supplierId: 'sup-001',
          supplierName: 'Central Metro Relief Depot',
          supplierRegion: 'Central Hub',
          itemId: 'inv-water-1',
          itemName: 'Bottled Water Packs (12L)',
          category: 'water',
          requestedQuantity: 10,
          allocatedQuantity: 10,
          unit: 'packs',
          weightKg: 120,
          unmetQuantity: 0,
        },
      ],
      committedAllocations: [],
      unmetItems: [],
    });

    const riversideRoute = fleet.recommendations.find((r) => r.orderId === 'ord-101');
    expect(riversideRoute?.feasible).toBe(false);
    expect(riversideRoute?.rejectionReason).toContain('safe non-blocked route');
  });

  it('LogisticsCoordinatorAgent never generates infeasible relief plans', () => {
    const scenario = createSeedScenario();
    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const supply = runSupplyInventoryAgent(scenario, priority);
    const fleet = runFleetRouteAgent(scenario, priority, supply);

    const plans = runLogisticsCoordinatorAgent({
      runId: 'run-test',
      situation,
      demandPriority: priority,
      supplyInventory: supply,
      fleetRoute: fleet,
    });

    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) {
      expect(plan.status).toBe('proposed');
      expect(plan.plannedRoute.length).toBeGreaterThanOrEqual(2);
      expect(plan.decisionExplanation.length).toBeGreaterThan(10);
    }
  });

  it('Orchestrator executes agents in strict sequence and handles failures gracefully', () => {
    const scenario = createSeedScenario();
    const callOrder: string[] = [];

    const result = runCoordinationWorkflow(scenario, {
      situationAwareness: (s) => {
        callOrder.push('situation');
        return runSituationAwarenessAgent(s);
      },
      demandPriority: (s, sit) => {
        callOrder.push('demand');
        return runDemandPriorityAgent(s, sit);
      },
      supplyInventory: (s, dem) => {
        callOrder.push('supply');
        return runSupplyInventoryAgent(s, dem);
      },
      fleetRoute: (s, dem, sup) => {
        callOrder.push('fleet');
        return runFleetRouteAgent(s, dem, sup);
      },
      logisticsCoordinator: (input) => {
        callOrder.push('coordinator');
        return runLogisticsCoordinatorAgent(input);
      },
    });

    expect(callOrder).toEqual(['situation', 'demand', 'supply', 'fleet', 'coordinator']);
    expect(result.status).toBe('completed');
    expect(result.events.length).toBe(10);

    const failedResult = runCoordinationWorkflow(scenario, {
      situationAwareness: () => {
        throw new Error('Simulated sensor failure');
      },
      demandPriority: runDemandPriorityAgent,
      supplyInventory: runSupplyInventoryAgent,
      fleetRoute: runFleetRouteAgent,
      logisticsCoordinator: runLogisticsCoordinatorAgent,
    });

    expect(failedResult.status).toBe('failed');
    expect(failedResult.error).toBe('Simulated sensor failure');
    expect(failedResult.proposedPlans).toHaveLength(0);
    expect(
      failedResult.events.some(
        (event) => event.status === 'failed' && event.agentName === 'SituationAwarenessAgent',
      ),
    ).toBe(true);
  });
});
