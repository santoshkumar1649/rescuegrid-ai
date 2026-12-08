import type { ScenarioData } from '../data/seedScenario.js';
import {
  CoordinationRunResultSchema,
  type AgentEvent,
  type CoordinationRunResult,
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
): CoordinationRunResult {
  const runId = `run-${Date.now()}`;
  const startedAt = new Date().toISOString();
  const events: AgentEvent[] = [];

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
    situationAssessment = agents.situationAwareness(scenario);
    events.push(
      createAgentEvent({
        runId,
        agentName: 'SituationAwarenessAgent',
        eventType: 'emergency_locations_identified',
        status: situationAssessment.blockedCorridors.length > 0 ? 'warning' : 'completed',
        explanation: situationAssessment.summary,
      }),
    );

    events.push(
      createAgentEvent({
        runId,
        agentName: 'DemandPriorityAgent',
        eventType: 'priority_ranking_started',
        status: 'started',
        explanation: 'Calculating transparent priority scores for affected regions.',
      }),
    );
    demandPriority = agents.demandPriority(scenario, situationAssessment);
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
      }),
    );

    events.push(
      createAgentEvent({
        runId,
        agentName: 'SupplyInventoryAgent',
        eventType: 'inventory_matching_started',
        status: 'started',
        explanation: 'Matching regional supplier inventory against pending relief orders.',
      }),
    );
    supplyInventory = agents.supplyInventory(scenario, demandPriority);
    events.push(
      createAgentEvent({
        runId,
        agentName: 'SupplyInventoryAgent',
        eventType: 'inventory_matching_completed',
        status: supplyInventory.unmetItems.length > 0 ? 'warning' : 'completed',
        explanation: `Generated ${supplyInventory.allocations.length} supply allocation(s) with ${supplyInventory.unmetItems.length} shortfall item(s).`,
      }),
    );

    events.push(
      createAgentEvent({
        runId,
        agentName: 'FleetRouteAgent',
        eventType: 'route_feasibility_started',
        status: 'started',
        explanation: 'Evaluating vehicle capacities and safe non-blocked road corridors.',
      }),
    );
    fleetRoute = agents.fleetRoute(scenario, demandPriority, supplyInventory);
    const feasibleCount = fleetRoute.recommendations.filter((r) => r.feasible).length;
    events.push(
      createAgentEvent({
        runId,
        agentName: 'FleetRouteAgent',
        eventType: 'vehicle_recommendations_generated',
        status:
          feasibleCount < fleetRoute.recommendations.length ? 'warning' : 'completed',
        explanation: `Evaluated ${fleetRoute.recommendations.length} dispatch leg(s); ${feasibleCount} feasible route(s) identified.`,
      }),
    );

    events.push(
      createAgentEvent({
        runId,
        agentName: 'LogisticsCoordinatorAgent',
        eventType: 'relief_plan_generation_started',
        status: 'started',
        explanation: 'Synthesizing feasible relief plans for operator review.',
      }),
    );
    const proposedPlans = agents.logisticsCoordinator({
      runId,
      situation: situationAssessment,
      demandPriority,
      supplyInventory,
      fleetRoute,
    });
    events.push(
      createAgentEvent({
        runId,
        agentName: 'LogisticsCoordinatorAgent',
        eventType: 'relief_plan_generated',
        status: 'completed',
        explanation: `Generated ${proposedPlans.length} proposed relief plan(s) awaiting operator approval.`,
      }),
    );

    return CoordinationRunResultSchema.parse({
      runId,
      status: 'completed',
      startedAt,
      completedAt: new Date().toISOString(),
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
        agentName: 'LogisticsCoordinatorAgent',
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
