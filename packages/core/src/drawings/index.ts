export { DrawingBase, lineSpace, type LineSpace } from './DrawingBase.js';
export { DrawingManager } from './DrawingManager.js';
export type { DrawingPatch, DrawingOrderMove } from './DrawingManager.js';
export { DrawingRenderer } from './DrawingRenderer.js';
export { drawingAxisSpan, type AxisSpan, type AxisExtent } from './axisSpan.js';
export { findDominantSwing } from './autoFib.js';
export { snapToBar, snapToValues, MAGNET_REACH_PX, type MagnetMode } from './magnetSnap.js';
export { cubicBezierPoints, drawBezierControlHandles, drawAnchorHandles } from './handles.js';
export * from './tools/index.js';
