import { createKalmanState, updateKalman, type Candle, type TrendDirection } from "./kalman.js";

export class KalmanIndicator {
  private state = createKalmanState();
  private history: Candle[] = [];

  reset(candles: Candle[]): TrendDirection | null {
    this.state = createKalmanState();
    this.history = [];
    let direction: TrendDirection | null = null;
    for (const candle of candles) {
      direction = this.processClosedCandle(candle);
    }
    return direction;
  }

  processClosedCandle(candle: Candle): TrendDirection {
    this.state = updateKalman(this.state, candle, this.history);
    this.history.push(candle);
    if (this.history.length > 500) this.history.shift();
    return this.state.direction;
  }

  get direction(): TrendDirection {
    return this.state.direction;
  }
}
