import type { ScenarioData } from '../data/seedScenario.js';
import {
  FleetRouteResultSchema,
  type DemandPriorityResult,
  type FleetRouteResult,
  type RouteRecommendation,
  type SupplyInventoryResult,
} from '../models/agent.js';
import { buildSafeRoadGraph, findShortestSafePath } from './routeGraph.js';

export function runFleetRouteAgent(
  scenario: ScenarioData,
  demandPriority: DemandPriorityResult,
  supplyInventory: SupplyInventoryResult,
): FleetRouteResult {
  const safeGraph = buildSafeRoadGraph(scenario.roads);

  // Exclude vehicles already reserved by approved or in-transit orders
  const reservedVehicleIds = new Set(
    scenario.orders
      .filter(
        (o) =>
          (o.status === 'approved' || o.status === 'in_transit') && o.assignedVehicleId !== null,
      )
      .map((o) => o.assignedVehicleId as string),
  );

  const usedVehicleIds = new Set<string>(reservedVehicleIds);
  const recommendations: RouteRecommendation[] = [];

  for (const location of demandPriority.rankedLocations) {
    const locationAllocations = supplyInventory.allocations.filter(
      (a) => a.emergencyId === location.emergencyId && a.allocatedQuantity > 0,
    );

    if (locationAllocations.length === 0) continue;

    // Group allocations by (orderId, supplierId)
    const grouped = new Map<string, typeof locationAllocations>();
    for (const alloc of locationAllocations) {
      const key = `${alloc.orderId}::${alloc.supplierId}`;
      const list = grouped.get(key) ?? [];
      list.push(alloc);
      grouped.set(key, list);
    }

    for (const [, group] of grouped) {
      const first = group[0];
      if (!first) continue;

      const requiredWeightKg = group.reduce((sum, item) => sum + item.weightKg, 0);
      const candidateVehicles = scenario.vehicles.filter(
        (v) => v.status === 'available' && !usedVehicleIds.has(v.id),
      );

      const alternativesConsidered: string[] = [];

      let bestMatch: {
        vehicle: (typeof candidateVehicles)[number];
        regions: string[];
        roadNames: string[];
        totalDistanceKm: number;
        estimatedMinutes: number;
        routeScore: number;
        optimisationScore: number;
        containsHazardousRoad: boolean;
      } | null = null;

      for (const vehicle of candidateVehicles) {
        if (vehicle.capacityKg < requiredWeightKg) {
          alternativesConsidered.push(
            `${vehicle.callSign}: skipped (capacity ${vehicle.capacityKg} kg < ${requiredWeightKg} kg required)`,
          );
          continue;
        }

        const legToSupplier = findShortestSafePath(
          safeGraph,
          vehicle.currentLocation.name,
          first.supplierRegion,
        );
        const legToDest = findShortestSafePath(
          safeGraph,
          first.supplierRegion,
          first.region,
        );

        if (!legToSupplier || !legToDest) {
          alternativesConsidered.push(
            `${vehicle.callSign}: skipped (no safe non-blocked route)`,
          );
          continue;
        }

        const combinedRegions = [
          ...legToSupplier.regions,
          ...legToDest.regions.slice(1),
        ];
        const combinedRoads = [...legToSupplier.roadNames, ...legToDest.roadNames];
        const totalMinutes = legToSupplier.estimatedMinutes + legToDest.estimatedMinutes;
        const totalDistance =
          Math.round((legToSupplier.totalDistanceKm + legToDest.totalDistanceKm) * 10) / 10;
        const combinedRouteScore =
          Math.round((legToSupplier.routeCost + legToDest.routeCost) * 10) / 10;

        // Objective: minimize route cost + small penalty for under-utilised capacity
        const capacityWastePenalty =
          ((vehicle.capacityKg - requiredWeightKg) / vehicle.capacityKg) * 10;
        const objectiveCost = Math.round((combinedRouteScore + capacityWastePenalty) * 10) / 10;
        const utilisationPct = Math.round((requiredWeightKg / vehicle.capacityKg) * 100);

        alternativesConsidered.push(
          `${vehicle.callSign}: ${totalMinutes} min, ${totalDistance} km, ${utilisationPct}% load, cost ${objectiveCost}`,
        );

        if (!bestMatch || objectiveCost < bestMatch.optimisationScore) {
          bestMatch = {
            vehicle,
            regions: combinedRegions,
            roadNames: combinedRoads,
            totalDistanceKm: totalDistance,
            estimatedMinutes: totalMinutes,
            routeScore: combinedRouteScore,
            optimisationScore: objectiveCost,
            containsHazardousRoad:
              legToSupplier.containsHazardousRoad || legToDest.containsHazardousRoad,
          };
        }
      }

      if (bestMatch) {
        usedVehicleIds.add(bestMatch.vehicle.id);
        recommendations.push({
          emergencyId: first.emergencyId,
          orderId: first.orderId,
          region: first.region,
          supplierId: first.supplierId,
          supplierRegion: first.supplierRegion,
          vehicleId: bestMatch.vehicle.id,
          vehicleCallSign: bestMatch.vehicle.callSign,
          vehicleType: bestMatch.vehicle.type,
          vehicleCapacityKg: bestMatch.vehicle.capacityKg,
          requiredWeightKg,
          routeSegments: bestMatch.regions,
          routeRoadNames: bestMatch.roadNames,
          totalDistanceKm: bestMatch.totalDistanceKm,
          estimatedMinutes: bestMatch.estimatedMinutes,
          routeScore: bestMatch.routeScore,
          optimisationScore: bestMatch.optimisationScore,
          alternativesConsidered,
          containsHazardousRoad: bestMatch.containsHazardousRoad,
          feasible: true,
          rejectionReason: null,
        });
      } else {
        recommendations.push({
          emergencyId: first.emergencyId,
          orderId: first.orderId,
          region: first.region,
          supplierId: first.supplierId,
          supplierRegion: first.supplierRegion,
          vehicleId: null,
          vehicleCallSign: null,
          vehicleType: null,
          vehicleCapacityKg: 0,
          requiredWeightKg,
          routeSegments: [],
          routeRoadNames: [],
          totalDistanceKm: 0,
          estimatedMinutes: 0,
          routeScore: 0,
          optimisationScore: 0,
          alternativesConsidered,
          containsHazardousRoad: false,
          feasible: false,
          rejectionReason:
            candidateVehicles.length === 0
              ? 'No available unreserved vehicles remaining for assignment.'
              : `No available vehicle within capacity (${requiredWeightKg} kg) has a safe non-blocked route.`,
        });
      }
    }
  }

  return FleetRouteResultSchema.parse({ recommendations });
}
