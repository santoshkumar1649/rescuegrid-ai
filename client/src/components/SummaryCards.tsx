import type { DashboardSummary } from '../types/domain';

interface SummaryCardsProps {
  summary: DashboardSummary;
}

interface MetricCard {
  label: string;
  value: string | number;
  detail: string;
  accentClass: string;
}

export function SummaryCards({ summary }: SummaryCardsProps) {
  const cards: MetricCard[] = [
    {
      label: 'Active Emergencies',
      value: summary.activeEmergencies,
      detail: `${summary.affectedRegions} affected regions · ${summary.criticalEmergencies} critical`,
      accentClass: summary.criticalEmergencies > 0 ? 'border-l-red-600' : 'border-l-amber-500',
    },
    {
      label: 'Available Inventory',
      value: summary.totalInventoryUnits.toLocaleString(),
      detail: 'Total relief units across suppliers',
      accentClass: 'border-l-emerald-600',
    },
    {
      label: 'Available Vehicles',
      value: `${summary.availableVehicles} / ${summary.totalVehicles}`,
      detail: `${summary.blockedRoads} blocked road segment(s)`,
      accentClass: 'border-l-blue-600',
    },
    {
      label: 'Pending Relief Orders',
      value: summary.pendingOrders,
      detail: 'Awaiting dispatch coordination',
      accentClass: summary.pendingOrders > 0 ? 'border-l-amber-500' : 'border-l-emerald-600',
    },
    {
      label: 'Deliveries In Progress',
      value: summary.deliveriesInProgress,
      detail: 'Active transit missions',
      accentClass: 'border-l-blue-600',
    },
    {
      label: 'Completed Deliveries',
      value: summary.completedDeliveries,
      detail: 'Confirmed relief arrivals',
      accentClass: 'border-l-emerald-600',
    },
  ];

  return (
    <section aria-labelledby="summary-heading">
      <h2 id="summary-heading" className="sr-only">
        Operational Summary Metrics
      </h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <article
            key={card.label}
            className={`rounded-lg border border-slate-200 border-l-4 bg-white p-4 shadow-xs ${card.accentClass}`}
          >
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              {card.label}
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{card.value}</p>
            <p className="mt-1 text-xs text-slate-600">{card.detail}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
