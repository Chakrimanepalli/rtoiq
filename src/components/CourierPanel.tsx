import React, { useMemo, useState } from 'react';
import { Truck } from 'lucide-react';
import { isCancelledStatus, isCodPayment, isRtoStatus, type NormalizedOrder } from '../utils/riskEngine';
import {
  analyseCouriers,
  analyseDeliveryAttempts,
  summariseRtoCost,
  type CourierPincodeComparison,
  type RtoCostAssumptions,
  type RtoCostSummary,
} from '../utils/courierMetrics';

const ASSUMPTIONS_STORAGE_SLOT = 'rtoiq.rtoCostAssumptions.v1';

function inr(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

function pct(rate: number | null): string {
  return rate === null ? '—' : `${(rate * 100).toFixed(1)}%`;
}

function loadAssumptions(): RtoCostAssumptions {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ASSUMPTIONS_STORAGE_SLOT) : null;
    if (!raw) return {};
    const parsed = JSON.parse(raw) as RtoCostAssumptions;
    const clean: RtoCostAssumptions = {};
    for (const k of ['forwardFreightPerRto', 'returnFreightPerRto', 'codChargePerRto'] as const) {
      const v = parsed[k];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100_000) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

/** Per-RTO cost assumptions the merchant enters. Stored in this browser only. */
export function useRtoCostAssumptions(): [RtoCostAssumptions, (next: RtoCostAssumptions) => void] {
  const [value, setValue] = useState<RtoCostAssumptions>(loadAssumptions);
  const save = (next: RtoCostAssumptions) => {
    setValue(next);
    try {
      localStorage.setItem(ASSUMPTIONS_STORAGE_SLOT, JSON.stringify(next));
    } catch {
      /* storage unavailable: keep in memory */
    }
  };
  return [value, save];
}

const card = 'border border-border bg-surface rounded-xl';

/** Shipment-level KPIs (docs/design/SCREEN_IMPLEMENTATION_PLAN.md, Overview). */
export function computeShipmentKpis(orders: NormalizedOrder[]) {
  let shipments = 0;
  let resolved = 0;
  let rto = 0;
  let codResolved = 0;
  let codRto = 0;
  for (const o of orders) {
    if (isCancelledStatus(o.orderStatus)) continue;
    shipments += 1;
    const isRto = isRtoStatus(o.orderStatus);
    const s = String(o.orderStatus || '').toLowerCase();
    const isResolved = isRto || s === 'delivered' || s === 'returned';
    if (!isResolved) continue;
    resolved += 1;
    const cod = isCodPayment(o.paymentMode);
    if (cod) codResolved += 1;
    if (isRto) {
      rto += 1;
      if (cod) codRto += 1;
    }
  }
  return {
    shipments,
    resolved,
    rtoRate: resolved ? rto / resolved : null,
    codRtoRate: codResolved ? codRto / codResolved : null,
    deliveryRate: resolved ? (resolved - rto) / resolved : null,
  };
}

export const ShipmentKpiStrip: React.FC<{ orders: NormalizedOrder[] }> = ({ orders }) => {
  const k = useMemo(() => computeShipmentKpis(orders), [orders]);
  if (k.shipments === 0) return null;
  const tiles: Array<{ label: string; value: string; hint: string; tone?: string }> = [
    { label: 'Shipments', value: k.shipments.toLocaleString('en-IN'), hint: 'Orders, not counting cancelled' },
    { label: 'RTO rate', value: pct(k.rtoRate), hint: `Of ${k.resolved.toLocaleString('en-IN')} with a final outcome`, tone: 'text-danger' },
    { label: 'COD RTO rate', value: pct(k.codRtoRate), hint: 'COD shipments only' },
    { label: 'Delivery success', value: pct(k.deliveryRate), hint: 'Delivered (incl. later returns)' },
  ];
  return (
    <section aria-label="RTO at a glance" className={`${card} grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-border overflow-hidden`}>
      {tiles.map((t) => (
        <div key={t.label} className="p-4">
          <div className="text-xs text-fg-muted">{t.label}</div>
          <div className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${t.tone ?? 'text-fg'}`}>{t.value}</div>
          <div className="text-[11px] text-fg-subtle mt-0.5">{t.hint}</div>
        </div>
      ))}
    </section>
  );
};

export const RtoCostCard: React.FC<{
  orders: NormalizedOrder[];
  assumptions: RtoCostAssumptions;
  onOpenCouriers?: () => void;
}> = ({ orders, assumptions, onOpenCouriers }) => {
  const cost = useMemo(() => summariseRtoCost(orders, assumptions), [orders, assumptions]);
  if (cost.rtoShipments === 0) return null;
  return (
    <section className={`${card} p-5`} aria-labelledby="rto-cost-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="rto-cost-heading" className="text-sm font-semibold text-fg">
            What RTO is costing you
          </h3>
          <p className="text-xs text-fg-muted mt-0.5">
            {cost.rtoShipments.toLocaleString('en-IN')} RTO shipments in this data.
          </p>
        </div>
        {onOpenCouriers && (
          <button
            type="button"
            onClick={onOpenCouriers}
            className="text-xs font-medium text-primary hover:underline cursor-pointer"
          >
            Compare couriers
          </button>
        )}
      </div>
      <CostFigures cost={cost} />
    </section>
  );
};

const CostFigures: React.FC<{ cost: RtoCostSummary }> = ({ cost }) => (
  <dl className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
    <div>
      <dt className="text-xs text-fg-muted">Recorded shipping and COD charges on RTOs</dt>
      <dd className="mt-1 text-2xl font-semibold font-mono tabular-nums text-danger">
        {cost.hasAnyRecordedCost ? inr(cost.recordedTotal) : '—'}
      </dd>
      <dd className="text-[11px] text-fg-subtle mt-0.5">
        {cost.hasAnyRecordedCost
          ? `From your file. Return charge present on ${cost.rowsWithReturn} of ${cost.rtoShipments} RTOs.`
          : 'Add shipping, RTO or COD charge columns to your CSV to see this.'}
      </dd>
    </div>
    <div>
      <dt className="text-xs text-fg-muted">Estimated charges where the file has none</dt>
      <dd className="mt-1 text-2xl font-semibold font-mono tabular-nums text-fg">
        {cost.estimateApplied ? inr(cost.estimatedTotal) : '—'}
      </dd>
      <dd className="text-[11px] text-fg-subtle mt-0.5">
        {cost.estimateApplied
          ? 'Estimate from your own per-RTO rates (Couriers page). Not a recorded figure.'
          : 'Set your per-RTO rates on the Couriers page to estimate this.'}
      </dd>
    </div>
    <div>
      <dt className="text-xs text-fg-muted">Order value sent back (RTO)</dt>
      <dd className="mt-1 text-2xl font-semibold font-mono tabular-nums text-fg">{inr(cost.rtoOrderValue)}</dd>
      <dd className="text-[11px] text-fg-subtle mt-0.5">
        Goods that came back unsold. Not a loss by itself: the stock returns.
      </dd>
    </div>
  </dl>
);

const NumberField: React.FC<{
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
}> = ({ label, value, onChange }) => (
  <label className="block">
    <span className="block text-xs text-fg-muted mb-1">{label}</span>
    <input
      type="number"
      min={0}
      max={100000}
      step="1"
      inputMode="decimal"
      value={value ?? ''}
      placeholder="Not set"
      onChange={(e) => {
        const raw = e.target.value.trim();
        const n = Number(raw);
        onChange(raw === '' || !Number.isFinite(n) || n < 0 ? undefined : n);
      }}
      className="w-full h-9 px-3 rounded-md border border-border bg-surface text-sm text-fg font-mono"
    />
  </label>
);

export const CourierPanel: React.FC<{
  orders: NormalizedOrder[];
  postalLabel: string;
  assumptions: RtoCostAssumptions;
  onAssumptionsChange: (next: RtoCostAssumptions) => void;
}> = ({ orders, postalLabel, assumptions, onAssumptionsChange }) => {
  const analysis = useMemo(() => analyseCouriers(orders, { assumptions }), [orders, assumptions]);
  const ndr = useMemo(() => analyseDeliveryAttempts(orders), [orders]);
  const [showAllPins, setShowAllPins] = useState(false);

  if (!analysis.hasCourierData) {
    return (
      <section className={`${card} p-6 flex gap-4 items-start`}>
        <Truck className="w-6 h-6 text-fg-subtle shrink-0" aria-hidden="true" />
        <div className="space-y-1.5 max-w-2xl">
          <h2 className="text-base font-semibold text-fg">No courier column in this data yet</h2>
          <p className="text-sm text-fg-muted leading-relaxed">
            Import a CSV with a courier column (for example "Courier Name" from Shiprocket or your shipping
            panel) to compare RTO rates by courier and by {postalLabel.toLowerCase()}. Shipping charge, RTO
            charge, COD fee and delivery attempt columns are used too when present. Phone and address are not
            needed.
          </p>
        </div>
      </section>
    );
  }

  const coverage = analysis.shipmentsWithCourier / Math.max(analysis.shipments, 1);
  const clear = analysis.comparisons.filter((c) => c.clearGap);
  const pins = showAllPins ? analysis.comparisons : clear.length > 0 ? clear : analysis.comparisons.slice(0, 10);

  return (
    <div className="space-y-6">
      {coverage < 0.95 && (
        <p className="text-xs text-warning">
          {Math.round((1 - coverage) * 100)}% of shipments have no courier name and are shown as "Not specified".
        </p>
      )}

      <section className={`${card} overflow-hidden`} aria-labelledby="courier-table-heading">
        <div className="p-5 border-b border-border">
          <h2 id="courier-table-heading" className="text-sm font-semibold text-fg">
            RTO rate by courier
          </h2>
          <p className="text-xs text-fg-muted mt-0.5">
            RTO rate = RTO ÷ shipments with a final outcome (delivered, returned or RTO). The range is a 95%
            confidence interval; couriers with fewer than {analysis.minSample} outcomes are marked low sample.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-fg-muted bg-surface-muted">
              <tr>
                <th scope="col" className="text-left font-medium px-4 py-2">Courier</th>
                <th scope="col" className="text-right font-medium px-4 py-2">Shipments</th>
                <th scope="col" className="text-right font-medium px-4 py-2">RTO rate</th>
                <th scope="col" className="text-right font-medium px-4 py-2">Range</th>
                <th scope="col" className="text-right font-medium px-4 py-2">COD RTO</th>
                <th scope="col" className="text-right font-medium px-4 py-2">Prepaid RTO</th>
                <th scope="col" className="text-right font-medium px-4 py-2">Avg attempts</th>
                <th scope="col" className="text-right font-medium px-4 py-2">Recorded RTO charges</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {analysis.couriers.map((c) => (
                <tr key={c.courier}>
                  <th scope="row" className="text-left font-medium text-fg px-4 py-2.5">
                    {c.courier}
                    {c.lowSample && <span className="ml-2 text-[11px] font-normal text-fg-subtle">low sample</span>}
                  </th>
                  <td className="text-right font-mono tabular-nums px-4 py-2.5">{c.shipments.toLocaleString('en-IN')}</td>
                  <td className="text-right font-mono tabular-nums px-4 py-2.5 font-semibold">
                    {c.resolved ? pct(c.rtoRate) : '—'}
                  </td>
                  <td className="text-right font-mono tabular-nums px-4 py-2.5 text-fg-muted">
                    {c.resolved ? `${pct(c.interval.low)}–${pct(c.interval.high)}` : '—'}
                  </td>
                  <td className="text-right font-mono tabular-nums px-4 py-2.5">{pct(c.codRtoRate)}</td>
                  <td className="text-right font-mono tabular-nums px-4 py-2.5">{pct(c.prepaidRtoRate)}</td>
                  <td className="text-right font-mono tabular-nums px-4 py-2.5">{c.avgAttempts ?? '—'}</td>
                  <td className="text-right font-mono tabular-nums px-4 py-2.5">
                    {c.recordedRtoCost > 0 ? inr(c.recordedRtoCost) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`${card} overflow-hidden`} aria-labelledby="courier-pin-heading">
        <div className="p-5 border-b border-border flex flex-wrap justify-between gap-3">
          <div>
            <h2 id="courier-pin-heading" className="text-sm font-semibold text-fg">
              Same {postalLabel.toLowerCase()}, different courier
            </h2>
            <p className="text-xs text-fg-muted mt-0.5 max-w-2xl">
              {postalLabel}s where two or more couriers each have at least {analysis.minSample} outcomes.
              "Clear gap" means the confidence ranges do not overlap. Extra RTOs = RTOs on the worse courier
              above the better courier's past rate: a look back at your own data, not a promised saving.
            </p>
          </div>
          {analysis.comparisons.length > pins.length || showAllPins ? (
            <button
              type="button"
              onClick={() => setShowAllPins((v) => !v)}
              className="text-xs font-medium text-primary hover:underline cursor-pointer self-start"
            >
              {showAllPins ? 'Show clear gaps only' : `Show all ${analysis.comparisons.length}`}
            </button>
          ) : null}
        </div>
        {analysis.comparisons.length === 0 ? (
          <p className="p-5 text-sm text-fg-muted">
            No {postalLabel.toLowerCase()} has enough shipments on two couriers to compare fairly yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-fg-muted bg-surface-muted">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-2">{postalLabel}</th>
                  <th scope="col" className="text-left font-medium px-4 py-2">Lower RTO</th>
                  <th scope="col" className="text-left font-medium px-4 py-2">Higher RTO</th>
                  <th scope="col" className="text-right font-medium px-4 py-2">Extra RTOs</th>
                  <th scope="col" className="text-left font-medium px-4 py-2">Gap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pins.map((c: CourierPincodeComparison) => (
                  <tr key={c.pincode}>
                    <th scope="row" className="text-left font-mono font-medium px-4 py-2.5">{c.pincode}</th>
                    <td className="px-4 py-2.5">
                      {c.best.courier} <span className="font-mono text-fg-muted">{pct(c.best.rtoRate)} of {c.best.resolved}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      {c.worst.courier} <span className="font-mono text-fg-muted">{pct(c.worst.rtoRate)} of {c.worst.resolved}</span>
                    </td>
                    <td className="text-right font-mono tabular-nums px-4 py-2.5">{c.historicalExcessRto}</td>
                    <td className="px-4 py-2.5 text-xs">
                      {c.clearGap ? <span className="text-danger font-medium">Clear gap</span> : <span className="text-fg-subtle">Within noise</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={`${card} overflow-hidden`} aria-labelledby="ndr-heading">
        <div className="p-5 border-b border-border">
          <h2 id="ndr-heading" className="text-sm font-semibold text-fg">
            Delivery attempts (NDR)
          </h2>
          <p className="text-xs text-fg-muted mt-0.5 max-w-2xl">
            {ndr.hasAttemptData
              ? `${ndr.resolvedWithAttempts.toLocaleString('en-IN')} of ${ndr.resolved.toLocaleString('en-IN')} shipments with a final outcome have an attempt count. Needing 2+ attempts means at least one failed delivery (an NDR).`
              : 'Add a delivery attempts column (for example "Attempts" from your shipping panel) to see how failed deliveries turn into RTO.'}
          </p>
        </div>
        {ndr.hasAttemptData && (
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border">
            <table className="w-full text-sm">
              <thead className="text-xs text-fg-muted bg-surface-muted">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-2">Attempts</th>
                  <th scope="col" className="text-right font-medium px-4 py-2">Shipments</th>
                  <th scope="col" className="text-right font-medium px-4 py-2">RTO rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ndr.buckets.map((b) => (
                  <tr key={b.label}>
                    <th scope="row" className="text-left font-medium px-4 py-2.5">{b.label}</th>
                    <td className="text-right font-mono tabular-nums px-4 py-2.5">{b.resolved.toLocaleString('en-IN')}</td>
                    <td className="text-right font-mono tabular-nums px-4 py-2.5">{b.resolved ? pct(b.rtoRate) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="w-full text-sm">
              <thead className="text-xs text-fg-muted bg-surface-muted">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-2">Courier</th>
                  <th scope="col" className="text-right font-medium px-4 py-2">First-attempt delivery</th>
                  <th scope="col" className="text-right font-medium px-4 py-2">RTO after 2+ attempts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ndr.couriers.map((c) => (
                  <tr key={c.courier}>
                    <th scope="row" className="text-left font-medium px-4 py-2.5">{c.courier}</th>
                    <td className="text-right font-mono tabular-nums px-4 py-2.5">{pct(c.firstAttemptRate)}</td>
                    <td className="text-right font-mono tabular-nums px-4 py-2.5">
                      {pct(c.multiAttemptRtoRate)} <span className="text-fg-subtle">of {c.multiAttempt}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={`${card} p-5`} aria-labelledby="cost-assumptions-heading">
        <h2 id="cost-assumptions-heading" className="text-sm font-semibold text-fg">
          RTO cost
        </h2>
        <p className="text-xs text-fg-muted mt-0.5 max-w-2xl">
          Recorded charges come only from your file. Your per-RTO rates below fill in only the RTOs where the file
          has no charge, and are always shown as an estimate. They are saved in this browser only.
        </p>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl">
          <NumberField
            label="Forward shipping per RTO (₹)"
            value={assumptions.forwardFreightPerRto}
            onChange={(v) => onAssumptionsChange({ ...assumptions, forwardFreightPerRto: v })}
          />
          <NumberField
            label="Return shipping per RTO (₹)"
            value={assumptions.returnFreightPerRto}
            onChange={(v) => onAssumptionsChange({ ...assumptions, returnFreightPerRto: v })}
          />
          <NumberField
            label="COD fee per COD RTO (₹)"
            value={assumptions.codChargePerRto}
            onChange={(v) => onAssumptionsChange({ ...assumptions, codChargePerRto: v })}
          />
        </div>
        <CostFigures cost={analysis.cost} />
      </section>
    </div>
  );
};
