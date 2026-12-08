import type { ScenarioData } from '../data/seedScenario.js';
import {
  SupplyInventoryResultSchema,
  type DemandPriorityResult,
  type ProposedReliefPlan,
  type SupplyAllocation,
  type SupplyInventoryResult,
} from '../models/agent.js';
import { buildSafeRoadGraph, findShortestSafePath } from './routeGraph.js';

export function runSupplyInventoryAgent(
  scenario: ScenarioData,
  demandPriority: DemandPriorityResult,
  approvedPlans: readonly ProposedReliefPlan[] = [],
): SupplyInventoryResult {
  // Clone supplier inventory so planning never mutates shared scenario state.
  const workingSuppliers = scenario.suppliers
    .filter((s) => s.status !== 'offline')
    .map((s) => ({
      ...s,
      inventory: s.inventory.map((item) => ({ ...item })),
    }));

  const safeGraph = buildSafeRoadGraph(scenario.roads);
  const allocations: SupplyAllocation[] = [];
  const unmetItems: SupplyInventoryResult['unmetItems'] = [];
  const committedPlans = approvedPlans.filter((plan) => plan.status === 'approved');
  const committedAllocations = committedPlans.flatMap((plan) =>
    plan.selectedSupplies.map((supply) => ({
      orderId: plan.orderId,
      supplierId: plan.supplierId,
      supplierName: plan.supplierName,
      itemId: supply.itemId,
      itemName: supply.itemName,
      quantity: supply.quantity,
      unit: supply.unit,
    })),
  );

  for (const location of demandPriority.rankedLocations) {
    const pendingOrders = scenario.orders.filter(
      (o) => o.emergencyId === location.emergencyId && o.status === 'pending',
    );

    for (const order of pendingOrders) {
      const requestedItems = new Map<
        string,
        (typeof order.requestedItems)[number]
      >();
      for (const item of order.requestedItems) {
        const key = `${item.itemName}\u0000${item.unit}`;
        const existing = requestedItems.get(key);
        requestedItems.set(key, existing ? { ...existing, quantity: existing.quantity + item.quantity } : item);
      }

      for (const reqItem of requestedItems.values()) {
        const allocationStart = allocations.length;
        const committedQuantity = committedAllocations
          .filter(
            (allocation) =>
              allocation.orderId === order.id &&
              allocation.itemName === reqItem.itemName &&
              allocation.unit === reqItem.unit,
          )
          .reduce((sum, allocation) => sum + allocation.quantity, 0);
        let remainingNeeded = Math.max(0, reqItem.quantity - committedQuantity);
        if (remainingNeeded === 0) continue;

        // Score all feasible suppliers that have positive stock AND a non-blocked route
        const candidates = workingSuppliers
          .map((supplier) => {
            const stockItem = supplier.inventory.find(
              (inv) =>
                (inv.id === reqItem.itemId ||
                  (inv.category === reqItem.category && inv.name === reqItem.itemName)) &&
                inv.quantity > 0,
            );
            if (!stockItem) return null;

            const path = findShortestSafePath(safeGraph, supplier.region, order.region);
            if (!path) return null;

            const statusPenalty = supplier.status === 'limited' ? 15 : 0;
            const fullCoverageBonus = stockItem.quantity >= remainingNeeded ? -10 : 0;
            const score = path.routeCost + statusPenalty + fullCoverageBonus;

            return { supplier, stockItem, score };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .sort((a, b) => a.score - b.score);

        // Allocate across best-ranked feasible suppliers (supports multi-supplier fulfilment)
        for (const candidate of candidates) {
          if (remainingNeeded <= 0) break;

          const allocated = Math.min(remainingNeeded, candidate.stockItem.quantity);
          if (allocated <= 0) continue;

          candidate.stockItem.quantity -= allocated;
          remainingNeeded -= allocated;

          allocations.push({
            emergencyId: order.emergencyId,
            orderId: order.id,
            region: order.region,
            supplierId: candidate.supplier.id,
            supplierName: candidate.supplier.name,
            supplierRegion: candidate.supplier.region,
            itemId: candidate.stockItem.id,
            itemName: candidate.stockItem.name,
            category: candidate.stockItem.category,
            requestedQuantity: reqItem.quantity,
            allocatedQuantity: allocated,
            unit: candidate.stockItem.unit,
            weightKg: allocated * candidate.stockItem.weightPerUnitKg,
            unmetQuantity: remainingNeeded,
          });
        }

        for (let index = allocationStart; index < allocations.length; index += 1) {
          const allocation = allocations[index];
          if (allocation) allocation.unmetQuantity = remainingNeeded;
        }

        if (remainingNeeded > 0) {
          unmetItems.push({
            emergencyId: order.emergencyId,
            orderId: order.id,
            region: order.region,
            itemName: reqItem.itemName,
            shortfallQuantity: remainingNeeded,
            unit: reqItem.unit,
          });
        }
      }
    }
  }

  return SupplyInventoryResultSchema.parse({
    allocations,
    committedAllocations,
    unmetItems,
  });
}
