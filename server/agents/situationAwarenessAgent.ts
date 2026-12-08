import type { ScenarioData } from '../data/seedScenario.js';
import {
  SituationAssessmentSchema,
  type SituationAssessment,
} from '../models/agent.js';
import type { EmergencyEvent } from '../models/domain.js';

const SEVERITY_RANK: Record<EmergencyEvent['severity'], number> = {
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
};

export function runSituationAwarenessAgent(scenario: ScenarioData): SituationAssessment {
  const activeEmergencies = scenario.emergencies.filter((e) => e.status === 'active');
  const affectedRegions = Array.from(new Set(activeEmergencies.map((e) => e.region)));

  let highestSeverity: EmergencyEvent['severity'] | null = null;
  for (const emergency of activeEmergencies) {
    if (
      highestSeverity === null ||
      SEVERITY_RANK[emergency.severity] > SEVERITY_RANK[highestSeverity]
    ) {
      highestSeverity = emergency.severity;
    }
  }

  const hazardousCorridors = scenario.roads
    .filter((r) => r.status === 'hazardous')
    .map((r) => `${r.name} (${r.fromRegion} ↔ ${r.toRegion})`);

  const blockedCorridors = scenario.roads
    .filter((r) => r.status === 'blocked')
    .map((r) => `${r.name} (${r.fromRegion} ↔ ${r.toRegion})`);

  const summary =
    activeEmergencies.length === 0
      ? 'No active emergency incidents detected in the current scenario.'
      : `${activeEmergencies.length} active incident(s) across ${affectedRegions.join(', ')} (highest severity: ${highestSeverity}). ${blockedCorridors.length} blocked corridor(s) and ${hazardousCorridors.length} hazardous corridor(s) identified.`;

  return SituationAssessmentSchema.parse({
    activeIncidentCount: activeEmergencies.length,
    affectedRegions,
    highestSeverity,
    hazardousCorridors,
    blockedCorridors,
    summary,
  });
}
