// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OHLCBar } from '@tradecanvas/commons';
import { Chart } from '../Chart.js';
import { installChartStubs, sizedHost } from './chartTestEnv.js';

function makeFuturesBars(count = 160, basePrice = 42_000): OHLCBar[] {
  const start = 1_700_000_000_000;
  return Array.from({ length: count }, (_, i) => {
    const wave = Math.sin(i / 6) * 140 + Math.cos(i / 11) * 65 + (i % 5) * 4;
    const open = basePrice + wave - 5;
    const close = basePrice + wave + 4;
    const high = Math.max(open, close) + 18;
    const low = Math.min(open, close) - 16;
    return { time: start + i * 300_000, open, high, low, close, volume: 1000 + i * 10 };
  });
}

describe('WP-1C Adversarial Seams (3.13.1-sl.6)', () => {
  let chart: Chart | null = null;
  let host: HTMLDivElement;

  beforeEach(() => {
    installChartStubs();
    host = sizedHost(900, 520);
    document.body.appendChild(host);
  });

  afterEach(() => {
    chart?.destroy();
    chart = null;
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('preserves active Ctrl+Drag copy and deduplicates IDs when setDrawings({ preserveGesture: true }) fires mid-drag', () => {
    chart = new Chart(host, { renderer: 'canvas', theme: 'light', features: { keyboard: false } });
    const bars = makeFuturesBars(100);
    chart.setData(bars);

    const vp = chart.getViewport();
    const midPrice = (vp.priceRange.min + vp.priceRange.max) / 2;
    const origId = chart.addDrawing({
      type: 'horizontalLine',
      anchors: [{ time: bars[50].time, price: midPrice }],
      meta: { tag: 'orig', orderId: 'o1' },
    })!;
    const y0 = chart.priceToPixel(midPrice)!;
    const x0 = vp.chartRect.x + vp.chartRect.width * 0.5;
    const target = host.querySelector('canvas') ?? host;

    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 10, clientY: y0 - 35, ctrlKey: true, bubbles: true }));

    // Mid-gesture host sync with only original (and duplicate entry) must NOT drop or duplicate the live copy
    const origState = chart.getDrawings().find((d) => d.id === origId)!;
    chart.setDrawings([origState, origState], { preserveGesture: true });

    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 15, clientY: y0 - 70, ctrlKey: true, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 15, clientY: y0 - 70, ctrlKey: true, bubbles: true }));

    const all = chart.getDrawings();
    expect(all).toHaveLength(2);
    expect(new Set(all.map((d) => d.id)).size).toBe(2);
    const copy = all.find((d) => d.id !== origId)!;
    expect(copy.anchors[0].price).toBeGreaterThan(midPrice);
    expect(copy.meta).toEqual({ tag: 'orig', orderId: 'o1' });

    expect(chart.undo()).toBe(true);
    expect(chart.getDrawings().map((d) => d.id)).toEqual([origId]);
    expect(chart.redo()).toBe(true);
    expect(chart.getDrawings()).toHaveLength(2);
  });

  it('anchors Ctrl+Wheel zoom at left/center/right cursor probes even when resting at live edge', () => {
    const rafs: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafs.push(cb);
      return rafs.length;
    });
    const flush = () => {
      const pending = rafs.splice(0, rafs.length);
      for (const cb of pending) cb(16);
    };

    chart = new Chart(host, { renderer: 'canvas', theme: 'light' });
    const bars = makeFuturesBars(240);

    for (const frac of [0.2, 0.5, 0.8]) {
      chart.setData(bars);
      const vp0 = chart.getViewport();
      const probeX = Math.round(vp0.chartRect.x + vp0.chartRect.width * frac);
      const probeY = Math.round(vp0.chartRect.y + vp0.chartRect.height * 0.5);
      const barBefore = chart.pixelToBarIndex(probeX)!;
      const unitBefore = vp0.barWidth + vp0.barSpacing;

      host.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, ctrlKey: true, clientX: probeX, clientY: probeY, bubbles: true, cancelable: true }));
      flush();

      const vp1 = chart.getViewport();
      expect(vp1.barWidth + vp1.barSpacing).toBeGreaterThan(unitBefore);
      expect(Math.abs(chart.pixelToBarIndex(probeX)! - barBefore)).toBeLessThanOrEqual(1);
    }
  });

  it('keeps BollingerBands numerically exact at YM=42,000 prices and invalidates stale prev on updateIndicator(params, { from })', () => {
    const bars = makeFuturesBars(200, 42_000);
    const nextBar: OHLCBar = {
      time: bars[bars.length - 1].time + 300_000,
      open: bars[bars.length - 1].close,
      high: bars[bars.length - 1].close + 35,
      low: bars[bars.length - 1].close - 20,
      close: bars[bars.length - 1].close + 25,
      volume: 2500,
    };

    chart = new Chart(host, { renderer: 'canvas' });
    chart.setData(bars);
    const bbId = chart.addIndicator('bb', { period: 20, stdDev: 2 })!;
    const smaId = chart.addIndicator('sma', { period: 20, source: 'hlc3' })!;
    chart.appendBar(nextBar);

    const refHost = sizedHost(900, 520);
    const ref = new Chart(refHost, { renderer: 'canvas' });
    ref.setData([...bars, nextBar]);
    const refBb = ref.addIndicator('bb', { period: 20, stdDev: 2 })!;
    const refSma = ref.addIndicator('sma', { period: 10, source: 'ohlc4' })!;

    const incSeries = chart.getIndicatorOutput(bbId)!.series!;
    const fullSeries = ref.getIndicatorOutput(refBb)!.series!;
    for (let i = 0; i < fullSeries.length; i++) {
      if (fullSeries[i] === null) {
        expect(incSeries[i]).toBeNull();
      } else {
        for (const k of ['upper', 'middle', 'lower'] as const) {
          expect(Math.abs((incSeries[i]![k] as number) - (fullSeries[i]![k] as number))).toBeLessThanOrEqual(1e-12);
        }
      }
    }

    // Parameter update with explicit `from` must recompute full series
    chart.updateIndicator(smaId, { period: 10, source: 'ohlc4' }, { from: 180 });
    const smaSeries = chart.getIndicatorOutput(smaId)!.series!;
    const refSmaSeries = ref.getIndicatorOutput(refSma)!.series!;
    expect(smaSeries).toEqual(refSmaSeries);
    ref.destroy();
  });

  it('returns null from all coordinate projection APIs when N=0 and recovers cleanly on setData', () => {
    chart = new Chart(host, { renderer: 'canvas' });
    chart.setData([]);
    expect(chart.pixelToPrice(200)).toBeNull();
    expect(chart.priceToPixel(42_000)).toBeNull();
    expect(chart.pixelToBarIndex(200)).toBeNull();
    expect(chart.barIndexToPixel(0)).toBeNull();
    expect(chart.pixelToTime(200)).toBeNull();
    expect(chart.timeToPixel(1_700_000_000_000)).toBeNull();

    chart.setData(makeFuturesBars(50));
    expect(chart.pixelToBarIndex(200)).not.toBeNull();
    expect(chart.pixelToPrice(200)).not.toBeNull();
    expect(chart.priceToPixel(42_000)).not.toBeNull();
  });
});
