import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProposedReliefPlan } from '../types/agent';
import type { Coordinates, DashboardSnapshot } from '../types/domain';
import { StatusBadge } from './StatusBadge';

interface EmergencyMapProps {
  snapshot: DashboardSnapshot;
  plans: ProposedReliefPlan[];
  selectedPlanId: string | null;
}

type SelectedItem =
  | { kind: 'emergency'; id: string; title: string; subtitle: string; detail: string }
  | { kind: 'supplier'; id: string; title: string; subtitle: string; detail: string }
  | { kind: 'vehicle'; id: string; title: string; subtitle: string; detail: string };

interface GoogleMapOverlay {
  setMap(map: unknown | null): void;
  addListener?(eventName: string, handler: () => void): unknown;
}

interface GoogleMapsApi {
  Map: new (
    element: HTMLElement,
    options: {
      center: Coordinates;
      zoom: number;
      fullscreenControl: boolean;
      mapTypeControl: boolean;
      streetViewControl: boolean;
    },
  ) => unknown;
  Marker: new (options: {
    position: Coordinates;
    map: unknown;
    title: string;
    icon?: {
      path: string | number;
      scale: number;
      fillColor: string;
      fillOpacity: number;
      strokeColor: string;
      strokeWeight: number;
    };
  }) => GoogleMapOverlay;
  Polyline: new (options: {
    path: Coordinates[];
    map: unknown;
    strokeColor: string;
    strokeOpacity: number;
    strokeWeight: number;
    zIndex?: number;
    icons?: Array<{
      icon: { path: string | number; scale: number; fillColor: string; fillOpacity: number };
      offset: string;
      repeat: string;
    }>;
  }) => GoogleMapOverlay;
  SymbolPath: {
    CIRCLE: string | number;
    FORWARD_CLOSED_ARROW: string | number;
  };
}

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

export function EmergencyMap({ snapshot, plans, selectedPlanId }: EmergencyMapProps) {
  const browserKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const hasGoogleKey = Boolean(browserKey && !browserKey.startsWith('your-'));

  const [mapsFailed, setMapsFailed] = useState(false);
  const [mapsLoaded, setMapsLoaded] = useState(false);
  const [selected, setSelected] = useState<SelectedItem | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<unknown | null>(null);
  const baseOverlaysRef = useRef<GoogleMapOverlay[]>([]);
  const routeOverlaysRef = useRef<GoogleMapOverlay[]>([]);
  const regionCoords = useMemo(() => buildRegionCoordinates(snapshot), [snapshot]);
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) ?? null;
  const selectedSupplier = selectedPlan
    ? snapshot.suppliers.find((supplier) => supplier.id === selectedPlan.supplierId)
    : undefined;
  const selectedVehicle = selectedPlan
    ? snapshot.vehicles.find((vehicle) => vehicle.id === selectedPlan.vehicleId)
    : undefined;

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
        google?: { maps?: GoogleMapsApi };
      }
    ).google?.maps;

    if (!gmaps) {
      setMapsFailed(true);
      return;
    }

    const center = snapshot.emergencies[0]?.coordinates ?? { lat: 13.08, lng: 80.24 };
    const map = new gmaps.Map(mapContainerRef.current, {
      center,
      zoom: 11,
      fullscreenControl: false,
      mapTypeControl: false,
      streetViewControl: false,
    });
    mapRef.current = map;
    const overlays: GoogleMapOverlay[] = [];

    for (const road of snapshot.roads) {
      const from = regionCoords.get(road.fromRegion);
      const to = regionCoords.get(road.toRegion);
      if (!from || !to) continue;

      overlays.push(
        new gmaps.Polyline({
          path: [from, to],
          map,
          strokeColor:
            road.status === 'blocked'
              ? '#ef4444'
              : road.status === 'hazardous'
                ? '#f59e0b'
                : '#10b981',
          strokeOpacity: road.status === 'open' ? 0.9 : 0.8,
          strokeWeight: road.status === 'blocked' ? 4 : 3,
        }),
      );
    }

    for (const em of snapshot.emergencies) {
      const color =
        em.severity === 'critical'
          ? '#dc2626'
          : em.severity === 'high'
            ? '#ea580c'
            : em.severity === 'moderate'
              ? '#d97706'
              : '#16a34a';
      const marker = new gmaps.Marker({
        position: em.coordinates,
        map,
        title: `${em.severity} emergency: ${em.region}: ${em.title}`,
        icon: {
          path: gmaps.SymbolPath.CIRCLE,
          scale: em.severity === 'critical' ? 9 : 7,
          fillColor: color,
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2,
        },
      });
      marker.addListener?.('click', () =>
        setSelected({
          kind: 'emergency',
          id: em.id,
          title: `${em.region}: ${em.title}`,
          subtitle: `Emergency · Severity: ${em.severity.toUpperCase()}`,
          detail: `Affected population: ${em.affectedPopulation.toLocaleString()} · Weather: ${em.weather.replace(/_/g, ' ')}`,
        }),
      );
      overlays.push(marker);
    }
    for (const sup of snapshot.suppliers) {
      const marker = new gmaps.Marker({
        position: sup.coordinates,
        map,
        title: `Supplier: ${sup.name} in ${sup.region} (${sup.status})`,
        icon: {
          path: 'M -1,-1 L 1,-1 L 1,1 L -1,1 Z',
          scale: 6,
          fillColor: '#2563eb',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 1.5,
        },
      });
      marker.addListener?.('click', () =>
        setSelected({
          kind: 'supplier',
          id: sup.id,
          title: sup.name,
          subtitle: `Supplier · ${sup.region} (${sup.status})`,
          detail: sup.inventory.map((item) => `${item.name}: ${item.quantity} ${item.unit}`).join(' | '),
        }),
      );
      overlays.push(marker);
    }
    for (const veh of snapshot.vehicles) {
      const marker = new gmaps.Marker({
        position: { lat: veh.currentLocation.lat, lng: veh.currentLocation.lng },
        map,
        title: `Vehicle ${veh.callSign} (${veh.status.replace(/_/g, ' ')})`,
        icon: {
          path: 'M 0,-2 L 1.6,1.8 L 0,1.1 L -1.6,1.8 Z',
          scale: 6,
          fillColor:
            veh.status === 'available'
              ? '#22c55e'
              : veh.status === 'reserved' || veh.status === 'in_transit'
                ? '#eab308'
                : '#94a3b8',
          fillOpacity: 1,
          strokeColor: '#0f172a',
          strokeWeight: 1,
        },
      });
      marker.addListener?.('click', () =>
        setSelected({
          kind: 'vehicle',
          id: veh.id,
          title: veh.callSign,
          subtitle: `Vehicle · ${veh.type} (${veh.status.replace(/_/g, ' ')})`,
          detail: `Capacity: ${veh.capacityKg} kg · Location: ${veh.currentLocation.name}`,
        }),
      );
      overlays.push(marker);
    }
    baseOverlaysRef.current = overlays;

    return () => {
      for (const overlay of baseOverlaysRef.current) overlay.setMap(null);
      baseOverlaysRef.current = [];
      mapRef.current = null;
    };
  }, [mapsLoaded, mapsFailed, snapshot, regionCoords]);

  useEffect(() => {
    if (!mapsLoaded || mapsFailed || !mapRef.current) return;
    const gmaps = (
      window as unknown as {
        google?: { maps?: GoogleMapsApi };
      }
    ).google?.maps;
    if (!gmaps) return;

    for (const overlay of routeOverlaysRef.current) overlay.setMap(null);
    routeOverlaysRef.current = [];
    if (!selectedPlan) return;

    const path = selectedPlan.plannedRoute
      .map((region) => regionCoords.get(region))
      .filter((coordinate): coordinate is Coordinates => Boolean(coordinate));
    if (path.length < 2) return;

    routeOverlaysRef.current.push(
      new gmaps.Polyline({
        path,
        map: mapRef.current,
        strokeColor: '#38bdf8',
        strokeOpacity: 1,
        strokeWeight: 6,
        zIndex: 2,
        icons: [
          {
            icon: {
              path: gmaps.SymbolPath.FORWARD_CLOSED_ARROW,
              scale: 3,
              fillColor: '#e0f2fe',
              fillOpacity: 1,
            },
            offset: '50%',
            repeat: '120px',
          },
        ],
      }),
    );

    const selectedEmergency = snapshot.emergencies.find(
      (emergency) => emergency.id === selectedPlan.emergencyId,
    );
    const selectedVehicleLocation = selectedVehicle
      ? {
          lat: selectedVehicle.currentLocation.lat,
          lng: selectedVehicle.currentLocation.lng,
        }
      : undefined;
    const selectedCoordinates = [
      selectedSupplier?.coordinates,
      selectedEmergency?.coordinates,
      selectedVehicleLocation,
    ].filter((coordinate): coordinate is Coordinates => Boolean(coordinate));
    for (const [index, coordinate] of selectedCoordinates.entries()) {
      routeOverlaysRef.current.push(
        new gmaps.Marker({
          position: coordinate,
          map: mapRef.current,
          title: `Selected plan stop ${index + 1}`,
          icon: {
            path: gmaps.SymbolPath.CIRCLE,
            scale: 13,
            fillColor: '#38bdf8',
            fillOpacity: 0,
            strokeColor: '#38bdf8',
            strokeWeight: 3,
          },
        }),
      );
    }

    return () => {
      for (const overlay of routeOverlaysRef.current) overlay.setMap(null);
      routeOverlaysRef.current = [];
    };
  }, [mapsLoaded, mapsFailed, regionCoords, selectedPlan, selectedSupplier, selectedVehicle, snapshot]);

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
      MAP_PADDING + ((bounds.maxLat - coord.lat) / (bounds.maxLat - bounds.minLat)) * usableH;
    return { x, y };
  }

  const useGoogleLive = hasGoogleKey && mapsLoaded && !mapsFailed;
  const mapDescription = useGoogleLive
    ? 'Google Maps base map; scenario markers, road conditions, and route estimates remain simulated.'
    : !hasGoogleKey
      ? 'Simulated map and scenario routes. Configure a browser key to load Google Maps.'
      : mapsFailed
        ? 'Google Maps could not load; simulated coordinates and scenario routes remain available.'
        : 'Google Maps is loading; the simulated scenario map remains available.';
  const mapStatusLabel = useGoogleLive
    ? 'Google Maps · simulated overlays'
    : mapsFailed
      ? 'Google Maps unavailable · simulated fallback'
      : hasGoogleKey
        ? 'Google Maps loading · simulated fallback'
        : 'Fallback Map · Simulated';
  const mapLegend = (
    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700" aria-label="Map legend">
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-full bg-red-600" aria-hidden="true" />
        Critical incident
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-full bg-orange-600" aria-hidden="true" />
        High incident
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-full bg-amber-500" aria-hidden="true" />
        Moderate incident
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-xs bg-blue-600" aria-hidden="true" />
        Supplier hub
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-full bg-emerald-500" aria-hidden="true" />
        Available vehicle
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-0.5 w-5 bg-emerald-500" aria-hidden="true" />
        Open road
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className="h-0.5 w-5 border-t-2 border-dashed border-amber-500"
          aria-hidden="true"
        />
        Hazardous
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className="h-0.5 w-5 border-t-2 border-dashed border-red-500"
          aria-hidden="true"
        />
        Blocked
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className="h-0.5 w-5 border-t-2 border-dashed border-sky-400"
          aria-hidden="true"
        />
        Planned relief route
      </span>
    </div>
  );
  const selectedDetails = selected && (
    <div
      className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs"
      role="status"
      aria-live="polite"
    >
      <p className="font-bold text-slate-900">{selected.title}</p>
      <p className="font-medium text-slate-700">{selected.subtitle}</p>
      <p className="mt-1 text-slate-600">{selected.detail}</p>
    </div>
  );
  const selectedPlanDetails = selectedPlan && (
    <div
      className="rounded-md border border-sky-800 bg-sky-950/50 p-3 text-xs"
      role="status"
      aria-live="polite"
    >
      <p className="font-bold text-sky-100">
        Selected plan route · {selectedPlan.destination}
      </p>
      <p className="mt-1 text-sky-200">
        {selectedSupplier?.name ?? selectedPlan.supplierName} →{' '}
        {selectedPlan.plannedRoute.join(' → ')}
      </p>
      <p className="mt-1 text-slate-300">
        Vehicle {selectedVehicle?.callSign ?? selectedPlan.vehicleCallSign} ·{' '}
        {selectedPlan.routeRoadNames.length > 0
          ? selectedPlan.routeRoadNames.join(' → ')
          : 'road corridor details unavailable'} · {selectedPlan.totalDistanceKm} km · ~
        {selectedPlan.estimatedMinutes} min · {selectedPlan.feasibility} · simulated route estimate
      </p>
    </div>
  );

  return (
    <section
      id="operational-map"
      aria-labelledby="map-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 id="map-heading" className="text-base font-bold text-slate-900">
            Operational Logistics Map
          </h2>
          <p className="text-xs text-slate-600">{mapDescription}</p>
        </div>
        <StatusBadge
          label={mapStatusLabel}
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
              <defs>
                <marker
                  id="route-arrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="3"
                  orient="auto"
                  markerUnits="strokeWidth"
                >
                  <path d="M0,0 L0,6 L7,3 z" fill="#38bdf8" />
                </marker>
              </defs>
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
                    <g
                      key={`route-${plan.id}`}
                      aria-label={`Proposed route for ${plan.destination}`}
                    >
                      <polyline
                        fill="none"
                        stroke={plan.id === selectedPlanId ? '#38bdf8' : '#60a5fa'}
                        strokeWidth={plan.id === selectedPlanId ? 5 : 2}
                        strokeDasharray={plan.id === selectedPlanId ? undefined : '8 5'}
                        markerEnd={plan.id === selectedPlanId ? 'url(#route-arrow)' : undefined}
                        opacity={selectedPlanId && plan.id !== selectedPlanId ? 0.3 : 0.9}
                        points={points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                      />
                      {plan.id === selectedPlanId && (
                        <text
                          x={(points[0]!.x + points[points.length - 1]!.x) / 2}
                          y={(points[0]!.y + points[points.length - 1]!.y) / 2 - 7}
                          fill="#e0f2fe"
                          fontSize="11"
                          fontWeight="700"
                          textAnchor="middle"
                        >
                          {plan.estimatedMinutes} min
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* Suppliers (squares) */}
              {snapshot.suppliers.map((sup) => {
                const { x, y } = project(sup.coordinates);
                const isSelected = sup.id === selectedPlan?.supplierId;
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
                    {isSelected && (
                      <circle cx={x} cy={y} r={13} fill="none" stroke="#38bdf8" strokeWidth={2} />
                    )}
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
                const isSelected = selectedPlan?.emergencyId === em.id;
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
                    {isSelected && (
                      <circle cx={x} cy={y} r={16} fill="none" stroke="#38bdf8" strokeWidth={2} />
                    )}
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
                    : veh.status === 'reserved' || veh.status === 'in_transit'
                      ? '#eab308'
                      : '#94a3b8';
                const isSelected = veh.id === selectedPlan?.vehicleId;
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
                    {isSelected && (
                      <circle cx={x} cy={y} r={12} fill="none" stroke="#38bdf8" strokeWidth={2} />
                    )}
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
        </div>
      )}
      <div className="mt-3 space-y-3">
        {mapLegend}
        {selectedDetails}
        {selectedPlanDetails}
      </div>
    </section>
  );
}
