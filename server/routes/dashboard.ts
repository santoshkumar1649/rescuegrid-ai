import { Router } from 'express';
import { getDashboardSnapshot, resetScenario } from '../services/scenarioStore.js';

export const dashboardRouter = Router();

dashboardRouter.get('/dashboard', (_req, res) => {
  res.status(200).json(getDashboardSnapshot());
});

dashboardRouter.post('/simulation/reset', (_req, res) => {
  res.status(200).json(resetScenario());
});
