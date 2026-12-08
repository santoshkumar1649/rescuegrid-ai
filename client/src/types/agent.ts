import type { EmergencySeverity } from './domain';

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
}

export interface SelectedSupplyItem {
  itemId: string;
  itemName: string;
  quantity: number;
  unit: string;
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
  proposedPlans: ProposedReliefPlan[];
  events: AgentEvent[];
  error?: string;
}
