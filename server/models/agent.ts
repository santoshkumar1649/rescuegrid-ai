import { z } from 'zod';
import { EmergencySeveritySchema, OrderItemRequestSchema } from './domain.js';

export const AgentNameSchema = z.enum([
  'SituationAwarenessAgent',
  'DemandPriorityAgent',
  'SupplyInventoryAgent',
  'FleetRouteAgent',
  'LogisticsCoordinatorAgent',
  'Operator',
]);

export const AgentEventStatusSchema = z.enum(['started', 'completed', 'warning', 'failed']);

export const AgentEventSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  agentName: AgentNameSchema,
  eventType: z.string().min(1),
  status: AgentEventStatusSchema,
  timestamp: z.string().datetime(),
  explanation: z.string().min(1),
  durationMs: z.number().int().nonnegative().optional(),
});

export const SituationAssessmentSchema = z.object({
  activeIncidentCount: z.number().int().nonnegative(),
  affectedRegions: z.array(z.string()),
  highestSeverity: EmergencySeveritySchema.nullable(),
  hazardousCorridors: z.array(z.string()),
  blockedCorridors: z.array(z.string()),
  summary: z.string().min(1),
});

export const RegionPrioritySchema = z.object({
  emergencyId: z.string().min(1),
  region: z.string().min(1),
  severity: EmergencySeveritySchema,
  affectedPopulation: z.number().int().nonnegative(),
  pendingOrderCount: z.number().int().nonnegative(),
  priorityScore: z.number().min(0).max(100),
  rationale: z.string().min(1),
});

export const DemandPriorityResultSchema = z.object({
  rankedLocations: z.array(RegionPrioritySchema),
});

export const SupplyAllocationSchema = z.object({
  emergencyId: z.string().min(1),
  orderId: z.string().min(1),
  region: z.string().min(1),
  supplierId: z.string().min(1),
  supplierName: z.string().min(1),
  supplierRegion: z.string().min(1),
  itemId: z.string().min(1),
  itemName: z.string().min(1),
  category: OrderItemRequestSchema.shape.category,
  requestedQuantity: z.number().int().positive(),
  allocatedQuantity: z.number().int().nonnegative(),
  unit: z.string().min(1),
  weightKg: z.number().nonnegative(),
  unmetQuantity: z.number().int().nonnegative(),
});

export const SupplyInventoryResultSchema = z.object({
  allocations: z.array(SupplyAllocationSchema),
  committedAllocations: z
    .array(
      z.object({
        orderId: z.string().min(1),
        supplierId: z.string().min(1),
        supplierName: z.string().min(1),
        itemId: z.string().min(1),
        itemName: z.string().min(1),
        quantity: z.number().int().positive(),
        unit: z.string().min(1),
      }),
    )
    .default([]),
  unmetItems: z.array(
    z.object({
      emergencyId: z.string().min(1),
      orderId: z.string().min(1),
      region: z.string().min(1),
      itemName: z.string().min(1),
      shortfallQuantity: z.number().int().positive(),
      unit: z.string().min(1),
    }),
  ),
});

export const RouteRecommendationSchema = z.object({
  emergencyId: z.string().min(1),
  orderId: z.string().min(1),
  region: z.string().min(1),
  supplierId: z.string().min(1),
  supplierRegion: z.string().min(1),
  vehicleId: z.string().min(1).nullable(),
  vehicleCallSign: z.string().min(1).nullable(),
  vehicleType: z.string().min(1).nullable(),
  vehicleCapacityKg: z.number().nonnegative(),
  requiredWeightKg: z.number().nonnegative(),
  routeSegments: z.array(z.string()),
  routeRoadNames: z.array(z.string()),
  totalDistanceKm: z.number().nonnegative(),
  estimatedMinutes: z.number().nonnegative(),
  routeScore: z.number().nonnegative().default(0),
  optimisationScore: z.number().nonnegative().default(0),
  alternativesConsidered: z.array(z.string()).default([]),
  containsHazardousRoad: z.boolean(),
  feasible: z.boolean(),
  rejectionReason: z.string().nullable(),
});

export const FleetRouteResultSchema = z.object({
  recommendations: z.array(RouteRecommendationSchema),
});

export const CoordinationInputSummarySchema = z.object({
  scenarioName: z.string().min(1),
  activeIncidents: z.number().int().nonnegative(),
  pendingOrders: z.number().int().nonnegative(),
  operationalSuppliers: z.number().int().nonnegative(),
  availableVehicles: z.number().int().nonnegative(),
  roadCorridors: z.number().int().nonnegative(),
});

export const ReliefPlanStatusSchema = z.enum(['proposed', 'approved', 'rejected']);
export const FulfilmentStatusSchema = z.enum(['full', 'partial', 'unfulfilled']);
export const PlanFeasibilitySchema = z.enum(['feasible', 'infeasible', 'stale']);

export const ProposedReliefPlanSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  orderId: z.string().min(1),
  emergencyId: z.string().min(1),
  destination: z.string().min(1),
  emergencySeverity: EmergencySeveritySchema,
  priorityScore: z.number().min(0).max(100),
  supplierId: z.string().min(1),
  supplierName: z.string().min(1),
  selectedSupplies: z.array(
    z.object({
      itemId: z.string().min(1),
      itemName: z.string().min(1),
      quantity: z.number().int().positive(),
      unit: z.string().min(1),
    }),
  ),
  previouslyApprovedSupplies: z
    .array(
      z.object({
        itemId: z.string().min(1),
        itemName: z.string().min(1),
        quantity: z.number().int().positive(),
        unit: z.string().min(1),
        supplierName: z.string().min(1),
      }),
    )
    .default([]),
  vehicleId: z.string().min(1),
  vehicleCallSign: z.string().min(1),
  vehicleCapacityKg: z.number().nonnegative().default(0),
  plannedRoute: z.array(z.string()),
  routeRoadNames: z.array(z.string()),
  estimatedMinutes: z.number().positive(),
  totalDistanceKm: z.number().positive(),
  totalWeightKg: z.number().positive(),
  fulfilmentStatus: FulfilmentStatusSchema.default('full'),
  feasibility: PlanFeasibilitySchema.default('feasible'),
  optimisationScore: z.number().nonnegative().default(0),
  alternativesConsidered: z.array(z.string()).default([]),
  decisionExplanation: z.string().min(1),
  unmetDemand: z.array(z.string()),
  status: ReliefPlanStatusSchema,
  operatorNote: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const CoordinationRunResultSchema = z.object({
  runId: z.string().min(1),
  status: z.enum(['completed', 'failed']),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  inputSummary: CoordinationInputSummarySchema,
  situationAssessment: SituationAssessmentSchema.nullable(),
  demandPriority: DemandPriorityResultSchema.nullable(),
  supplyInventory: SupplyInventoryResultSchema.nullable(),
  fleetRoute: FleetRouteResultSchema.nullable(),
  proposedPlans: z.array(ProposedReliefPlanSchema),
  events: z.array(AgentEventSchema),
  error: z.string().optional(),
});

export const ApprovePlanBodySchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export const RejectPlanBodySchema = z.object({
  reason: z.string().trim().min(3, 'Rejection reason must be at least 3 characters').max(500),
});

export type AgentName = z.infer<typeof AgentNameSchema>;
export type AgentEventStatus = z.infer<typeof AgentEventStatusSchema>;
export type AgentEvent = z.infer<typeof AgentEventSchema>;
export type SituationAssessment = z.infer<typeof SituationAssessmentSchema>;
export type RegionPriority = z.infer<typeof RegionPrioritySchema>;
export type DemandPriorityResult = z.infer<typeof DemandPriorityResultSchema>;
export type SupplyAllocation = z.infer<typeof SupplyAllocationSchema>;
export type SupplyInventoryResult = z.infer<typeof SupplyInventoryResultSchema>;
export type RouteRecommendation = z.infer<typeof RouteRecommendationSchema>;
export type FleetRouteResult = z.infer<typeof FleetRouteResultSchema>;
export type CoordinationInputSummary = z.infer<typeof CoordinationInputSummarySchema>;
export type ProposedReliefPlan = z.infer<typeof ProposedReliefPlanSchema>;
export type CoordinationRunResult = z.infer<typeof CoordinationRunResultSchema>;
