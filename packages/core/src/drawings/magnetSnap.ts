import type { AnchorPoint, OHLCBar, ViewportState } from '@tradecanvas/commons';
import { priceToY, timestampToBarIndex } from '../viewport/ScaleMapping.js';

/** 'magnet' snaps an anchor to the nearest open, high, low or close within reach; 'strong' always does. */
export type MagnetMode = 'none' | 'magnet' | 'strong';

/** How near (px) the weak magnet has to be to a price to snap to it (`M-CORE-DI-005`). */
export const MAGNET_REACH_PX = 22;

/**
 * Snap a point to the closest high, low, close or open (tie precedence H > L > C > O)
 * of the bar under it, plus optional extra values (e.g. main-pane overlay indicators).
 * `time` is a timestamp when `viewport.data` is set, else a bar index; the
 * result uses the same. Past either end of the bars there is nothing to snap
 * to and the point stays where it was placed (a target in the empty future).
 * Out of the weak magnet's reach, only the time snaps to the bar.
 */
export function snapToBar(
  time: number,
  price: number,
  mode: MagnetMode,
  bars: readonly OHLCBar[],
  viewport?: ViewportState,
  extraValuesAt?: (barIndex: number) => readonly number[],
): AnchorPoint {
  return snapToValues(
    time,
    price,
    mode,
    bars,
    (i) => {
      const ohlc = [bars[i].high, bars[i].low, bars[i].close, bars[i].open];
      const extra = extraValuesAt?.(i);
      return extra && extra.length > 0 ? [...ohlc, ...extra] : ohlc;
    },
    viewport,
  );
}

/**
 * Snap a point to the closest of `valuesAt(bar)` at the bar under it in screen-pixel
 * space (preserving equal-distance precedence order of candidates), or price-space
 * when no valid viewport height is provided. Skips non-finite values cleanly.
 */
export function snapToValues(
  time: number,
  price: number,
  mode: MagnetMode,
  bars: readonly OHLCBar[],
  valuesAt: (barIndex: number) => readonly number[],
  viewport?: ViewportState,
): AnchorPoint {
  if (mode === 'none' || bars.length === 0) return { time, price };
  const useTimestamps = !!(viewport?.data && viewport.data.length > 0);
  const idx = Math.round(useTimestamps ? timestampToBarIndex(time, bars) : time);
  if (!(idx >= 0 && idx < bars.length)) return { time, price };
  const snappedTime = useTimestamps ? bars[idx].time : idx;
  const candidates = valuesAt(idx).filter((v) => Number.isFinite(v));
  if (candidates.length === 0) return { time: snappedTime, price };

  const usePixelSpace = Boolean(viewport && viewport.chartRect.height > 0);
  const cursorY = usePixelSpace ? priceToY(price, viewport!) : Number.NaN;
  const distanceOf = (candidate: number): number =>
    usePixelSpace && Number.isFinite(cursorY)
      ? Math.abs(priceToY(candidate, viewport!) - cursorY)
      : Math.abs(price - candidate);

  let closest = candidates[0];
  let bestDist = distanceOf(closest);
  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i];
    const dist = distanceOf(candidate);
    if (dist < bestDist) {
      closest = candidate;
      bestDist = dist;
    }
  }

  if (mode === 'magnet' && usePixelSpace && bestDist > MAGNET_REACH_PX) {
    return { time: snappedTime, price };
  }
  return { time: snappedTime, price: closest };
}
