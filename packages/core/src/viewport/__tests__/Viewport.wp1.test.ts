import { describe, expect, it } from 'vitest';
import { Viewport } from '../Viewport.js';

function makeBars(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    time: 1_700_000_000 + i * 300,
    open: 150,
    high: 165,
    low: 140,
    close: 155,
    volume: 100,
  }));
}

describe('Viewport WP-1.2 Lock Price to Bar Ratio (M-CORE-SCL-002)', () => {
  it('locks R=2.50 price/bar across wheel zoom (s1=10 -> s2=20) and horizontal pan (+15 bars)', () => {
    const vp = new Viewport(564, 530); // default priceAxisWidth=64, TIME_AXIS_HEIGHT=30 -> plot 500x500
    vp.setChartRect({ x: 0, y: 0, width: 500, height: 500 });
    vp.updateData(makeBars(200), true);
    vp.setPriceRange(100, 225);

    expect(vp.getState().chartRect.width).toBe(500);
    expect(vp.getState().chartRect.height).toBe(500);

    // At s1=10 (8px body + 2px spacing = 10px barUnit), R=2.50 -> visiblePriceSpan = (500/10)*2.5 = 125.00
    expect(vp.setLockPriceToBarRatio(true, 2.5)).toBe(true);
    let s1 = vp.getState();
    const u1 = s1.barWidth + s1.barSpacing;
    expect(u1).toBeCloseTo(10, 8);
    expect(s1.chartRect.width / u1).toBeCloseTo(50.0, 8);
    expect(s1.priceRange.max - s1.priceRange.min).toBeCloseTo(125.0, 8);

    // Zoom s1=10 -> s2=20 (classic: barWidth 8 -> 18, delta=+1.25 -> 18 + 2 spacing = 20): visibleBars=25.0, pxPerPrice=8.0, visiblePriceSpan=62.50
    vp.zoom(1.25, 250);
    const s2 = vp.getState();
    const u2 = s2.barWidth + s2.barSpacing;
    expect(u2).toBeCloseTo(20.0, 8);
    expect(s2.chartRect.width / u2).toBeCloseTo(25.0, 8);
    expect(s2.priceRange.max - s2.priceRange.min).toBeCloseTo(62.5, 8);
    // Angle invariance: seg (dBars=10, dPrice=25.0) => dy/dx === 1.0 (45 deg)
    const dx2 = 10 * u2;
    const dy2 = (25.0 / (s2.priceRange.max - s2.priceRange.min)) * s2.chartRect.height;
    expect(dx2).toBeCloseTo(200.0, 8);
    expect(dy2).toBeCloseTo(200.0, 8);

    // Pan horizontal +15 bars keeps priceRange [min, max] invariant
    const beforePan = { ...vp.getState().priceRange };
    vp.scrollBy(15 * u2);
    expect(vp.getState().priceRange.min).toBeCloseTo(beforePan.min, 8);
    expect(vp.getState().priceRange.max).toBeCloseTo(beforePan.max, 8);

    // Invalid R<=0 or NaN rejected cleanly without losing valid R=2.50
    expect(vp.setLockPriceToBarRatio(true, 0)).toBe(false);
    expect(vp.setLockPriceToBarRatio(true, -1.5)).toBe(false);
    expect(vp.setLockPriceToBarRatio(true, Number.NaN)).toBe(false);
    expect(vp.getLockPriceToBarRatio()).toEqual({ locked: true, ratio: 2.5 });

    // Manual price-axis drag (scalePriceRange) and fitToPrices unlock ratio cleanly
    vp.scalePriceRange(1.5);
    expect(vp.getLockPriceToBarRatio()).toEqual({ locked: false, ratio: null });

    // Under logScale, zooming far out keeps priceRange.min > 0 so log scale does not fall back to linear
    vp.setLogScale(true);
    vp.setPriceRange(10, 50);
    vp.setLockPriceToBarRatio(true, 5);
    vp.zoom(-0.8, 250);
    expect(vp.getState().priceRange.min).toBeGreaterThan(0);

    vp.fitToPrices(100, 200);
    expect(vp.getLockPriceToBarRatio()).toEqual({ locked: false, ratio: null });
  });
});
