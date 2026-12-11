// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndicatorPlugin, OHLCBar } from '@tradecanvas/commons';
import { Chart } from '../Chart.js';
import { installChartStubs, sizedHost } from './chartTestEnv.js';

function makeBars(count = 60, flatClose?: number): OHLCBar[] {
  return Array.from({ length: count }, (_, i) => {
    const close = flatClose ?? 100 + (i % 10);
    return {
      time: 1_700_000_000 + i * 300,
      open: flatClose ?? close - 1,
      high: flatClose ?? close + 2,
      low: flatClose ?? close - 2,
      close,
      volume: 100 + i,
    };
  });
}

describe('Chart WP-1.2 Coordinates, Scales, Gradient & priceOnly Guards', () => {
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

  it('exposes synchronous frame-0 getViewport, pixelToPrice, priceToPixel, pixelToBarIndex, barIndexToPixel before any RAF or pointer move', () => {
    host = sizedHost(564, 530);
    chart = new Chart(host, { width: 564, height: 530, renderer: 'canvas' });
    chart.setData(makeBars(100));

    // Zero RAF ticks, zero pointermove — synchronous Frame-0 projection
    const vp = chart.getViewport();
    expect(vp.chartRect.width).toBeGreaterThan(0);
    expect(vp.chartRect.height).toBeGreaterThan(0);

    const midY = vp.chartRect.y + vp.chartRect.height * 0.4;
    const p = chart.pixelToPrice(midY);
    expect(p).not.toBeNull();
    expect(Number.isFinite(p)).toBe(true);
    expect(chart.priceToPixel(p!)).toBeCloseTo(midY, 8);

    // Log scale guards non-positive price without NaN/-Infinity and computes geometric midpoint
    chart.setScaleMode('logarithmic');
    const vs = chart.getViewport();
    const geoMid = Math.sqrt(vs.priceRange.min * vs.priceRange.max);
    const midLogY = vs.chartRect.y + vs.chartRect.height / 2;
    expect(chart.priceToPixel(geoMid)).toBeCloseTo(midLogY, 6);
    expect(chart.pixelToPrice(midLogY)).toBeCloseTo(geoMid, 6);
    const zeroResult = chart.priceToPixel(0);
    expect(zeroResult === null || Number.isFinite(zeroResult)).toBe(true);
    expect(Number.isNaN(zeroResult ?? 0)).toBe(false);

    // Inverted Log maps min -> top and max -> bottom
    chart.setInvertScale(true);
    const invVs = chart.getViewport();
    expect(chart.priceToPixel(invVs.priceRange.min)).toBeCloseTo(invVs.chartRect.y, 8);
    expect(chart.priceToPixel(invVs.priceRange.max)).toBeCloseTo(invVs.chartRect.y + invVs.chartRect.height, 8);

    // Flat series (pMin === pMax) returns finite coords without NaN
    chart.setScaleMode('regular');
    chart.setInvertScale(false);
    chart.setData(makeBars(30, 100));
    const flatMidY = chart.priceToPixel(100);
    expect(flatMidY).not.toBeNull();
    expect(Number.isFinite(flatMidY)).toBe(true);
  });

  it('supports setLockPriceToBarRatio turning Auto OFF and clearing lock when Auto is resumed', () => {
    host = sizedHost(564, 530);
    chart = new Chart(host, { width: 564, height: 530, renderer: 'canvas' });
    chart.setData(makeBars(100));

    expect(chart.isAutoScale()).toBe(true);
    expect(chart.setLockPriceToBarRatio(true, 2.5)).toBe(true);
    expect(chart.isAutoScale()).toBe(false);
    expect(chart.getLockPriceToBarRatio()).toEqual({ locked: true, ratio: 2.5 });

    expect(chart.setLockPriceToBarRatio(true, -1)).toBe(false);
    expect(chart.getLockPriceToBarRatio()).toEqual({ locked: true, ratio: 2.5 });

    chart.setAutoScale(true);
    expect(chart.isAutoScale()).toBe(true);
    expect(chart.getLockPriceToBarRatio().locked).toBe(false);
  });

  it('excludes distant overlay indicators when scalePriceChartOnly is enabled (P-0034)', () => {
    host = sizedHost(800, 500);
    chart = new Chart(host, { width: 800, height: 500, renderer: 'canvas' });
    chart.setData(makeBars(50)); // highs ~111, lows ~98

    const distantOverlay: IndicatorPlugin = {
      descriptor: {
        id: 'wp1-distant-overlay',
        name: 'Distant Overlay',
        placement: 'overlay',
        defaultConfig: {},
        plots: [{ key: 'band', title: 'Band', color: 0 }],
      },
      calculate: (data) => ({
        id: 'wp1-distant-overlay',
        name: 'Distant Overlay',
        series: data.map(() => ({ band: 500 })),
      }),
      render: () => {},
    };
    chart.registerIndicator(distantOverlay);
    chart.addIndicator('wp1-distant-overlay');

    expect(chart.isScalePriceChartOnly()).toBe(false);
    expect(chart.getViewport().priceRange.max).toBeGreaterThan(450);

    chart.setScalePriceChartOnly(true);
    expect(chart.isScalePriceChartOnly()).toBe(true);
    expect(chart.getViewport().priceRange.max).toBeLessThan(150);
  });

  it('rejects all priceOnly drawings inside indicator sub-panes (AREQ-0052) and merges scales (P-0037)', () => {
    host = sizedHost(800, 600);
    chart = new Chart(host, { width: 800, height: 600, renderer: 'canvas' });
    chart.setData(makeBars(60));
    const subPaneId = chart.addIndicator('rsi', {}, 'bottom', { pane: 'rsi-pane' });
    chart.addIndicator('sma', {}, 'bottom', { scale: 'left' });
    expect(subPaneId).toBeTruthy();

    for (const tool of ['riskReward', 'anchoredVWAP', 'volumeProfileRange', 'regressionChannel', 'barsPattern'] as const) {
      expect(chart.canPlaceDrawingInPane(subPaneId!, tool)).toBe(false);
      expect(chart.canPlaceDrawingInPane(undefined, tool)).toBe(true);
    }
    expect(chart.canPlaceDrawingInPane(subPaneId!, 'trendLine')).toBe(true);

    // Merge scales unifies all left overlays onto right scale
    expect(chart.isLeftPriceScaleShown()).toBe(true);
    chart.mergeScales('right');
    expect(chart.isLeftPriceScaleShown()).toBe(false);
  });

  it('supports gradient canvas background overrides and reverts cleanly to solid fill', () => {
    host = sizedHost(800, 500);
    chart = new Chart(host, { width: 800, height: 500, renderer: 'canvas' });
    chart.setData(makeBars(30));

    chart.applyOverrides({
      'background.topColor': '#111827',
      'background.bottomColor': '#09090b',
    });
    expect(host.style.backgroundImage).toContain('linear-gradient');
    expect(host.style.backgroundImage).toMatch(/#111827|rgb\(17,\s*24,\s*39\)/i);

    chart.applyOverrides({
      'background.topColor': null,
      'background.bottomColor': null,
    });
    expect(host.style.backgroundImage).toBe('');
  });
});
