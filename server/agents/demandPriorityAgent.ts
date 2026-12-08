import type { ScenarioData } from '../data/seedScenario.js';
import {
  DemandPriorityResultSchema,
  type DemandPriorityResult,
  type RegionPriority,
  type SituationAssessment,
} from '../models/agent.js';
import type { EmergencyEvent } from '../models/domain.js';

const SEVERITY_WEIGHT: Record<EmergencyEvent['severity'], number> = {
  critical: 45,
  high: 30,
  moderate: 18,
  low: 8,
};

const WEATHER_WEIGHT: Record<EmergencyEvent['weather'], number> = {
  flood_warning: 10,
  storm: 7,
  heavy_rain: 4,
  rain: 2,
  clear: 0,
};

export function runDemandPriorityAgent(
  scenario: ScenarioData,
  _situation: SituationAssessment,
): DemandPriorityResult {
  const activeEmergencies = scenario.emergencies.filter((e) => e.status === 'active');

  const rankedLocations: RegionPriority[] = activeEmergencies.map((emergency) => {
    const pendingOrders = scenario.orders.filter(
      (o) => o.emergencyId === emergency.id && o.status === 'pending',
    );

    const severityPoints = SEVERITY_WEIGHT[emergency.severity];
    const populationPoints = Math.min(
      25,
      Math.round((emergency.affectedPopulation / 15000) * 25),
    );
    const urgencyPoints = Math.min(20, pendingOrders.length * 15);
    const weatherPoints = WEATHER_WEIGHT[emergency.weather];

    const priorityScore = Math.min(
      100,
      severityPoints + populationPoints + urgencyPoints + weatherPoints,
    );

    const rationale =
      `Severity (${emergency.severity}): +${severityPoints}, ` +
      `Population (${emergency.affectedPopulation.toLocaleString()}): +${populationPoints}, ` +
      `Pending orders (${pendingOrders.length}): +${urgencyPoints}, ` +
      `Weather (${emergency.weather.replace(/_/g, ' ')}): +${weatherPoints}.`;

    return {
      emergencyId: emergency.id,
      region: emergency.region,
      severity: emergency.severity,
      affectedPopulation: emergency.affectedPopulation,
      pendingOrderCount: pendingOrders.length,
      priorityScore,
      rationale,
    };
  });

  rankedLocations.sort((a, b) => b.priorityScore - a.priorityScore);

  return DemandPriorityResultSchema.parse({ rankedLocations });
}
