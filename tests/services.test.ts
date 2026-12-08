import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  estimateRouteWithGoogleRoutes,
  generateOperationalBriefing,
  getGoogleServicesStatus,
} from '../server/services/googleServices.js';
import { getDashboardSnapshot } from '../server/services/scenarioStore.js';

describe('Stage 5: Optional Google Services & Safe Fallbacks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports fallback status when no API keys are configured and never exposes keys', () => {
    const status = getGoogleServicesStatus({
      geminiApiKey: '',
      googleRoutesApiKey: '',
      mapsBrowserKeyConfigured: false,
    });

    expect(status).toEqual({
      gemini: { configured: false, mode: 'fallback' },
      routes: { configured: false, mode: 'fallback' },
      maps: { configured: false, mode: 'fallback' },
    });
    expect(JSON.stringify(status)).not.toContain('key');
  });

  it('uses deterministic fallback briefing when GEMINI_API_KEY is unset', async () => {
    const snapshot = getDashboardSnapshot();
    const result = await generateOperationalBriefing({
      snapshot,
      plans: [],
      apiKey: '',
    });

    expect(result.source).toBe('deterministic_fallback');
    expect(result.summary).toContain('Operational Briefing');
    expect(result.summary).toContain('3 active emergency incident(s)');
  });

  it('falls back safely when Gemini API call fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network down'));

    const snapshot = getDashboardSnapshot();
    const result = await generateOperationalBriefing({
      snapshot,
      plans: [],
      apiKey: 'test-only-key',
    });

    expect(result.source).toBe('deterministic_fallback');
    expect(result.summary).toContain('Operational Briefing');
  });

  it('uses simulation route estimate when GOOGLE_ROUTES_API_KEY is unset or fails', async () => {
    const noKey = await estimateRouteWithGoogleRoutes({
      origin: { lat: 13.06, lng: 80.23 },
      destination: { lat: 13.08, lng: 80.27 },
      fallbackDistanceKm: 11.2,
      fallbackMinutes: 26,
      apiKey: '',
    });

    expect(noKey).toEqual({
      source: 'simulation',
      distanceKm: 11.2,
      estimatedMinutes: 26,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Error', { status: 503 }));
    const failed = await estimateRouteWithGoogleRoutes({
      origin: { lat: 13.06, lng: 80.23 },
      destination: { lat: 13.08, lng: 80.27 },
      fallbackDistanceKm: 11.2,
      fallbackMinutes: 26,
      apiKey: 'test-only-key',
    });

    expect(failed.source).toBe('simulation');
    expect(failed.estimatedMinutes).toBe(26);
  });
});
