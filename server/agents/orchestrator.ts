import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { ScenarioData } from '../data/seedScenario.js';
import {
  CoordinationRunResultSchema,
  type AgentEvent,
  type AgentName,
  type CoordinationRunResult,
  type ProposedReliefPlan,
} from '../models/agent.js';
import { createAgentEvent } from '../services/agentEventService.js';
import { runDemandPriorityAgent } from './demandPriorityAgent.js';
import { runFleetRouteAgent } from './fleetRouteAgent.js';
import { runLogisticsCoordinatorAgent } from './logisticsCoordinatorAgent.js';
import { runSituationAwarenessAgent } from './situationAwarenessAgent.js';
import { runSupplyInventoryAgent } from './supplyInventoryAgent.js';

export interface OrchestratorAgents {
  situationAwareness: typeof runSituationAwarenessAgent;
  demandPriority: typeof runDemandPriorityAgent;
  supplyInventory: typeof runSupplyInventoryAgent;
  fleetRoute: typeof runFleetRouteAgent;
  logisticsCoordinator: typeof runLogisticsCoordinatorAgent;
}

const DEFAULT_AGENTS: OrchestratorAgents = {
  situationAwareness: runSituationAwarenessAgent,
  demandPriority: runDemandPriorityAgent,
  supplyInventory: runSupplyInventoryAgent,
  fleetRoute: runFleetRouteAgent,
  logisticsCoordinator: runLogisticsCoordinatorAgent,
};

export function runCoordinationWorkflow(
  scenario: ScenarioData,
  agents: OrchestratorAgents = DEFAULT_AGENTS,
  approvedPlans: readonly ProposedReliefPlan[] = [],
): CoordinationRunResult {
  const runId = `run-${randomUUID()}`;
  const startedAt = new Date().toISOString();
  const events: AgentEvent[] = [];
  let activeAgent: AgentName = 'SituationAwarenessAgent';
  const inputSummary = {
    scenarioName: scenario.scenarioName,
    activeIncidents: scenario.emergencies.filter((incident) => incident.status === 'active').length,
    pendingOrders: scenario.orders.filter((order) => order.status === 'pending').length,
    operationalSuppliers: scenario.suppliers.filter((supplier) => supplier.status !== 'offline')
      .length,
    availableVehicles: scenario.vehicles.filter((vehicle) => vehicle.status === 'available').length,
    roadCorridors: scenario.roads.length,
  };

  let situationAssessment: CoordinationRunResult['situationAssessment'] = null;
  let demandPriority: CoordinationRunResult['demandPriority'] = null;
  let supplyInventory: CoordinationRunResult['supplyInventory'] = null;
  let fleetRoute: CoordinationRunResult['fleetRoute'] = null;

  try {
    events.push(
      createAgentEvent({
        runId,
        agentName: 'SituationAwarenessAgent',
        eventType: 'situation_assessment_started',
        status: 'started',
        explanation: 'Scanning active emergencies, weather, and road corridor conditions.',
      }),
    );
    const situationStartedAt = performance.now();
    situationAssessment = agents.situationAwareness(scenario);
    const situationDurationMs = Math.round(performance.now() - situationStartedAt);
    events.push(
      createAgentEvent({
        runId,
        agentName: 'SituationAwarenessAgent',
        eventType: 'emergency_locations_identified',
        status: situationAssessment.blockedCorridors.length > 0 ? 'warning' : 'completed',
        explanation: situationAssessment.summary,
        durationMs: situationDurationMs,
      }),
    );

    activeAgent = 'DemandPriorityAgent';
    events.push(
      createAgentEvent({
        runId,
        agentName: 'DemandPriorityAgent',
        eventType: 'priority_ranking_started',
        status: 'started',
        explanation: 'Calculating transparent priority scores for affected regions.',
      }),
    );
    const demandStartedAt = performance.now();
    demandPriority = agents.demandPriority(scenario, situationAssessment);
    const demandDurationMs = Math.round(performance.now() - demandStartedAt);
    const topLocation = demandPriority.rankedLocations[0];
    events.push(
      createAgentEvent({
        runId,
        agentName: 'DemandPriorityAgent',
        eventType: 'priority_ranking_completed',
        status: 'completed',
        explanation: topLocation
          ? `Ranked ${demandPriority.rankedLocations.length} region(s). Highest priority: ${topLocation.region} (${topLocation.priorityScore}/100).`
          : 'No active regions required priority ranking.',
        durationMs: demandDurationMs,
      }),
    );

    activeAgent = 'SupplyInventoryAgent';
    events.push(
      createAgentEvent({
        runId,
        agentName: 'SupplyInventoryAgent',
        eventType: 'inventory_matching_started',
        status: 'started',
        explanation: 'Matching regional supplier inventory against pending relief orders.',
      }),
    );
    const supplyStartedAt = performance.now();
    supplyInventory = agents.supplyInventory(scenario, demandPriority, approvedPlans);
    const supplyDurationMs = Math.round(performance.now() - supplyStartedAt);
    events.push(
      createAgentEvent({
        runId,
        agentName: 'SupplyInventoryAgent',
        eventType: 'inventory_matching_completed',
        status: supplyInventory.unmetItems.length > 0 ? 'warning' : 'completed',
        explanation: `Generated ${supplyInventory.allocations.length} supply allocation(s) with ${supplyInventory.unmetItems.length} shortfall item(s).`,
        durationMs: supplyDurationMs,
      }),
    );

    activeAgent = 'FleetRouteAgent';
    events.push(
      createAgentEvent({
        runId,
        agentName: 'FleetRouteAgent',
        eventType: 'route_feasibility_started',
        status: 'started',
        explanation: 'Evaluating vehicle capacities and safe non-blocked road corridors.',
      }),
    );
    const fleetStartedAt = performance.now();
    fleetRoute = agents.fleetRoute(scenario, demandPriority, supplyInventory);
    const fleetDurationMs = Math.round(performance.now() - fleetStartedAt);
    const feasibleCount = fleetRoute.recommendations.filter((r) => r.feasible).length;
    events.push(
      createAgentEvent({
        runId,
        agentName: 'FleetRouteAgent',
        eventType: 'vehicle_recommendations_generated',
        status:
          feasibleCount < fleetRoute.recommendations.length ? 'warning' : 'completed',
        explanation: `Evaluated ${fleetRoute.recommendations.length} dispatch leg(s); ${feasibleCount} feasible route(s) identified.`,
        durationMs: fleetDurationMs,
      }),
    );

    activeAgent = 'LogisticsCoordinatorAgent';
    events.push(
      createAgentEvent({
        runId,
        agentName: 'LogisticsCoordinatorAgent',
        eventType: 'relief_plan_generation_started',
        status: 'started',
        explanation: 'Synthesizing feasible relief plans for operator review.',
      }),
    );
    const coordinatorStartedAt = performance.now();
    const proposedPlans = agents.logisticsCoordinator({
      runId,
      situation: situationAssessment,
      demandPriority,
      supplyInventory,
      fleetRoute,
    });
    const coordinatorDurationMs = Math.round(performance.now() - coordinatorStartedAt);
    events.push(
      createAgentEvent({
        runId,
        agentName: 'LogisticsCoordinatorAgent',
        eventType: 'relief_plan_generated',
        status: 'completed',
        explanation: `Generated ${proposedPlans.length} proposed relief plan(s) awaiting operator approval.`,
        durationMs: coordinatorDurationMs,
      }),
    );

    return CoordinationRunResultSchema.parse({
      runId,
      status: 'completed',
      startedAt,
      completedAt: new Date().toISOString(),
      inputSummary,
      situationAssessment,
      demandPriority,
      supplyInventory,
      fleetRoute,
      proposedPlans,
      events,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown coordination error';
    events.push(
      createAgentEvent({
        runId,
        agentName: activeAgent,
        eventType: 'coordination_failed',
        status: 'failed',
        explanation: `Coordination halted: ${message}`,
      }),
    );

    return CoordinationRunResultSchema.parse({
      runId,
      status: 'failed',
      startedAt,
      completedAt: new Date().toISOString(),
      inputSummary,
      situationAssessment,
      demandPriority,
      supplyInventory,
      fleetRoute,
      proposedPlans: [],
      events,
      error: message,
    });
  }
}
