import type { DashboardSummary } from '../types/domain';
import type { ProposedReliefPlan } from '../types/agent';

interface SummaryCardsProps {
  summary: DashboardSummary;
  plans: ProposedReliefPlan[];
}

interface MetricCard {
  label: string;
  value: string | number;
  detail: string;
  accentClass: string;
}

export function SummaryCards({ summary, plans }: SummaryCardsProps) {
  const proposedPlans = plans.filter((plan) => plan.status === 'proposed').length;
  const approvedPlans = plans.filter((plan) => plan.status === 'approved').length;
  const rejectedPlans = plans.filter((plan) => plan.status === 'rejected').length;
  const cards: MetricCard[] = [
    {
      label: 'Active Emergencies',
      value: summary.activeEmergencies,
      detail: `${summary.affectedRegions} affected regions · ${summary.criticalEmergencies} critical`,
      accentClass: summary.criticalEmergencies > 0 ? 'border-l-red-600' : 'border-l-amber-500',
    },
    {
      label: 'Available Stock Quantities',
      value: summary.totalInventoryUnits.toLocaleString(),
      detail: 'Across active suppliers; units vary by supply type',
      accentClass: 'border-l-emerald-600',
    },
    {
      label: 'Available Vehicles',
      value: `${summary.availableVehicles} / ${summary.totalVehicles}`,
      detail: `${summary.reservedVehicles} reserved · ${summary.inTransitVehicles} in transit · ${summary.maintenanceVehicles} maintenance`,
      accentClass: 'border-l-blue-600',
    },
    {
      label: 'Pending Relief Demand',
      value: summary.pendingOrders,
      detail: `${summary.approvedOrders} approved for simulated dispatch`,
      accentClass: summary.pendingOrders > 0 ? 'border-l-amber-500' : 'border-l-emerald-600',
    },
    {
      label: 'Proposed Relief Plans',
      value: proposedPlans,
      detail: `${approvedPlans} approved · ${rejectedPlans} rejected`,
      accentClass: proposedPlans > 0 ? 'border-l-amber-500' : 'border-l-blue-600',
    },
    {
      label: 'Delivery Status',
      value: `${summary.deliveriesInProgress} in transit`,
      detail: `${summary.completedDeliveries} delivered · simulated scenario data`,
      accentClass: 'border-l-emerald-600',
    },
  ];

  return (
    <section aria-labelledby="summary-heading">
      <h2 id="summary-heading" className="sr-only">
        Operational Summary Metrics
      </h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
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
