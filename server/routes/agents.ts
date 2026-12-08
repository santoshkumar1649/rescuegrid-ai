import { Router } from 'express';
import { runCoordinationWorkflow } from '../agents/orchestrator.js';
import { ApprovePlanBodySchema, RejectPlanBodySchema } from '../models/agent.js';
import {
  appendEvents,
  createAgentEvent,
  getAgentEvents,
  getLastCoordinationResult,
  getReliefPlanById,
  getReliefPlans,
  markReliefPlanStale,
  setProposedPlans,
  setLastCoordinationResult,
  updateReliefPlanStatus,
} from '../services/agentEventService.js';
import {
  getScenarioSnapshotForAgents,
  tryApproveReliefPlan,
} from '../services/scenarioStore.js';

export const agentsRouter = Router();

agentsRouter.post('/agents/run', (_req, res) => {
  const scenario = getScenarioSnapshotForAgents();
  const approvedPlans = getReliefPlans().filter((plan) => plan.status === 'approved');
  const result = runCoordinationWorkflow(scenario, undefined, approvedPlans);

  setLastCoordinationResult(result);
  appendEvents(result.events);
  if (result.status === 'completed') {
    setProposedPlans(result.proposedPlans);
  }

  const statusCode = result.status === 'completed' ? 200 : 500;
  res.status(statusCode).json(result);
});

agentsRouter.get('/agents/run/latest', (_req, res) => {
  res.status(200).json({ result: getLastCoordinationResult() });
});

agentsRouter.get('/agents/events', (_req, res) => {
  res.status(200).json({ events: getAgentEvents() });
});

agentsRouter.get('/relief-plans', (_req, res) => {
  res.status(200).json({ plans: getReliefPlans() });
});

agentsRouter.post('/relief-plans/:id/approve', (req, res) => {
  const planId = req.params.id;
  if (!planId) {
    res.status(400).json({ error: 'Request Error', message: 'Plan ID is required' });
    return;
  }

  const parsedBody = ApprovePlanBodySchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'Invalid approval payload',
      details: parsedBody.error.flatten().fieldErrors,
    });
    return;
  }

  const existing = getReliefPlanById(planId);
  if (!existing) {
    res.status(404).json({ error: 'Not Found', message: `Relief plan ${planId} not found` });
    return;
  }

  if (existing.status !== 'proposed') {
    res.status(409).json({
      error: 'Conflict',
      message: `Relief plan ${planId} is already ${existing.status}`,
    });
    return;
  }

  if (existing.feasibility === 'stale') {
    res.status(409).json({
      error: 'Stale Plan',
      message: `Relief plan ${planId} is stale and requires replanning before approval.`,
      plan: existing,
    });
    return;
  }

  const validation = tryApproveReliefPlan(existing);
  if (!validation.ok) {
    const stalePlan = markReliefPlanStale(planId, validation.reason);
    appendEvents([
      createAgentEvent({
        runId: existing.runId,
        agentName: 'Operator',
        eventType: 'relief_plan_stale',
        status: 'warning',
        explanation: `Approval blocked for ${planId}: ${validation.reason}`,
      }),
    ]);
    res.status(409).json({
      error: 'Stale Plan',
      message: validation.reason,
      plan: stalePlan,
    });
    return;
  }

  const updated = updateReliefPlanStatus(
    planId,
    'approved',
    parsedBody.data.note ?? 'Approved by operator for simulated dispatch.',
  );

  if (updated) {
    appendEvents([
      createAgentEvent({
        runId: updated.runId,
        agentName: 'Operator',
        eventType: 'relief_plan_approved',
        status: 'completed',
        explanation: `Operator approved plan ${updated.id} (${updated.destination} via ${updated.vehicleCallSign}).`,
      }),
    ]);
  }

  res.status(200).json({ plan: updated });
});

agentsRouter.post('/relief-plans/:id/reject', (req, res) => {
  const planId = req.params.id;
  if (!planId) {
    res.status(400).json({ error: 'Request Error', message: 'Plan ID is required' });
    return;
  }

  const parsedBody = RejectPlanBodySchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'A rejection reason (at least 3 characters) is required',
      details: parsedBody.error.flatten().fieldErrors,
    });
    return;
  }

  const existing = getReliefPlanById(planId);
  if (!existing) {
    res.status(404).json({ error: 'Not Found', message: `Relief plan ${planId} not found` });
    return;
  }

  if (existing.status !== 'proposed') {
    res.status(409).json({
      error: 'Conflict',
      message: `Relief plan ${planId} is already ${existing.status}`,
    });
    return;
  }

  const updated = updateReliefPlanStatus(planId, 'rejected', parsedBody.data.reason);

  if (updated) {
    appendEvents([
      createAgentEvent({
        runId: updated.runId,
        agentName: 'Operator',
        eventType: 'relief_plan_rejected',
        status: 'warning',
        explanation: `Operator rejected plan ${updated.id}: ${parsedBody.data.reason}`,
      }),
    ]);
  }

  res.status(200).json({ plan: updated });
});
