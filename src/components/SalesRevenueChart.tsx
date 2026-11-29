import React, { useMemo, useState, useRef, useEffect } from 'react';
import * as d3 from 'd3';
import { isCodPayment, isRtoStatus, NormalizedOrder } from '../utils/riskEngine';
import { CurrencyCode, getCurrencyConfig } from '../utils/currency';

interface Props {
  orders: NormalizedOrder[];
  formatCurrency: (val: number) => string;
  prepaidLabel: string;
  theme: 'light' | 'dark';
  currencyCode?: CurrencyCode;
  convertSampleRates?: boolean;
}

type ChartViewMode = 'realization' | 'channel';
type TimeWindow = 'all' | '30d' | '12p';

interface PeriodBucket {
  key: string;
  label: string;
  sortDate: number;
  grossRevenue: number;
  netRevenue: number;
  rtoLoss: number;
  returnLoss: number;
  prepaidRevenue: number;
  codRevenue: number;
  orderCount: number;
}

function getIsoWeekKey(date: Date): { key: string; mondayTs: number } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const mDay = monday.getUTCDay() || 7;
  monday.setUTCDate(monday.getUTCDate() - mDay + 1);
  return {
    key: `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`,
    mondayTs: monday.getTime(),
  };
}

export const SalesRevenueChart: React.FC<Props> = ({
  orders,
  formatCurrency,
  prepaidLabel,
  theme,
  currencyCode = 'INR',
  convertSampleRates = true,
}) => {
  const [viewMode, setViewMode] = useState<ChartViewMode>('realization');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all');
  const [hoveredBucket, setHoveredBucket] = useState<PeriodBucket | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const currencyCfg = useMemo(() => getCurrencyConfig(currencyCode), [currencyCode]);
  const rateMultiplier = convertSampleRates ? currencyCfg.rateFromInr : 1;

  const { buckets, useDailyGranularity } = useMemo(() => {
    const datedOrders: { order: NormalizedOrder; ts: number; dateObj: Date }[] = [];
    for (const o of orders) {
      if (!o.orderDate) continue;
      const d = new Date(`${o.orderDate.slice(0, 10)}T00:00:00Z`);
      if (Number.isNaN(d.getTime())) continue;
      datedOrders.push({ order: o, ts: d.getTime(), dateObj: d });
    }

    if (datedOrders.length === 0) {
      return { buckets: [] as PeriodBucket[], useDailyGranularity: true };
    }

    let minTs = datedOrders[0].ts;
    let maxTs = datedOrders[0].ts;
    for (let i = 1; i < datedOrders.length; i++) {
      const t = datedOrders[i].ts;
      if (t < minTs) minTs = t;
      if (t > maxTs) maxTs = t;
    }
    const spanDays = Math.round((maxTs - minTs) / 86400000);

    const cutoffTs = timeWindow === '30d' ? maxTs - 29 * 86400000 : -Infinity;
    const filtered = datedOrders.filter((x) => x.ts >= cutoffTs);
    const activeSpanDays = timeWindow === '30d' ? 30 : spanDays;
    const daily = activeSpanDays <= 45;

    const map = new Map<string, PeriodBucket>();
    for (const { order, ts, dateObj } of filtered) {
      let key: string;
      let label: string;
      let sortDate: number;

      if (daily) {
        key = order.orderDate.slice(0, 10);
        label = dateObj.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        });
        sortDate = ts;
      } else {
        const wk = getIsoWeekKey(dateObj);
        key = wk.key;
        const wkDate = new Date(wk.mondayTs);
        label = wkDate.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        });
        sortDate = wk.mondayTs;
      }

      if (!map.has(key)) {
        map.set(key, {
          key,
          label,
          sortDate,
          grossRevenue: 0,
          netRevenue: 0,
          rtoLoss: 0,
          returnLoss: 0,
          prepaidRevenue: 0,
          codRevenue: 0,
          orderCount: 0,
        });
      }

      const b = map.get(key)!;
      const val = order.orderValue;
      b.orderCount += 1;
      b.grossRevenue += val;

      if (isCodPayment(order.paymentMode)) {
        b.codRevenue += val;
      } else {
        b.prepaidRevenue += val;
      }

      if (isRtoStatus(order.orderStatus)) {
        b.rtoLoss += val;
      } else if (order.returnFlag || (order.orderStatus.trim().toLowerCase() !== 'cancelled' && order.refundFlag)) {
        b.returnLoss += val;
      } else if (order.orderStatus.trim().toLowerCase() !== 'cancelled') {
        b.netRevenue += val;
      }
    }

    let sorted = Array.from(map.values()).sort((a, b) => a.sortDate - b.sortDate);
    if (timeWindow === '12p' && sorted.length > 12) {
      sorted = sorted.slice(-12);
    }

    return { buckets: sorted, useDailyGranularity: daily };
  }, [orders, timeWindow]);

  const peakBucket = useMemo(() => {
    if (buckets.length === 0) return null;
    return [...buckets].sort((a, b) => b.grossRevenue - a.grossRevenue)[0];
  }, [buckets]);

  const totalWindowGross = useMemo(
    () => buckets.reduce((acc, b) => acc + b.grossRevenue, 0),
    [buckets]
  );
  const totalWindowNet = useMemo(
    () => buckets.reduce((acc, b) => acc + b.netRevenue, 0),
    [buckets]
  );

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || buckets.length === 0) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const width = 820;
    const height = 240;
    const margin = { top: 18, right: 20, bottom: 34, left: 64 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;

    const isDark = theme === 'dark';
    const gridStroke = isDark ? '#27272A' : '#E4E4E7';
    const axisColor = isDark ? '#A1A1AA' : '#52525B';
    const netColor = isDark ? '#22C55E' : '#16A34A';
    const rtoColor = isDark ? '#F59E0B' : '#D97706';
    const returnColor = isDark ? '#EF4444' : '#EF4444';
    const prepaidColor = isDark ? '#60A5FA' : '#2563EB';
    const codColor = isDark ? '#F59E0B' : '#D97706';

    const g = svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3
      .scaleBand<string>()
      .domain(buckets.map((b) => b.key))
      .range([0, innerW])
      .padding(0.32);

    const maxVal = Math.max(
      100,
      d3.max(buckets, (b) =>
        viewMode === 'realization'
          ? b.netRevenue + b.returnLoss + b.rtoLoss
          : b.prepaidRevenue + b.codRevenue
      ) || 100
    );

    const y = d3.scaleLinear().domain([0, maxVal * 1.12]).nice().range([innerH, 0]);

    // Horizontal gridlines
    g.append('g')
      .call(d3.axisLeft(y).ticks(4).tickSize(-innerW).tickFormat(() => ''))
      .call((grp) => grp.select('.domain').remove())
      .call((grp) =>
        grp.selectAll('.tick line').attr('stroke', gridStroke).attr('stroke-dasharray', '3,3')
      );

    // Y axis
    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(4)
          .tickFormat((d) => {
            const converted = Number(d) * rateMultiplier;
            const sym = currencyCfg.symbol.trim();
            if (currencyCode === 'INR') {
              if (converted >= 10_000_000) return `${sym}${(converted / 10_000_000).toFixed(1)}Cr`;
              if (converted >= 100_000) return `${sym}${(converted / 100_000).toFixed(1)}L`;
              if (converted >= 1000) return `${sym}${(converted / 1000).toFixed(0)}k`;
              return `${sym}${Math.round(converted)}`;
            }
            if (converted >= 1_000_000) return `${sym}${(converted / 1_000_000).toFixed(1)}M`;
            if (converted >= 1000) return `${sym}${(converted / 1000).toFixed(0)}k`;
            return `${sym}${converted >= 10 || converted === 0 ? Math.round(converted) : converted.toFixed(1)}`;
          })
      )
      .call((grp) => grp.select('.domain').remove())
      .call((grp) =>
        grp
          .selectAll('.tick text')
          .attr('fill', axisColor)
          .attr('font-size', '10px')
          .attr('font-family', 'var(--font-mono)')
      );

    // X axis ticks (sample nicely to prevent crowding)
    const step = Math.max(1, Math.ceil(buckets.length / 8));
    const visibleTicks = buckets
      .filter((_, idx) => idx % step === 0 || idx === buckets.length - 1)
      .map((b) => b.key);

    const labelByKey = new Map(buckets.map((b) => [b.key, b.label]));

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(
        d3
          .axisBottom(x)
          .tickValues(visibleTicks)
          .tickFormat((k) => labelByKey.get(String(k)) || String(k))
      )
      .call((grp) => grp.select('.domain').attr('stroke', gridStroke))
      .call((grp) =>
        grp
          .selectAll('.tick text')
          .attr('fill', axisColor)
          .attr('font-size', '10px')
          .attr('font-family', 'var(--font-mono)')
      );

    // Stacked bars
    const barGroups = g
      .selectAll('.bar-bucket')
      .data(buckets)
      .enter()
      .append('g')
      .attr('class', 'bar-bucket')
      .attr('transform', (d) => `translate(${x(d.key) ?? 0},0)`);

    const bw = Math.max(4, x.bandwidth());

    if (viewMode === 'realization') {
      // Base: Net Realized Revenue (#16A34A)
      barGroups
        .append('rect')
        .attr('x', 0)
        .attr('width', bw)
        .attr('rx', 1.5)
        .attr('y', (d) => y(d.netRevenue))
        .attr('height', (d) => Math.max(0, innerH - y(d.netRevenue)))
        .attr('fill', netColor);

      // Middle: Return/Refund Loss (#EF4444)
      barGroups
        .append('rect')
        .attr('x', 0)
        .attr('width', bw)
        .attr('y', (d) => y(d.netRevenue + d.returnLoss))
        .attr('height', (d) => Math.max(0, y(d.netRevenue) - y(d.netRevenue + d.returnLoss)))
        .attr('fill', returnColor);

      // Top: RTO Loss
      barGroups
        .append('rect')
        .attr('x', 0)
        .attr('width', bw)
        .attr('rx', 1.5)
        .attr('y', (d) => y(d.netRevenue + d.returnLoss + d.rtoLoss))
        .attr('height', (d) =>
          Math.max(0, y(d.netRevenue + d.returnLoss) - y(d.netRevenue + d.returnLoss + d.rtoLoss))
        )
        .attr('fill', rtoColor);
    } else {
      // Prepaid vs COD split
      barGroups
        .append('rect')
        .attr('x', 0)
        .attr('width', bw)
        .attr('rx', 1.5)
        .attr('y', (d) => y(d.prepaidRevenue))
        .attr('height', (d) => Math.max(0, innerH - y(d.prepaidRevenue)))
        .attr('fill', prepaidColor);

      barGroups
        .append('rect')
        .append('title');

      barGroups
        .append('rect')
        .attr('x', 0)
        .attr('width', bw)
        .attr('rx', 1.5)
        .attr('y', (d) => y(d.prepaidRevenue + d.codRevenue))
        .attr('height', (d) =>
          Math.max(0, y(d.prepaidRevenue) - y(d.prepaidRevenue + d.codRevenue))
        )
        .attr('fill', codColor);
    }

    // Smooth Net Cashflow Curve Overlay when >= 2 buckets
    if (buckets.length >= 2) {
      const lineGen = d3
        .line<PeriodBucket>()
        .x((d) => (x(d.key) ?? 0) + bw / 2)
        .y((d) =>
          y(viewMode === 'realization' ? d.netRevenue : d.prepaidRevenue)
        )
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(buckets)
        .attr('fill', 'none')
        .attr('stroke', isDark ? '#FAFAFA' : '#09090B')
        .attr('stroke-width', 1.5)
        .attr('stroke-opacity', 0.45)
        .attr('d', lineGen);
    }

    // Hover overlay targets
    barGroups
      .append('rect')
      .attr('x', -2)
      .attr('width', bw + 4)
      .attr('y', 0)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mouseenter', (_evt, d) => setHoveredBucket(d))
      .on('mouseleave', () => setHoveredBucket(null));
  }, [buckets, viewMode, theme, currencyCode, currencyCfg, rateMultiplier]);

  return (
    <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden flex-1 flex flex-col justify-between">
      <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-black dark:text-white">
            Sales &amp; Order Value Trend
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-neutral-500 dark:text-neutral-400">
            {viewMode === 'realization' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#16A34A]" />
                  Delivered Sales
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#EF4444]" />
                  Returns
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  RTO
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400" />
                  {prepaidLabel}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  COD
                </span>
              </>
            )}
            {hoveredBucket && (
              <span className="font-mono text-black dark:text-white">
                · {hoveredBucket.label}: Delivered{' '}
                <span className="text-[#16A34A] dark:text-emerald-400 font-semibold">
                  {formatCurrency(hoveredBucket.netRevenue)}
                </span>{' '}
                / Total{' '}
                <span className="text-blue-600 dark:text-blue-400 font-semibold">
                  {formatCurrency(hoveredBucket.grossRevenue)}
                </span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setViewMode('realization')}
              className={`px-2.5 py-1 font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                viewMode === 'realization'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
              }`}
            >
              Delivered vs Returns
            </button>
            <button
              type="button"
              onClick={() => setViewMode('channel')}
              className={`px-2.5 py-1 font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                viewMode === 'channel'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
              }`}
            >
              {prepaidLabel} vs COD
            </button>
          </div>

          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg text-xs">
            {(
              [
                { id: 'all', label: 'All' },
                { id: '30d', label: '30d' },
                { id: '12p', label: '12w' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimeWindow(opt.id)}
                className={`px-2 py-1 font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                  timeWindow === opt.id
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-5 flex-1 flex items-center">
        {buckets.length === 0 ? (
          <div className="h-52 w-full flex items-center justify-center text-xs text-neutral-500">
            Add orders or upload a CSV to view sales trends.
          </div>
        ) : (
          <svg
            ref={svgRef}
            role="img"
            aria-label="Sales revenue and delivered sales chart"
            className="w-full h-auto max-h-[260px]"
          />
        )}
      </div>
    </section>
  );
};
