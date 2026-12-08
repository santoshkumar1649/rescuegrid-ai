import { config } from '../config.js';
import type { ProposedReliefPlan } from '../models/agent.js';
import type { Coordinates, DashboardSnapshot } from '../models/domain.js';
import { z } from 'zod';

const routesResponseSchema = z.object({
  routes: z
    .array(
      z.object({
        distanceMeters: z.number().positive(),
        duration: z.string().regex(/^\d+(?:\.\d+)?s$/),
      }),
    )
    .optional(),
});

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(z.object({ text: z.string().optional() })).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

export interface GoogleServicesStatus {
  gemini: { configured: boolean; mode: 'live' | 'fallback' };
  routes: { configured: boolean; mode: 'live' | 'fallback' };
  maps: { configured: boolean; mode: 'live' | 'fallback' };
}

export interface RouteEstimateResult {
  source: 'google_routes' | 'simulation';
  distanceKm: number;
  estimatedMinutes: number;
  warning?: string;
}

export interface OperationalBriefingResult {
  source: 'gemini' | 'deterministic_fallback';
  summary: string;
  generatedAt: string;
  warning?: string;
}

function providerFailureWarning(provider: string, error: unknown): string {
  const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'failed';
  return `${provider} request ${reason}; simulated fallback is in use.`;
}

export function getGoogleServicesStatus(envOverride?: {
  geminiApiKey?: string;
  googleRoutesApiKey?: string;
  mapsBrowserKeyConfigured?: boolean;
}): GoogleServicesStatus {
  const geminiConfigured = Boolean(envOverride?.geminiApiKey ?? config.geminiApiKey);
  const routesConfigured = Boolean(
    envOverride?.googleRoutesApiKey ?? config.googleRoutesApiKey,
  );
  const mapsConfigured = Boolean(
    envOverride?.mapsBrowserKeyConfigured ?? config.mapsBrowserKeyConfigured,
  );

  return {
    gemini: { configured: geminiConfigured, mode: geminiConfigured ? 'live' : 'fallback' },
    routes: { configured: routesConfigured, mode: 'fallback' },
    maps: { configured: mapsConfigured, mode: mapsConfigured ? 'live' : 'fallback' },
  };
}

export async function estimateRouteWithGoogleRoutes(params: {
  origin: Coordinates;
  destination: Coordinates;
  fallbackDistanceKm: number;
  fallbackMinutes: number;
  apiKey?: string;
}): Promise<RouteEstimateResult> {
  const key = params.apiKey ?? config.googleRoutesApiKey;
  if (!key) {
    return {
      source: 'simulation',
      distanceKm: params.fallbackDistanceKm,
      estimatedMinutes: params.fallbackMinutes,
    };
  }

  try {
    const response = await fetch(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration',
        },
        body: JSON.stringify({
          origin: {
            location: {
              latLng: { latitude: params.origin.lat, longitude: params.origin.lng },
            },
          },
          destination: {
            location: {
              latLng: {
                latitude: params.destination.lat,
                longitude: params.destination.lng,
              },
            },
          },
          travelMode: 'DRIVE',
        }),
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!response.ok) {
      throw new Error(`Routes API returned ${response.status}`);
    }

    const data = routesResponseSchema.safeParse(await response.json());
    const route = data.success ? data.data.routes?.[0] : undefined;
    if (!route) {
      throw new Error('Routes API returned empty route');
    }

    const seconds = Number.parseFloat(route.duration.slice(0, -1));
    return {
      source: 'google_routes',
      distanceKm: Math.round((route.distanceMeters / 1000) * 10) / 10,
      estimatedMinutes: Math.max(1, Math.round(seconds / 60)),
    };
  } catch (error) {
    return {
      source: 'simulation',
      distanceKm: params.fallbackDistanceKm,
      estimatedMinutes: params.fallbackMinutes,
      warning: providerFailureWarning('Google Routes', error),
    };
  }
}

function buildDeterministicBriefing(
  snapshot: DashboardSnapshot,
  plans: ProposedReliefPlan[],
): string {
  const criticalCount = snapshot.summary.criticalEmergencies;
  const activeCount = snapshot.summary.activeEmergencies;
  const proposedCount = plans.filter((p) => p.status === 'proposed').length;
  const staleCount = plans.filter((p) => p.feasibility === 'stale').length;

  return (
    `Operational Briefing (${snapshot.scenarioName}): ${activeCount} active emergency incident(s) ` +
    `(${criticalCount} critical) across ${snapshot.summary.affectedRegions} region(s), with ` +
    `${snapshot.summary.blockedRoads} blocked road corridor(s) and ` +
    `${snapshot.summary.availableVehicles}/${snapshot.summary.totalVehicles} vehicles available. ` +
    `${proposedCount} proposed relief plan(s) are awaiting operator review` +
    (staleCount > 0 ? ` (${staleCount} marked stale and requiring replanning).` : '.')
  );
}

export async function generateOperationalBriefing(params: {
  snapshot: DashboardSnapshot;
  plans: ProposedReliefPlan[];
  apiKey?: string;
}): Promise<OperationalBriefingResult> {
  const generatedAt = new Date().toISOString();
  const fallbackSummary = buildDeterministicBriefing(params.snapshot, params.plans);
  const key = params.apiKey ?? config.geminiApiKey;

  if (!key) {
    return {
      source: 'deterministic_fallback',
      summary: fallbackSummary,
      generatedAt,
    };
  }

  try {
    const prompt =
      `Summarize this emergency logistics state in 2-3 concise sentences for a human operator. ` +
      `Only cite numbers from the data provided:\n` +
      JSON.stringify({
        summary: params.snapshot.summary,
        plans: params.plans.map((p) => ({
          id: p.id,
          destination: p.destination,
          priorityScore: p.priorityScore,
          status: p.status,
          feasibility: p.feasibility,
          fulfilmentStatus: p.fulfilmentStatus,
        })),
      });

    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
        signal: AbortSignal.timeout(6000),
      },
    );

    if (!response.ok) {
      throw new Error(`Gemini API returned ${response.status}`);
    }

    const data = geminiResponseSchema.safeParse(await response.json());
    const text = data.success
      ? data.data.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
      : undefined;
    if (!text) {
      throw new Error('Gemini API returned empty text');
    }

    return {
      source: 'gemini',
      summary: text,
      generatedAt,
    };
  } catch (error) {
    return {
      source: 'deterministic_fallback',
      summary: fallbackSummary,
      generatedAt,
      warning: providerFailureWarning('Gemini', error),
    };
  }
}
