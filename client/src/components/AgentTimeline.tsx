import type {
  AgentEvent,
  AgentEventStatus,
  AgentName,
  CoordinationRunResult,
} from '../types/agent';
import { StatusBadge, type BadgeTone } from './StatusBadge';

interface AgentTimelineProps {
  events: AgentEvent[];
  coordinating: boolean;
  result: CoordinationRunResult | null;
}

const AGENT_SEQUENCE: {
  name: Exclude<AgentName, 'Operator'>;
  label: string;
  responsibility: string;
}[] = [
  {
    name: 'SituationAwarenessAgent',
    label: 'Situation Awareness Agent',
    responsibility: 'Incident, weather & corridor assessment',
  },
  {
    name: 'DemandPriorityAgent',
    label: 'Demand Priority Agent',
    responsibility: 'Transparent regional demand ranking',
  },
  {
    name: 'SupplyInventoryAgent',
    label: 'Supply Inventory Agent',
    responsibility: 'Supplier stock matching & shortfalls',
  },
  {
    name: 'FleetRouteAgent',
    label: 'Fleet & Route Agent',
    responsibility: 'Vehicle capacity & route feasibility',
  },
  {
    name: 'LogisticsCoordinatorAgent',
    label: 'Logistics Coordinator Agent',
    responsibility: 'Plan synthesis for operator review',
  },
];

function eventTone(status: AgentEventStatus): BadgeTone {
  if (status === 'completed') return 'normal';
  if (status === 'warning') return 'warning';
  if (status === 'failed') return 'critical';
  return 'neutral';
}

function getAgentInput(agentName: AgentName, result: CoordinationRunResult | null): string {
  if (!result) return 'Input summary is available after a coordination run.';
  const { inputSummary } = result;

  switch (agentName) {
    case 'SituationAwarenessAgent':
      return `${inputSummary.activeIncidents} active incidents · ${inputSummary.roadCorridors} road corridors · ${inputSummary.operationalSuppliers} operational/limited suppliers`;
    case 'DemandPriorityAgent':
      return `${result.situationAssessment?.activeIncidentCount ?? inputSummary.activeIncidents} assessed incidents · ${inputSummary.pendingOrders} pending orders`;
    case 'SupplyInventoryAgent':
      return `${result.demandPriority?.rankedLocations.length ?? 0} ranked regions · pending order demand`;
    case 'FleetRouteAgent':
      return `${result.supplyInventory?.allocations.length ?? 0} allocation lines · ${inputSummary.availableVehicles} available vehicles`;
    case 'LogisticsCoordinatorAgent': {
      const routes = result.fleetRoute?.recommendations ?? [];
      return `${routes.filter((route) => route.feasible).length} feasible route legs · ${result.supplyInventory?.unmetItems.length ?? 0} recorded shortfall lines`;
    }
    case 'Operator':
      return 'Operator actions are shown in the event history.';
  }
}

function getAgentOutput(
  agentName: AgentName,
  result: CoordinationRunResult | null,
  latestOutcome: AgentEvent | undefined,
): string {
  if (!result) {
    return latestOutcome?.explanation ?? 'No output recorded yet.';
  }

  switch (agentName) {
    case 'SituationAwarenessAgent':
      return result.situationAssessment?.summary ?? latestOutcome?.explanation ?? 'Assessment did not complete.';
    case 'DemandPriorityAgent': {
      const locations = result.demandPriority?.rankedLocations ?? [];
      if (locations.length === 0) return latestOutcome?.explanation ?? 'No ranked locations returned.';
      return locations
        .slice(0, 3)
        .map((location) => `${location.region}: ${location.priorityScore}/100 (${location.severity})`)
        .join(' · ');
    }
    case 'SupplyInventoryAgent': {
      const supply = result.supplyInventory;
      if (!supply) return latestOutcome?.explanation ?? 'Inventory matching did not complete.';
      const allocations = supply.allocations
        .slice(0, 3)
        .map((allocation) => `${allocation.allocatedQuantity} ${allocation.unit} ${allocation.itemName} from ${allocation.supplierName}`);
      const committed = (supply.committedAllocations ?? [])
        .slice(0, 2)
        .map((allocation) => `${allocation.quantity} ${allocation.unit} ${allocation.itemName} already approved`);
      const shortfalls = supply.unmetItems
        .slice(0, 2)
        .map((item) => `${item.itemName}: short ${item.shortfallQuantity} ${item.unit}`);
      return [
        `${supply.allocations.length} allocation line(s)`,
        allocations.join('; '),
        committed.length > 0 ? `Previously approved: ${committed.join('; ')}` : '',
        shortfalls.length > 0 ? `Shortfalls: ${shortfalls.join('; ')}` : 'No shortfall lines reported',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'FleetRouteAgent': {
      const recommendations = result.fleetRoute?.recommendations ?? [];
      if (recommendations.length === 0) return latestOutcome?.explanation ?? 'No route recommendations returned.';
      return recommendations
        .slice(0, 3)
        .map((route) =>
          route.feasible
            ? `${route.vehicleCallSign}: ${route.routeSegments.join(' → ')} · ~${route.estimatedMinutes} min`
            : `${route.region}: ${route.rejectionReason ?? 'No feasible route'}`,
        )
        .join(' · ');
    }
    case 'LogisticsCoordinatorAgent': {
      const plans = result.proposedPlans;
      if (plans.length === 0) return latestOutcome?.explanation ?? 'No plans were generated.';
      return plans
        .slice(0, 3)
        .map((plan) => `${plan.destination}: ${plan.fulfilmentStatus} · ${plan.supplierName} · ${plan.vehicleCallSign}`)
        .join(' · ');
    }
    case 'Operator':
      return latestOutcome?.explanation ?? 'Operator actions are shown in the event history.';
  }
}

function stageWasReached(agentName: AgentName, result: CoordinationRunResult): boolean {
  switch (agentName) {
    case 'SituationAwarenessAgent':
      return result.situationAssessment !== null;
    case 'DemandPriorityAgent':
      return result.demandPriority !== null;
    case 'SupplyInventoryAgent':
      return result.supplyInventory !== null;
    case 'FleetRouteAgent':
      return result.fleetRoute !== null;
    case 'LogisticsCoordinatorAgent':
      return result.status === 'completed' || result.events.some((event) => event.agentName === agentName);
    case 'Operator':
      return false;
  }
}

export function AgentTimeline({ events, coordinating, result }: AgentTimelineProps) {
  const latestRunId =
    result?.runId ?? events.find((event) => event.agentName !== 'Operator')?.runId;
  const latestRunEvents = latestRunId
    ? events.filter((event) => event.runId === latestRunId)
    : [];
  const operatorEvents = events.filter((event) => event.agentName === 'Operator');

  return (
    <section
      aria-labelledby="timeline-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <h2 id="timeline-heading" className="text-base font-bold text-slate-900">
          AI Swarm Activity
        </h2>
        <span className="text-xs font-medium text-slate-600" role="status" aria-live="polite">
          {coordinating ? 'Coordination request active · details update on completion' : `${events.length} recorded events`}
        </span>
      </div>

      <ol
        className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-5"
        aria-label="Five-agent coordination sequence"
      >
        {AGENT_SEQUENCE.map((agent, index) => {
          const agentEvents = latestRunEvents.filter((event) => event.agentName === agent.name);
          const latestOutcome = [...agentEvents].reverse().find((event) => event.status !== 'started');
          const reached = result ? stageWasReached(agent.name, result) : agentEvents.length > 0;
          const statusLabel = latestOutcome?.status ?? (
            reached ? 'completed' : result?.status === 'failed' ? 'not reached' : coordinating ? 'pending' : 'awaiting run'
          );
          const statusTone = latestOutcome ? eventTone(latestOutcome.status) : 'neutral';

          return (
            <li
              key={agent.name}
              className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold text-slate-500">
                  0{index + 1} / 05
                </span>
                <StatusBadge label={statusLabel} tone={statusTone} />
              </div>
              <h3 className="mt-2 font-semibold text-slate-900">{agent.label}</h3>
              <p className="mt-1 text-[11px] text-slate-600">{agent.responsibility}</p>
              <p className="mt-2">
                <span className="font-semibold text-slate-800">Input: </span>
                <span className="text-slate-700">{getAgentInput(agent.name, result)}</span>
              </p>
              <p className="mt-2">
                <span className="font-semibold text-slate-800">Output: </span>
                <span className="text-slate-700">
                  {getAgentOutput(agent.name, result, latestOutcome)}
                </span>
              </p>
              {latestOutcome?.durationMs !== undefined && (
                <p className="mt-2 font-mono text-[10px] text-slate-500">
                  Agent execution: {latestOutcome.durationMs} ms
                </p>
              )}
            </li>
          );
        })}
      </ol>

      <div className="mt-4 border-t border-slate-200 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Latest coordination event sequence
          </h3>
          {latestRunId && (
            <span className="font-mono text-[10px] text-slate-500">{latestRunId}</span>
          )}
        </div>
        {latestRunEvents.length === 0 ? (
          <p className="py-3 text-xs text-slate-600">
            {coordinating ? 'Coordination is running; event details will appear when the API returns.' : 'No coordination events yet.'}
          </p>
        ) : (
          <ol className="mt-3 space-y-2" aria-label="Most recent agent execution timeline">
            {latestRunEvents.map((event) => (
              <li key={event.id} className="flex gap-3 border-l border-slate-300 py-1 pl-3 text-xs">
                <time
                  dateTime={event.timestamp}
                  className="w-16 shrink-0 font-mono text-[10px] text-slate-500"
                  title={event.timestamp}
                >
                  {new Date(event.timestamp).toLocaleTimeString()}
                </time>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{event.agentName}</span>
                    <span className="font-mono text-[10px] text-slate-500">{event.eventType}</span>
                    <StatusBadge label={event.status} tone={eventTone(event.status)} />
                    {event.durationMs !== undefined && (
                      <span className="font-mono text-[10px] text-slate-500">{event.durationMs} ms</span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-700">{event.explanation}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {operatorEvents.length > 0 && (
        <details className="mt-4 border-t border-slate-200 pt-3 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-800">
            Operator and disruption history ({operatorEvents.length})
          </summary>
          <ol className="mt-3 space-y-2">
            {operatorEvents.map((event) => (
              <li key={event.id} className="border-l border-amber-500 py-1 pl-3">
                <p className="font-semibold text-slate-900">
                  {event.eventType.replace(/_/g, ' ')} ·{' '}
                  <time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleString()}</time>
                </p>
                <p className="mt-1 text-slate-700">{event.explanation}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
