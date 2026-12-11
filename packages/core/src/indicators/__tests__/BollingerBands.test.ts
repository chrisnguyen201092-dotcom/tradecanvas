import { describe, it, expect } from 'vitest';
import { BollingerBandsIndicator } from '../overlay/BollingerBands.js';
import { bars, indicatorConfig } from './fixtures.js';

describe('BollingerBandsIndicator', () => {
  const bb = new BollingerBandsIndicator();

  it('returns empty output when data length < period', () => {
    const data = bars([1, 2, 3]);
    const { values } = bb.calculate(
      data,
      indicatorConfig('bb', { period: 20, stdDev: 2 }),
    );
    expect(values.size).toBe(0);
  });

  it('first non-null index equals period - 1', () => {
    const data = bars(Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i / 3)));
    const { series } = bb.calculate(data, indicatorConfig('bb', { period: 10, stdDev: 2 }));
    expect(series!.findIndex((v) => v !== null)).toBe(9);
  });

  it('on a flat series the bands collapse onto the middle band', () => {
    const data = bars(Array(40).fill(100));
    const { series } = bb.calculate(data, indicatorConfig('bb', { period: 20, stdDev: 2 }));
    const last = series![data.length - 1]!;
    expect(last.middle!).toBeCloseTo(100);
    expect(last.upper!).toBeCloseTo(100, 6);
    expect(last.lower!).toBeCloseTo(100, 6);
  });

  it('matches the closed-form result on a known sample', () => {
    // closes [2, 4, 4, 4, 5, 5, 7, 9] with period 8: mean = 5, popStdDev = 2.
    const data = bars([2, 4, 4, 4, 5, 5, 7, 9]);
    const { series } = bb.calculate(data, indicatorConfig('bb', { period: 8, stdDev: 2 }));
    const v = series![7]!;
    expect(v.middle!).toBeCloseTo(5);
    expect(v.upper!).toBeCloseTo(9);
    expect(v.lower!).toBeCloseTo(1);
  });

  it('preserves upper > middle > lower on noisy data', () => {
    const data = bars(Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i) * 4));
    const { series } = bb.calculate(data, indicatorConfig('bb', { period: 20, stdDev: 2 }));
    const last = series![data.length - 1]!;
    expect(last.upper!).toBeGreaterThan(last.middle!);
    expect(last.middle!).toBeGreaterThan(last.lower!);
  });

  it('matches an independent shifted-variance mathematical oracle across constant, non-default multipliers, high-price/small-variance, and NaN/Infinity recovery in both calculate() and update() for series and values map', () => {
    const oracle = (closes: readonly number[], period: number, mult: number) => {
      const out: Array<{ upper: number; middle: number; lower: number } | null> = new Array(closes.length).fill(null);
      for (let i = period - 1; i < closes.length; i += 1) {
        const start = i - period + 1;
        const base = closes[start];
        if (!Number.isFinite(base)) { out[i] = null; continue; }
        let shiftedSum = 0;
        let ok = true;
        for (let j = start; j <= i; j += 1) {
          const c = closes[j];
          if (!Number.isFinite(c)) { ok = false; break; }
          shiftedSum += c - base;
        }
        if (!ok) { out[i] = null; continue; }
        const shiftedMean = shiftedSum / period;
        const middle = base + shiftedMean;
        let sq = 0;
        for (let j = start; j <= i; j += 1) {
          const d = closes[j] - base - shiftedMean;
          sq += d * d;
        }
        const sd = Math.sqrt(sq / period);
        out[i] = { middle, upper: middle + mult * sd, lower: middle - mult * sd };
      }
      return out;
    };

    const verify = (label: string, closes: readonly number[], period: number, stdDev: number, resumeFrom: number, tol = 1e-12) => {
      const data = bars([...closes]);
      const cfg = indicatorConfig('bb', { period, stdDev });
      const expected = oracle(closes, period, stdDev);

      const full = bb.calculate(data, cfg);
      const prefix = bb.calculate(data.slice(0, resumeFrom), cfg);
      const inc = bb.update!(data, cfg, prefix, resumeFrom);
      expect(inc, `${label}: update() should resume`).not.toBeNull();

      let compared = 0;
      for (const [mode, out] of [['calculate', full], ['update', inc!]] as const) {
        expect(out.series!.length, `${label}:${mode} length`).toBe(expected.length);
        for (let i = 0; i < expected.length; i += 1) {
          const e = expected[i];
          const a = out.series![i];
          const t = data[i].time;
          if (e === null) {
            expect(a, `${label}:${mode}[${i}] must be strictly null`).toBeNull();
            expect(out.values.has(t), `${label}:${mode}[${i}] values map must omit null bar`).toBe(false);
            expect(out.values.get(t), `${label}:${mode}[${i}] values.get must be undefined`).toBeUndefined();
          } else {
            expect(a, `${label}:${mode}[${i}] must be non-null`).not.toBeNull();
            expect(out.values.has(t), `${label}:${mode}[${i}] values map must contain bar`).toBe(true);
            const mv = out.values.get(t)!;
            for (const k of ['upper', 'middle', 'lower'] as const) {
              expect(Number.isFinite(a![k] as number), `${label}:${mode}.${k}[${i}] finite`).toBe(true);
              expect(Math.abs((a![k] as number) - e[k]), `${label}:${mode}.${k}[${i}] diff`).toBeLessThanOrEqual(tol);
              expect(Math.abs((mv[k] as number) - e[k]), `${label}:${mode}.values.${k}[${i}] diff`).toBeLessThanOrEqual(tol);
            }
            if (mode === 'calculate') compared += 1;
          }
        }
      }
      expect(compared).toBeGreaterThan(0);
    };

    // 1. Constant values
    verify('constant', Array(40).fill(42_000), 10, 2.5, 25, 0);
    // 2. Non-default multipliers on closed-form series
    verify('mult-2.5', [2, 4, 4, 4, 5, 5, 7, 9, 2, 4, 4, 4, 5, 5, 7, 9], 8, 2.5, 10);
    verify('mult-1.5', [2, 4, 4, 4, 5, 5, 7, 9, 2, 4, 4, 4, 5, 5, 7, 9], 8, 1.5, 10);
    // 3. High-price / tiny-variance catastrophic cancellation stress test (1e7 + [0, 1])
    verify('high-price-small-var', Array.from({ length: 60 }, (_, i) => 10_000_000 + (i % 2)), 20, 2.5, 35);
    // 4. Invalid-window recovery (NaN, +Infinity, -Infinity -> strict null & absent from values map -> exact recovery)
    const noisy = Array.from({ length: 45 }, (_, i) => 42_000 + (i % 5) * 2);
    noisy[10] = Number.NaN;
    noisy[22] = Number.POSITIVE_INFINITY;
    noisy[33] = Number.NEGATIVE_INFINITY;
    verify('invalid-window-recovery', noisy, 5, 2.5, 18);
  });
});
