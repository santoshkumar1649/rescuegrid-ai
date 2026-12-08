import { useState } from 'react';
import type { ProposedReliefPlan } from '../types/agent';
import type { ReliefOrder } from '../types/domain';
import { StatusBadge, type BadgeTone } from './StatusBadge';

interface ReliefPlansPanelProps {
  plans: ProposedReliefPlan[];
  orders: ReliefOrder[];
  busyPlanId: string | null;
  operatorAuthenticated: boolean;
  onApprove: (planId: string) => Promise<void>;
  onReject: (planId: string, reason: string) => Promise<void>;
  selectedPlanId: string | null;
  onSelectPlan: (planId: string) => void;
}

function planStatusTone(status: ProposedReliefPlan['status']): BadgeTone {
  if (status === 'approved') return 'normal';
  if (status === 'rejected') return 'critical';
  return 'warning';
}

function feasibilityTone(feasibility: ProposedReliefPlan['feasibility']): BadgeTone {
  if (feasibility === 'feasible') return 'normal';
  return 'critical';
}

function fulfilmentTone(fulfilment: ProposedReliefPlan['fulfilmentStatus']): BadgeTone {
  if (fulfilment === 'full') return 'normal';
  if (fulfilment === 'partial') return 'warning';
  return 'critical';
}

export function ReliefPlansPanel({
  plans,
  orders,
  busyPlanId,
  operatorAuthenticated,
  onApprove,
  onReject,
  selectedPlanId,
  onSelectPlan,
}: ReliefPlansPanelProps) {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  async function submitRejection(planId: string) {
    const trimmed = reasonText.trim();
    if (trimmed.length < 3) {
      setValidationError('Please enter a rejection reason (at least 3 characters).');
      return;
    }
    setValidationError(null);
    await onReject(planId, trimmed);
    setRejectingId(null);
    setReasonText('');
  }

  return (
    <section
      aria-labelledby="relief-plans-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <h2 id="relief-plans-heading" className="text-base font-bold text-slate-900">
          Proposed Relief Plans · Operator Review
        </h2>
        <span className="text-xs font-medium text-slate-600">{plans.length} plan(s)</span>
      </div>
      {!operatorAuthenticated && plans.some((plan) => plan.status === 'proposed') && (
        <p className="mt-3 text-xs font-medium text-slate-600" role="note">
          Operator sign-in is required to approve or reject proposed plans.
        </p>
      )}

      {plans.length === 0 ? (
        <p className="py-6 text-sm text-slate-600">
          No proposed relief plans yet. Run emergency coordination to generate feasible dispatch
          plans.
        </p>
      ) : (
        <ul className="mt-4 space-y-4">
          {plans.map((plan) => {
            const isBusy = busyPlanId === plan.id;
            const isRejecting = rejectingId === plan.id;
            const isStale = plan.feasibility === 'stale' || plan.feasibility === 'infeasible';
            const order = orders.find((candidate) => candidate.id === plan.orderId);
            const utilisationPct =
              plan.vehicleCapacityKg > 0
                ? Math.round((plan.totalWeightKg / plan.vehicleCapacityKg) * 100)
                : null;

            return (
              <li
                key={plan.id}
                className={`rounded-md border p-4 ${
                  isStale
                    ? 'border-red-300 bg-red-50/40'
                    : plan.id === selectedPlanId
                      ? 'border-sky-500 bg-sky-950/25'
                      : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{plan.destination}</h3>
                      <span className="font-mono text-xs text-slate-500">
                        {plan.id} · Order {plan.orderId}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-slate-700">
                      Priority: {plan.priorityScore}/100 · {plan.emergencySeverity} urgency ·
                      Supplier: {plan.supplierName}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-600">
                      Emergency {plan.emergencyId} · Destination {plan.destination}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge
                      label={plan.feasibility === 'stale' ? 'stale · replan' : plan.feasibility}
                      tone={feasibilityTone(plan.feasibility)}
                    />
                    <StatusBadge
                      label={`${plan.fulfilmentStatus} fulfilment`}
                      tone={fulfilmentTone(plan.fulfilmentStatus)}
                    />
                    <StatusBadge label={plan.status} tone={planStatusTone(plan.status)} />
                  </div>
                </div>

                {isStale && (
                  <p
                    className="mt-2.5 rounded border border-red-300 bg-red-100 p-2 text-xs font-medium text-red-900"
                    role="alert"
                  >
                    Plan is stale and cannot be approved. Re-run Emergency Coordination to generate
                    an updated plan.
                    {plan.operatorNote ? ` Reason: ${plan.operatorNote}` : ''}
                  </p>
                )}

                <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-slate-700 sm:grid-cols-2">
                  <div>
                    <span className="font-semibold text-slate-900">Allocated supplies: </span>
                    {plan.selectedSupplies
                      .map((s) => `${s.quantity} ${s.unit} ${s.itemName}`)
                      .join(', ')}
                  </div>
                  {plan.previouslyApprovedSupplies && plan.previouslyApprovedSupplies.length > 0 && (
                    <div>
                      <span className="font-semibold text-slate-900">Already approved &amp; reserved: </span>
                      {plan.previouslyApprovedSupplies
                        .map(
                          (supply) =>
                            `${supply.quantity} ${supply.unit} ${supply.itemName} from ${supply.supplierName}`,
                        )
                        .join(', ')}
                    </div>
                  )}
                  <div>
                    <span className="font-semibold text-slate-900">Requested supplies: </span>
                    {order
                      ? order.requestedItems
                          .map((item) => `${item.quantity} ${item.unit} ${item.itemName}`)
                          .join(', ')
                      : `Order ${plan.orderId} details unavailable`}
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900">Vehicle &amp; Load: </span>
                    {plan.vehicleCallSign} ({plan.totalWeightKg} / {plan.vehicleCapacityKg || '?'}{' '}
                    kg
                    {utilisationPct !== null ? `, ${utilisationPct}%` : ''})
                  </div>
                  <div className="sm:col-span-2">
                    <span className="font-semibold text-slate-900">Planned Route: </span>
                    {plan.plannedRoute.join(' → ')}
                    {plan.routeRoadNames.length > 0
                      ? ` via ${plan.routeRoadNames.join(' + ')}`
                      : ''}{' '}
                    ({plan.totalDistanceKm} km, ~{plan.estimatedMinutes} min)
                  </div>
                </div>

                <p className="mt-2.5 rounded border border-slate-200 bg-white p-2.5 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Decision Rationale: </span>
                  {plan.decisionExplanation}
                </p>

                <details className="mt-2 text-xs text-slate-700">
                  <summary className="cursor-pointer font-semibold text-slate-800 hover:underline">
                    Allocation details &amp; constraints
                  </summary>
                  <div className="mt-2 rounded border border-slate-200 bg-white p-3">
                    <p>
                      <span className="font-semibold text-slate-900">Allocated: </span>
                      {plan.selectedSupplies.length > 0
                        ? plan.selectedSupplies
                            .map((supply) => `${supply.quantity} ${supply.unit} ${supply.itemName}`)
                            .join(', ')
                        : 'No supplies allocated'}
                    </p>
                    <p className="mt-1">
                      <span className="font-semibold text-slate-900">Vehicle load: </span>
                      {plan.totalWeightKg} / {plan.vehicleCapacityKg || 'unknown'} kg
                      {utilisationPct !== null ? ` (${utilisationPct}%)` : ''}
                    </p>
                    <p className="mt-1">
                      <span className="font-semibold text-slate-900">Route corridors: </span>
                      {plan.routeRoadNames.length > 0
                        ? plan.routeRoadNames.join(', ')
                        : 'No named corridor details returned'}
                    </p>
                    <p className="mt-1">
                      <span className="font-semibold text-slate-900">Unmet demand: </span>
                      {plan.unmetDemand.length > 0 ? plan.unmetDemand.join('; ') : 'None reported'}
                    </p>
                  </div>
                </details>

                {plan.alternativesConsidered.length > 0 && (
                  <details className="mt-2 text-xs text-slate-700">
                    <summary className="cursor-pointer font-semibold text-slate-800 hover:underline">
                      Alternatives Evaluated ({plan.alternativesConsidered.length})
                    </summary>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-600">
                      {plan.alternativesConsidered.map((alt, idx) => (
                        <li key={idx}>{alt}</li>
                      ))}
                    </ul>
                  </details>
                )}

                {plan.unmetDemand.length > 0 && (
                  <p className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                    <span className="font-semibold">Unmet Demand: </span>
                    {plan.unmetDemand.join('; ')}
                  </p>
                )}

                {plan.operatorNote && !isStale && (
                  <p className="mt-2 text-xs text-slate-700">
                    <span className="font-semibold">Operator Note: </span>
                    {plan.operatorNote}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onSelectPlan(plan.id);
                    const map = document.getElementById('operational-map');
                    if (map && typeof map.scrollIntoView === 'function') {
                      map.scrollIntoView({ block: 'center' });
                    }
                  }}
                  className="mt-3 rounded-md border border-sky-700 bg-sky-950/50 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-900 focus:outline-2 focus:outline-offset-2 focus:outline-sky-500"
                >
                  {plan.id === selectedPlanId ? 'Route Selected' : 'View Route'}
                </button>

                {plan.status === 'proposed' && (
                  <fieldset
                    disabled={!operatorAuthenticated}
                    className="mt-3 space-y-2 border-0 p-0"
                    aria-label={`Operator decisions for ${plan.destination}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy || isStale}
                        onClick={() => void onApprove(plan.id)}
                        className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 focus:outline-2 focus:outline-offset-2 focus:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isBusy ? 'Processing...' : 'Approve Plan'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRejectingId(isRejecting ? null : plan.id);
                          setValidationError(null);
                        }}
                        className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 focus:outline-2 focus:outline-offset-2 focus:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isRejecting ? 'Cancel' : 'Reject Plan'}
                      </button>
                    </div>

                    {isRejecting && (
                      <div className="rounded border border-slate-300 bg-white p-3">
                        <label
                          htmlFor={`reject-reason-${plan.id}`}
                          className="block text-xs font-semibold text-slate-800"
                        >
                          Rejection Reason
                        </label>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          <input
                            id={`reject-reason-${plan.id}`}
                            type="text"
                            value={reasonText}
                            onChange={(e) => setReasonText(e.target.value)}
                            placeholder="e.g., Reassigning vehicle to higher-risk zone"
                            className="flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void submitRejection(plan.id)}
                            className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 focus:outline-2 focus:outline-offset-2 focus:outline-red-700"
                          >
                            Confirm Rejection
                          </button>
                        </div>
                        {validationError && (
                          <p className="mt-1 text-xs text-red-700" role="alert">
                            {validationError}
                          </p>
                        )}
                      </div>
                    )}
                  </fieldset>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
