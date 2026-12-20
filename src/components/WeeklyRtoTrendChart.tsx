import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { NormalizedOrder, isCodPayment, isRtoStatus } from '../utils/riskEngine';

export interface WeeklyRtoPoint {
  weekIndex: number;
  weekStart: Date;
  weekEnd: Date;
  weekLabel: string;
  totalOrders: number;
  rtoOrders: number;
  codOrders: number;
  codRtoOrders: number;
  rtoRatePct: number;
}

interface Props {
  orders: NormalizedOrder[];
  rtoAlertThreshold: number;
  theme: 'light' | 'dark';
}

export const WeeklyRtoTrendChart: React.FC<Props> = ({
  orders,
  rtoAlertThreshold,
  theme,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [width, setWidth] = useState<number>(800);
  const [hoveredPoint, setHoveredPoint] = useState<WeeklyRtoPoint | null>(null);
  const [viewMode, setViewMode] = useState<'all' | 'cod_only'>('all');
  const [rangeWindow, setRangeWindow] = useState<'full' | '12w'>('full');

  const { weeklyData, dateRangeSummary } = useMemo(() => {
    const validDatedOrders = orders
      .filter((o) => !o.outOfRangeDate)
      .map((o) => {
        const dt = new Date(o.orderDate);
        return { order: o, dt };
      })
      .filter((item) => !isNaN(item.dt.getTime()));

    const pool =
      validDatedOrders.length > 0
        ? validDatedOrders
        : orders
            .map((o) => ({ order: o, dt: new Date(o.orderDate) }))
            .filter((item) => !isNaN(item.dt.getTime()));

    if (pool.length === 0) {
      return { weeklyData: [] as WeeklyRtoPoint[], dateRangeSummary: 'No valid dates' };
    }

    const timestamps = pool.map((p) =>
      Date.UTC(p.dt.getUTCFullYear(), p.dt.getUTCMonth(), p.dt.getUTCDate())
    );
    let minUtc = timestamps[0];
    let maxUtc = timestamps[0];
    for (let i = 1; i < timestamps.length; i++) {
      const t = timestamps[i];
      if (t < minUtc) minUtc = t;
      if (t > maxUtc) maxUtc = t;
    }

    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    const MS_PER_WEEK = 7 * MS_PER_DAY;
    const formatShort = d3.utcFormat('%d %b %Y');
    const formatTick = d3.utcFormat('%d %b');

    const totalSpanWeeks = Math.max(
      1,
      Math.ceil((maxUtc - minUtc + MS_PER_DAY) / MS_PER_WEEK)
    );
    const bucketCount =
      rangeWindow === '12w' ? Math.min(12, totalSpanWeeks) : totalSpanWeeks;

    const startAnchorUtc =
      rangeWindow === '12w'
        ? Math.max(minUtc, maxUtc - (bucketCount * 7 - 1) * MS_PER_DAY)
        : minUtc;

    const points: WeeklyRtoPoint[] = [];

    for (let i = 0; i < bucketCount; i++) {
      const wStartMs = startAnchorUtc + i * MS_PER_WEEK;
      const wEndMs = Math.min(maxUtc, wStartMs + 6 * MS_PER_DAY);
      const weekStart = new Date(wStartMs);
      const weekEnd = new Date(wEndMs);

      const matchingOrders = pool
        .filter((item) => {
          const t = Date.UTC(
            item.dt.getUTCFullYear(),
            item.dt.getUTCMonth(),
            item.dt.getUTCDate()
          );
          return t >= wStartMs && t <= wEndMs;
        })
        .map((item) => item.order);

      const totalOrders = matchingOrders.length;
      const rtoOrders = matchingOrders.filter((o) => isRtoStatus(o.orderStatus)).length;
      const codOrdersList = matchingOrders.filter((o) => isCodPayment(o.paymentMode));
      const codOrders = codOrdersList.length;
      const codRtoOrders = codOrdersList.filter((o) => isRtoStatus(o.orderStatus)).length;

      const denominator = viewMode === 'cod_only' ? codOrders : totalOrders;
      const activeRtoCount = viewMode === 'cod_only' ? codRtoOrders : rtoOrders;
      const rtoRatePct =
        denominator > 0
          ? Number(((activeRtoCount / denominator) * 100).toFixed(1))
          : 0;

      points.push({
        weekIndex: i + 1,
        weekStart,
        weekEnd,
        weekLabel: `${formatTick(weekStart)} to ${formatTick(weekEnd)}`,
        totalOrders,
        rtoOrders,
        codOrders,
        codRtoOrders,
        rtoRatePct,
      });
    }

    const nonEmptyPoints = points.filter((p) => p.totalOrders > 0);
    const finalPoints = nonEmptyPoints.length > 0 ? nonEmptyPoints : points;
    const summaryStr = `${formatShort(new Date(startAnchorUtc))} to ${formatShort(new Date(maxUtc))} (${finalPoints.length} week${finalPoints.length === 1 ? '' : 's'})`;

    return {
      weeklyData: finalPoints,
      dateRangeSummary: summaryStr,
    };
  }, [orders, viewMode, rangeWindow]);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWidth(entry.contentRect.width);
        }
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!svgRef.current || weeklyData.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const height = 300;
    const margin = { top: 16, right: 16, bottom: 28, left: 40 };
    const innerWidth = Math.max(width - margin.left - margin.right, 240);
    const innerHeight = height - margin.top - margin.bottom;

    const isDark = theme === 'dark';
    const gridColor = isDark ? '#27272A' : '#E4E4E7';
    const axisTextColor = isDark ? '#737373' : '#71717A';
    const lineColor = isDark ? '#E5E5E5' : '#171717';
    const thresholdColor = isDark ? '#D97706' : '#B45309';
    const breachColor = isDark ? '#F97066' : '#B42318';

    const g = svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const xExtent = d3.extent(weeklyData, (d) => d.weekEnd) as [Date, Date];
    const domainStart =
      xExtent[0] && xExtent[1] && xExtent[0].getTime() === xExtent[1].getTime()
        ? new Date(xExtent[0].getTime() - 7 * 86400000)
        : xExtent[0];
    const xScale = d3
      .scaleUtc()
      .domain([domainStart, xExtent[1]])
      .range([0, innerWidth]);

    const maxDataVal = d3.max(weeklyData, (d) => d.rtoRatePct) ?? 25;
    const yMax = Math.max(maxDataVal * 1.25, rtoAlertThreshold * 1.15, 24);
    const yScale = d3.scaleLinear().domain([0, yMax]).nice().range([innerHeight, 0]);

    const yTicks = yScale.ticks(4);
    g.selectAll('.grid-line')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', gridColor)
      .attr('stroke-width', 1);

    const areaGenerator = d3
      .area<WeeklyRtoPoint>()
      .x((d) => xScale(d.weekEnd))
      .y0(innerHeight)
      .y1((d) => yScale(d.rtoRatePct))
      .curve(d3.curveLinear);

    g.append('path')
      .datum(weeklyData)
      .attr('fill', isDark ? 'rgba(255,255,255,0.03)' : 'rgba(23,23,23,0.035)')
      .attr('d', areaGenerator);

    if (rtoAlertThreshold <= yScale.domain()[1]) {
      const threshY = yScale(rtoAlertThreshold);
      g.append('line')
        .attr('x1', 0)
        .attr('x2', innerWidth)
        .attr('y1', threshY)
        .attr('y2', threshY)
        .attr('stroke', thresholdColor)
        .attr('stroke-width', 1)
        .attr('stroke-opacity', 0.65);

      g.append('text')
        .attr('x', innerWidth)
        .attr('y', Math.max(10, threshY - 5))
        .attr('text-anchor', 'end')
        .attr('fill', thresholdColor)
        .attr('font-size', '10px')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text(`Alert limit ${rtoAlertThreshold}%`);
    }

    const lineGenerator = d3
      .line<WeeklyRtoPoint>()
      .x((d) => xScale(d.weekEnd))
      .y((d) => yScale(d.rtoRatePct))
      .curve(d3.curveLinear);

    g.append('path')
      .datum(weeklyData)
      .attr('fill', 'none')
      .attr('stroke', lineColor)
      .attr('stroke-width', 1.75)
      .attr('d', lineGenerator);

    const xAxis = d3
      .axisBottom<Date>(xScale)
      .ticks(Math.min(weeklyData.length, width < 520 ? 5 : 8))
      .tickFormat(d3.utcFormat('%d %b'))
      .tickSize(4)
      .tickSizeOuter(0);

    const xAxisGroup = g
      .append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(xAxis);

    xAxisGroup.select('.domain').attr('stroke', gridColor);
    xAxisGroup.selectAll('.tick line').attr('stroke', gridColor);
    xAxisGroup
      .selectAll('text')
      .attr('fill', axisTextColor)
      .attr('font-size', '10.5px')
      .attr('font-family', 'JetBrains Mono, monospace');

    const yAxis = d3
      .axisLeft<number>(yScale)
      .ticks(4)
      .tickFormat((d) => `${d}%`)
      .tickSize(0)
      .tickPadding(8);

    const yAxisGroup = g.append('g').call(yAxis);
    yAxisGroup.select('.domain').remove();
    yAxisGroup
      .selectAll('text')
      .attr('fill', axisTextColor)
      .attr('font-size', '10.5px')
      .attr('font-family', 'JetBrains Mono, monospace');

    const pointGroups = g
      .selectAll('.week-point')
      .data(weeklyData)
      .enter()
      .append('g')
      .attr('transform', (d) => `translate(${xScale(d.weekEnd)},${yScale(d.rtoRatePct)})`);

    pointGroups
      .append('circle')
      .attr('r', 3.5)
      .attr('fill', (d) =>
        d.rtoRatePct >= rtoAlertThreshold ? breachColor : lineColor
      )
      .attr('stroke', isDark ? '#111113' : '#FFFFFF')
      .attr('stroke-width', 1.5);

    pointGroups
      .append('circle')
      .attr('r', 16)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mouseenter', (_, d) => setHoveredPoint(d))
      .on('click', (_, d) => setHoveredPoint(d));
  }, [weeklyData, width, rtoAlertThreshold, theme]);

  const activePoint = hoveredPoint || weeklyData[weeklyData.length - 1];
  const avgWindowRto = useMemo(() => {
    const totalOrd = weeklyData.reduce(
      (acc, w) => acc + (viewMode === 'cod_only' ? w.codOrders : w.totalOrders),
      0
    );
    const totalRto = weeklyData.reduce(
      (acc, w) => acc + (viewMode === 'cod_only' ? w.codRtoOrders : w.rtoOrders),
      0
    );
    return ((totalRto / Math.max(totalOrd, 1)) * 100).toFixed(1);
  }, [weeklyData, viewMode]);

  return (
    <section className="bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              Weekly RTO % ({rangeWindow === 'full' ? 'All dates' : 'Last 12 weeks'})
            </h2>
            <span className="text-xs font-mono text-neutral-500">
              {dateRangeSummary}
            </span>
          </div>
          {activePoint && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
              <span>{activePoint.weekLabel}:</span>
              <span className="text-neutral-900 dark:text-neutral-100 font-medium">
                {activePoint.rtoRatePct.toFixed(1)}% RTO
              </span>
              <span>
                ({viewMode === 'cod_only' ? activePoint.codRtoOrders : activePoint.rtoOrders} of{' '}
                {viewMode === 'cod_only' ? activePoint.codOrders : activePoint.totalOrders} orders)
              </span>
              <span>Average: {avgWindowRto}%</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-0.5">
            <button
              type="button"
              onClick={() => setRangeWindow('full')}
              className={`px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                rangeWindow === 'full'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              All dates
            </button>
            <button
              type="button"
              onClick={() => setRangeWindow('12w')}
              className={`px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                rangeWindow === '12w'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Last 12 weeks
            </button>
          </div>

          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('all')}
              className={`px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'all'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              All orders
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cod_only')}
              className={`px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'cod_only'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              COD only
            </button>
          </div>
        </div>
      </div>

      <div
        ref={containerRef}
        onMouseLeave={() => setHoveredPoint(null)}
        className="px-4 py-3 w-full overflow-hidden"
      >
        {weeklyData.length === 0 ? (
          <div className="h-[300px] flex items-center justify-center text-xs text-neutral-500">
            Upload a CSV or add orders to view the weekly RTO trend.
          </div>
        ) : (
          <svg
            ref={svgRef}
            className="w-full h-[300px] select-none overflow-visible"
            role="img"
            aria-label="Weekly RTO rate trend over the dataset date range"
          />
        )}
      </div>
    </section>
  );
};
