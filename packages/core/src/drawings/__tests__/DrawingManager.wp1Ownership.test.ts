import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawingState, OHLCBar, ViewportState } from '@tradecanvas/commons';
import { DrawingManager } from '../DrawingManager.js';
import { UndoRedoManager } from '../../features/UndoRedoManager.js';
import { snapToBar, snapToValues } from '../magnetSnap.js';
import { registerBuiltInDrawingTools } from '../tools/index.js';
import { cubicBezierPoints, drawBezierControlHandles } from '../handles.js';

const bars: OHLCBar[] = [
  { time: 1_700_000_000, open: 200, high: 250, low: 180, close: 220, volume: 100 },
  { time: 1_700_000_300, open: 150, high: 300, low: 100, close: 200, volume: 100 },
  { time: 1_700_000_600, open: 180, high: 220, low: 180, close: 220, volume: 100 }, // Marubozu tie bar
];

const linVp: ViewportState = {
  visibleRange: { from: 0, to: 2 },
  priceRange: { min: 100, max: 500 },
  barWidth: 10,
  barSpacing: 0,
  offset: 0,
  chartRect: { x: 0, y: 0, width: 400, height: 400 },
  data: bars,
};

const logVp: ViewportState = {
  ...linVp,
  priceRange: { min: 100, max: 400 },
  logScale: true,
};

describe('WP-1.3 Drawing Ownership, Magnet M-CORE-DI-005 & Bezier Seams', () => {
  let manager: DrawingManager;
  let undoRedo: UndoRedoManager;

  beforeEach(() => {
    manager = new DrawingManager();
    undoRedo = new UndoRedoManager();
    manager.setUndoRedoManager(undoRedo);
    registerBuiltInDrawingTools(manager);
    manager.setDataGetter(() => bars);
  });

  it('M-CORE-DI-005 Vector 1: enforces Weak R_weak=22 px boundary vs Strong unconditional snap', () => {
    // bar 0: O=200 (y=300), H=250 (y=250), L=180 (y=320), C=220 (y=280)
    // cursor y1=268 (price=232): dC=12<=22, dH=18<=22 -> Weak snaps to C=220
    expect(snapToBar(bars[0].time, 232, 'magnet', bars, linVp).price).toBeCloseTo(220, 8);
    // cursor y2=220 (price=280): dH=30 > 22 -> Weak stays 280, Strong snaps H=250
    expect(snapToBar(bars[0].time, 280, 'magnet', bars, linVp).price).toBeCloseTo(280, 8);
    expect(snapToBar(bars[0].time, 280, 'strong', bars, linVp).price).toBeCloseTo(250, 8);
  });

  it('M-CORE-DI-005 Vector 2: evaluates Magnet in pixel space (catches price-space bug on Log scale)', () => {
    // bar 1: O=150, H=300 (y=83.0075), L=100, C=200 (y=200.0); cursor y=140 -> cursorPrice ~246.2289
    const logCursorPrice = 100 * Math.pow(400 / 100, 1 - 140 / 400);
    // Pixel distances: d(300)=56.9925 < d(200)=60.0 -> MUST snap H=300 (NOT C=200)
    const snapped = snapToBar(bars[1].time, logCursorPrice, 'strong', bars, logVp);
    expect(snapped.price).toBeCloseTo(300, 8);
  });

  it('M-CORE-DI-005 Vector 3 & 4: Snap-to-Indicators main-pane overlay gating, Ctrl temp invert, tie H>L>C>O>ind & NaN skip', () => {
    // Equal distance tie on Marubozu bar 2 at cursor y=300 (price=200, d=20 px) with NaN EMA
    const emaValues = [290, Number.NaN, Number.NaN];
    const tie = snapToValues(
      bars[2].time,
      200,
      'magnet',
      bars,
      (i) => [bars[i].high, bars[i].low, bars[i].close, bars[i].open, emaValues[i]],
      linVp,
    );
    expect(tie.price).toBeCloseTo(220, 8);

    // Main-pane overlay indicator integration via DrawingManager + snapToIndicators
    manager.setPanes({
      paneAt: () => undefined,
      viewportOf: () => null,
      hasPane: () => false,
      valuesAt: (paneId, i) => (paneId === 'main' ? [emaValues[i]] : []),
    });
    manager.setMagnetMode('magnet'); // Weak
    manager.setSnapToIndicators(true);

    // Bar 0 with cursor y=215 (price=285): dEMA=5 <= 22, dH=35 > 22
    manager.setActiveTool('horizontalLine');
    manager.onPointerDown({ x: 5, y: 215 }, linVp);
    expect(manager.getDrawings()[0].anchors[0].price).toBeCloseTo(290, 8);

    // Snap-to-Indicators disabled -> stays unsnapped at 285
    manager.setSnapToIndicators(false);
    manager.setActiveTool('horizontalLine');
    manager.onPointerDown({ x: 5, y: 215 }, linVp);
    expect(manager.getDrawings()[1].anchors[0].price).toBeCloseTo(285, 8);

    // Weak + snapInd=true + Ctrl -> inverted Off -> unsnapped 285
    manager.setSnapToIndicators(true);
    manager.setModifiers({ ctrl: true, shift: false });
    manager.setActiveTool('horizontalLine');
    manager.onPointerDown({ x: 5, y: 215 }, linVp);
    expect(manager.getDrawings()[2].anchors[0].price).toBeCloseTo(285, 8);

    // Off + snapInd=true (no Ctrl) -> ignored -> unsnapped 285
    manager.setMagnetMode('none');
    manager.setModifiers({ ctrl: false, shift: false });
    manager.setActiveTool('horizontalLine');
    manager.onPointerDown({ x: 5, y: 215 }, linVp);
    expect(manager.getDrawings()[3].anchors[0].price).toBeCloseTo(285, 8);

    // Off + Ctrl at y=240 (dH=10 <= 22) -> temporary Weak snaps H=250
    manager.setModifiers({ ctrl: true, shift: false });
    manager.setActiveTool('horizontalLine');
    manager.onPointerDown({ x: 5, y: 240 }, linVp);
    expect(manager.getDrawings()[4].anchors[0].price).toBeCloseTo(250, 8);
  });

  it('AREQ-0078: persists updateDrawing({ meta }) across Undo/Redo and resets omitted style keys cleanly', () => {
    const id = manager.addDrawing({
      type: 'trendLine',
      anchors: [
        { time: bars[0].time, price: 200 },
        { time: bars[1].time, price: 250 },
      ],
      meta: { tag: 'initial', nested: { step: 1 } },
    });

    const nextMeta = { tag: 'edited', nested: { step: 2 } };
    expect(manager.updateDrawing(id, { meta: nextMeta })).toBe(true);
    // Mutating caller object after updateDrawing MUST NOT mutate stored snapshot
    nextMeta.nested.step = 999;

    expect((manager.getDrawings()[0].meta as Record<string, unknown>).tag).toBe('edited');
    expect(((manager.getDrawings()[0].meta as Record<string, unknown>).nested as { step: number }).step).toBe(2);

    expect(manager.undo()).toBe(true);
    expect((manager.getDrawings()[0].meta as Record<string, unknown>).tag).toBe('initial');

    expect(manager.redo()).toBe(true);
    expect((manager.getDrawings()[0].meta as Record<string, unknown>).tag).toBe('edited');

    // Cross-tool style bleed prevention
    manager.setStyle({ color: '#10b981', lineWidth: 3, fontSize: 20, bold: true });
    manager.replaceStyle({ color: '#4c8dff' });
    const resetStyle = manager.getActiveStyle();
    expect(resetStyle.color).toBe('#4c8dff');
    expect(resetStyle.lineWidth).toBe(1);
    expect(resetStyle.fontSize).toBeUndefined();
    expect(resetStyle.bold).toBeUndefined();
  });

  it('AREQ-0079 / ATC-089: updateDrawingSilent preserves in-flight Ctrl+Drag copy gesture without dropping copy or polluting Undo', () => {
    const id = manager.addDrawing({
      type: 'trendLine',
      anchors: [
        { time: bars[0].time, price: 200 },
        { time: bars[1].time, price: 250 },
      ],
      options: { extendRight: false },
    });
    const d = manager.getDrawings()[0] as DrawingState;
    expect(d).toBeDefined();
    manager.select(id);

    // Start Ctrl+Drag copy gesture on the line BODY midpoint (x=10, y=275, away from endpoint handles)
    expect(manager.beginCopyDrag({ x: 10, y: 275 }, linVp)).toBe(true);
    expect(manager.onPointerMove({ x: 30, y: 275 }, linVp)).toBe(true); // crosses COPY_START_PX=8

    // Silent option sync arrives mid-drag
    expect(manager.updateDrawingSilent(id, { options: { extendRight: true }, meta: { clamped: true } })).toBe(true);

    // Finish Ctrl+Drag release: clone commit must NOT have been aborted
    expect(manager.onPointerUp()).toBe(true);
    expect(manager.getDrawings()).toHaveLength(2);
    const updatedOriginal = manager.getDrawings().find((x) => x.id === id);
    expect(updatedOriginal?.options?.extendRight).toBe(true);
    expect((updatedOriginal?.meta as Record<string, unknown>)?.clamped).toBe(true);
    // Only 1 undo step removes the copy (updateDrawingSilent added 0 undo steps)
    expect(manager.undo()).toBe(true);
    expect(manager.getDrawings()).toHaveLength(1);
  });

  it('supports cubic Bezier interpolation & tangent control handle rendering', () => {
    const p0 = { x: 0, y: 0 };
    const p1 = { x: 0, y: 100 };
    const p2 = { x: 100, y: 100 };
    const p3 = { x: 100, y: 0 };
    const pts = cubicBezierPoints(p0, p1, p2, p3, 20);
    expect(pts[0]).toEqual(p0);
    expect(pts[pts.length - 1]).toEqual(p3);
    // Midpoint t=0.5 -> B(0.5) = 0.125*p0 + 0.375*p1 + 0.375*p2 + 0.125*p3 = (50, 75)
    expect(pts[10].x).toBeCloseTo(50, 8);
    expect(pts[10].y).toBeCloseTo(75, 8);

    const calls: string[] = [];
    const ctx = {
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      setLineDash: () => {},
      beginPath: () => {},
      moveTo: () => calls.push('moveTo'),
      lineTo: () => calls.push('lineTo'),
      arc: () => calls.push('arc'),
      fill: () => {},
      stroke: () => {},
      getTransform: () => ({ a: 1, d: 1, e: 0, f: 0 }),
    } as unknown as CanvasRenderingContext2D;
    drawBezierControlHandles(ctx, [p0, p1, p2, p3], {
      id: 'b1',
      type: 'doubleCurve',
      anchors: [],
      style: { color: '#4c8dff', lineWidth: 1, lineStyle: 'solid' },
      visible: true,
      locked: false,
    });
    expect(calls).toContain('moveTo');
    expect(calls).toContain('lineTo');
    expect(calls).toContain('arc');
  });

  it('AREQ-0053 / ATC-061: gates sub-pane valuesAt snapping strictly on setSnapToIndicators and guards NaN time index', () => {
    const subManager = new DrawingManager();
    registerBuiltInDrawingTools(subManager);
    const subBars = Array.from({ length: 20 }, (_, i) => ({
      time: 1000 + i * 60, open: 50, high: 55, low: 45, close: 50, volume: 10,
    }));
    subManager.setDataGetter(() => subBars);
    const subVp = {
      ...linVp,
      data: subBars,
      priceRange: { min: 0, max: 100 },
      chartRect: { x: 0, y: 0, width: 400, height: 200 },
    };
    subManager.setPanes({
      paneAt: () => 'rsi_1',
      viewportOf: (id) => (id === 'rsi_1' ? subVp : null),
      valuesAt: (id) => (id === 'rsi_1' ? [70] : []),
    });
    subManager.setMagnetMode('strong');

    // When snapToIndicators = false, sub-pane indicator value 70 must NOT snap
    subManager.setSnapToIndicators(false);
    subManager.setActiveTool('trendLine');
    subManager.onPointerDown({ x: 50, y: 100 }, subVp); // price = 50, 40px from RSI 70
    subManager.onPointerDown({ x: 100, y: 100 }, subVp);
    expect(subManager.getDrawings()[0].anchors[0].price).toBeCloseTo(50, 6);

    // When snapToIndicators = true, Strong Magnet snaps to sub-pane plot value 70
    subManager.setSnapToIndicators(true);
    subManager.setActiveTool('trendLine');
    subManager.onPointerDown({ x: 50, y: 100 }, subVp);
    subManager.onPointerDown({ x: 100, y: 100 }, subVp);
    expect(subManager.getDrawings()[1].anchors[0].price).toBeCloseTo(70, 6);

    // NaN time/index in snapToValues must return gracefully without TypeError
    expect(snapToValues(Number.NaN, 50, 'strong', subBars, () => [70])).toEqual({ time: Number.NaN, price: 50 });
  });
});
