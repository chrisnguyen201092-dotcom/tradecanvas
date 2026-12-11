import type { IndicatorDescriptor, DataSeries, IndicatorConfig, IndicatorOutput, IndicatorValue } from '@tradecanvas/commons';
import { IndicatorBase } from '../IndicatorBase.js';
import { IndicatorValueMap } from '../IndicatorValueMap.js';
import { getIntParam, getNumberParam } from '../params.js';

export class BollingerBandsIndicator extends IndicatorBase {
  descriptor: IndicatorDescriptor = {
    id: 'bb',
    name: 'Bollinger Bands',
    placement: 'overlay' as const,
    defaultConfig: { period: 20, stdDev: 2, source: 'close' },
    shortName: 'BB',
    inputs: { source: { source: true }, period: { kind: 'int', min: 1 }, stdDev: { kind: 'number', min: 0.1, step: 0.1 } },
    fills: [{ between: ['upper', 'lower'], color: 0, opacity: 0.1 }],
    plots: [
      { key: 'upper', title: 'Upper', color: 0 },
      { key: 'middle', title: 'Basis', color: 1 },
      { key: 'lower', title: 'Lower', color: 0 },
    ],
  };

  private computeWindow(data: DataSeries, endIndex: number, period: number, stdDevMult: number): IndicatorValue | null {
    const start = endIndex - period + 1;
    let sum = 0;
    for (let j = start; j <= endIndex; j++) {
      const c = data[j].close;
      if (!Number.isFinite(c)) return null;
      sum += c;
    }
    const sma = sum / period;
    // Two-pass centered variance avoids catastrophic cancellation (sumSq - sma^2) at high futures prices.
    let devSq = 0;
    for (let j = start; j <= endIndex; j++) {
      const d = data[j].close - sma;
      devSq += d * d;
    }
    const stdDev = Math.sqrt(Math.max(0, devSq / period));
    return {
      middle: sma,
      upper: sma + stdDevMult * stdDev,
      lower: sma - stdDevMult * stdDev,
    };
  }

  calculate(data: DataSeries, config: IndicatorConfig): IndicatorOutput {
    const period = getIntParam(config, 'period', 20, 1);
    const stdDevMult = getNumberParam(config, 'stdDev', 2);
    const values = new IndicatorValueMap();
    const series: (IndicatorValue | null)[] = new Array(data.length).fill(null);

    for (let i = period - 1; i < data.length; i++) {
      const val = this.computeWindow(data, i, period, stdDevMult);
      if (val !== null) {
        values.set(data[i].time, val);
        series[i] = val;
      }
    }
    return { values, series };
  }

  update(data: DataSeries, config: IndicatorConfig, prev: IndicatorOutput, from: number): IndicatorOutput | null {
    if (!this.canResume(data, prev, from)) return null;
    const period = getIntParam(config, 'period', 20, 1);
    const stdDevMult = getNumberParam(config, 'stdDev', 2);
    for (let i = from; i < data.length; i++) {
      if (i < period - 1) { this.writePoint(prev, data, i, null); continue; }
      this.writePoint(prev, data, i, this.computeWindow(data, i, period, stdDevMult));
    }
    return prev;
  }
}
