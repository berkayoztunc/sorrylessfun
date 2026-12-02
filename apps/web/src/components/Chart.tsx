import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "../api";
import { fmtNum, fmtPrice } from "../hooks";
import { cssVar, useTheme } from "../theme";

export type ChartMode = "price" | "mcap";
export type ChartUnit = "sol" | "usd";

/** Total supply in whole tokens: market cap = price × supply. */
const SUPPLY = 1e9;

function axisFormatter(mode: ChartMode, unit: ChartUnit): (p: number) => string {
  const pre = unit === "usd" ? "$" : "";
  if (mode === "price") return (p) => pre + fmtPrice(p);
  return (p) => pre + (Math.abs(p) >= 1000 ? fmtNum(p) : p.toFixed(2));
}

/** Candles (price or market cap, in SOL or USD at the current SOL price) with SOL/USD volume underneath;
follows the theme; shows seconds for second timeframes. Candles arrive as SOL per token. */
export function PriceChart({
  candles,
  seconds,
  mode = "price",
  unit = "sol",
  solUsd = null,
}: {
  candles: Candle[];
  seconds: boolean;
  mode?: ChartMode;
  unit?: ChartUnit;
  solUsd?: number | null;
}) {
  const { theme } = useTheme();
  // USD needs a SOL price; until there is one the chart stays in SOL
  const u: ChartUnit = unit === "usd" && solUsd ? "usd" : "sol";
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const price = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volume = useRef<ISeriesApi<"Histogram"> | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const up = cssVar("--up");
    const down = cssVar("--down");
    const fmt = axisFormatter(mode, u);
    const line = cssVar("--line");
    const c = createChart(el.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: cssVar("--muted"),
        fontSize: 11,
        fontFamily: "Geist Mono, ui-monospace, monospace",
        attributionLogo: false,
      },
      grid: { vertLines: { color: line }, horzLines: { color: line } },
      rightPriceScale: { borderColor: line, scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderColor: line, timeVisible: true, secondsVisible: seconds, rightOffset: 4, barSpacing: 9 },
      crosshair: { vertLine: { color: cssVar("--muted"), labelBackgroundColor: cssVar("--brand") }, horzLine: { color: cssVar("--muted"), labelBackgroundColor: cssVar("--brand") } },
      localization: { priceFormatter: fmt },
    });
    price.current = c.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderVisible: false,
      wickUpColor: up,
      wickDownColor: down,
      priceFormat: { type: "custom", formatter: fmt, minMove: mode === "mcap" ? 0.01 : 1e-12 },
    });
    volume.current = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    chart.current = c;
    return () => {
      c.remove();
      chart.current = null;
      price.current = null;
      volume.current = null;
    };
  }, [theme, seconds, mode, u]);

  useEffect(() => {
    if (!price.current || !volume.current) return;
    const up = cssVar("--up");
    const down = cssVar("--down");
    const usd = u === "usd" && solUsd ? solUsd : 1;
    const k = (mode === "mcap" ? SUPPLY : 1) * usd;
    price.current.setData(candles.map((c) => ({ time: c.t as UTCTimestamp, open: c.o * k, high: c.h * k, low: c.l * k, close: c.c * k })));
    volume.current.setData(
      candles.map((c) => ({ time: c.t as UTCTimestamp, value: c.v * usd, color: (c.c >= c.o ? up : down) + "55" })),
    );
    chart.current?.timeScale().fitContent();
  }, [candles, theme, seconds, mode, u, solUsd]);

  return (
    <div className="relative h-80 w-full sm:h-[420px]">
      <div ref={el} className="absolute inset-0" />
      {candles.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-sm text-muted">$ no trades yet</div>
      )}
    </div>
  );
}
