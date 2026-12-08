import { describe, expect, it } from 'vitest';
import { runDemandPriorityAgent } from '../server/agents/demandPriorityAgent.js';
import { runFleetRouteAgent } from '../server/agents/fleetRouteAgent.js';
import { runLogisticsCoordinatorAgent } from '../server/agents/logisticsCoordinatorAgent.js';
import { runCoordinationWorkflow } from '../server/agents/orchestrator.js';
import { buildSafeRoadGraph, findShortestSafePath } from '../server/agents/routeGraph.js';
import { runSituationAwarenessAgent } from '../server/agents/situationAwarenessAgent.js';
import { runSupplyInventoryAgent } from '../server/agents/supplyInventoryAgent.js';
import { createSeedScenario } from '../server/data/seedScenario.js';
import {
  clearAgentState,
  getReliefPlans,
  setProposedPlans,
  updateReliefPlanStatus,
} from '../server/services/agentEventService.js';

describe('Stage 3: Global Supply, Fleet & Route Optimisation', () => {
  it('allocates scarce stock by priority when two relief demands compete and never exceeds total stock', () => {
    const scenario = createSeedScenario();

    // Both ord-101 (critical, Riverside) and ord-103 (moderate, North Valley) request water
    // Total available water at sup-001 = 80 packs; sup-003 has no Bottled Water Packs
    scenario.suppliers[0]!.inventory[0]!.quantity = 80;
    scenario.orders[2]!.requestedItems = [
      {
        itemId: 'inv-water-1',
        itemName: 'Bottled Water Packs (12L)',
        category: 'water',
        quantity: 60,
        unit: 'packs',
      },
    ];

    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const supply = runSupplyInventoryAgent(scenario, priority);

    const ord101Alloc = supply.allocations.find(
      (a) => a.orderId === 'ord-101' && a.itemId === 'inv-water-1',
    );
    const ord103Alloc = supply.allocations.find(
      (a) => a.orderId === 'ord-103' && a.itemId === 'inv-water-1',
    );

    // ord-101 (higher priority) gets all 80 available, ord-103 gets 0 with 60 unmet
    expect(ord101Alloc?.allocatedQuantity).toBe(80);
    expect(ord103Alloc).toBeUndefined();

    const totalAllocated = supply.allocations
      .filter((a) => a.itemId === 'inv-water-1')
      .reduce((sum, a) => sum + a.allocatedQuantity, 0);
    expect(totalAllocated).toBeLessThanOrEqual(80);
    expect(supply.unmetItems.some((u) => u.orderId === 'ord-103' && u.shortfallQuantity === 60)).toBe(
      true,
    );
  });

  it('supports multi-supplier fulfilment when one supplier cannot cover full demand', () => {
    const scenario = createSeedScenario();

    // sup-001 has 70 meal kits; sup-002 also carries 50 meal kits; ord-101 requests 100 meal kits
    scenario.suppliers[0]!.inventory[1]!.quantity = 70;
    scenario.suppliers[1]!.inventory.push({
      id: 'inv-food-1',
      name: 'Ready-to-Eat Meal Kits',
      category: 'food',
      quantity: 50,
      unit: 'boxes',
      weightPerUnitKg: 5,
    });
    scenario.orders[0]!.requestedItems = [
      {
        itemId: 'inv-food-1',
        itemName: 'Ready-to-Eat Meal Kits',
        category: 'food',
        quantity: 100,
        unit: 'boxes',
      },
    ];

    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const supply = runSupplyInventoryAgent(scenario, priority);
    const fleet = runFleetRouteAgent(scenario, priority, supply);
    const plans = runLogisticsCoordinatorAgent({
      runId: 'run-split',
      situation,
      demandPriority: priority,
      supplyInventory: supply,
      fleetRoute: fleet,
    });

    const ord101Allocs = supply.allocations.filter((a) => a.orderId === 'ord-101');
    expect(ord101Allocs).toHaveLength(2);
    const totalAllocated = ord101Allocs.reduce((sum, a) => sum + a.allocatedQuantity, 0);
    expect(totalAllocated).toBe(100);

    const splitPlans = plans.filter((p) => p.orderId === 'ord-101');
    expect(splitPlans).toHaveLength(2);
    expect(splitPlans.every((p) => p.fulfilmentStatus === 'full')).toBe(true);
    // Distinct vehicles must be assigned to the two simultaneous legs
    expect(splitPlans[0]!.vehicleId).not.toBe(splitPlans[1]!.vehicleId);

    clearAgentState();
    setProposedPlans(splitPlans);
    updateReliefPlanStatus(splitPlans[0]!.id, 'approved', 'Approved for simulated dispatch.');
    setProposedPlans(splitPlans);
    expect(getReliefPlans()).toHaveLength(2);
    expect(getReliefPlans().find((plan) => plan.id === splitPlans[0]!.id)?.status).toBe('approved');
    clearAgentState();
  });

  it('replans only the remaining demand after a supplier leg is approved', () => {
    const scenario = createSeedScenario();
    scenario.suppliers[0]!.inventory[1]!.quantity = 70;
    scenario.suppliers[1]!.inventory.push({
      id: 'inv-food-1',
      name: 'Ready-to-Eat Meal Kits',
      category: 'food',
      quantity: 50,
      unit: 'boxes',
      weightPerUnitKg: 5,
    });
    scenario.orders[0]!.requestedItems = [
      {
        itemId: 'inv-food-1',
        itemName: 'Ready-to-Eat Meal Kits',
        category: 'food',
        quantity: 100,
        unit: 'boxes',
      },
    ];

    const initialRun = runCoordinationWorkflow(scenario);
    const approvedPlan = initialRun.proposedPlans.find((plan) => plan.orderId === 'ord-101');
    expect(approvedPlan).toBeDefined();

    const supplier = scenario.suppliers.find((candidate) => candidate.id === approvedPlan!.supplierId);
    for (const supply of approvedPlan!.selectedSupplies) {
      const stockItem = supplier?.inventory.find((item) => item.id === supply.itemId);
      if (stockItem) stockItem.quantity -= supply.quantity;
    }
    const vehicle = scenario.vehicles.find((candidate) => candidate.id === approvedPlan!.vehicleId);
    if (vehicle) vehicle.status = 'reserved';

    const replanned = runCoordinationWorkflow(scenario, undefined, [
      { ...approvedPlan!, status: 'approved' },
    ]);
    const residualPlan = replanned.proposedPlans.find((plan) => plan.orderId === 'ord-101');
    const residualAllocations = replanned.supplyInventory?.allocations.filter(
      (allocation) => allocation.orderId === 'ord-101',
    );

    expect(residualAllocations?.reduce((sum, allocation) => sum + allocation.allocatedQuantity, 0))
      .toBe(100 - approvedPlan!.selectedSupplies.reduce((sum, supply) => sum + supply.quantity, 0));
    expect(residualPlan?.previouslyApprovedSupplies?.[0]?.quantity).toBe(
      approvedPlan!.selectedSupplies[0]?.quantity,
    );
    expect(residualPlan?.fulfilmentStatus).toBe('full');
  });

  it('marks demand partial when one allocated supplier leg has no available vehicle', () => {
    const scenario = createSeedScenario();
    scenario.suppliers[0]!.inventory[1]!.quantity = 70;
    scenario.suppliers[1]!.inventory.push({
      id: 'inv-food-1',
      name: 'Ready-to-Eat Meal Kits',
      category: 'food',
      quantity: 50,
      unit: 'boxes',
      weightPerUnitKg: 5,
    });
    scenario.orders[0]!.requestedItems = [
      {
        itemId: 'inv-food-1',
        itemName: 'Ready-to-Eat Meal Kits',
        category: 'food',
        quantity: 100,
        unit: 'boxes',
      },
    ];
    scenario.vehicles[0]!.status = 'maintenance';

    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const supply = runSupplyInventoryAgent(scenario, priority);
    const fleet = runFleetRouteAgent(scenario, priority, supply);
    const plans = runLogisticsCoordinatorAgent({
      runId: 'run-unrouted',
      situation,
      demandPriority: priority,
      supplyInventory: supply,
      fleetRoute: fleet,
    });
    const riversidePlan = plans.find((plan) => plan.orderId === 'ord-101');

    expect(riversidePlan?.fulfilmentStatus).toBe('partial');
    expect(riversidePlan?.unmetDemand.join(' ')).toMatch(/could not be routed/i);
  });

  it('prefers open routes over hazardous routes when both are feasible', () => {
    const scenario = createSeedScenario();
    // Add a faster-looking but hazardous shortcut from Central Hub to Westgate
    scenario.roads.push({
      id: 'rd-haz-shortcut',
      name: 'Flooded Lowland Shortcut',
      fromRegion: 'Central Hub',
      toRegion: 'Westgate',
      status: 'hazardous',
      distanceKm: 5.0,
      estimatedMinutes: 12,
    });

    const graph = buildSafeRoadGraph(scenario.roads);
    const path = findShortestSafePath(graph, 'Central Hub', 'Westgate');

    expect(path).not.toBeNull();
    // Open rd-006 (15 min, cost 15) beats hazardous rd-haz-shortcut (12 * 1.6 + 12 = 31.2)
    expect(path?.roadNames).toEqual(['Central–Westgate Connector']);
    expect(path?.containsHazardousRoad).toBe(false);
  });

  it('prevents assigning vehicles already reserved by approved or in-transit orders', () => {
    const scenario = createSeedScenario();
    // Mark veh-001 as already assigned to an approved order
    scenario.orders[1]!.status = 'approved';
    scenario.orders[1]!.assignedVehicleId = 'veh-001';

    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const supply = runSupplyInventoryAgent(scenario, priority);
    const fleet = runFleetRouteAgent(scenario, priority, supply);

    const assignedVehicles = fleet.recommendations
      .filter((r) => r.feasible && r.vehicleId !== null)
      .map((r) => r.vehicleId);

    expect(assignedVehicles).not.toContain('veh-001');
  });

  it('marks plan fulfilmentStatus as partial when stock is insufficient', () => {
    const scenario = createSeedScenario();
    scenario.suppliers[0]!.inventory[0]!.quantity = 40; // ord-101 requests 120

    const situation = runSituationAwarenessAgent(scenario);
    const priority = runDemandPriorityAgent(scenario, situation);
    const supply = runSupplyInventoryAgent(scenario, priority);
    const fleet = runFleetRouteAgent(scenario, priority, supply);
    const plans = runLogisticsCoordinatorAgent({
      runId: 'run-partial',
      situation,
      demandPriority: priority,
      supplyInventory: supply,
      fleetRoute: fleet,
    });

    const ord101Plan = plans.find((p) => p.orderId === 'ord-101');
    expect(ord101Plan?.fulfilmentStatus).toBe('partial');
    expect(ord101Plan?.unmetDemand.length).toBeGreaterThan(0);
  });
});
