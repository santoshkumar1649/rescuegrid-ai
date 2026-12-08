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

  it('reports Routes as simulation even when a key is configured but not wired into planning', () => {
    const status = getGoogleServicesStatus({
      geminiApiKey: '',
      googleRoutesApiKey: 'test-only-key',
      mapsBrowserKeyConfigured: false,
    });

    expect(status.routes).toEqual({ configured: true, mode: 'fallback' });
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

  it('uses the Gemini response when configured without placing its key in the URL', async () => {
    const apiKey = 'test-gemini-api-key';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Provider response for the operator.' }] } }],
        }),
        { status: 200 },
      ),
    );

    const result = await generateOperationalBriefing({
      snapshot: getDashboardSnapshot(),
      plans: [],
      apiKey,
    });

    expect(result.source).toBe('gemini');
    expect(result.summary).toBe('Provider response for the operator.');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).not.toContain(apiKey);
    expect(new Headers(init?.headers).get('X-Goog-Api-Key')).toBe(apiKey);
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
    expect(failed.warning).toMatch(/Google Routes request failed/i);
  });

  it('uses valid Google Routes data when configured and falls back on malformed provider data', async () => {
    const apiKey = 'test-routes-api-key';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ routes: [{ distanceMeters: 12345, duration: '1500s' }] }),
        { status: 200 },
      ),
    );

    const route = await estimateRouteWithGoogleRoutes({
      origin: { lat: 13.06, lng: 80.23 },
      destination: { lat: 13.08, lng: 80.27 },
      fallbackDistanceKm: 11.2,
      fallbackMinutes: 26,
      apiKey,
    });
    expect(route).toEqual({ source: 'google_routes', distanceKm: 12.3, estimatedMinutes: 25 });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(new Headers(init?.headers).get('X-Goog-Api-Key')).toBe(apiKey);

    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(JSON.stringify({ routes: [{ duration: 'unknown' }] }), { status: 200 }),
    );
    const malformed = await estimateRouteWithGoogleRoutes({
      origin: { lat: 13.06, lng: 80.23 },
      destination: { lat: 13.08, lng: 80.27 },
      fallbackDistanceKm: 11.2,
      fallbackMinutes: 26,
      apiKey,
    });
    expect(malformed.source).toBe('simulation');
    expect(malformed.distanceKm).toBe(11.2);
    expect(malformed.estimatedMinutes).toBe(26);
    expect(malformed.warning).toContain('simulated fallback');
  });
});
