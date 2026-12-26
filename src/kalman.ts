export type TrendDirection = 1 | -1;

export interface KalmanState {
  level: number;
  velocity: number;
  direction: TrendDirection;
  atr: number;
  initialized: boolean;
  trueRangeSeed: number[];
}

export interface Candle {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

const RESPONSIVENESS = 0.015;
const ATR_LENGTH = 14;
const DEAD_BAND = 0.10;

export function kalmanGains(lambda = RESPONSIVENESS): [number, number] {
  const r = (4 + lambda - Math.sqrt(8 * lambda + lambda * lambda)) / 4;
  const a = 1 - r * r;
  const b = 2 * (2 - a) - 4 * Math.sqrt(1 - a);
  return [a, b];
}

export function createKalmanState(): KalmanState {
  return {
    level: Number.NaN,
    velocity: 0,
    direction: 1,
    atr: Number.NaN,
    initialized: false,
    trueRangeSeed: [],
  };
}

export function updateKalman(
  state: KalmanState,
  candle: Candle,
  previousCandles: Candle[],
): KalmanState {
  if (!state.initialized) {
    state.level = candle.close;
    state.initialized = true;
  } else {
    const predicted = state.level + state.velocity;
    const residual = candle.close - predicted;
    const [a, b] = kalmanGains();
    state.level = predicted + a * residual;
    state.velocity += b * residual;
  }

  const previousClose = previousCandles.at(-1)?.close;
  const trueRange = Math.max(
    candle.high - candle.low,
    previousClose === undefined ? 0 : Math.abs(candle.high - previousClose),
    previousClose === undefined ? 0 : Math.abs(candle.low - previousClose),
  );

  if (Number.isNaN(state.atr)) {
    state.trueRangeSeed.push(trueRange);
    if (state.trueRangeSeed.length === ATR_LENGTH) {
      state.atr = state.trueRangeSeed.reduce((sum, value) => sum + value, 0) / ATR_LENGTH;
      state.trueRangeSeed = [];
    }
  } else {
    state.atr = (state.atr * (ATR_LENGTH - 1) + trueRange) / ATR_LENGTH;
  }

  if (!Number.isNaN(state.atr)) {
    if (state.direction === 1 && state.velocity < -DEAD_BAND * state.atr) {
      state.direction = -1;
    } else if (state.direction === -1 && state.velocity > DEAD_BAND * state.atr) {
      state.direction = 1;
    }
  }

  return state;
}
