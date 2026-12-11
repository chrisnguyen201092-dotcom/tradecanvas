// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Point, ViewportState } from '@tradecanvas/commons';
import { InteractionManager } from '../InteractionManager.js';
import { PanHandler } from '../PanHandler.js';
import { DrawingManager } from '../../drawings/DrawingManager.js';
import { TrendLineTool } from '../../drawings/tools/TrendLine.js';
import { RectangleTool } from '../../drawings/tools/Rectangle.js';
import { CircleTool } from '../../drawings/tools/Circle.js';
import { GannBoxTool } from '../../drawings/tools/GannBox.js';
import { UndoRedoManager } from '../../features/UndoRedoManager.js';
import { priceToY, timeToX } from '../../viewport/ScaleMapping.js';

function createViewport(logScale = false): ViewportState {
  return {
    offset: 0,
    barWidth: 8,
    barSpacing: 2,
    chartRect: { x: 0, y: 0, width: 500, height: 300 },
    priceRange: { min: 100, max: 200 },
    visibleRange: { from: 0, to: 49 },
    logScale,
  };
}

describe('WP-1.4 InteractionManager & Drawing Constraints suite', () => {
  let el: HTMLDivElement;
  let im: InteractionManager;
  let dm: DrawingManager;
  let undo: UndoRedoManager;
  let vp: ViewportState;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    el = document.createElement('div');
    el.tabIndex = 0;
    document.body.appendChild(el);
    el.getBoundingClientRect = () => ({
      left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300, x: 0, y: 0, toJSON: () => ({}),
    });
    vp = createViewport();
    dm = new DrawingManager();
    undo = new UndoRedoManager();
    dm.setUndoRedoManager(undo);
    dm.register(new TrendLineTool());
    dm.register(new RectangleTool());
    dm.register(new CircleTool());
    dm.register(new GannBoxTool());
    im = new InteractionManager(el);
    im.setDrawingManager(dm, () => vp);
    im.setPanHandler(new PanHandler(() => {}));
    im.attach();
  });

  afterEach(() => {
    im.detach();
    el.remove();
    vi.unstubAllGlobals();
  });

  it('suppresses document keydown shortcuts when setKeyboardEnabled(false), while keeping Shift/Ctrl drag modifiers active', () => {
    const id = dm.addDrawing({
      type: 'trendLine',
      anchors: [{ time: 5, price: 120 }, { time: 15, price: 160 }],
    });
    dm.select(id);
    const onEscape = vi.fn();
    im.setEscapeHandler(onEscape);

    im.setKeyboardEnabled(false);
    expect(im.isKeyboardEnabled()).toBe(false);

    el.focus();
    const delEvt = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
    document.dispatchEvent(delEvt);
    expect(dm.getDrawings()).toHaveLength(1);

    const escEvt = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(escEvt);
    expect(onEscape).not.toHaveBeenCalled();
    expect(dm.getSelectedDrawingId()).toBe(id);

    // Shift modifier tracking must STILL update for pointer constraints even when keyboard shortcuts are host-owned
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true, bubbles: true }));
    dm.setActiveTool('trendLine');
    dm.onPointerDown({ x: 54, y: 200 }, vp);
    dm.onPointerMove({ x: 154, y: 190 }, vp);
    dm.onPointerUp();
    dm.onPointerDown({ x: 154, y: 190 }, vp);
    const created = dm.getDrawings()[1];
    expect(created.anchors[1].price).toBeCloseTo(created.anchors[0].price, 6);
  });

  it('ignores keyboard events when an input element or dialog overlay has focus even if enabled', () => {
    const id = dm.addDrawing({
      type: 'trendLine',
      anchors: [{ time: 5, price: 120 }, { time: 15, price: 160 }],
    });
    dm.select(id);

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(dm.getDrawings()).toHaveLength(1);
    input.remove();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const btn = document.createElement('button');
    dialog.appendChild(btn);
    document.body.appendChild(dialog);
    btn.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(dm.getSelectedDrawingId()).toBe(id);
    dialog.remove();
  });

  it('routes Shift+Wheel to horizontal pan handler and leaves plain Wheel on vertical zoom', () => {
    const onWheelZoom = vi.fn();
    const onWheelPan = vi.fn();
    im.setZoomHandler({ onWheel: onWheelZoom, onPinch: vi.fn() } as never);
    im.setWheelPanHandler(onWheelPan);

    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, shiftKey: true, bubbles: true, cancelable: true }));
    expect(onWheelPan).toHaveBeenCalledTimes(1);
    expect(onWheelPan).toHaveBeenCalledWith(120);
    expect(onWheelZoom).not.toHaveBeenCalled();

    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, shiftKey: false, bubbles: true, cancelable: true }));
    expect(onWheelZoom).toHaveBeenCalledTimes(1);
  });

  it('deletes an unlocked drawing on middle-click (button=1) in one Undo step and ignores locked drawings', () => {
    const unlocked = dm.addDrawing({
      type: 'trendLine',
      anchors: [{ time: 5, price: 150 }, { time: 20, price: 150 }],
    });
    const locked = dm.addDrawing({
      type: 'trendLine',
      anchors: [{ time: 5, price: 180 }, { time: 20, price: 180 }],
      locked: true,
    });

    const unlockedPt: Point = { x: timeToX(10, vp), y: priceToY(150, vp) };
    const lockedPt: Point = { x: timeToX(10, vp), y: priceToY(180, vp) };

    const lockedEvt = new MouseEvent('mousedown', {
      button: 1, clientX: lockedPt.x, clientY: lockedPt.y, bubbles: true, cancelable: true,
    });
    el.dispatchEvent(lockedEvt);
    expect(dm.getDrawings().map((d) => d.id)).toContain(locked);

    const unlockedEvt = new MouseEvent('mousedown', {
      button: 1, clientX: unlockedPt.x, clientY: unlockedPt.y, bubbles: true, cancelable: true,
    });
    el.dispatchEvent(unlockedEvt);
    expect(dm.getDrawings().map((d) => d.id)).not.toContain(unlocked);
    expect(dm.getDrawings().map((d) => d.id)).toEqual([locked]);

    expect(dm.undo()).toBe(true);
    expect(dm.getDrawings().map((d) => d.id)).toContain(unlocked);
  });

  it('enforces 1:1 square/circle screen aspect ratio when placing box shapes with Shift held', () => {
    for (const tool of ['rectangle', 'circle', 'gannBox'] as const) {
      dm.clearDrawings();
      dm.setActiveTool(tool);
      dm.setModifiers({ ctrl: false, shift: true });
      const p1 = { x: timeToX(5, vp), y: priceToY(170, vp) };
      const p2 = { x: timeToX(18, vp), y: priceToY(155, vp) };
      dm.onPointerDown(p1, vp);
      dm.onPointerMove(p2, vp);
      dm.onPointerDown(p2, vp);

      const placed = dm.getDrawings()[0];
      expect(placed).toBeDefined();
      const s1 = { x: timeToX(placed.anchors[0].time, vp), y: priceToY(placed.anchors[0].price, vp) };
      const s2 = { x: timeToX(placed.anchors[1].time, vp), y: priceToY(placed.anchors[1].price, vp) };
      expect(Math.abs(s2.x - s1.x)).toBeGreaterThan(20);
      expect(Math.abs(Math.abs(s2.x - s1.x) - Math.abs(s2.y - s1.y))).toBeLessThanOrEqual(0.5);
    }
  });

  it('constrains handle resize on rectangle to 1:1 square on log scale when Shift is held', () => {
    const logVp = createViewport(true);
    const id = dm.addDrawing({
      type: 'rectangle',
      anchors: [{ time: 5, price: 120 }, { time: 15, price: 180 }],
    });
    dm.select(id);
    dm.setModifiers({ ctrl: false, shift: true });
    const h1 = { x: timeToX(15, logVp), y: priceToY(180, logVp) };
    dm.onPointerDown(h1, logVp);
    dm.onPointerMove({ x: h1.x + 60, y: h1.y + 15 }, logVp);
    dm.onPointerUp();

    const resized = dm.getDrawings().find((d) => d.id === id)!;
    const w = Math.abs(timeToX(resized.anchors[1].time, logVp) - timeToX(resized.anchors[0].time, logVp));
    const h = Math.abs(priceToY(resized.anchors[1].price, logVp) - priceToY(resized.anchors[0].price, logVp));
    expect(w).toBeGreaterThan(20);
    expect(Math.abs(w - h)).toBeLessThanOrEqual(0.5);
  });

  it('locks body translation to dominant horizontal or vertical axis when Shift is held during drag', () => {
    const id = dm.addDrawing({
      type: 'trendLine',
      anchors: [{ time: 10, price: 150 }, { time: 20, price: 150 }],
    });
    const startPt: Point = { x: timeToX(15, vp), y: priceToY(150, vp) };
    dm.select(id);
    dm.setModifiers({ ctrl: false, shift: true });
    dm.onPointerDown(startPt, vp);
    dm.onPointerMove({ x: startPt.x + 50, y: startPt.y + 12 }, vp);
    dm.onPointerUp();

    const moved = dm.getDrawings().find((d) => d.id === id)!;
    expect(moved.anchors[0].time).toBeGreaterThan(10);
    expect(moved.anchors[0].price).toBeCloseTo(150, 8);
    expect(moved.anchors[1].price).toBeCloseTo(150, 8);

    const startVert: Point = { x: timeToX(moved.anchors[0].time, vp) + 50, y: priceToY(150, vp) };
    dm.onPointerDown(startVert, vp);
    dm.onPointerMove({ x: startVert.x + 10, y: startVert.y - 60 }, vp);
    dm.onPointerUp();
    const movedVert = dm.getDrawings().find((d) => d.id === id)!;
    expect(movedVert.anchors[0].time).toBe(moved.anchors[0].time);
    expect(movedVert.anchors[0].price).toBeGreaterThan(150);
  });

  it('preserves Shift+Drag Measure on empty plot without colliding with Shift drawing constraints', () => {
    const onMeasureBegin = vi.fn();
    im.setMeasureHandlers({ begin: onMeasureBegin, move: vi.fn(), end: vi.fn() });
    dm.setActiveTool(null);
    el.dispatchEvent(new MouseEvent('mousedown', {
      button: 0, clientX: 250, clientY: 150, shiftKey: true, bubbles: true,
    }));
    expect(onMeasureBegin).toHaveBeenCalledTimes(1);
  });
});
