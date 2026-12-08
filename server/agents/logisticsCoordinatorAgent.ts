import {
  ProposedReliefPlanSchema,
  type DemandPriorityResult,
  type FleetRouteResult,
  type ProposedReliefPlan,
  type SituationAssessment,
  type SupplyInventoryResult,
} from '../models/agent.js';

export interface CoordinatorInput {
  runId: string;
  situation: SituationAssessment;
  demandPriority: DemandPriorityResult;
  supplyInventory: SupplyInventoryResult;
  fleetRoute: FleetRouteResult;
}

export function runLogisticsCoordinatorAgent(input: CoordinatorInput): ProposedReliefPlan[] {
  const now = new Date().toISOString();
  const plans: ProposedReliefPlan[] = [];

  for (const rec of input.fleetRoute.recommendations) {
    if (!rec.feasible || !rec.vehicleId || !rec.vehicleCallSign || rec.estimatedMinutes <= 0) {
      continue;
    }

    const allocations = input.supplyInventory.allocations.filter(
      (a) =>
        a.orderId === rec.orderId &&
        a.supplierId === rec.supplierId &&
        a.allocatedQuantity > 0,
    );

    if (allocations.length === 0) {
      continue;
    }

    const priorityEntry = input.demandPriority.rankedLocations.find(
      (loc) => loc.emergencyId === rec.emergencyId,
    );

    if (!priorityEntry) {
      continue;
    }

    const firstAlloc = allocations[0];
    if (!firstAlloc) continue;

    const unmetNotes = input.supplyInventory.unmetItems
      .filter((u) => u.orderId === rec.orderId)
      .map((u) => `${u.itemName}: short ${u.shortfallQuantity} ${u.unit}`);

    const totalOrderPlans = input.fleetRoute.recommendations.filter(
      (r) => r.orderId === rec.orderId && r.feasible,
    ).length;

    const fulfilmentStatus: ProposedReliefPlan['fulfilmentStatus'] =
      unmetNotes.length > 0 ? 'partial' : 'full';

    const hazardNote = rec.containsHazardousRoad
      ? ' Route includes a penalized hazardous corridor; caution advised.'
      : ' Route uses open, non-blocked corridors.';

    const splitNote =
      totalOrderPlans > 1 ? ` Fulfilled via multi-supplier split (${totalOrderPlans} legs).` : '';

    const decisionExplanation =
      `Prioritized ${rec.region} (score ${priorityEntry.priorityScore}/100, ${priorityEntry.severity}). ` +
      `Selected ${firstAlloc.supplierName} for ${allocations.length} supply line(s) (${rec.requiredWeightKg} kg) ` +
      `assigned to ${rec.vehicleCallSign} (${rec.vehicleCapacityKg} kg capacity, objective cost ${rec.optimisationScore}).` +
      `${hazardNote}${splitNote}`;

    const planId =
      totalOrderPlans > 1 ? `plan-${rec.orderId}-${rec.supplierId}` : `plan-${rec.orderId}`;

    const plan = ProposedReliefPlanSchema.parse({
      id: planId,
      runId: input.runId,
      orderId: rec.orderId,
      emergencyId: rec.emergencyId,
      destination: rec.region,
      emergencySeverity: priorityEntry.severity,
      priorityScore: priorityEntry.priorityScore,
      supplierId: rec.supplierId,
      supplierName: firstAlloc.supplierName,
      selectedSupplies: allocations.map((a) => ({
        itemId: a.itemId,
        itemName: a.itemName,
        quantity: a.allocatedQuantity,
        unit: a.unit,
      })),
      vehicleId: rec.vehicleId,
      vehicleCallSign: rec.vehicleCallSign,
      vehicleCapacityKg: rec.vehicleCapacityKg,
      plannedRoute: rec.routeSegments,
      routeRoadNames: rec.routeRoadNames,
      estimatedMinutes: rec.estimatedMinutes,
      totalDistanceKm: rec.totalDistanceKm,
      totalWeightKg: rec.requiredWeightKg,
      fulfilmentStatus,
      feasibility: 'feasible',
      optimisationScore: rec.optimisationScore,
      alternativesConsidered: rec.alternativesConsidered,
      decisionExplanation,
      unmetDemand: unmetNotes,
      status: 'proposed',
      operatorNote: null,
      createdAt: now,
      updatedAt: now,
    });

    plans.push(plan);
  }

  return plans;
}
