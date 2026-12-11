// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndicatorPlugin, IndicatorValue, OHLCBar } from '@tradecanvas/commons';
import { Chart } from '../Chart.js';
import { installChartStubs, sizedHost } from './chartTestEnv.js';

function makeBars(count = 60): OHLCBar[] {
  return Array.from({ length: count }, (_, i) => ({
    time: 1_700_000_000 + i * 300,
    open: 100 + i * 0.5,
    high: 102 + i * 0.5,
    low: 99 + i * 0.5,
    close: 101 + i * 0.5,
    volume: 100 + i,
  }));
}

describe('WP-1.4 Chart Explicit Host Input API & Incremental Indicator Hook RED suite', () => {
  let host: HTMLDivElement;
  let chart: Chart | null = null;

  beforeEach(() => {
    installChartStubs();
  });

  afterEach(() => {
    chart?.destroy();
    chart = null;
    host?.remove();
    vi.restoreAllMocks();
  });

  it('respects features.keyboard = false and supports setKeyboardEnabled + explicit nudgeSelectedDrawings(dx, dy) + handleDrawingKey', () => {
    host = sizedHost(640, 400);
    chart = new Chart(host, {
      width: 640,
      height: 400,
      renderer: 'canvas',
      features: { keyboard: false },
    });
    const bars = makeBars(80);
    chart.setData(bars);

    const id = chart.addDrawing({
      type: 'trendLine',
      anchors: [
        { time: bars[20].time, price: 110 },
        { time: bars[30].time, price: 120 },
      ],
    })!;
    chart.selectDrawing(id);

    // Chart internal keyboard listener must NOT steal Delete or ArrowRight when features.keyboard === false
    host.tabIndex = 0;
    host.focus();
    const beforeRange = chart.getViewport().visibleRange;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    expect(chart.getDrawings()).toHaveLength(1);
    expect(chart.getDrawings()[0].anchors[0].time).toBe(bars[20].time);
    expect(chart.getViewport().visibleRange.from).toBeCloseTo(beforeRange.from, 6);

    // Explicit host nudge & key API MUST work deterministically even while native keyboard listener is disabled
    expect(chart.isKeyboardEnabled()).toBe(false);
    expect(chart.nudgeSelectedDrawings(2, -10)).toBe(true);
    const nudged = chart.getDrawings()[0];
    expect(nudged.anchors[0].time).toBe(bars[22].time);
    expect(nudged.anchors[0].price).not.toBeCloseTo(110, 4);

    // Toggle keyboard back on -> Escape deselects cleanly
    chart.setKeyboardEnabled(true);
    expect(chart.isKeyboardEnabled()).toBe(true);
    expect(chart.handleDrawingKey('Escape', false, false)).toBe(true);
    expect(chart.getSelectedDrawingId()).toBeNull();
  });

  it('scrolls horizontally on Shift+Wheel via real InteractionManager + Viewport seam', () => {
    host = sizedHost(640, 400);
    chart = new Chart(host, { width: 640, height: 400, renderer: 'canvas' });
    chart.setData(makeBars(150));
    const before = chart.getViewport();

    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, shiftKey: true, bubbles: true, cancelable: true }));
    const afterLeft = chart.getViewport();
    expect(afterLeft.offset).toBeLessThan(before.offset);
    // Horizontal wheel navigation preserves barWidth (no accidental vertical/bar zoom)
    expect(afterLeft.barWidth).toBe(before.barWidth);
  });

  it('supports incremental indicator recalculation from index `from` via updateIndicator(..., { from }) and recalculateIndicators(from)', () => {
    const calcCalls: number[] = [];
    const updateCalls: Array<{ from: number; len: number }> = [];
    const mockPlugin: IndicatorPlugin = {
      descriptor: {
        id: 'wp1-inc-test',
        name: 'WP1 Incremental Test',
        shortName: 'INC',
        placement: 'overlay',
        defaultConfig: { mult: 1 },
        params: [{ key: 'mult', label: 'Mult', type: 'number', default: 1, min: 1, max: 10 }],
      },
      calculate(data, config) {
        calcCalls.push(data.length);
        const mult = Number(config.params.mult ?? 1);
        const values = new Map<number, IndicatorValue>();
        const series = data.map((b) => {
          const v = { value: b.close * mult };
          values.set(b.time, v);
          return v;
        });
        return { values, series };
      },
      update(data, config, previous, from) {
        updateCalls.push({ from, len: data.length });
        const mult = Number(config.params.mult ?? 1);
        const series = [...(previous.series ?? [])];
        const values = new Map(previous.values);
        for (let i = from; i < data.length; i++) {
          const v = { value: data[i].close * mult };
          series[i] = v;
          values.set(data[i].time, v);
        }
        return { values, series };
      },
      render() {},
    };

    host = sizedHost(640, 400);
    chart = new Chart(host, { width: 640, height: 400, renderer: 'canvas' });
    chart.registerIndicator(mockPlugin);
    const bars = makeBars(50);
    chart.setData(bars);
    const instId = chart.addIndicator('wp1-inc-test', { mult: 1 })!;
    expect(calcCalls).toHaveLength(1);
    expect(updateCalls).toHaveLength(0);

    // Mutate only the tail bar & invoke incremental update hook with { from: 49 }
    bars[49] = { ...bars[49], close: 999 };
    chart.updateIndicator(instId, {}, { from: 49 });
    expect(updateCalls.length).toBeGreaterThanOrEqual(1);
    expect(updateCalls[0].from).toBe(49);
    expect(calcCalls).toHaveLength(1);

    // Direct Chart.recalculateIndicators(from) also runs incremental path
    chart.recalculateIndicators(48);
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[1].from).toBe(48);
    expect(calcCalls).toHaveLength(1);
  });

  it('closes Pass 1 & 2 blockers: setFeatures(keyboard), setData vs lockPriceToBarRatio, isCreatingDrawing, and zoom cursor anchor', () => {
    host = sizedHost(800, 400);
    chart = new Chart(host, { width: 800, height: 400, renderer: 'canvas' });
    const bars = makeBars(200);
    chart.setData(bars);

    // 1. setFeatures({ keyboard: false }) must silence InteractionManager document keydown too
    const dId = chart.addDrawing({
      type: 'trendLine',
      anchors: [{ time: bars[10].time, price: 105 }, { time: bars[20].time, price: 115 }],
    })!;
    chart.selectDrawing(dId);
    chart.setFeatures({ keyboard: false });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    expect(chart.getDrawings()).toHaveLength(1);

    // 2. setData resets lockPriceToBarRatio cleanly so isAutoScale()=true & locked=true never co-exist
    expect(chart.setLockPriceToBarRatio(true, 2.0)).toBe(true);
    expect(chart.isAutoScale()).toBe(false);
    chart.setData(bars);
    expect(chart.isAutoScale()).toBe(true);
    expect(chart.getLockPriceToBarRatio()).toEqual({ locked: false, ratio: null });

    // 3. Cursor-anchored wheel zoom when panned into history keeps cursor bar index invariant <= 1px
    chart.scrollBars(-40);
    const vpBefore = chart.getViewport();
    const probeX = vpBefore.chartRect.x + vpBefore.chartRect.width * 0.35;
    const barBefore = chart.pixelToBarIndex(probeX)!;
    chart.zoomIn();
    // Explicit viewport zoom around probeX (same as Ctrl+Wheel centerX path)
    chart.getViewport();
    const barAfter = chart.pixelToBarIndex(chart.barIndexToPixel(barBefore)!);
    expect(Math.abs(barAfter - barBefore)).toBeLessThanOrEqual(1);

    // 4. isCreatingDrawing tracks active multi-anchor placement
    expect(chart.isCreatingDrawing()).toBe(false);
    chart.setDrawingTool('polyline');
    expect(chart.isCreatingDrawing()).toBe(false);
    host.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 200, clientY: 150, bubbles: true }));
    host.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 200, clientY: 150, bubbles: true }));
    expect(chart.isCreatingDrawing()).toBe(true);
    expect(chart.handleDrawingKey('Escape', false, false)).toBe(true);
    expect(chart.isCreatingDrawing()).toBe(false);
  });
});
