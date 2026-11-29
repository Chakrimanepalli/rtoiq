import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { PincodeRiskMetric } from '../utils/riskEngine';

export type HeatmapMetricMode = 'rto_rate' | 'cod_rto_rate' | 'combined_loss_rate';

interface Props {
  pincodes: PincodeRiskMetric[];
  rtoAlertThreshold: number;
  postalLabel: string;
  prepaidRailLabel: string;
  theme: 'light' | 'dark';
  formatCurrency: (val: number) => string;
  onSimulateRtoSurge?: (targetPincode: string) => void;
}

interface SpatialGridCell {
  colIndex: number;
  rowIndex: number;
  colLabel: string;
  rowLabel: string;
  sectorCode: string;
  sectorName: string;
  pincodeData: PincodeRiskMetric | null;
  metricPct: number;
}

const LON_COLS = [
  'West Wing',
  'Inner West',
  'Core Metro',
  'Inner East',
  'East Coast',
];

const LAT_ROWS = [
  'North Belt',
  'Central Belt',
  'South Belt',
];

const SECTOR_NAMES: Record<string, string> = {
  '0_0': 'North-West Outskirts',
  '1_0': 'North-West Metro',
  '2_0': 'Northern Capital Core',
  '3_0': 'North-East Corridor',
  '4_0': 'North-East Terminal',
  '0_1': 'Western Industrial',
  '1_1': 'Inner-West Hub (Lake Rd)',
  '2_1': 'Central Metro Core (Park St)',
  '3_1': 'Inner-East Hub (Beach Rd)',
  '4_1': 'Eastern Coastal Belt',
  '0_2': 'South-West Logistics',
  '1_2': 'South-West Suburb',
  '2_2': 'Southern Commercial',
  '3_2': 'South-East Corridor',
  '4_2': 'South-East Port Zone',
};

/**
 * Deterministic geo-spatial coordinate projection for postal codes onto the 5x3 regional grid.
 * Ensures sample pincodes (53001-53005) and any custom uploaded postal codes map cleanly without collisions.
 */
function projectPincodesToGrid(
  pincodes: PincodeRiskMetric[],
  mode: HeatmapMetricMode
): SpatialGridCell[] {
  const preferredSlots: Record<string, [number, number]> = {
    '530001': [0, 0], // North-West Outskirts (7 Hill View)
    '530002': [1, 1], // Inner-West Hub (12 Lake Road)
    '530003': [2, 1], // Central Metro Core (8 Park Street)
    '530004': [3, 1], // Inner-East Hub (44 Beach Road)
    '530005': [2, 2], // Southern Commercial (19 Market Lane)
    '53001': [0, 0],
    '53002': [1, 1],
    '53003': [2, 1],
    '53004': [3, 1],
    '53005': [2, 2],
    '560001': [2, 2],
    '400001': [0, 1],
    '110001': [2, 0],
    '500001': [2, 1],
    '600001': [4, 2],
    '700001': [4, 1],
  };

  const occupied = new Map<string, PincodeRiskMetric>();
  const unassigned: PincodeRiskMetric[] = [];

  for (const p of pincodes) {
    const slot = preferredSlots[p.pincode];
    if (slot) {
      const key = `${slot[0]}_${slot[1]}`;
      if (!occupied.has(key)) {
        occupied.set(key, p);
        continue;
      }
    }
    unassigned.push(p);
  }

  // Deterministically place any remaining custom postal codes into open grid coordinates
  for (const p of unassigned) {
    let hash = 0;
    for (let i = 0; i < p.pincode.length; i++) {
      hash = (hash * 31 + p.pincode.charCodeAt(i)) % 997;
    }
    let placed = false;
    for (let offset = 0; offset < 15; offset++) {
      const idx = (hash + offset) % 15;
      const col = idx % 5;
      const row = Math.floor(idx / 5);
      const key = `${col}_${row}`;
      if (!occupied.has(key)) {
        occupied.set(key, p);
        placed = true;
        break;
      }
    }
    if (!placed) {
      // Fallback if >15 unique pincodes
      occupied.set(`4_2`, p);
    }
  }

  const computeMetric = (p: PincodeRiskMetric | null): number => {
    if (!p || p.orders === 0) return 0;
    if (mode === 'cod_rto_rate') {
      return p.codOrders > 0 ? (p.codRtoOrders / p.codOrders) * 100 : p.rtoRate * 100;
    }
    if (mode === 'combined_loss_rate') {
      return ((p.rtoOrders + p.returnedOrders) / p.orders) * 100;
    }
    return p.rtoRate * 100;
  };

  const cells: SpatialGridCell[] = [];
  for (let row = 0; row < LAT_ROWS.length; row++) {
    for (let col = 0; col < LON_COLS.length; col++) {
      const key = `${col}_${row}`;
      const pData = occupied.get(key) || null;
      cells.push({
        colIndex: col,
        rowIndex: row,
        colLabel: LON_COLS[col],
        rowLabel: LAT_ROWS[row],
        sectorCode: `Zone ${row + 1}${String.fromCharCode(65 + col)}`,
        sectorName: SECTOR_NAMES[key] || `Sector ${row + 1}${String.fromCharCode(65 + col)}`,
        pincodeData: pData,
        metricPct: computeMetric(pData),
      });
    }
  }

  return cells;
}

export const RegionalRiskHeatmap: React.FC<Props> = ({
  pincodes,
  rtoAlertThreshold,
  postalLabel,
  prepaidRailLabel,
  theme,
  formatCurrency,
  onSimulateRtoSurge,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [width, setWidth] = useState<number>(680);
  const [metricMode, setMetricMode] = useState<HeatmapMetricMode>('rto_rate');
  const [selectedPincode, setSelectedPincode] = useState<string | null>(null);

  const cells = useMemo(
    () => projectPincodesToGrid(pincodes, metricMode),
    [pincodes, metricMode]
  );

  const activeCell = useMemo(() => {
    if (selectedPincode) {
      const found = cells.find((c) => c.pincodeData?.pincode === selectedPincode);
      if (found) return found;
    }
    // Default to highest-risk active postal zone
    const populated = cells.filter((c) => c.pincodeData !== null);
    populated.sort(
      (a, b) =>
        b.metricPct - a.metricPct ||
        (b.pincodeData?.rtoOrders || 0) - (a.pincodeData?.rtoOrders || 0)
    );
    return populated[0] || cells[0];
  }, [cells, selectedPincode]);

  useEffect(() => {
    if (!containerRef.current) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWidth(entry.contentRect.width);
        }
      }
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!svgRef.current) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const isDark = theme === 'dark';
    const height = 310;
    const margin = { top: 32, right: 16, bottom: 38, left: 108 };
    const innerWidth = Math.max(300, width - margin.left - margin.right);
    const innerHeight = height - margin.top - margin.bottom;

    const xScale = d3
      .scaleBand<string>()
      .domain(LON_COLS)
      .range([0, innerWidth])
      .paddingInner(0.06)
      .paddingOuter(0.02);

    const yScale = d3
      .scaleBand<string>()
      .domain(LAT_ROWS)
      .range([0, innerHeight])
      .paddingInner(0.08)
      .paddingOuter(0.02);

    // D3 piecewise color scale anchored to the merchant's RTO Alert Threshold
    const maxDomain = Math.max(rtoAlertThreshold * 1.6, 35);
    const colorScale = d3
      .scaleLinear<string>()
      .domain([0, 0.1, rtoAlertThreshold * 0.65, rtoAlertThreshold, maxDomain])
      .range(
        isDark
          ? ['#18221F', '#292318', '#78350F', '#991B1B', '#DC2626']
          : ['#ECFDF5', '#FEF3C7', '#FDE68A', '#FCA5A5', '#C83E2B']
      )
      .clamp(true);

    const g = svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    // Top Longitude Corridor Axis Labels
    g.append('g')
      .selectAll('text')
      .data(LON_COLS)
      .enter()
      .append('text')
      .attr('x', (d) => (xScale(d) ?? 0) + xScale.bandwidth() / 2)
      .attr('y', -10)
      .attr('text-anchor', 'middle')
      .attr('fill', isDark ? '#A3A3A3' : '#525252')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => d);

    // Left Latitude Belt Axis Labels
    g.append('g')
      .selectAll('text')
      .data(LAT_ROWS)
      .enter()
      .append('text')
      .attr('x', -10)
      .attr('y', (d) => (yScale(d) ?? 0) + yScale.bandwidth() / 2 + 4)
      .attr('text-anchor', 'end')
      .attr('fill', isDark ? '#A3A3A3' : '#525252')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => d);

    // Render Geo-Spatial Grid Cells
    const cellGroups = g
      .selectAll('.geo-cell')
      .data(cells)
      .enter()
      .append('g')
      .attr('class', 'geo-cell')
      .attr(
        'transform',
        (d) => `translate(${xScale(d.colLabel) ?? 0},${yScale(d.rowLabel) ?? 0})`
      )
      .style('cursor', (d) => (d.pincodeData ? 'pointer' : 'default'))
      .on('click', (_, d) => {
        if (d.pincodeData) {
          setSelectedPincode(d.pincodeData.pincode);
        }
      })
      .on('mouseenter', (_, d) => {
        if (d.pincodeData) {
          setSelectedPincode(d.pincodeData.pincode);
        }
      });

    // Cell Background Rectangles
    cellGroups
      .append('rect')
      .attr('width', xScale.bandwidth())
      .attr('height', yScale.bandwidth())
      .attr('fill', (d) => {
        if (!d.pincodeData) {
          return isDark ? '#14171B' : '#F5F4F0';
        }
        return colorScale(d.metricPct);
      })
      .attr('stroke', (d) => {
        const isSelected =
          d.pincodeData &&
          activeCell?.pincodeData?.pincode === d.pincodeData.pincode;
        if (isSelected) {
          return isDark ? '#FFFFFF' : '#111111';
        }
        if (d.pincodeData && d.metricPct >= rtoAlertThreshold) {
          return '#C83E2B';
        }
        return isDark ? '#262930' : '#D4D4D0';
      })
      .attr('stroke-width', (d) => {
        const isSelected =
          d.pincodeData &&
          activeCell?.pincodeData?.pincode === d.pincodeData.pincode;
        return isSelected ? 2 : 1;
      });

    // Sector Coordinate Tag (Top-Left of Cell)
    cellGroups
      .append('text')
      .attr('x', 8)
      .attr('y', 14)
      .attr('fill', (d) => {
        if (!d.pincodeData) return isDark ? '#404040' : '#A3A3A3';
        const high = d.metricPct >= rtoAlertThreshold;
        return high
          ? isDark
            ? '#FECACA'
            : '#7F1D1D'
          : isDark
          ? '#D4D4D4'
          : '#404040';
      })
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .attr('font-weight', (d) => (d.pincodeData ? '600' : '400'))
      .text((d) =>
        d.pincodeData ? `${postalLabel.split(' ')[0]} ${d.pincodeData.pincode}` : d.sectorCode
      );

    // Alert Dot in Top-Right for Elevated Zones
    cellGroups
      .filter((d) => Boolean(d.pincodeData && d.metricPct >= rtoAlertThreshold))
      .append('circle')
      .attr('cx', xScale.bandwidth() - 10)
      .attr('cy', 11)
      .attr('r', 3.5)
      .attr('fill', isDark ? '#FCA5A5' : '#991B1B');

    // Primary Metric Percentage (Center of Cell)
    cellGroups
      .append('text')
      .attr('x', xScale.bandwidth() / 2)
      .attr('y', yScale.bandwidth() / 2 + 5)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => {
        if (!d.pincodeData) return isDark ? '#383B42' : '#C4C4BE';
        const high = d.metricPct >= rtoAlertThreshold;
        if (high) return isDark ? '#FFFFFF' : '#7F1D1D';
        return isDark ? '#F5F5F5' : '#171717';
      })
      .attr('font-size', (d) => (d.pincodeData ? '14px' : '10px'))
      .attr('font-family', 'JetBrains Mono, monospace')
      .attr('font-weight', (d) => (d.pincodeData ? '700' : '400'))
      .text((d) => {
        if (!d.pincodeData) return 'No orders';
        return `${d.metricPct.toFixed(1)}%`;
      });

    // Bottom Sub-label (Orders / Refusals Count)
    cellGroups
      .filter((d) => Boolean(d.pincodeData))
      .append('text')
      .attr('x', xScale.bandwidth() / 2)
      .attr('y', yScale.bandwidth() - 8)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => {
        const high = d.metricPct >= rtoAlertThreshold;
        if (high) return isDark ? '#FECACA' : '#7F1D1D';
        return isDark ? '#A3A3A3' : '#525252';
      })
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => {
        const p = d.pincodeData!;
        if (metricMode === 'combined_loss_rate') {
          return `${p.rtoOrders + p.returnedOrders}/${p.orders} lost`;
        }
        return `${p.rtoOrders} RTO / ${p.orders} ord`;
      });

    // Bottom D3 Legend Strip
    const legendY = innerHeight + 24;
    const legendItems = [
      {
        label: '0% (Safe Dispatch)',
        color: isDark ? '#18221F' : '#ECFDF5',
      },
      {
        label: `1% to ${Math.max(1, rtoAlertThreshold - 1)}% (Watchlist)`,
        color: isDark ? '#78350F' : '#FDE68A',
      },
      {
        label: `${rtoAlertThreshold}%+ (High Refusal Cutoff)`,
        color: isDark ? '#DC2626' : '#C83E2B',
      },
      {
        label: 'Inactive Sector',
        color: isDark ? '#14171B' : '#F5F4F0',
      },
    ];

    let cursorX = 0;
    const legendGroup = g
      .append('g')
      .attr('transform', `translate(0, ${legendY})`);

    legendItems.forEach((item) => {
      const itemG = legendGroup
        .append('g')
        .attr('transform', `translate(${cursorX}, 0)`);

      itemG
        .append('rect')
        .attr('width', 10)
        .attr('height', 10)
        .attr('y', -8)
        .attr('fill', item.color)
        .attr('stroke', isDark ? '#404040' : '#A3A3A3');

      itemG
        .append('text')
        .attr('x', 15)
        .attr('y', 0)
        .attr('fill', isDark ? '#A3A3A3' : '#525252')
        .attr('font-size', '10px')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text(item.label);

      cursorX += item.label.length * 6.2 + 32;
    });
  }, [cells, width, theme, rtoAlertThreshold, postalLabel, activeCell, metricMode]);

  const activePin = activeCell?.pincodeData;
  const activeRtoPct = activePin ? activePin.rtoRate * 100 : 0;
  const isActiveElevated = activeRtoPct >= rtoAlertThreshold;

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417]">
      {/* Left 8 Columns: Delivery Pincode Map */}
      <div className="lg:col-span-8 flex flex-col justify-between">
        <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">
              Delivery {postalLabel} RTO Map
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              View RTO and return rates across delivery {postalLabel.toLowerCase()}s.
            </p>
          </div>

          {/* Metric Layer Switcher */}
          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] p-0.5 text-xs shrink-0">
            <button
              type="button"
              onClick={() => setMetricMode('rto_rate')}
              className={`px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap ${
                metricMode === 'rto_rate'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              RTO %
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('cod_rto_rate')}
              className={`px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap ${
                metricMode === 'cod_rto_rate'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              COD RTO %
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('combined_loss_rate')}
              className={`px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap ${
                metricMode === 'combined_loss_rate'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              RTO + Returns %
            </button>
          </div>
        </div>

        {/* SVG Grid */}
        <div ref={containerRef} className="w-full px-4 py-3 overflow-hidden">
          <svg
            ref={svgRef}
            className="w-full h-[310px] select-none"
            role="img"
            aria-label="Delivery pincode RTO map"
          />
        </div>

        <div className="px-5 py-2.5 border-t border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] text-xs text-neutral-500 flex flex-wrap items-center justify-between gap-2">
          <span>
            Click any {postalLabel.toLowerCase()} box on the map to see order and RTO details.
          </span>
          <span className="font-mono">
            Alert Limit: {rtoAlertThreshold}%
          </span>
        </div>
      </div>

      {/* Right 4 Columns: Selected Pincode Details */}
      <div className="lg:col-span-4 p-5 flex flex-col justify-between bg-[#FAF9F6]/40 dark:bg-[#0B0C0E]/40">
        {activePin ? (
          <div className="space-y-4">
            <div className="pb-3 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-2">
              <div>
                <div className="text-[11px] font-mono uppercase text-neutral-500">
                  Selected Area: {activeCell.colLabel}, {activeCell.rowLabel}
                </div>
                <h3 className="text-base font-bold font-mono text-neutral-900 dark:text-white mt-0.5">
                  {postalLabel} {activePin.pincode}
                </h3>
                <div className="text-xs text-neutral-500">
                  {activeCell.sectorName}
                </div>
              </div>

              <span
                className={`px-2 py-0.5 text-[11px] font-mono font-semibold border ${
                  isActiveElevated
                    ? 'border-[#C83E2B] text-[#C83E2B] dark:text-red-400 bg-red-50/60 dark:bg-red-950/30'
                    : activeRtoPct > 0
                    ? 'border-amber-600/50 text-amber-700 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30'
                    : 'border-emerald-700/40 text-emerald-700 dark:text-emerald-400 bg-emerald-50/60 dark:bg-emerald-950/30'
                }`}
              >
                {isActiveElevated
                  ? 'HIGH RTO'
                  : activeRtoPct > 0
                  ? 'MEDIUM RTO'
                  : 'LOW RTO'}
              </span>
            </div>

            {/* 4-Box Pincode Stats Grid */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417]">
                <div className="text-[11px] text-neutral-500">RTO %</div>
                <div
                  className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                    isActiveElevated
                      ? 'text-[#C83E2B] dark:text-red-400'
                      : activeRtoPct > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {activeRtoPct.toFixed(1)}%
                </div>
                <div className="text-[11px] font-mono text-neutral-500">
                  {activePin.rtoOrders} of {activePin.orders} RTO
                </div>
              </div>

              <div className="p-3 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417]">
                <div className="text-[11px] text-neutral-500">Return %</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-white">
                  {(
                    (activePin.returnedOrders / Math.max(activePin.orders, 1)) *
                    100
                  ).toFixed(1)}
                  %
                </div>
                <div className="text-[11px] font-mono text-neutral-500">
                  {activePin.returnedOrders} orders returned
                </div>
              </div>

              <div className="p-3 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417]">
                <div className="text-[11px] text-neutral-500">COD Orders</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-white">
                  {(
                    (activePin.codOrders / Math.max(activePin.orders, 1)) * 100
                  ).toFixed(1)}
                  %
                </div>
                <div className="text-[11px] font-mono text-neutral-500">
                  {activePin.codOrders} COD / {activePin.orders} total
                </div>
              </div>

              <div className="p-3 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417]">
                <div className="text-[11px] text-neutral-500">Total Sales</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-white">
                  {formatCurrency(activePin.totalValue)}
                </div>
                <div className="text-[11px] text-neutral-500">
                  Total order value
                </div>
              </div>
            </div>

            {/* Recommendation for this Pincode */}
            <div className="p-3.5 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417] space-y-1 text-xs">
              <div className="font-semibold text-neutral-900 dark:text-white">
                Next Step for {postalLabel} {activePin.pincode}:
              </div>
              <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">
                {isActiveElevated
                  ? `This area is above your ${rtoAlertThreshold}% RTO limit. Confirm new COD orders on WhatsApp or take ${prepaidRailLabel} at checkout.`
                  : activeRtoPct > 0
                  ? `${activePin.rtoOrders} RTO order${activePin.rtoOrders > 1 ? 's' : ''} in this area. Offer a small checkout discount when customers choose ${prepaidRailLabel}.`
                  : '0% RTO in this area. Safe for normal COD and Prepaid shipping.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-center py-8 px-4 text-xs text-neutral-500 dark:text-neutral-400">
            No {postalLabel.toLowerCase()} data loaded yet. Upload a CSV or add orders to inspect delivery zone RTO rates.
          </div>
        )}

        {onSimulateRtoSurge && activePin && (
          <div className="pt-4 mt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
            <div className="text-[11px] text-neutral-500">
              Test how this pincode updates when new COD RTO orders arrive:
            </div>
            <button
              type="button"
              onClick={() => onSimulateRtoSurge(activePin.pincode)}
              className="w-full py-2 px-3 text-xs font-medium text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-950 transition-colors cursor-pointer"
            >
              Add 3 Test RTO Orders in {postalLabel} {activePin.pincode}
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
