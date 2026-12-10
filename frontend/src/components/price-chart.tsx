"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createChart, LineSeries, type IChartApi, type UTCTimestamp } from "lightweight-charts";
import type { PricePoint } from "@/lib/markets";
import { useResolvedTheme } from "@/lib/theme";

const RANGES = [
  { key: "1D", seconds: 86_400 },
  { key: "1W", seconds: 7 * 86_400 },
  { key: "1M", seconds: 30 * 86_400 },
  { key: "All", seconds: Infinity },
] as const;
type RangeKey = (typeof RANGES)[number]["key"];

/** Chart colours come from the CSS theme tokens, because the chart draws on a canvas. */
function chartColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    yes: v("--color-yes"),
    no: v("--color-chart-no"),
    text: v("--color-muted"),
    grid: v("--color-chart-grid"),
    label: v("--color-ink"),
    font: getComputedStyle(document.body).fontFamily,
  };
}

export function PriceChart({ history }: { history: PricePoint[] }) {
  const container = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [range, setRange] = useState<RangeKey>("1M");
  const theme = useResolvedTheme();

  const data = useMemo(() => {
    const end = history.at(-1)?.time ?? 0;
    const span = RANGES.find((r) => r.key === range)!.seconds;
    const pts = history.filter((p) => end - p.time <= span);
    return {
      yes: pts.map((p) => ({ time: p.time as UTCTimestamp, value: Math.round(p.pct * 10) / 10 })),
      no: pts.map((p) => ({ time: p.time as UTCTimestamp, value: Math.round((100 - p.pct) * 10) / 10 })),
    };
  }, [history, range]);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const c = chartColors();
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: c.text, fontFamily: c.font, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderVisible: false, timeVisible: true },
      crosshair: { horzLine: { labelBackgroundColor: c.label }, vertLine: { labelBackgroundColor: c.label } },
      localization: { priceFormatter: (v: number) => `${v.toFixed(0)}%` },
      handleScroll: false,
      handleScale: false,
    });
    chartRef.current = chart;
    const yes = chart.addSeries(LineSeries, { color: c.yes, lineWidth: 3, title: "Yes" });
    const no = chart.addSeries(LineSeries, { color: c.no, lineWidth: 2, lineStyle: 2, title: "No" });
    yes.setData(data.yes);
    no.setData(data.no);
    chart.timeScale().fitContent();
    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, [data, theme]);

  return (
    <div>
      <div role="group" aria-label="Chart range" className="mb-3 flex justify-end gap-1 text-[13px]">
        {RANGES.map((r) => (
          <button
            key={r.key}
            type="button"
            aria-pressed={range === r.key}
            onClick={() => setRange(r.key)}
            className={`rounded-md px-2.5 py-1.5 ${range === r.key ? "bg-ink font-semibold text-on-ink" : "text-muted hover:bg-canvas"}`}
          >
            {r.key}
          </button>
        ))}
      </div>
      {data.yes.length < 2 ? (
        <div className="grid h-60 w-full place-items-center rounded-xl bg-canvas text-sm text-muted">
          {history.length === 0 ? "No trades yet — the chart starts with the first trade." : "No trades in this range."}
        </div>
      ) : (
        <div
          ref={container}
          className="h-60 w-full"
          role="img"
          aria-label={`Yes probability chart, ${range} range. Latest ${data.yes.at(-1)?.value.toFixed(0) ?? "—"}%.`}
        />
      )}
    </div>
  );
}
