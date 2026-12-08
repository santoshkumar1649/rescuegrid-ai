import { buildSafeRoadGraph, findShortestSafePath } from '../agents/routeGraph.js';
import { createSeedScenario, type ScenarioData } from '../data/seedScenario.js';
import type { ProposedReliefPlan } from '../models/agent.js';
import {
  DashboardSnapshotSchema,
  type DashboardSnapshot,
  type DashboardSummary,
  type EmergencyEvent,
  type RoadStatus,
} from '../models/domain.js';
import type { AddEmergencyInput } from '../models/simulation.js';
import {
  clearAgentState,
  markProposedPlansStaleWhere,
} from './agentEventService.js';

let currentScenario: ScenarioData = createSeedScenario();

function buildSummary(data: ScenarioData): DashboardSummary {
  const activeEmergencies = data.emergencies.filter((e) => e.status === 'active');
  const affectedRegions = new Set(activeEmergencies.map((e) => e.region)).size;
  const criticalEmergencies = activeEmergencies.filter((e) => e.severity === 'critical').length;

  const totalInventoryUnits = data.suppliers.reduce(
    (sum, supplier) =>
      sum + supplier.inventory.reduce((itemSum, item) => itemSum + item.quantity, 0),
    0,
  );

  const availableVehicles = data.vehicles.filter((v) => v.status === 'available').length;
  const pendingOrders = data.orders.filter(
    (o) => o.status === 'pending' || o.status === 'approved',
  ).length;
  const deliveriesInProgress = data.orders.filter((o) => o.status === 'in_transit').length;
  const completedDeliveries = data.orders.filter((o) => o.status === 'delivered').length;
  const blockedRoads = data.roads.filter((r) => r.status === 'blocked').length;

  return {
    activeEmergencies: activeEmergencies.length,
    affectedRegions,
    criticalEmergencies,
    totalInventoryUnits,
    availableVehicles,
    totalVehicles: data.vehicles.length,
    pendingOrders,
    deliveriesInProgress,
    completedDeliveries,
    blockedRoads,
  };
}

export function getDashboardSnapshot(): DashboardSnapshot {
  const snapshot: DashboardSnapshot = {
    mode: 'simulation',
    scenarioName: currentScenario.scenarioName,
    lastUpdated: new Date().toISOString(),
    summary: buildSummary(currentScenario),
    emergencies: currentScenario.emergencies,
    suppliers: currentScenario.suppliers,
    vehicles: currentScenario.vehicles,
    orders: currentScenario.orders,
    roads: currentScenario.roads,
  };

  return DashboardSnapshotSchema.parse(snapshot);
}

export function getScenarioSnapshotForAgents(): ScenarioData {
  return structuredClone(currentScenario);
}

export type ApprovalValidationResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Revalidates all physical & reservation constraints before approving a plan.
 * Atomically reserves supplier stock, vehicle, and order status if valid.
 */
export function tryApproveReliefPlan(plan: ProposedReliefPlan): ApprovalValidationResult {
  const emergency = currentScenario.emergencies.find((e) => e.id === plan.emergencyId);
  if (!emergency || emergency.status !== 'active') {
    return { ok: false, reason: `Emergency ${plan.emergencyId} is no longer active.` };
  }

  const order = currentScenario.orders.find((o) => o.id === plan.orderId);
  const isMultiSupplierLeg =
    order?.status === 'approved' &&
    order.supplierId !== null &&
    order.supplierId !== plan.supplierId;

  if (!order || (order.status !== 'pending' && !isMultiSupplierLeg)) {
    return {
      ok: false,
      reason: `Order ${plan.orderId} is no longer pending (current status: ${order?.status ?? 'missing'}).`,
    };
  }

  const supplier = currentScenario.suppliers.find((s) => s.id === plan.supplierId);
  if (!supplier || supplier.status === 'offline') {
    return { ok: false, reason: `Supplier ${plan.supplierName} is offline or unavailable.` };
  }

  for (const reqItem of plan.selectedSupplies) {
    const stockItem = supplier.inventory.find((i) => i.id === reqItem.itemId);
    if (!stockItem || stockItem.quantity < reqItem.quantity) {
      return {
        ok: false,
        reason: `Insufficient stock for ${reqItem.itemName} at ${supplier.name} (needed ${reqItem.quantity}, available ${stockItem?.quantity ?? 0}).`,
      };
    }
  }

  const vehicle = currentScenario.vehicles.find((v) => v.id === plan.vehicleId);
  if (!vehicle || vehicle.status !== 'available') {
    return {
      ok: false,
      reason: `Vehicle ${plan.vehicleCallSign} is no longer available (status: ${vehicle?.status ?? 'missing'}).`,
    };
  }

  if (vehicle.capacityKg < plan.totalWeightKg) {
    return {
      ok: false,
      reason: `Vehicle ${vehicle.callSign} capacity (${vehicle.capacityKg} kg) is below cargo weight (${plan.totalWeightKg} kg).`,
    };
  }

  const alreadyReserved = currentScenario.orders.some(
    (o) =>
      o.id !== order.id &&
      (o.status === 'approved' || o.status === 'in_transit') &&
      o.assignedVehicleId === vehicle.id,
  );
  if (alreadyReserved) {
    return {
      ok: false,
      reason: `Vehicle ${vehicle.callSign} is already reserved by another active order.`,
    };
  }

  const safeGraph = buildSafeRoadGraph(currentScenario.roads);
  const legToSupplier = findShortestSafePath(
    safeGraph,
    vehicle.currentLocation.name,
    supplier.region,
  );
  const legToDest = findShortestSafePath(safeGraph, supplier.region, plan.destination);
  if (!legToSupplier || !legToDest) {
    return {
      ok: false,
      reason: `Planned route to ${plan.destination} is no longer feasible due to blocked road conditions.`,
    };
  }

  // All constraints verified: apply atomic reservations
  for (const reqItem of plan.selectedSupplies) {
    const stockItem = supplier.inventory.find((i) => i.id === reqItem.itemId);
    if (stockItem) {
      stockItem.quantity -= reqItem.quantity;
    }
  }

  vehicle.status = 'in_transit';
  order.status = 'approved';
  order.assignedVehicleId = vehicle.id;
  order.supplierId = supplier.id;

  return { ok: true };
}

export function setRoadStatus(roadId: string, status: RoadStatus): boolean {
  const road = currentScenario.roads.find((r) => r.id === roadId);
  if (!road) return false;
  road.status = status;
  return true;
}

export type DisruptionResult =
  | { ok: true; message: string; stalePlansCount: number; snapshot: DashboardSnapshot }
  | { ok: false; statusCode: 400 | 404 | 409; message: string };

let simEmergencyCounter = 100;
let simOrderCounter = 200;

const SEVERITY_NEXT: Record<EmergencyEvent['severity'], EmergencyEvent['severity'] | null> = {
  low: 'moderate',
  moderate: 'high',
  high: 'critical',
  critical: null,
};

export function blockRoadCorridor(roadId: string): DisruptionResult {
  const road = currentScenario.roads.find((r) => r.id === roadId);
  if (!road) {
    return { ok: false, statusCode: 404, message: `Road corridor ${roadId} not found.` };
  }
  if (road.status === 'blocked') {
    return { ok: false, statusCode: 409, message: `${road.name} is already blocked.` };
  }

  road.status = 'blocked';
  const stalePlansCount = markProposedPlansStaleWhere(
    (plan) => plan.routeRoadNames.includes(road.name),
    `Road corridor ${road.name} became blocked.`,
  );

  return {
    ok: true,
    message: `Blocked corridor: ${road.name} (${road.fromRegion} ↔ ${road.toRegion}).`,
    stalePlansCount,
    snapshot: getDashboardSnapshot(),
  };
}

export function disableFleetVehicle(vehicleId: string): DisruptionResult {
  const vehicle = currentScenario.vehicles.find((v) => v.id === vehicleId);
  if (!vehicle) {
    return { ok: false, statusCode: 404, message: `Vehicle ${vehicleId} not found.` };
  }
  if (vehicle.status === 'maintenance') {
    return {
      ok: false,
      statusCode: 409,
      message: `${vehicle.callSign} is already in maintenance.`,
    };
  }
  if (vehicle.status === 'in_transit') {
    return {
      ok: false,
      statusCode: 409,
      message: `${vehicle.callSign} is currently in transit and cannot be disabled from idle pool.`,
    };
  }

  vehicle.status = 'maintenance';
  const stalePlansCount = markProposedPlansStaleWhere(
    (plan) => plan.vehicleId === vehicle.id,
    `Assigned vehicle ${vehicle.callSign} was moved to maintenance.`,
  );

  return {
    ok: true,
    message: `Disabled vehicle: ${vehicle.callSign} moved to maintenance.`,
    stalePlansCount,
    snapshot: getDashboardSnapshot(),
  };
}

export function depleteSupplierInventory(
  supplierId: string,
  quantity: number,
  itemId: string,
): DisruptionResult {
  const supplier = currentScenario.suppliers.find((s) => s.id === supplierId);
  if (!supplier) {
    return { ok: false, statusCode: 404, message: `Supplier ${supplierId} not found.` };
  }
  if (supplier.status === 'offline') {
    return { ok: false, statusCode: 409, message: `${supplier.name} is offline.` };
  }

  const item = supplier.inventory.find((i) => i.id === itemId);
  if (!item) {
    return {
      ok: false,
      statusCode: 404,
      message: `Supply item ${itemId} not found at ${supplier.name}.`,
    };
  }
  if (item.quantity === 0) {
    return {
      ok: false,
      statusCode: 409,
      message: `${item.name} at ${supplier.name} is already depleted (0 ${item.unit}).`,
    };
  }

  const previousQty = item.quantity;
  item.quantity = Math.max(0, item.quantity - quantity);
  const reducedBy = previousQty - item.quantity;

  const stalePlansCount = markProposedPlansStaleWhere(
    (plan) =>
      plan.supplierId === supplier.id &&
      plan.selectedSupplies.some((s) => s.itemId === item.id && s.quantity > item.quantity),
    `Stock for ${item.name} at ${supplier.name} dropped to ${item.quantity} ${item.unit}.`,
  );

  return {
    ok: true,
    message: `Depleted ${item.name} at ${supplier.name} by ${reducedBy} ${item.unit} (remaining: ${item.quantity} ${item.unit}).`,
    stalePlansCount,
    snapshot: getDashboardSnapshot(),
  };
}

export function escalateEmergency(emergencyId: string): DisruptionResult {
  const emergency = currentScenario.emergencies.find((e) => e.id === emergencyId);
  if (!emergency) {
    return { ok: false, statusCode: 404, message: `Emergency ${emergencyId} not found.` };
  }
  if (emergency.status !== 'active') {
    return {
      ok: false,
      statusCode: 409,
      message: `Emergency ${emergency.title} is ${emergency.status} and cannot be escalated.`,
    };
  }

  const nextSeverity = SEVERITY_NEXT[emergency.severity];
  if (!nextSeverity) {
    return {
      ok: false,
      statusCode: 409,
      message: `Emergency ${emergency.title} is already at maximum severity (critical).`,
    };
  }

  emergency.severity = nextSeverity;
  const stalePlansCount = markProposedPlansStaleWhere(
    (plan) => plan.emergencyId === emergency.id,
    `Emergency severity escalated to ${nextSeverity}; replanning required.`,
  );

  return {
    ok: true,
    message: `Escalated ${emergency.region} (${emergency.title}) to ${nextSeverity} severity.`,
    stalePlansCount,
    snapshot: getDashboardSnapshot(),
  };
}

export function addSimulatedEmergency(input: AddEmergencyInput): DisruptionResult {
  // Match requested supply item from existing catalog so allocations can resolve cleanly
  let matchedItem: { id: string; name: string; category: ScenarioData['suppliers'][number]['inventory'][number]['category']; unit: string } | null = null;
  for (const supplier of currentScenario.suppliers) {
    const found = supplier.inventory.find((i) => i.id === input.requiredSupply.itemId);
    if (found) {
      matchedItem = found;
      break;
    }
  }

  if (!matchedItem) {
    return {
      ok: false,
      statusCode: 400,
      message: `Unknown supply item ID: ${input.requiredSupply.itemId}.`,
    };
  }

  simEmergencyCounter += 1;
  simOrderCounter += 1;

  const emergencyId = `em-${simEmergencyCounter}`;
  const orderId = `ord-${simOrderCounter}`;
  const now = new Date().toISOString();

  const existingRegionCoords =
    currentScenario.emergencies.find((e) => e.region === input.region)?.coordinates ??
    currentScenario.suppliers.find((s) => s.region === input.region)?.coordinates ?? {
      lat: 13.09,
      lng: 80.25,
    };

  currentScenario.emergencies.unshift({
    id: emergencyId,
    title: input.title,
    region: input.region,
    severity: input.severity,
    affectedPopulation: input.affectedPopulation,
    weather: input.weather,
    coordinates: existingRegionCoords,
    status: 'active',
    reportedAt: now,
    description:
      input.description ??
      `Simulated emergency incident reported in ${input.region} affecting ${input.affectedPopulation.toLocaleString()} residents.`,
  });

  currentScenario.orders.unshift({
    id: orderId,
    emergencyId,
    region: input.region,
    priorityScore: input.severity === 'critical' ? 90 : input.severity === 'high' ? 75 : 55,
    requestedItems: [
      {
        itemId: matchedItem.id,
        itemName: matchedItem.name,
        category: matchedItem.category,
        quantity: input.requiredSupply.quantity,
        unit: matchedItem.unit,
      },
    ],
    assignedVehicleId: null,
    supplierId: null,
    status: 'pending',
    createdAt: now,
  });

  return {
    ok: true,
    message: `Added emergency ${emergencyId} (${input.title}) in ${input.region} with pending order ${orderId}.`,
    stalePlansCount: 0,
    snapshot: getDashboardSnapshot(),
  };
}

export function resetScenario(): DashboardSnapshot {
  currentScenario = createSeedScenario();
  simEmergencyCounter = 100;
  simOrderCounter = 200;
  clearAgentState();
  return getDashboardSnapshot();
}
