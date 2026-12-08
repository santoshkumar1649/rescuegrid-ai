import {
  AgentEventSchema,
  CoordinationRunResultSchema,
  ProposedReliefPlanSchema,
  type AgentEvent,
  type AgentEventStatus,
  type AgentName,
  type CoordinationRunResult,
  type ProposedReliefPlan,
} from '../models/agent.js';

let eventLog: AgentEvent[] = [];
let reliefPlans: ProposedReliefPlan[] = [];
let lastCoordinationResult: CoordinationRunResult | null = null;
let eventCounter = 0;

export function createAgentEvent(params: {
  runId: string;
  agentName: AgentName;
  eventType: string;
  status: AgentEventStatus;
  explanation: string;
  durationMs?: number;
}): AgentEvent {
  eventCounter += 1;
  return AgentEventSchema.parse({
    id: `evt-${Date.now()}-${eventCounter}`,
    runId: params.runId,
    agentName: params.agentName,
    eventType: params.eventType,
    status: params.status,
    timestamp: new Date().toISOString(),
    explanation: params.explanation,
    ...(params.durationMs === undefined ? {} : { durationMs: params.durationMs }),
  });
}

export function setLastCoordinationResult(result: CoordinationRunResult): void {
  lastCoordinationResult = CoordinationRunResultSchema.parse(result);
}

export function getLastCoordinationResult(): CoordinationRunResult | null {
  return lastCoordinationResult ? structuredClone(lastCoordinationResult) : null;
}

export function appendEvents(events: AgentEvent[]): void {
  eventLog = [...events, ...eventLog].slice(0, 100);
}

export function getAgentEvents(): AgentEvent[] {
  return [...eventLog];
}

export function setProposedPlans(plans: ProposedReliefPlan[]): void {
  const validated = plans.map((p) => ProposedReliefPlanSchema.parse(p));
  const nonProposed = reliefPlans.filter((p) => p.status !== 'proposed');
  const existingIds = new Set(nonProposed.map((p) => p.id));
  const freshPlans = validated.filter((p) => !existingIds.has(p.id));
  reliefPlans = [...freshPlans, ...nonProposed];
}

export function getReliefPlans(): ProposedReliefPlan[] {
  return [...reliefPlans];
}

export function getReliefPlanById(id: string): ProposedReliefPlan | undefined {
  return reliefPlans.find((p) => p.id === id);
}

export function updateReliefPlanStatus(
  id: string,
  status: 'approved' | 'rejected',
  operatorNote: string | null,
): ProposedReliefPlan | null {
  const index = reliefPlans.findIndex((p) => p.id === id);
  if (index === -1) {
    return null;
  }

  const existing = reliefPlans[index];
  if (!existing) {
    return null;
  }

  const updated = ProposedReliefPlanSchema.parse({
    ...existing,
    status,
    operatorNote,
    updatedAt: new Date().toISOString(),
  });

  reliefPlans[index] = updated;
  return updated;
}

export function markReliefPlanStale(id: string, reason: string): ProposedReliefPlan | null {
  const index = reliefPlans.findIndex((p) => p.id === id);
  if (index === -1) {
    return null;
  }

  const existing = reliefPlans[index];
  if (!existing) {
    return null;
  }

  const updated = ProposedReliefPlanSchema.parse({
    ...existing,
    feasibility: 'stale',
    operatorNote: reason,
    updatedAt: new Date().toISOString(),
  });

  reliefPlans[index] = updated;
  return updated;
}

export function markProposedPlansStaleWhere(
  predicate: (plan: ProposedReliefPlan) => boolean,
  reason: string,
): number {
  let count = 0;
  const now = new Date().toISOString();

  reliefPlans = reliefPlans.map((plan) => {
    if (plan.status === 'proposed' && plan.feasibility === 'feasible' && predicate(plan)) {
      count += 1;
      return ProposedReliefPlanSchema.parse({
        ...plan,
        feasibility: 'stale',
        operatorNote: reason,
        updatedAt: now,
      });
    }
    return plan;
  });

  return count;
}

export function clearAgentState(): void {
  eventLog = [];
  reliefPlans = [];
  lastCoordinationResult = null;
  eventCounter = 0;
}
