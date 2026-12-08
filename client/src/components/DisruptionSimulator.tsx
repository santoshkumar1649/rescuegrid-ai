import { useMemo, useState } from 'react';
import type { DashboardSnapshot, EmergencySeverity } from '../types/domain';

interface DisruptionSimulatorProps {
  snapshot: DashboardSnapshot;
  onDisruptionApplied: (message: string) => Promise<void>;
  operatorAuthenticated: boolean;
  csrfToken: string | null;
}

interface DisruptionApiResponse {
  error?: string;
  message?: string;
  stalePlansCount?: number;
}

export function DisruptionSimulator({
  snapshot,
  onDisruptionApplied,
  operatorAuthenticated,
  csrfToken,
}: DisruptionSimulatorProps) {
  const openRoads = useMemo(
    () => snapshot.roads.filter((r) => r.status !== 'blocked'),
    [snapshot.roads],
  );
  const availableVehicles = useMemo(
    () => snapshot.vehicles.filter((v) => v.status === 'available'),
    [snapshot.vehicles],
  );
  const operationalSuppliers = useMemo(
    () => snapshot.suppliers.filter((s) => s.status !== 'offline'),
    [snapshot.suppliers],
  );
  const escalatableEmergencies = useMemo(
    () => snapshot.emergencies.filter((e) => e.status === 'active' && e.severity !== 'critical'),
    [snapshot.emergencies],
  );
  const allCatalogItems = useMemo(() => {
    const map = new Map<string, { id: string; name: string; unit: string }>();
    for (const sup of snapshot.suppliers) {
      for (const item of sup.inventory) {
        if (!map.has(item.id)) {
          map.set(item.id, { id: item.id, name: item.name, unit: item.unit });
        }
      }
    }
    return Array.from(map.values());
  }, [snapshot.suppliers]);

  const [selectedRoadId, setSelectedRoadId] = useState(openRoads[0]?.id ?? '');
  const [selectedVehicleId, setSelectedVehicleId] = useState(availableVehicles[0]?.id ?? '');
  const [selectedSupplierId, setSelectedSupplierId] = useState(operationalSuppliers[0]?.id ?? '');

  const selectedSupplier = useMemo(
    () => operationalSuppliers.find((s) => s.id === selectedSupplierId) ?? operationalSuppliers[0],
    [operationalSuppliers, selectedSupplierId],
  );
  const [selectedItemId, setSelectedItemId] = useState(selectedSupplier?.inventory[0]?.id ?? '');
  const [depleteQty, setDepleteQty] = useState('100');

  const [selectedEmergencyId, setSelectedEmergencyId] = useState(
    escalatableEmergencies[0]?.id ?? '',
  );

  const [newTitle, setNewTitle] = useState('');
  const [newRegion, setNewRegion] = useState('North Valley');
  const [newSeverity, setNewSeverity] = useState<EmergencySeverity>('high');
  const [newPopulation, setNewPopulation] = useState('4500');
  const [newSupplyItemId, setNewSupplyItemId] = useState(allCatalogItems[0]?.id ?? '');
  const [newSupplyQty, setNewSupplyQty] = useState('40');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  const effectiveRoadId = openRoads.some((r) => r.id === selectedRoadId)
    ? selectedRoadId
    : (openRoads[0]?.id ?? '');
  const effectiveVehicleId = availableVehicles.some((v) => v.id === selectedVehicleId)
    ? selectedVehicleId
    : (availableVehicles[0]?.id ?? '');
  const effectiveSupplierId = selectedSupplier?.id ?? '';
  const effectiveItemId = selectedSupplier?.inventory.some((i) => i.id === selectedItemId)
    ? selectedItemId
    : (selectedSupplier?.inventory[0]?.id ?? '');
  const effectiveEmergencyId = escalatableEmergencies.some((e) => e.id === selectedEmergencyId)
    ? selectedEmergencyId
    : (escalatableEmergencies[0]?.id ?? '');
  const effectiveNewSupplyItemId = allCatalogItems.some((i) => i.id === newSupplyItemId)
    ? newSupplyItemId
    : (allCatalogItems[0]?.id ?? '');

  async function postDisruption(
    actionKey: string,
    url: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    setBusyAction(actionKey);
    setFeedback(null);
    setSimError(null);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as DisruptionApiResponse;
      if (!response.ok) {
        throw new Error(
          body.message ?? body.error ?? `Disruption request failed (${response.status})`,
        );
      }

      const staleNote =
        body.stalePlansCount && body.stalePlansCount > 0
          ? ` ${body.stalePlansCount} proposed plan(s) marked stale — re-run coordination to replan.`
          : '';
      const msg = `${body.message ?? 'Disruption applied.'}${staleNote}`;
      setFeedback(msg);
      await onDisruptionApplied(msg);
      return true;
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Unable to apply disruption');
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAddEmergency(e: React.FormEvent) {
    e.preventDefault();
    if (newTitle.trim().length < 3) {
      setSimError('Emergency title must be at least 3 characters.');
      return;
    }
    const pop = Number(newPopulation);
    const qty = Number(newSupplyQty);
    if (!Number.isInteger(pop) || pop <= 0) {
      setSimError('Affected population must be a positive whole number.');
      return;
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      setSimError('Required supply quantity must be a positive whole number.');
      return;
    }

    const added = await postDisruption('add-emergency', '/api/simulation/emergencies', {
      title: newTitle.trim(),
      region: newRegion.trim(),
      severity: newSeverity,
      affectedPopulation: pop,
      requiredSupply: {
        itemId: effectiveNewSupplyItemId,
        quantity: qty,
      },
    });
    if (added) setNewTitle('');
  }

  return (
    <section
      aria-labelledby="simulator-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 id="simulator-heading" className="text-base font-bold text-slate-900">
            Disruption Simulator
          </h2>
          <p className="text-xs text-slate-600">
            Trigger simulated disruptions and re-run Emergency Coordination to observe dynamic
            replanning.
          </p>
        </div>
        <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">
          Simulated Environment
        </span>
      </div>

      <ol
        aria-label="Disruption response workflow"
        className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3"
      >
        <li className="rounded border border-amber-700/60 bg-amber-950/30 p-2.5">
          <span className="font-bold text-amber-200">1 · Disruption</span>
          <span className="mt-1 block text-slate-300">Apply one simulated scenario change.</span>
        </li>
        <li className="rounded border border-slate-300 bg-slate-50 p-2.5">
          <span className="font-bold text-slate-900">2 · Run coordination</span>
          <span className="mt-1 block text-slate-600">
            Operator starts a new swarm run manually.
          </span>
        </li>
        <li className="rounded border border-slate-300 bg-slate-50 p-2.5">
          <span className="font-bold text-slate-900">3 · Review plans</span>
          <span className="mt-1 block text-slate-600">
            Proposals remain pending operator approval.
          </span>
        </li>
      </ol>

      {!operatorAuthenticated && (
        <p className="mt-3 text-xs font-medium text-slate-600" role="note">
          Operator sign-in is required to apply simulated disruptions.
        </p>
      )}

      {feedback && (
        <div
          className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
          role="status"
          aria-live="polite"
        >
          {feedback}
        </div>
      )}

      {simError && (
        <div
          className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
          role="alert"
        >
          {simError}
        </div>
      )}

      <fieldset
        disabled={!operatorAuthenticated}
        className="mt-4 border-0 p-0 disabled:opacity-70"
        aria-label="Operator disruption controls"
      >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* 1. Block Road Corridor */}
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
            1. Block Road Corridor
          </h3>
          <label htmlFor="sim-road-select" className="mt-2 block text-xs text-slate-700">
            Corridor
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <select
              id="sim-road-select"
              value={effectiveRoadId}
              onChange={(e) => setSelectedRoadId(e.target.value)}
              disabled={openRoads.length === 0 || busyAction !== null}
              className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {openRoads.length === 0 ? (
                <option value="">All corridors blocked</option>
              ) : (
                openRoads.map((road) => (
                  <option key={road.id} value={road.id}>
                    {road.name} ({road.status})
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!effectiveRoadId || busyAction !== null}
              onClick={() =>
                void postDisruption('block-road', '/api/simulation/roads/block', {
                  roadId: effectiveRoadId,
                })
              }
              className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 focus:outline-2 focus:outline-offset-2 focus:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === 'block-road' ? 'Blocking...' : 'Block Road'}
            </button>
          </div>
        </div>

        {/* 2. Disable Vehicle */}
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
            2. Disable Available Vehicle
          </h3>
          <label htmlFor="sim-vehicle-select" className="mt-2 block text-xs text-slate-700">
            Vehicle
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <select
              id="sim-vehicle-select"
              value={effectiveVehicleId}
              onChange={(e) => setSelectedVehicleId(e.target.value)}
              disabled={availableVehicles.length === 0 || busyAction !== null}
              className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {availableVehicles.length === 0 ? (
                <option value="">No available vehicles</option>
              ) : (
                availableVehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.callSign} ({v.type}, {v.capacityKg} kg)
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!effectiveVehicleId || busyAction !== null}
              onClick={() =>
                void postDisruption('disable-vehicle', '/api/simulation/vehicles/disable', {
                  vehicleId: effectiveVehicleId,
                })
              }
              className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 focus:outline-2 focus:outline-offset-2 focus:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === 'disable-vehicle' ? 'Disabling...' : 'Disable Vehicle'}
            </button>
          </div>
        </div>

        {/* 3. Deplete Supplier Stock */}
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
            3. Deplete Supplier Stock
          </h3>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label htmlFor="sim-supplier-select" className="block text-xs text-slate-700">
                Supplier
              </label>
              <select
                id="sim-supplier-select"
                value={effectiveSupplierId}
                onChange={(e) => setSelectedSupplierId(e.target.value)}
                disabled={operationalSuppliers.length === 0 || busyAction !== null}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {operationalSuppliers.map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    {sup.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sim-item-select" className="block text-xs text-slate-700">
                Item
              </label>
              <select
                id="sim-item-select"
                value={effectiveItemId}
                onChange={(e) => setSelectedItemId(e.target.value)}
                disabled={!selectedSupplier || busyAction !== null}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {selectedSupplier?.inventory.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.quantity} {item.unit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sim-deplete-qty" className="block text-xs text-slate-700">
                Reduce By
              </label>
              <div className="mt-1 flex gap-1.5">
                <input
                  id="sim-deplete-qty"
                  type="number"
                  min={1}
                  value={depleteQty}
                  onChange={(e) => setDepleteQty(e.target.value)}
                  className="w-20 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!effectiveSupplierId || !effectiveItemId || busyAction !== null}
                  onClick={() => {
                    const qty = Number(depleteQty);
                    if (!Number.isInteger(qty) || qty <= 0) {
                      setSimError('Depletion quantity must be a positive whole number.');
                      return;
                    }
                    void postDisruption('deplete-stock', '/api/simulation/suppliers/deplete', {
                      supplierId: effectiveSupplierId,
                      itemId: effectiveItemId,
                      quantity: qty,
                    });
                  }}
                  className="rounded-md bg-amber-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 focus:outline-2 focus:outline-offset-2 focus:outline-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Deplete
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 4. Escalate Emergency Severity */}
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
            4. Escalate Emergency Severity
          </h3>
          <label htmlFor="sim-emergency-select" className="mt-2 block text-xs text-slate-700">
            Active Emergency (below critical)
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <select
              id="sim-emergency-select"
              value={effectiveEmergencyId}
              onChange={(e) => setSelectedEmergencyId(e.target.value)}
              disabled={escalatableEmergencies.length === 0 || busyAction !== null}
              className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {escalatableEmergencies.length === 0 ? (
                <option value="">All active emergencies at critical</option>
              ) : (
                escalatableEmergencies.map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.region} – {em.title} ({em.severity})
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!effectiveEmergencyId || busyAction !== null}
              onClick={() =>
                void postDisruption('escalate-em', '/api/simulation/emergencies/escalate', {
                  emergencyId: effectiveEmergencyId,
                })
              }
              className="rounded-md bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 focus:outline-2 focus:outline-offset-2 focus:outline-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === 'escalate-em' ? 'Escalating...' : 'Escalate Severity'}
            </button>
          </div>
        </div>
      </div>

      {/* 5. Add New Emergency */}
      <form
        onSubmit={(e) => void handleAddEmergency(e)}
        className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3.5"
      >
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
          5. Add New Emergency Incident
        </h3>
        <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label htmlFor="sim-new-title" className="block text-xs text-slate-700">
              Incident Title
            </label>
            <input
              id="sim-new-title"
              type="text"
              required
              minLength={3}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g., Substation Flooding"
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sim-new-region" className="block text-xs text-slate-700">
              Region
            </label>
            <select
              id="sim-new-region"
              value={newRegion}
              onChange={(e) => setNewRegion(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="Riverside District">Riverside District</option>
              <option value="Harbor Lowlands">Harbor Lowlands</option>
              <option value="North Valley">North Valley</option>
            </select>
          </div>

          <div>
            <label htmlFor="sim-new-severity" className="block text-xs text-slate-700">
              Severity
            </label>
            <select
              id="sim-new-severity"
              value={newSeverity}
              onChange={(e) => setNewSeverity(e.target.value as EmergencySeverity)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="low">Low</option>
              <option value="moderate">Moderate</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </div>

          <div>
            <label htmlFor="sim-new-pop" className="block text-xs text-slate-700">
              Population
            </label>
            <input
              id="sim-new-pop"
              type="number"
              min={1}
              required
              value={newPopulation}
              onChange={(e) => setNewPopulation(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sim-new-supply" className="block text-xs text-slate-700">
              Supply &amp; Qty
            </label>
            <div className="mt-1 flex gap-1.5">
              <select
                id="sim-new-supply"
                aria-label="Required supply item"
                value={effectiveNewSupplyItemId}
                onChange={(e) => setNewSupplyItemId(e.target.value)}
                className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-1.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {allCatalogItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              <input
                id="sim-new-supply-qty"
                aria-label="Required supply quantity"
                type="number"
                min={1}
                required
                value={newSupplyQty}
                onChange={(e) => setNewSupplyQty(e.target.value)}
                className="w-16 rounded border border-slate-300 bg-white px-1.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="mt-3 flex justify-end">
          <button
            type="submit"
            disabled={busyAction !== null}
            className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 focus:outline-2 focus:outline-offset-2 focus:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === 'add-emergency' ? 'Adding...' : 'Add Emergency'}
          </button>
        </div>
      </form>
      </fieldset>
    </section>
  );
}
