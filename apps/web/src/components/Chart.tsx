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
import { fmtPrice } from "../hooks";
import { cssVar, useTheme } from "../theme";

/** Candles (price in SOL per token) with volume underneath; follows the theme; shows seconds for second timeframes. */
export function PriceChart({ candles, seconds }: { candles: Candle[]; seconds: boolean }) {
  const { theme } = useTheme();
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const price = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volume = useRef<ISeriesApi<"Histogram"> | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const up = cssVar("--accent");
    const down = cssVar("--danger");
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
      localization: { priceFormatter: (p: number) => fmtPrice(p) },
    });
    price.current = c.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderVisible: false,
      wickUpColor: up,
      wickDownColor: down,
      priceFormat: { type: "custom", formatter: (p: number) => fmtPrice(p), minMove: 1e-12 },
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
  }, [theme, seconds]);

  useEffect(() => {
    if (!price.current || !volume.current) return;
    const up = cssVar("--accent");
    const down = cssVar("--danger");
    price.current.setData(candles.map((k) => ({ time: k.t as UTCTimestamp, open: k.o, high: k.h, low: k.l, close: k.c })));
    volume.current.setData(
      candles.map((k) => ({ time: k.t as UTCTimestamp, value: k.v, color: (k.c >= k.o ? up : down) + "55" })),
    );
    chart.current?.timeScale().fitContent();
  }, [candles, theme, seconds]);

  return (
    <div className="relative h-80 w-full sm:h-[420px]">
      <div ref={el} className="absolute inset-0" />
      {candles.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-sm text-muted">$ no trades yet</div>
      )}
    </div>
  );
}
