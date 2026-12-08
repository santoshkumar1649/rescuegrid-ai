import type { EmergencySeverity, SupplyCategory } from './domain';

export type AgentName =
  | 'SituationAwarenessAgent'
  | 'DemandPriorityAgent'
  | 'SupplyInventoryAgent'
  | 'FleetRouteAgent'
  | 'LogisticsCoordinatorAgent'
  | 'Operator';

export type AgentEventStatus = 'started' | 'completed' | 'warning' | 'failed';

export interface AgentEvent {
  id: string;
  runId: string;
  agentName: AgentName;
  eventType: string;
  status: AgentEventStatus;
  timestamp: string;
  explanation: string;
  durationMs?: number;
}

export interface SituationAssessment {
  activeIncidentCount: number;
  affectedRegions: string[];
  highestSeverity: EmergencySeverity | null;
  hazardousCorridors: string[];
  blockedCorridors: string[];
  summary: string;
}

export interface RegionPriority {
  emergencyId: string;
  region: string;
  severity: EmergencySeverity;
  affectedPopulation: number;
  pendingOrderCount: number;
  priorityScore: number;
  rationale: string;
}

export interface SupplyAllocation {
  emergencyId: string;
  orderId: string;
  region: string;
  supplierId: string;
  supplierName: string;
  supplierRegion: string;
  itemId: string;
  itemName: string;
  category: SupplyCategory;
  requestedQuantity: number;
  allocatedQuantity: number;
  unit: string;
  weightKg: number;
  unmetQuantity: number;
}

export interface UnmetSupplyDemand {
  emergencyId: string;
  orderId: string;
  region: string;
  itemName: string;
  shortfallQuantity: number;
  unit: string;
}

export interface RouteRecommendation {
  emergencyId: string;
  orderId: string;
  region: string;
  supplierId: string;
  supplierRegion: string;
  vehicleId: string | null;
  vehicleCallSign: string | null;
  vehicleType: string | null;
  vehicleCapacityKg: number;
  requiredWeightKg: number;
  routeSegments: string[];
  routeRoadNames: string[];
  totalDistanceKm: number;
  estimatedMinutes: number;
  routeScore: number;
  optimisationScore: number;
  alternativesConsidered: string[];
  containsHazardousRoad: boolean;
  feasible: boolean;
  rejectionReason: string | null;
}

export interface CoordinationInputSummary {
  scenarioName: string;
  activeIncidents: number;
  pendingOrders: number;
  operationalSuppliers: number;
  availableVehicles: number;
  roadCorridors: number;
}

export interface SelectedSupplyItem {
  itemId: string;
  itemName: string;
  quantity: number;
  unit: string;
}

export interface PreviouslyApprovedSupply extends SelectedSupplyItem {
  supplierName: string;
}

export interface CommittedAllocation extends PreviouslyApprovedSupply {
  orderId: string;
  supplierId: string;
}

export type ReliefPlanStatus = 'proposed' | 'approved' | 'rejected';
export type FulfilmentStatus = 'full' | 'partial' | 'unfulfilled';
export type PlanFeasibility = 'feasible' | 'infeasible' | 'stale';

export interface ProposedReliefPlan {
  id: string;
  runId: string;
  orderId: string;
  emergencyId: string;
  destination: string;
  emergencySeverity: EmergencySeverity;
  priorityScore: number;
  supplierId: string;
  supplierName: string;
  selectedSupplies: SelectedSupplyItem[];
  previouslyApprovedSupplies?: PreviouslyApprovedSupply[];
  vehicleId: string;
  vehicleCallSign: string;
  vehicleCapacityKg: number;
  plannedRoute: string[];
  routeRoadNames: string[];
  estimatedMinutes: number;
  totalDistanceKm: number;
  totalWeightKg: number;
  fulfilmentStatus: FulfilmentStatus;
  feasibility: PlanFeasibility;
  optimisationScore: number;
  alternativesConsidered: string[];
  decisionExplanation: string;
  unmetDemand: string[];
  status: ReliefPlanStatus;
  operatorNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoordinationRunResult {
  runId: string;
  status: 'completed' | 'failed';
  startedAt: string;
  completedAt: string;
  inputSummary: CoordinationInputSummary;
  situationAssessment: SituationAssessment | null;
  demandPriority: { rankedLocations: RegionPriority[] } | null;
  supplyInventory: {
    allocations: SupplyAllocation[];
    committedAllocations?: CommittedAllocation[];
    unmetItems: UnmetSupplyDemand[];
  } | null;
  fleetRoute: { recommendations: RouteRecommendation[] } | null;
  proposedPlans: ProposedReliefPlan[];
  events: AgentEvent[];
  error?: string;
}
