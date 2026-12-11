// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { OHLCBar } from '@tradecanvas/commons';
import { Chart } from '../Chart.js';
import { installChartStubs, sizedHost } from './chartTestEnv.js';

const bars: OHLCBar[] = Array.from({ length: 60 }, (_, i) => ({
  time: Date.UTC(2026, 0, 1) + i * 300_000,
  open: 100,
  high: 105,
  low: 95,
  close: 102,
  volume: 10,
}));

describe('WP-1.1 Chart crosshair & cursor foundation', () => {
  let host: HTMLDivElement;
  let chart: Chart;

  beforeEach(() => {
    installChartStubs();
    host = sizedHost(600, 320);
    chart = new Chart(host, { width: 600, height: 320, renderer: 'canvas' });
    chart.setData(bars);
  });

  afterEach(() => {
    chart.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('decouples crosshairBarHighlight from magnet mode and defaults barHighlight to false', () => {
    expect((chart as unknown as { isCrosshairBarHighlight(): boolean }).isCrosshairBarHighlight()).toBe(false);
    chart.setCrosshairMode('magnet');
    expect((chart as unknown as { isCrosshairBarHighlight(): boolean }).isCrosshairBarHighlight()).toBe(false);
    (chart as unknown as { setCrosshairBarHighlight(on: boolean): void }).setCrosshairBarHighlight(true);
    expect((chart as unknown as { isCrosshairBarHighlight(): boolean }).isCrosshairBarHighlight()).toBe(true);
    expect(chart.getCrosshairMode()).toBe('magnet');
  });

  it('supports horizontal, vertical, and demonstration cursors with Alt+Drag zero-Undo ink', () => {
    chart.setCrosshairCursor('horizontal' as never);
    expect(chart.getCrosshairCursor()).toBe('horizontal');
    chart.setCrosshairCursor('vertical' as never);
    expect(chart.getCrosshairCursor()).toBe('vertical');
    chart.setCrosshairCursor('demonstration' as never);
    expect(chart.getCrosshairCursor()).toBe('demonstration');

    // Alt+Drag paints temporary ink with 0 Undo entries & 0 drawings
    host.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, altKey: true, button: 0, buttons: 1, bubbles: true }));
    host.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 140, altKey: true, button: 0, buttons: 1, bubbles: true }));
    host.dispatchEvent(new MouseEvent('mouseup', { clientX: 160, clientY: 140, altKey: true, button: 0, buttons: 0, bubbles: true }));
    expect(chart.getDrawings()).toHaveLength(0);
    expect(chart.getUndoRedoState().canUndo).toBe(false);
    const typedChart = chart as unknown as { getDemoStrokes(): readonly (readonly unknown[])[] };
    expect(typedChart.getDemoStrokes().length).toBe(1);

    // Switching cursor mid-ink clears temporary strokes cleanly
    chart.setCrosshairCursor('cross');
    expect(typedChart.getDemoStrokes().length).toBe(0);
  });
});
