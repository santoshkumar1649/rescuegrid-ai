import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProposedReliefPlan } from '../types/agent';
import type { Coordinates, DashboardSnapshot } from '../types/domain';
import { StatusBadge } from './StatusBadge';

interface EmergencyMapProps {
  snapshot: DashboardSnapshot;
  plans: ProposedReliefPlan[];
}

type SelectedItem =
  | { kind: 'emergency'; id: string; title: string; subtitle: string; detail: string }
  | { kind: 'supplier'; id: string; title: string; subtitle: string; detail: string }
  | { kind: 'vehicle'; id: string; title: string; subtitle: string; detail: string };

const MAP_WIDTH = 640;
const MAP_HEIGHT = 360;
const MAP_PADDING = 44;

function buildRegionCoordinates(snapshot: DashboardSnapshot): Map<string, Coordinates> {
  const coords = new Map<string, Coordinates>();
  for (const em of snapshot.emergencies) {
    if (!coords.has(em.region)) coords.set(em.region, em.coordinates);
  }
  for (const sup of snapshot.suppliers) {
    if (!coords.has(sup.region)) coords.set(sup.region, sup.coordinates);
  }
  return coords;
}

export function EmergencyMap({ snapshot, plans }: EmergencyMapProps) {
  const browserKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const hasGoogleKey = Boolean(browserKey && !browserKey.startsWith('your-'));

  const [mapsFailed, setMapsFailed] = useState(false);
  const [mapsLoaded, setMapsLoaded] = useState(false);
  const [selected, setSelected] = useState<SelectedItem | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasGoogleKey || !browserKey || mapsFailed) return;

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-rescuegrid-gmaps="true"]',
    );
    if (existingScript) {
      if ((window as unknown as { google?: { maps?: unknown } }).google?.maps) {
        setMapsLoaded(true);
      }
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(browserKey)}`;
    script.async = true;
    script.defer = true;
    script.dataset.rescuegridGmaps = 'true';
    script.onload = () => setMapsLoaded(true);
    script.onerror = () => setMapsFailed(true);
    document.head.appendChild(script);
  }, [hasGoogleKey, browserKey, mapsFailed]);

  useEffect(() => {
    if (!mapsLoaded || mapsFailed || !mapContainerRef.current) return;
    const gmaps = (
      window as unknown as {
        google?: {
          maps?: {
            Map: new (
              el: HTMLElement,
              opts: { center: Coordinates; zoom: number },
            ) => unknown;
            Marker: new (opts: {
              position: Coordinates;
              map: unknown;
              title: string;
            }) => unknown;
          };
        };
      }
    ).google?.maps;

    if (!gmaps) {
      setMapsFailed(true);
      return;
    }

    const center = snapshot.emergencies[0]?.coordinates ?? { lat: 13.08, lng: 80.24 };
    const map = new gmaps.Map(mapContainerRef.current, { center, zoom: 11 });

    for (const em of snapshot.emergencies) {
      new gmaps.Marker({ position: em.coordinates, map, title: `${em.region}: ${em.title}` });
    }
    for (const sup of snapshot.suppliers) {
      new gmaps.Marker({ position: sup.coordinates, map, title: sup.name });
    }
    for (const veh of snapshot.vehicles) {
      new gmaps.Marker({
        position: { lat: veh.currentLocation.lat, lng: veh.currentLocation.lng },
        map,
        title: veh.callSign,
      });
    }
  }, [mapsLoaded, mapsFailed, snapshot]);

  const regionCoords = useMemo(() => buildRegionCoordinates(snapshot), [snapshot]);

  const bounds = useMemo(() => {
    const allCoords: Coordinates[] = [
      ...snapshot.emergencies.map((e) => e.coordinates),
      ...snapshot.suppliers.map((s) => s.coordinates),
      ...snapshot.vehicles.map((v) => ({
        lat: v.currentLocation.lat,
        lng: v.currentLocation.lng,
      })),
    ];

    const lats = allCoords.map((c) => c.lat);
    const lngs = allCoords.map((c) => c.lng);
    const minLat = Math.min(...lats, 13.0);
    const maxLat = Math.max(...lats, 13.15);
    const minLng = Math.min(...lngs, 80.18);
    const maxLng = Math.max(...lngs, 80.3);

    return {
      minLat,
      maxLat: maxLat === minLat ? minLat + 0.05 : maxLat,
      minLng,
      maxLng: maxLng === minLng ? minLng + 0.05 : maxLng,
    };
  }, [snapshot]);

  function project(coord: Coordinates): { x: number; y: number } {
    const usableW = MAP_WIDTH - MAP_PADDING * 2;
    const usableH = MAP_HEIGHT - MAP_PADDING * 2;
    const x =
      MAP_PADDING + ((coord.lng - bounds.minLng) / (bounds.maxLng - bounds.minLng)) * usableW;
    const y =
      MAP_PADDING +
      ((bounds.maxLat - coord.lat) / (bounds.maxLat - bounds.minLat)) * usableH;
    return { x, y };
  }

  const useGoogleLive = hasGoogleKey && !mapsFailed;

  return (
    <section
      aria-labelledby="map-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 id="map-heading" className="text-base font-bold text-slate-900">
            Operational Logistics Map
          </h2>
          <p className="text-xs text-slate-600">
            {useGoogleLive
              ? 'Google Maps JavaScript API active with simulated scenario markers.'
              : 'Demonstration Map (Simulated Coordinates) — Google Maps API key not configured.'}
          </p>
        </div>
        <StatusBadge
          label={useGoogleLive ? 'Google Maps Active' : 'Fallback Map · Simulated'}
          tone={useGoogleLive ? 'normal' : 'warning'}
        />
      </div>

      {useGoogleLive ? (
        <div
          ref={mapContainerRef}
          className="mt-4 h-80 w-full rounded-md border border-slate-200 bg-slate-100"
          aria-label="Google Maps operational view"
        />
      ) : (
        <div className="mt-4 space-y-3">
          <div className="overflow-hidden rounded-md border border-slate-200 bg-slate-900">
            <svg
              viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
              className="h-auto w-full"
              role="img"
              aria-label="Simulated emergency logistics map showing emergencies, suppliers, vehicles, road corridors, and planned relief routes"
            >
              {/* Subtle operational grid */}
              {[90, 180, 270].map((y) => (
                <line
                  key={`h-${y}`}
                  x1={0}
                  y1={y}
                  x2={MAP_WIDTH}
                  y2={y}
                  stroke="#1e293b"
                  strokeWidth={1}
                />
              ))}
              {[160, 320, 480].map((x) => (
                <line
                  key={`v-${x}`}
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={MAP_HEIGHT}
                  stroke="#1e293b"
                  strokeWidth={1}
                />
              ))}

              {/* Road corridors */}
              {snapshot.roads.map((road) => {
                const from = regionCoords.get(road.fromRegion);
                const to = regionCoords.get(road.toRegion);
                if (!from || !to) return null;
                const p1 = project(from);
                const p2 = project(to);
                const stroke =
                  road.status === 'blocked'
                    ? '#ef4444'
                    : road.status === 'hazardous'
                      ? '#f59e0b'
                      : '#10b981';

                return (
                  <g key={road.id}>
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={stroke}
                      strokeWidth={road.status === 'blocked' ? 2.5 : 2}
                      strokeDasharray={road.status === 'open' ? undefined : '6 4'}
                      opacity={0.85}
                    />
                    {road.status === 'blocked' && (
                      <text
                        x={(p1.x + p2.x) / 2}
                        y={(p1.y + p2.y) / 2}
                        fill="#fecaca"
                        fontSize="12"
                        fontWeight="bold"
                        textAnchor="middle"
                      >
                        ✕
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Proposed / Approved relief routes */}
              {plans
                .filter((p) => p.feasibility !== 'stale' && p.status !== 'rejected')
                .map((plan) => {
                  const points = plan.plannedRoute
                    .map((region) => regionCoords.get(region))
                    .filter((c): c is Coordinates => Boolean(c))
                    .map(project);
                  if (points.length < 2) return null;

                  return (
                    <polyline
                      key={`route-${plan.id}`}
                      fill="none"
                      stroke="#60a5fa"
                      strokeWidth={3.5}
                      strokeDasharray="8 4"
                      points={points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                    />
                  );
                })}

              {/* Suppliers (squares) */}
              {snapshot.suppliers.map((sup) => {
                const { x, y } = project(sup.coordinates);
                return (
                  <g
                    key={sup.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Supplier ${sup.name} in ${sup.region}`}
                    className="cursor-pointer focus:outline-none"
                    onClick={() =>
                      setSelected({
                        kind: 'supplier',
                        id: sup.id,
                        title: sup.name,
                        subtitle: `Supplier · ${sup.region} (${sup.status})`,
                        detail: sup.inventory
                          .map((i) => `${i.name}: ${i.quantity} ${i.unit}`)
                          .join(' | '),
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelected({
                          kind: 'supplier',
                          id: sup.id,
                          title: sup.name,
                          subtitle: `Supplier · ${sup.region} (${sup.status})`,
                          detail: sup.inventory
                            .map((i) => `${i.name}: ${i.quantity} ${i.unit}`)
                            .join(' | '),
                        });
                      }
                    }}
                  >
                    <rect
                      x={x - 7}
                      y={y - 7}
                      width={14}
                      height={14}
                      rx={2}
                      fill="#2563eb"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                    <text x={x + 11} y={y + 4} fill="#cbd5e1" fontSize="10">
                      {sup.region}
                    </text>
                  </g>
                );
              })}

              {/* Emergencies (circles) */}
              {snapshot.emergencies.map((em) => {
                const { x, y } = project(em.coordinates);
                const fill =
                  em.severity === 'critical'
                    ? '#dc2626'
                    : em.severity === 'high'
                      ? '#ea580c'
                      : '#d97706';
                return (
                  <g
                    key={em.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Emergency ${em.title} in ${em.region} (${em.severity})`}
                    className="cursor-pointer focus:outline-none"
                    onClick={() =>
                      setSelected({
                        kind: 'emergency',
                        id: em.id,
                        title: `${em.region}: ${em.title}`,
                        subtitle: `Emergency · Severity: ${em.severity.toUpperCase()}`,
                        detail: `Affected population: ${em.affectedPopulation.toLocaleString()} · Weather: ${em.weather.replace(/_/g, ' ')}`,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelected({
                          kind: 'emergency',
                          id: em.id,
                          title: `${em.region}: ${em.title}`,
                          subtitle: `Emergency · Severity: ${em.severity.toUpperCase()}`,
                          detail: `Affected population: ${em.affectedPopulation.toLocaleString()} · Weather: ${em.weather.replace(/_/g, ' ')}`,
                        });
                      }
                    }}
                  >
                    <circle
                      cx={x}
                      cy={y}
                      r={em.severity === 'critical' ? 11 : 8}
                      fill={fill}
                      stroke="#ffffff"
                      strokeWidth={2}
                    />
                    <text x={x + 13} y={y + 4} fill="#f8fafc" fontSize="10" fontWeight="600">
                      {em.region}
                    </text>
                  </g>
                );
              })}

              {/* Vehicles (triangles) */}
              {snapshot.vehicles.map((veh, idx) => {
                const base = project({
                  lat: veh.currentLocation.lat,
                  lng: veh.currentLocation.lng,
                });
                const x = base.x - 10 + idx * 4;
                const y = base.y + 14;
                const fill =
                  veh.status === 'available'
                    ? '#22c55e'
                    : veh.status === 'in_transit'
                      ? '#eab308'
                      : '#94a3b8';
                return (
                  <g
                    key={veh.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Vehicle ${veh.callSign} (${veh.status})`}
                    className="cursor-pointer focus:outline-none"
                    onClick={() =>
                      setSelected({
                        kind: 'vehicle',
                        id: veh.id,
                        title: veh.callSign,
                        subtitle: `Vehicle · ${veh.type} (${veh.status.replace(/_/g, ' ')})`,
                        detail: `Capacity: ${veh.capacityKg} kg · Location: ${veh.currentLocation.name}`,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelected({
                          kind: 'vehicle',
                          id: veh.id,
                          title: veh.callSign,
                          subtitle: `Vehicle · ${veh.type} (${veh.status.replace(/_/g, ' ')})`,
                          detail: `Capacity: ${veh.capacityKg} kg · Location: ${veh.currentLocation.name}`,
                        });
                      }
                    }}
                  >
                    <polygon
                      points={`${x},${y - 7} ${x - 6},${y + 5} ${x + 6},${y + 5}`}
                      fill={fill}
                      stroke="#0f172a"
                      strokeWidth={1}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-red-600" aria-hidden="true" />
              Emergency Zone
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-blue-600" aria-hidden="true" />
              Supplier Hub
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-emerald-500" aria-hidden="true" />
              Available Vehicle
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-5 bg-emerald-500" aria-hidden="true" />
              Open Road
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-5 border-t-2 border-dashed border-amber-500" aria-hidden="true" />
              Hazardous
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-5 border-t-2 border-dashed border-red-500" aria-hidden="true" />
              Blocked
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-5 border-t-2 border-dashed border-blue-400" aria-hidden="true" />
              Planned Relief Route
            </span>
          </div>

          {selected && (
            <div
              className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs"
              role="status"
              aria-live="polite"
            >
              <p className="font-bold text-slate-900">{selected.title}</p>
              <p className="font-medium text-slate-700">{selected.subtitle}</p>
              <p className="mt-1 text-slate-600">{selected.detail}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
