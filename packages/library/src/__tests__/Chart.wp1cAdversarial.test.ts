// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OHLCBar } from '@tradecanvas/commons';
import { IndicatorEngine, Viewport, BollingerBandsIndicator, EMAIndicator, SMAIndicator } from '@tradecanvas/core';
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

describe('WP-1C Adversarial Seams (3.13.1-sl.11)', () => {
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

  it('emits indicatorUpdate from=0 on updateIndicator(nonEmptyParams, { from }) and clears stale IndicatorEngine output when data is omitted', async () => {
    const bars = makeFuturesBars(180, 42_000);
    chart = new Chart(host, { renderer: 'canvas' });
    chart.setData(bars);
    const smaId = chart.addIndicator('sma', { period: 20 })!;
    await Promise.resolve();

    const seenFrom: number[] = [];
    chart.on('indicatorUpdate', (ev) => seenFrom.push(ev.payload.from));
    chart.updateIndicator(smaId, { period: 10 }, { from: 150 });
    await Promise.resolve();

    expect(seenFrom).toEqual([0]);
    expect(chart.getIndicatorOutput(smaId)!.series![9]).not.toBeNull();

    // Direct IndicatorEngine: updateIndicator without data clears output on both instance & chained dependent
    const engine = new IndicatorEngine();
    engine.register(new EMAIndicator());
    engine.register(new SMAIndicator());
    const emaId = engine.addIndicator('ema', { period: 20 }, bars)!;
    const chainedId = engine.addIndicator('sma', { period: 5, source: `ind:${emaId}:value` }, bars)!;
    engine.updateIndicator(emaId, { period: 10 }); // no data arg
    engine.recalculateFrom(bars, 150);

    const refEngine = new IndicatorEngine();
    refEngine.register(new EMAIndicator());
    refEngine.register(new SMAIndicator());
    const refEma = refEngine.addIndicator('ema', { period: 10 }, bars)!;
    const refChained = refEngine.addIndicator('sma', { period: 5, source: `ind:${refEma}:value` }, bars)!;

    expect(engine.getOutput(emaId)!.series).toEqual(refEngine.getOutput(refEma)!.series);
    expect(engine.getOutput(chainedId)!.series).toEqual(refEngine.getOutput(refChained)!.series);
  });

  it('keeps plain wheel live-edge pinning intact, resets ZoomHandler anchorCursor next frame, and ignores non-finite Viewport.zoom inputs', () => {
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
    chart.setData(bars);
    const vp0 = chart.getViewport();
    const rightEnd0 = vp0.visibleRange.to;
    const leftX = Math.round(vp0.chartRect.x + vp0.chartRect.width * 0.2);
    const midY = Math.round(vp0.chartRect.y + vp0.chartRect.height * 0.5);

    // Plain wheel at left probe while at live edge keeps newest bar pinned at right edge
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, ctrlKey: false, clientX: leftX, clientY: midY, bubbles: true, cancelable: true }));
    flush();
    expect(chart.getViewport().visibleRange.to).toBe(rightEnd0);

    // Ctrl+Wheel frame followed by plain wheel next frame must reset anchorCursor
    chart.setData(bars);
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: leftX, clientY: midY, bubbles: true, cancelable: true }));
    flush();
    chart.setData(bars);
    const rightEndReset = chart.getViewport().visibleRange.to;
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, ctrlKey: false, clientX: leftX, clientY: midY, bubbles: true, cancelable: true }));
    flush();
    expect(chart.getViewport().visibleRange.to).toBe(rightEndReset);

    // Non-finite Viewport.zoom inputs must not poison viewport state with NaN
    const vp = new Viewport();
    vp.setChartRect({ x: 0, y: 0, width: 800, height: 400 });
    vp.updateData(bars, true);
    const before = vp.getState();
    vp.zoom(Number.NaN, 400, { anchorCursor: true });
    vp.zoom(0.2, Number.POSITIVE_INFINITY, { anchorCursor: true });
    expect(vp.getState().offset).toBe(before.offset);
    expect(vp.getState().barWidth).toBe(before.barWidth);
  });

  it('deduplicates stale copy IDs during mid-Ctrl+Drag setDrawings and cleanly rolls back on Escape', () => {
    chart = new Chart(host, { renderer: 'canvas', theme: 'light', features: { keyboard: false } });
    const bars = makeFuturesBars(100);
    chart.setData(bars);

    const vp = chart.getViewport();
    const midPrice = (vp.priceRange.min + vp.priceRange.max) / 2;
    const origId = chart.addDrawing({
      type: 'horizontalLine',
      anchors: [{ time: bars[50].time, price: midPrice }],
      meta: { tag: 'orig' },
    })!;
    const y0 = chart.priceToPixel(midPrice)!;
    const x0 = vp.chartRect.x + vp.chartRect.width * 0.5;
    const target = host.querySelector('canvas') ?? host;

    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 10, clientY: y0 - 30, ctrlKey: true, bubbles: true }));

    const live = chart.getDrawings();
    expect(live).toHaveLength(2);
    const liveCopy = live.find((d) => d.id !== origId)!;
    // Passing a stale version of the live copy ID must keep live copy without duplicating IDs
    chart.setDrawings([live.find((d) => d.id === origId)!, { ...liveCopy, anchors: [{ time: bars[10].time, price: midPrice - 50 }] }], { preserveGesture: true });
    expect(chart.getDrawings()).toHaveLength(2);
    expect(new Set(chart.getDrawings().map((d) => d.id)).size).toBe(2);

    // Escape mid-drag must cancel gesture and remove uncommitted copy cleanly
    chart.handleDrawingKey('Escape');
    expect(chart.getDrawings().map((d) => d.id)).toEqual([origId]);
  });

  it('handles BollingerBands edge cases (period=1, NaN input in window, from=0 and from>=length)', () => {
    const bb = new BollingerBandsIndicator();
    const bars = makeFuturesBars(30, 42_000);
    const cfg1 = { id: 'bb', instanceId: 'bb1', pane: 'main' as const, params: { period: 1, stdDev: 2.5 }, styles: {}, visible: true };
    const out1 = bb.calculate(bars, cfg1);
    for (let i = 0; i < bars.length; i++) {
      expect(out1.series![i]).toEqual({ upper: bars[i].close, middle: bars[i].close, lower: bars[i].close });
    }

    const withNan = bars.map((b, i) => (i === 10 ? { ...b, close: Number.NaN } : b));
    const cfg5 = { id: 'bb', instanceId: 'bb5', pane: 'main' as const, params: { period: 5, stdDev: 2.5 }, styles: {}, visible: true };
    const fullNan = bb.calculate(withNan, cfg5);
    expect(fullNan.series![10]).toBeNull();
    expect(fullNan.series![14]).toBeNull();
    expect(fullNan.series![15]).not.toBeNull();

    // canResume() contract: from=0 and from>length signal fallback (null); valid in-bounds from resumes cleanly
    expect(bb.update!(withNan, cfg5, fullNan, 0)).toBeNull();
    expect(bb.update!(withNan, cfg5, fullNan, withNan.length + 5)).toBeNull();
    const updMid = bb.update!(withNan, cfg5, fullNan, 10);
    expect(updMid).not.toBeNull();
    expect(updMid!.series).toEqual(fullNan.series);
  });

  it('reconciles live Ctrl+Drag copies against incoming setDrawings allowed set, exposes getUncommittedCopyIds, and cleanly cancels gestures via cancelActiveDrawingGesture & setDataTimeframe', () => {
    chart = new Chart(host, { renderer: 'canvas', theme: 'light', features: { keyboard: false } });
    const bars = makeFuturesBars(100);
    chart.setData(bars);

    const vp = chart.getViewport();
    const midPrice = (vp.priceRange.min + vp.priceRange.max) / 2;
    const origId = 'sl_fork_orig';
    const sibId = 'sl_fork_sib';
    const origState = {
      id: origId,
      type: 'horizontalLine' as const,
      anchors: [{ time: bars[50].time, price: midPrice }],
      style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
      visible: true,
      locked: false,
      intervals: { minutes: true, hours: false },
      meta: { tag: 'orig' },
    };
    const sibState = {
      id: sibId,
      type: 'horizontalLine' as const,
      anchors: [{ time: bars[40].time, price: midPrice - 20 }],
      style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
      visible: true,
      locked: false,
      meta: { tag: 'sib' },
    };
    // Seed via setDrawings so undo stack starts empty and any phantom undo entry is caught immediately
    chart.setDrawings([origState, sibState]);
    chart.setDataTimeframe('5m');
    expect(chart.undo()).toBe(false);

    const y0 = chart.priceToPixel(midPrice)!;
    const x0 = vp.chartRect.x + vp.chartRect.width * 0.5;
    const target = host.querySelector('canvas') ?? host;

    // 1. Start Ctrl+Drag copy -> getUncommittedCopyIds reports live copy; excluding source in setDrawings drops copy
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getUncommittedCopyIds()).toHaveLength(1);
    expect(chart.getDrawings()).toHaveLength(3);

    chart.setDrawings([sibState], { preserveGesture: true });
    expect(chart.getUncommittedCopyIds()).toEqual([]);
    expect(chart.getDrawings().map((d) => d.id)).toEqual([sibId]);
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getDrawings().map((d) => d.id)).toEqual([sibId]);
    expect(chart.undo()).toBe(false);

    // 2. Restore orig, start Ctrl+Drag copy, cancelActiveDrawingGesture drops copy & prevents phantom undo on mouseup
    chart.setDrawings([origState, sibState]);
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 12, clientY: y0 - 32, ctrlKey: true, bubbles: true }));
    expect(chart.getUncommittedCopyIds()).toHaveLength(1);
    expect(chart.cancelActiveDrawingGesture()).toBe(true);
    expect(chart.getUncommittedCopyIds()).toEqual([]);
    expect(chart.getDrawings().map((d) => d.id).sort()).toEqual([origId, sibId].sort());
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 12, clientY: y0 - 32, ctrlKey: true, bubbles: true }));
    expect(chart.undo()).toBe(false);

    // 3. setDataTimeframe('1h') hides minutes-only source mid-Ctrl+Drag -> drops copy cleanly
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 12, clientY: y0 - 32, ctrlKey: true, bubbles: true }));
    expect(chart.getUncommittedCopyIds()).toHaveLength(1);
    chart.setDataTimeframe('1h');
    expect(chart.getUncommittedCopyIds()).toEqual([]);
    expect(chart.getDrawings().map((d) => d.id).sort()).toEqual([origId, sibId].sort());
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 12, clientY: y0 - 32, ctrlKey: true, bubbles: true }));
    expect(chart.undo()).toBe(false);

    // 4. Plain move-drag interrupted by cancelActiveDrawingGesture() reverts anchors without pushing phantom undo
    chart.setDataTimeframe('5m');
    chart.setDrawings([origState, sibState]);
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: false, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 12, clientY: y0 - 40, ctrlKey: false, bubbles: true }));
    expect(chart.cancelActiveDrawingGesture()).toBe(true);
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 12, clientY: y0 - 40, ctrlKey: false, bubbles: true }));
    expect(chart.getDrawings().find((d) => d.id === origId)!.anchors[0].price).toBeCloseTo(midPrice, 6);
    expect(chart.undo()).toBe(false);

    // 5. Plain move-drag & handle-resize interrupted by chart.setDataTimeframe('1h') hiding dragged drawing rolls back cleanly with zero phantom undo
    const trendId = 'sl_fork_min_trend';
    const trendState = {
      id: trendId,
      type: 'trendLine' as const,
      anchors: [
        { time: bars[40].time, price: midPrice - 15 },
        { time: bars[70].time, price: midPrice - 15 },
      ],
      style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
      visible: true,
      locked: false,
      intervals: { minutes: true, hours: false },
    };
    chart.setDataTimeframe('5m');
    chart.setDrawings([origState, sibState, trendState]);
    // 5a. Move-drag interrupted by setDataTimeframe('1h')
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: false, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 14, clientY: y0 - 45, ctrlKey: false, bubbles: true }));
    chart.setDataTimeframe('1h');
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 14, clientY: y0 - 45, ctrlKey: false, bubbles: true }));
    expect(chart.getDrawings().find((d) => d.id === origId)!.anchors[0].price).toBeCloseTo(midPrice, 6);
    expect(chart.undo()).toBe(false);
    // 5b. Handle-resize interrupted by setDataTimeframe('1h')
    chart.setDataTimeframe('5m');
    const trendY = chart.priceToPixel(midPrice - 15)!;
    const handleX = chart.timeToPixel(bars[40].time)!;
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: handleX, clientY: trendY, ctrlKey: false, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: handleX, clientY: trendY, ctrlKey: false, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: handleX, clientY: trendY, ctrlKey: false, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: handleX, clientY: trendY - 40, ctrlKey: false, bubbles: true }));
    chart.setDataTimeframe('1h');
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: handleX, clientY: trendY - 40, ctrlKey: false, bubbles: true }));
    expect(chart.getDrawings().find((d) => d.id === trendId)!.anchors[0].price).toBeCloseTo(midPrice - 15, 6);
    expect(chart.undo()).toBe(false);
  });

  it('drops live Ctrl+Drag copy and reverts move-drag when direct setDrawingVisible, removeDrawing, or setDrawingGroupVisible hides/removes the source', () => {
    chart = new Chart(host, { renderer: 'canvas', theme: 'light', features: { keyboard: false } });
    const bars = makeFuturesBars(100);
    chart.setData(bars);

    const vp = chart.getViewport();
    const midPrice = (vp.priceRange.min + vp.priceRange.max) / 2;
    const origId = 'sl_fork_direct_orig';
    const sibId = 'sl_fork_direct_sib';
    const origState = {
      id: origId,
      type: 'horizontalLine' as const,
      anchors: [{ time: bars[50].time, price: midPrice }],
      style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
      visible: true,
      locked: false,
      group: { id: 'grp-1', name: 'Levels' },
    };
    const sibState = {
      id: sibId,
      type: 'horizontalLine' as const,
      anchors: [{ time: bars[40].time, price: midPrice - 20 }],
      style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
      visible: true,
      locked: false,
    };
    const y0 = chart.priceToPixel(midPrice)!;
    const x0 = vp.chartRect.x + vp.chartRect.width * 0.5;
    const target = host.querySelector('canvas') ?? host;

    // 1. Direct setDrawingVisible(origId, false) mid-Ctrl+Drag drops live copy; only visibility undo exists
    chart.setDrawings([origState, sibState]);
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getUncommittedCopyIds()).toHaveLength(1);
    chart.setDrawingVisible(origId, false);
    expect(chart.getUncommittedCopyIds()).toEqual([]);
    expect(chart.getDrawings().map((d) => d.id).sort()).toEqual([origId, sibId].sort());
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getDrawings().map((d) => d.id).sort()).toEqual([origId, sibId].sort());
    expect(chart.undo()).toBe(true); // restores origId visible=true
    expect(chart.undo()).toBe(false); // zero phantom copy undo

    // 2. Direct setDrawingGroupVisible('grp-1', false) mid-Ctrl+Drag drops live copy
    chart.setDrawings([origState, sibState]);
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getUncommittedCopyIds()).toHaveLength(1);
    expect(chart.setDrawingGroupVisible('grp-1', false)).toBe(true);
    expect(chart.getUncommittedCopyIds()).toEqual([]);
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getDrawings().map((d) => d.id).sort()).toEqual([origId, sibId].sort());
    expect(chart.undo()).toBe(true);
    expect(chart.undo()).toBe(false);

    // 3. Direct removeDrawing(origId) mid-Ctrl+Drag drops live copy; only remove undo exists
    chart.setDrawings([origState, sibState]);
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: true, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getUncommittedCopyIds()).toHaveLength(1);
    chart.removeDrawing(origId);
    expect(chart.getUncommittedCopyIds()).toEqual([]);
    expect(chart.getDrawings().map((d) => d.id)).toEqual([sibId]);
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 15, clientY: y0 - 35, ctrlKey: true, bubbles: true }));
    expect(chart.getDrawings().map((d) => d.id)).toEqual([sibId]);
    expect(chart.undo()).toBe(true); // restores removed origId
    expect(chart.undo()).toBe(false); // zero phantom copy undo

    // 4. Plain move-drag interrupted by setDrawingVisible(origId, false) keeps visible=false & reverts pre-drag anchor in Undo
    chart.setDrawings([origState, sibState]);
    target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x0, clientY: y0, ctrlKey: false, bubbles: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x0 + 15, clientY: y0 - 40, ctrlKey: false, bubbles: true }));
    chart.setDrawingVisible(origId, false);
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x0 + 15, clientY: y0 - 40, ctrlKey: false, bubbles: true }));
    const afterHide = chart.getDrawings().find((d) => d.id === origId)!;
    expect(afterHide.visible).toBe(false);
    expect(afterHide.anchors[0].price).toBeCloseTo(midPrice, 6);
    expect(chart.undo()).toBe(true); // restores visible=true at original pre-drag anchor
    const afterUndo = chart.getDrawings().find((d) => d.id === origId)!;
    expect(afterUndo.visible).toBe(true);
    expect(afterUndo.anchors[0].price).toBeCloseTo(midPrice, 6);
    expect(chart.undo()).toBe(false); // zero phantom drawingModify undo
  });

  it('preserves visibility and pre-drag anchors across direct group-hide, handle-resize hide, and partial multi-select hide/remove', () => {
    chart = new Chart(host, { renderer: 'canvas', theme: 'light', features: { keyboard: false } });
    const bars = makeFuturesBars(100);
    chart.setData(bars);

    const vp = chart.getViewport();
    const midPrice = (vp.priceRange.min + vp.priceRange.max) / 2;
    const priceA = midPrice + 10;
    const priceB = midPrice - 15;
    const target = host.querySelector('canvas') ?? host;

    const assertMoveOrResizeRollbackOnHide = (
      mode: 'groupMove' | 'singleResize' | 'groupResize',
    ) => {
      const lineId = `sl_${mode}_tl`;
      const x1 = chart.timeToPixel(bars[35].time)!;
      const x2 = chart.timeToPixel(bars[65].time)!;
      const y1 = chart.priceToPixel(priceA)!;
      const y2 = chart.priceToPixel(priceA)!;
      const initial = {
        id: lineId,
        type: 'trendLine' as const,
        anchors: [
          { time: bars[35].time, price: priceA },
          { time: bars[65].time, price: priceA },
        ],
        style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
        visible: true,
        locked: false,
        group: { id: 'grp-mv', name: 'MoveGroup' },
      };
      chart.setDrawings([initial]);
      // Step 1: click line to select it so anchor handles become active for resize modes
      const grabX = mode === 'groupMove' ? (x1 + x2) / 2 : x2;
      const grabY = y1;
      target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: (x1 + x2) / 2, clientY: y1, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: (x1 + x2) / 2, clientY: y1, bubbles: true }));
      // Step 2: drag body (groupMove) or second handle (resize)
      target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: grabX, clientY: grabY, bubbles: true }));
      target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: grabX + 18, clientY: grabY - 45, bubbles: true }));
      expect(chart.hasActivePointerGesture()).toBe(true);

      if (mode === 'singleResize') {
        chart.setDrawingVisible(lineId, false);
      } else {
        expect(chart.setDrawingGroupVisible('grp-mv', false)).toBe(true);
      }
      expect(chart.hasActivePointerGesture()).toBe(false);
      document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: grabX + 18, clientY: grabY - 45, bubbles: true }));

      const hidden = chart.getDrawings().find((d) => d.id === lineId)!;
      expect(hidden.visible).toBe(false);
      expect(hidden.anchors[0].price).toBeCloseTo(priceA, 6);
      expect(hidden.anchors[1].price).toBeCloseTo(priceA, 6);

      expect(chart.undo()).toBe(true);
      const restored = chart.getDrawings().find((d) => d.id === lineId)!;
      expect(restored.visible).toBe(true);
      expect(restored.anchors[0].price).toBeCloseTo(priceA, 6);
      expect(restored.anchors[1].price).toBeCloseTo(priceA, 6);
      expect(chart.undo()).toBe(false);
    };

    assertMoveOrResizeRollbackOnHide('groupMove');
    assertMoveOrResizeRollbackOnHide('singleResize');
    assertMoveOrResizeRollbackOnHide('groupResize');

    // Multi-select [d1, d2] move-drag interrupted by partial hide or remove of d1 rolls back BOTH anchors
    const makePair = () => [
      {
        id: 'sl_multi_1',
        type: 'horizontalLine' as const,
        anchors: [{ time: bars[30].time, price: priceA }],
        style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
        visible: true,
        locked: false,
      },
      {
        id: 'sl_multi_2',
        type: 'horizontalLine' as const,
        anchors: [{ time: bars[30].time, price: priceB }],
        style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' as const },
        visible: true,
        locked: false,
      },
    ];
    const startMultiMove = () => {
      const yA = chart.priceToPixel(priceA)!;
      const yB = chart.priceToPixel(priceB)!;
      const x = vp.chartRect.x + vp.chartRect.width * 0.5;
      chart.setDrawings(makePair());
      target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x, clientY: yB, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x, clientY: yB, bubbles: true }));
      target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x, clientY: yA, shiftKey: true, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: x, clientY: yA, shiftKey: true, bubbles: true }));
      target.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: x, clientY: yA, bubbles: true }));
      target.dispatchEvent(new MouseEvent('mousemove', { button: 0, buttons: 1, clientX: x + 15, clientY: yA - 40, bubbles: true }));
      expect(chart.hasActivePointerGesture()).toBe(true);
      return { x, yA };
    };

    const g1 = startMultiMove();
    chart.setDrawingVisible('sl_multi_1', false);
    expect(chart.hasActivePointerGesture()).toBe(false);
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: g1.x + 15, clientY: g1.yA - 40, bubbles: true }));
    expect(chart.getDrawings().find((d) => d.id === 'sl_multi_1')!.visible).toBe(false);
    expect(chart.getDrawings().find((d) => d.id === 'sl_multi_1')!.anchors[0].price).toBeCloseTo(priceA, 6);
    expect(chart.getDrawings().find((d) => d.id === 'sl_multi_2')!.anchors[0].price).toBeCloseTo(priceB, 6);
    expect(chart.undo()).toBe(true);
    expect(chart.getDrawings().find((d) => d.id === 'sl_multi_1')!.visible).toBe(true);
    expect(chart.getDrawings().find((d) => d.id === 'sl_multi_1')!.anchors[0].price).toBeCloseTo(priceA, 6);
    expect(chart.undo()).toBe(false);

    const g2 = startMultiMove();
    chart.removeDrawing('sl_multi_1');
    expect(chart.hasActivePointerGesture()).toBe(false);
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: g2.x + 15, clientY: g2.yA - 40, bubbles: true }));
    expect(chart.getDrawings().find((d) => d.id === 'sl_multi_2')!.anchors[0].price).toBeCloseTo(priceB, 6);
    expect(chart.undo()).toBe(true);
    expect(chart.getDrawings().find((d) => d.id === 'sl_multi_1')!.anchors[0].price).toBeCloseTo(priceA, 6);
    expect(chart.undo()).toBe(false);
  });
});
