import { Router, type Response } from 'express';
import {
  AddEmergencyBodySchema,
  BlockRoadBodySchema,
  DepleteStockBodySchema,
  DisableVehicleBodySchema,
  EscalateEmergencyBodySchema,
} from '../models/simulation.js';
import { appendEvents, createAgentEvent } from '../services/agentEventService.js';
import {
  addSimulatedEmergency,
  blockRoadCorridor,
  depleteSupplierInventory,
  disableFleetVehicle,
  escalateEmergency,
  type DisruptionResult,
} from '../services/scenarioStore.js';

export const simulationRouter = Router();

function handleDisruptionOutcome(
  res: Response,
  eventType: string,
  outcome: DisruptionResult,
): void {
  if (!outcome.ok) {
    res.status(outcome.statusCode).json({
      error: outcome.statusCode === 404 ? 'Not Found' : 'Disruption Error',
      message: outcome.message,
    });
    return;
  }

  const staleSuffix =
    outcome.stalePlansCount > 0
      ? ` (${outcome.stalePlansCount} proposed plan(s) marked stale.)`
      : '';

  appendEvents([
    createAgentEvent({
      runId: `sim-${Date.now()}`,
      agentName: 'Operator',
      eventType,
      status: 'warning',
      explanation: `${outcome.message}${staleSuffix}`,
    }),
  ]);

  res.status(200).json({
    message: outcome.message,
    stalePlansCount: outcome.stalePlansCount,
    snapshot: outcome.snapshot,
  });
}

simulationRouter.post('/roads/block', (req, res) => {
  const parsed = BlockRoadBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'Valid roadId is required',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  handleDisruptionOutcome(
    res,
    'disruption_road_blocked',
    blockRoadCorridor(parsed.data.roadId),
  );
});

simulationRouter.post('/vehicles/disable', (req, res) => {
  const parsed = DisableVehicleBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'Valid vehicleId is required',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  handleDisruptionOutcome(
    res,
    'disruption_vehicle_disabled',
    disableFleetVehicle(parsed.data.vehicleId),
  );
});

simulationRouter.post('/suppliers/deplete', (req, res) => {
  const parsed = DepleteStockBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'Valid supplierId, itemId, and positive quantity are required',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  handleDisruptionOutcome(
    res,
    'disruption_stock_depleted',
    depleteSupplierInventory(
      parsed.data.supplierId,
      parsed.data.quantity,
      parsed.data.itemId,
    ),
  );
});

simulationRouter.post('/emergencies/escalate', (req, res) => {
  const parsed = EscalateEmergencyBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'Valid emergencyId is required',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  handleDisruptionOutcome(
    res,
    'disruption_severity_escalated',
    escalateEmergency(parsed.data.emergencyId),
  );
});

simulationRouter.post('/emergencies', (req, res) => {
  const parsed = AddEmergencyBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation Error',
      message: 'Invalid emergency payload',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const outcome = addSimulatedEmergency(parsed.data);
  if (!outcome.ok) {
    res.status(outcome.statusCode).json({
      error: 'Validation Error',
      message: outcome.message,
    });
    return;
  }

  appendEvents([
    createAgentEvent({
      runId: `sim-${Date.now()}`,
      agentName: 'Operator',
      eventType: 'disruption_emergency_added',
      status: 'warning',
      explanation: outcome.message,
    }),
  ]);

  res.status(201).json({
    message: outcome.message,
    stalePlansCount: outcome.stalePlansCount,
    snapshot: outcome.snapshot,
  });
});
