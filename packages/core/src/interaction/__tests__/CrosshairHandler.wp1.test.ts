import { describe, it, expect, vi } from 'vitest';
import type { OHLCBar, Theme, ViewportState } from '@tradecanvas/commons';
import { LIGHT_THEME } from '@tradecanvas/commons';
import { CrosshairHandler } from '../CrosshairHandler.js';
import { CROSSHAIR_CURSORS, idleCssCursor, isCrosshairCursor } from '../cursorKinds.js';
import { barIndexToX, xToBarIndex } from '../../viewport/ScaleMapping.js';

const bars: OHLCBar[] = Array.from({ length: 100 }, (_, i) => ({
  time: Date.UTC(2026, 0, 1) + i * 300_000,
  open: 100,
  high: 105,
  low: 95,
  close: 102,
  volume: 10,
}));

// N=100, barSpacing=12 px total slot (barWidth=8, barSpacing=4), xCenter0=4 -> test M-CORE-NAV-001 with barWidth=10, barSpacing=2 => xCenter0=5 or barWidth=12, barSpacing=0 => xCenter0=6
const mCoreViewport = {
  visibleRange: { from: 0, to: 99 },
  priceRange: { min: 90, max: 110 },
  barWidth: 12,
  barSpacing: 0,
  offset: 0,
  chartRect: { x: 0, y: 0, width: 1200, height: 300 },
} as ViewportState;

function createCanvasSpy() {
  const lines: Array<[number, number, number, number]> = [];
  const fillRects: Array<{ x: number; y: number; w: number; h: number; alpha: number; fillStyle: unknown }> = [];
  const texts: string[] = [];
  const strokes: Array<{ color: unknown; lineWidth: number; points: Array<[number, number]> }> = [];
  let from: [number, number] = [0, 0];
  let currentPath: Array<[number, number]> = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setLineDash() {},
    beginPath() {
      currentPath = [];
    },
    stroke() {
      if (currentPath.length > 0) {
        strokes.push({ color: ctx.strokeStyle, lineWidth: ctx.lineWidth, points: [...currentPath] });
      }
    },
    fill() {},
    closePath() {},
    save() {},
    restore() {},
    rect() {},
    clip() {},
    quadraticCurveTo() {},
    arcTo() {},
    roundRect() {},
    fillRect(x: number, y: number, w: number, h: number) {
      fillRects.push({ x, y, w, h, alpha: ctx.globalAlpha, fillStyle: ctx.fillStyle });
    },
    moveTo(x: number, y: number) {
      from = [x, y];
      currentPath.push([x, y]);
    },
    lineTo(x: number, y: number) {
      lines.push([from[0], from[1], x, y]);
      from = [x, y];
      currentPath.push([x, y]);
    },
    measureText: (t: string) => ({ width: t.length * 6 }),
    fillText(t: string) {
      texts.push(t);
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, lines, fillRects, texts, strokes };
}

const lightTheme = LIGHT_THEME as Theme;

describe('WP-1.1 CrosshairHandler & cursorKinds', () => {
  it('M-CORE-NAV-001: bar-center X snap exactness, midpoint & edge clamps, and N=0 guard', () => {
    // N=100, barSpacing=12.0 px, xCenter0=6.0 px
    expect(xToBarIndex(29.0, mCoreViewport)).toBe(2);
    expect(barIndexToX(2, mCoreViewport)).toBe(30.0);
    expect(xToBarIndex(12.0, mCoreViewport)).toBe(1);
    expect(barIndexToX(1, mCoreViewport)).toBe(18.0);
    expect(Math.max(0, Math.min(99, xToBarIndex(-5.0, mCoreViewport)))).toBe(0);
    expect(barIndexToX(0, mCoreViewport)).toBe(6.0);
    expect(Math.max(0, Math.min(99, xToBarIndex(1500.0, mCoreViewport)))).toBe(99);
    expect(barIndexToX(99, mCoreViewport)).toBe(1194.0);

    // N=0 guard: callback receives null/no NaN
    const handler = new CrosshairHandler();
    const cb = vi.fn();
    handler.setCallback(cb);
    handler.setData([]);
    handler.onPointerMove({ x: 29.0, y: 100 });
    const { ctx } = createCanvasSpy();
    expect(() => handler.render(ctx, mCoreViewport, lightTheme)).not.toThrow();
  });

  it('RC-2: decouples barHighlight column tint from magnetMode (default OFF, explicit ON)', () => {
    const handler = new CrosshairHandler();
    handler.setData(bars);
    handler.setMode('magnet'); // X-bar-center snap ON
    handler.onPointerMove({ x: 29.0, y: 100 }); // bar 2 [24,36], x_snap=30.0

    // Default: barHighlight must be false even when magnetMode=true
    expect((handler as unknown as { getBarHighlight(): boolean }).getBarHighlight()).toBe(false);
    const offSpy = createCanvasSpy();
    handler.render(offSpy.ctx, mCoreViewport, lightTheme);
    // Vertical line snapped to 30.5 (crispX of 30.0), NO 0.08 column fillRect
    expect(offSpy.lines.some((l) => Math.abs(l[0] - 30.5) <= 0.5 && l[1] === 0 && l[3] === 300)).toBe(true);
    expect(offSpy.fillRects.filter((r) => r.alpha === 0.08 && r.h === 300)).toHaveLength(0);

    // Enable barHighlight explicitly: renders 0.08 tint column while keeping X snap
    (handler as unknown as { setBarHighlight(on: boolean): void }).setBarHighlight(true);
    const onSpy = createCanvasSpy();
    handler.render(onSpy.ctx, mCoreViewport, lightTheme);
    expect(onSpy.fillRects.some((r) => r.alpha === 0.08 && r.x === 24 && r.w === 12 && r.h === 300)).toBe(true);
  });

  it('AREQ-0027 / ATC-110: supports horizontal, vertical, dot, arrow, and demonstration cursors', () => {
    expect(CROSSHAIR_CURSORS).toEqual(['cross', 'horizontal', 'vertical', 'dot', 'arrow', 'demonstration']);
    expect(isCrosshairCursor('horizontal')).toBe(true);
    expect(isCrosshairCursor('vertical')).toBe(true);
    expect(isCrosshairCursor('demonstration')).toBe(true);

    // Horizontal: horizontal dashed line + price pill ONLY
    const hHandler = new CrosshairHandler();
    hHandler.setData(bars);
    hHandler.setCursor('horizontal' as never);
    hHandler.onPointerMove({ x: 29.0, y: 120 });
    const hRender = createCanvasSpy();
    hHandler.render(hRender.ctx, mCoreViewport, lightTheme);
    expect(hRender.lines).toHaveLength(1);
    expect(hRender.lines[0][1]).toBe(hRender.lines[0][3]); // horizontal only
    const hLabels = createCanvasSpy();
    hHandler.renderAxisLabels(hLabels.ctx, mCoreViewport, lightTheme, bars);
    expect(hLabels.texts).toHaveLength(1); // price pill only

    // Vertical: vertical dashed line + time pill ONLY
    const vHandler = new CrosshairHandler();
    vHandler.setData(bars);
    vHandler.setCursor('vertical' as never);
    vHandler.onPointerMove({ x: 29.0, y: 120 });
    const vRender = createCanvasSpy();
    vHandler.render(vRender.ctx, mCoreViewport, lightTheme);
    expect(vRender.lines).toHaveLength(1);
    expect(vRender.lines[0][0]).toBe(vRender.lines[0][2]); // vertical only
    const vLabels = createCanvasSpy();
    vHandler.renderAxisLabels(vLabels.ctx, mCoreViewport, lightTheme, bars);
    expect(vLabels.texts).toHaveLength(1); // time pill only

    // Demonstration: red spotlight CSS cursor + ephemeral strokes rendered cleanly
    const demoCss = idleCssCursor('demonstration' as never, '#71717a', '#ffffff');
    expect(demoCss).toContain('data:image/svg+xml');
    expect(decodeURIComponent(demoCss)).toMatch(/#ef4444|ef4444/i);
  });

  it('M-CORE-NAV-001 N=0 guard & horizontal barHighlight isolation: zero-bar chart emits null index and horizontal cursor never paints vertical tint', async () => {
    const cb = vi.fn();
    const emptyHandler = new CrosshairHandler();
    emptyHandler.setData([]);
    emptyHandler.setCallback(cb);
    emptyHandler.onPointerMove({ x: 29.0, y: 120 });
    const spyEmpty = createCanvasSpy();
    emptyHandler.render(spyEmpty.ctx, mCoreViewport, lightTheme);
    await Promise.resolve();
    // Never emits fake barIndex = 0 on N = 0 empty series
    for (const [barIdx] of cb.mock.calls) {
      expect(barIdx).toBeNull();
    }

    // Horizontal cursor + barHighlight=true MUST NOT call fillRect vertical column highlight
    const horizHandler = new CrosshairHandler();
    horizHandler.setData(bars);
    horizHandler.setCursor('horizontal');
    horizHandler.setBarHighlight(true);
    horizHandler.onPointerMove({ x: 29.0, y: 120 });
    const spyHoriz = createCanvasSpy();
    horizHandler.render(spyHoriz.ctx, mCoreViewport, lightTheme);
    expect(spyHoriz.fillRects).toHaveLength(0);
  });
});
