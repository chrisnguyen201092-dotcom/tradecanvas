import type { CrosshairCursor } from '@tradecanvas/commons';

/** The pointer's looks over the chart, in the order a menu lists them. */
export const CROSSHAIR_CURSORS: readonly CrosshairCursor[] = ['cross', 'horizontal', 'vertical', 'dot', 'arrow', 'demonstration'];

/** Whether `value` is one of the pointer's looks (a saved setting, a host's option). */
export function isCrosshairCursor(value: unknown): value is CrosshairCursor {
  return typeof value === 'string' && (CROSSHAIR_CURSORS as readonly string[]).includes(value);
}

/** The dot cursor's image, in CSS px: big enough to find, small enough not to hide a candle. */
const DOT_SIZE = 9;
const DOT_RADIUS = 3;
/** The ring in the chart's background colour keeps the dot visible on a candle of its own colour. */
const DOT_RING = 1.5;
const DEMO_SPOTLIGHT_SIZE = 18;
const DEMO_SPOTLIGHT_COLOR = '#ef4444';

/** A colour for an SVG attribute: what could close the attribute or the tag is left out. */
function svgColor(color: string): string {
  return color.replace(/['"<>&]/g, '');
}

/**
 * The CSS cursor over the chart for a cursor kind: the crosshair, horizontal/vertical
 * axis-locked crosshairs, a dot in the crosshair's colour ringed in the background's,
 * the arrow, or a red demonstration spotlight.
 */
export function idleCssCursor(kind: CrosshairCursor, color: string, ring: string): string {
  if (kind === 'arrow') return 'default';
  if (kind === 'cross') return 'crosshair';
  if (kind === 'horizontal') {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='17' height='17'>`
      + `<line x1='1' y1='8.5' x2='16' y2='8.5' stroke='${svgColor(ring)}' stroke-width='3'/>`
      + `<line x1='1' y1='8.5' x2='16' y2='8.5' stroke='${svgColor(color)}' stroke-width='1.5'/>`
      + `<circle cx='8.5' cy='8.5' r='2' fill='${svgColor(color)}'/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 8 8, crosshair`;
  }
  if (kind === 'vertical') {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='17' height='17'>`
      + `<line x1='8.5' y1='1' x2='8.5' y2='16' stroke='${svgColor(ring)}' stroke-width='3'/>`
      + `<line x1='8.5' y1='1' x2='8.5' y2='16' stroke='${svgColor(color)}' stroke-width='1.5'/>`
      + `<circle cx='8.5' cy='8.5' r='2' fill='${svgColor(color)}'/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 8 8, crosshair`;
  }
  if (kind === 'demonstration') {
    const centre = DEMO_SPOTLIGHT_SIZE / 2;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${DEMO_SPOTLIGHT_SIZE}' height='${DEMO_SPOTLIGHT_SIZE}'>`
      + `<circle cx='${centre}' cy='${centre}' r='7' fill='${DEMO_SPOTLIGHT_COLOR}' fill-opacity='0.24' stroke='${DEMO_SPOTLIGHT_COLOR}' stroke-width='1.2'/>`
      + `<circle cx='${centre}' cy='${centre}' r='3' fill='${DEMO_SPOTLIGHT_COLOR}' stroke='${svgColor(ring)}' stroke-width='1'/></svg>`;
    const hotspot = Math.floor(centre);
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotspot} ${hotspot}, crosshair`;
  }
  const centre = DOT_SIZE / 2;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${DOT_SIZE}' height='${DOT_SIZE}'>`
    + `<circle cx='${centre}' cy='${centre}' r='${DOT_RADIUS}' fill='${svgColor(color)}' stroke='${svgColor(ring)}' stroke-width='${DOT_RING}'/></svg>`;
  const hotspot = Math.floor(centre);
  // A browser that refuses the image shows the crosshair.
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotspot} ${hotspot}, crosshair`;
}
