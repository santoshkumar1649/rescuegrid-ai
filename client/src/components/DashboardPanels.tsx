import type {
  EmergencyEvent,
  EmergencySeverity,
  OrderStatus,
  ReliefOrder,
  RoadSegment,
  RoadStatus,
  Supplier,
  Vehicle,
  VehicleStatus,
} from '../types/domain';
import { StatusBadge, type BadgeTone } from './StatusBadge';

function severityTone(severity: EmergencySeverity): BadgeTone {
  if (severity === 'critical') return 'critical';
  if (severity === 'high' || severity === 'moderate') return 'warning';
  return 'normal';
}

function vehicleTone(status: VehicleStatus): BadgeTone {
  if (status === 'available') return 'normal';
  if (status === 'reserved' || status === 'in_transit') return 'warning';
  return 'critical';
}

function orderTone(status: OrderStatus): BadgeTone {
  if (status === 'delivered') return 'normal';
  if (status === 'in_transit' || status === 'approved') return 'warning';
  return 'critical';
}

function roadTone(status: RoadStatus): BadgeTone {
  if (status === 'open') return 'normal';
  if (status === 'hazardous') return 'warning';
  return 'critical';
}

function formatLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

interface EmergenciesPanelProps {
  emergencies: EmergencyEvent[];
  orders: ReliefOrder[];
  roads: RoadSegment[];
}

const SEVERITY_ORDER: Record<EmergencySeverity, number> = {
  critical: 0,
  high: 1,
  moderate: 2,
  low: 3,
};

export function EmergenciesPanel({ emergencies, orders, roads }: EmergenciesPanelProps) {
  const sortedEmergencies = [...emergencies].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      b.affectedPopulation - a.affectedPopulation,
  );

  return (
    <section
      aria-labelledby="emergencies-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <h2 id="emergencies-heading" className="text-base font-bold text-slate-900">
          Priority Incidents · Active Emergencies
        </h2>
        <span className="text-xs font-medium text-slate-600">{emergencies.length} total</span>
      </div>

      {emergencies.length === 0 ? (
        <p className="py-6 text-sm text-slate-600">No active emergencies reported.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {sortedEmergencies.map((em) => {
            const pendingOrders = orders.filter(
              (order) => order.emergencyId === em.id && order.status === 'pending',
            );
            const affectedRoads = roads.filter(
              (road) =>
                (road.fromRegion === em.region || road.toRegion === em.region) &&
                road.status !== 'open',
            );
            const demand = pendingOrders
              .flatMap((order) => order.requestedItems)
              .map((item) => `${item.quantity} ${item.unit} ${item.itemName}`)
              .join(', ');
            return (
              <li key={em.id} className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{em.title}</h3>
                    <p className="text-xs font-medium text-slate-700">
                      Region: {em.region} · Pop. affected: {em.affectedPopulation.toLocaleString()}
                    </p>
                  </div>
                  <StatusBadge label={em.severity} tone={severityTone(em.severity)} />
                </div>
                <p className="mt-2 text-xs text-slate-600">{em.description}</p>
                <p className="mt-2 text-xs font-medium text-slate-700">
                  Weather: <span className="capitalize">{formatLabel(em.weather)}</span>
                </p>
                <p className="mt-2 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Pending demand: </span>
                  {pendingOrders.length > 0 ? demand : 'No pending relief orders'}
                </p>
                <p className="mt-1 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Roads: </span>
                  {affectedRoads.length > 0
                    ? affectedRoads
                        .map((road) => `${road.name} (${formatLabel(road.status)})`)
                        .join(', ')
                    : 'No hazardous or blocked adjacent corridors'}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface OrdersPanelProps {
  orders: ReliefOrder[];
}

export function OrdersPanel({ orders }: OrdersPanelProps) {
  return (
    <section
      aria-labelledby="orders-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <h2 id="orders-heading" className="text-base font-bold text-slate-900">
          Relief Orders &amp; Delivery Status
        </h2>
        <span className="text-xs font-medium text-slate-600">{orders.length} orders</span>
      </div>

      {orders.length === 0 ? (
        <p className="py-6 text-sm text-slate-600">No relief orders queued.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-600">
                <th className="py-2 pr-3 font-semibold">Order</th>
                <th className="py-2 pr-3 font-semibold">Region</th>
                <th className="py-2 pr-3 font-semibold">Priority</th>
                <th className="py-2 pr-3 font-semibold">Supplies</th>
                <th className="py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.map((order) => (
                <tr key={order.id}>
                  <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-slate-900">
                    {order.id}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-800">{order.region}</td>
                  <td className="py-2.5 pr-3 font-semibold text-slate-900">
                    {order.priorityScore}/100
                  </td>
                  <td className="py-2.5 pr-3 text-xs text-slate-700">
                    {order.requestedItems
                      .map((item) => `${item.quantity} ${item.unit} ${item.itemName}`)
                      .join(', ')}
                  </td>
                  <td className="py-2.5">
                    <StatusBadge label={formatLabel(order.status)} tone={orderTone(order.status)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

interface SuppliersPanelProps {
  suppliers: Supplier[];
}

export function SuppliersPanel({ suppliers }: SuppliersPanelProps) {
  return (
    <section
      aria-labelledby="suppliers-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <h2 id="suppliers-heading" className="text-base font-bold text-slate-900">
          Regional Supply Inventory
        </h2>
        <span className="text-xs font-medium text-slate-600">{suppliers.length} hubs</span>
      </div>

      <div className="mt-4 space-y-4">
        {suppliers.map((supplier) => (
          <div key={supplier.id} className="rounded-md border border-slate-200 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{supplier.name}</h3>
                <p className="text-xs text-slate-600">Region: {supplier.region}</p>
              </div>
              <StatusBadge
                label={supplier.status}
                tone={
                  supplier.status === 'operational'
                    ? 'normal'
                    : supplier.status === 'limited'
                      ? 'warning'
                      : 'critical'
                }
              />
            </div>

            <ul className="mt-3 divide-y divide-slate-100 text-xs">
              {supplier.inventory.map((item) => (
                <li key={item.id} className="flex items-center justify-between py-1.5">
                  <span className="text-slate-800">
                    {item.name} <span className="text-slate-500">({item.category})</span>
                  </span>
                  <span className="font-semibold text-slate-900">
                    {item.quantity} {item.unit}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

interface FleetAndRoadsPanelProps {
  vehicles: Vehicle[];
  roads: RoadSegment[];
}

export function FleetAndRoadsPanel({ vehicles, roads }: FleetAndRoadsPanelProps) {
  return (
    <div className="space-y-6">
      <section
        aria-labelledby="fleet-heading"
        className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 id="fleet-heading" className="text-base font-bold text-slate-900">
            Fleet Status
          </h2>
          <span className="text-xs font-medium text-slate-600">{vehicles.length} vehicles</span>
        </div>

        <ul className="mt-4 divide-y divide-slate-100">
          {vehicles.map((vehicle) => (
            <li
              key={vehicle.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5"
            >
              <div>
                <p className="text-sm font-semibold text-slate-900">{vehicle.callSign}</p>
                <p className="text-xs text-slate-600">
                  <span className="capitalize">{vehicle.type}</span> · {vehicle.capacityKg} kg cap ·{' '}
                  {vehicle.currentLocation.name}
                </p>
              </div>
              <StatusBadge label={formatLabel(vehicle.status)} tone={vehicleTone(vehicle.status)} />
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="roads-heading"
        className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 id="roads-heading" className="text-base font-bold text-slate-900">
            Road Corridor Conditions
          </h2>
          <span className="text-xs font-medium text-slate-600">{roads.length} corridors</span>
        </div>

        <ul className="mt-4 divide-y divide-slate-100">
          {roads.map((road) => (
            <li key={road.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <p className="text-sm font-semibold text-slate-900">{road.name}</p>
                <p className="text-xs text-slate-600">
                  {road.fromRegion} → {road.toRegion} · {road.distanceKm} km (~
                  {road.estimatedMinutes} min)
                </p>
              </div>
              <StatusBadge label={road.status} tone={roadTone(road.status)} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
