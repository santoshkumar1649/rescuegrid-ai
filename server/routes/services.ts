import { Router } from 'express';
import { getReliefPlans } from '../services/agentEventService.js';
import {
  generateOperationalBriefing,
  getGoogleServicesStatus,
} from '../services/googleServices.js';
import { getDashboardSnapshot } from '../services/scenarioStore.js';

export const servicesRouter = Router();

servicesRouter.get('/services/status', (_req, res) => {
  res.status(200).json(getGoogleServicesStatus());
});

servicesRouter.post('/agents/briefing', async (_req, res, next) => {
  try {
    const snapshot = getDashboardSnapshot();
    const plans = getReliefPlans();
    const briefing = await generateOperationalBriefing({ snapshot, plans });
    res.status(200).json(briefing);
  } catch (err) {
    next(err);
  }
});
