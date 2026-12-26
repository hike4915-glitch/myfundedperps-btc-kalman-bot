import type { Config } from "./config.js";
import type { TradingClient } from "./mfp-client.js";
import type { Candle, TrendDirection } from "./kalman.js";
import { KalmanIndicator } from "./indicator.js";

export interface EngineStatus {
  running: boolean;
  tradingEnabled: boolean;
  environment: string;
  accountId: string;
  apiBaseUrl: string;
  marketId: string;
  direction: TrendDirection | null;
  lastClosedCandle: number | null;
  lastAction: string;
  lastError: string | null;
  startupOpeningPerformed: boolean;
}

export class TradingEngine {
  private readonly indicator = new KalmanIndicator();
  private direction: TrendDirection | null = null;
  private lastClosedCandle: number | null = null;
  private lastAction = "Starting";
  private lastError: string | null = null;
  private startupOpeningPerformed = false;
  private tradingHalted = false;

  constructor(
    private readonly config: Config,
    private readonly client: TradingClient,
  ) {}

  async processClosedCandles(candles: Candle[]): Promise<TrendDirection> {
    if (candles.length === 0) throw new Error("No closed 5-minute candles received");

    if (this.lastClosedCandle === null) {
      const latest = candles[candles.length - 1];
      if (!latest) throw new Error("Latest 5-minute candle is missing");
      const latestDirection = this.indicator.reset(candles);
      if (latestDirection === null) throw new Error("Kalman direction could not be calculated");
      if (this.isTradingEnabled() && !this.startupOpeningPerformed) {
        await this.reconcileDirection(
          latestDirection,
          `kalman-start-${this.config.marketId}-${latest.openTime}`,
        );
      }
      this.startupOpeningPerformed = true;
      this.lastAction = this.tradingHalted
        ? "Trading halted after a MyFundedPerps API error; fix the API configuration and restart the worker"
        : this.config.tradingEnabled
          ? `Startup aligned to ${latestDirection === 1 ? "LONG" : "SHORT"}`
          : `Startup direction detected ${latestDirection === 1 ? "LONG" : "SHORT"}; trading disabled`;
      this.lastClosedCandle = latest.openTime;
      this.direction = latestDirection;
      return latestDirection;
    }

    const lastIndex = candles.findIndex((candle) => candle.openTime === this.lastClosedCandle);
    if (lastIndex < 0) {
      throw new Error("Last processed candle is no longer in feed history; refusing to skip a possible flip");
    }

    for (let index = lastIndex + 1; index < candles.length; index += 1) {
      const candle = candles[index];
      if (!candle) continue;
      const previousDirection = this.direction ?? this.indicator.direction;
      const currentDirection = this.indicator.processClosedCandle(candle);

      if (currentDirection !== previousDirection) {
        if (this.isTradingEnabled()) {
          await this.reconcileDirection(
            currentDirection,
            `kalman-flip-${this.config.marketId}-${candle.openTime}-${currentDirection}`,
          );
          this.lastAction = `Reversed to ${currentDirection === 1 ? "LONG" : "SHORT"}`;
        } else if (this.tradingHalted) {
          this.lastAction = `Direction changed to ${currentDirection === 1 ? "LONG" : "SHORT"}; trading halted after a MyFundedPerps API error`;
        } else {
          this.lastAction = `Direction changed to ${currentDirection === 1 ? "LONG" : "SHORT"}; trading disabled`;
        }
      }

      this.lastClosedCandle = candle.openTime;
      this.direction = currentDirection;
    }

    return this.direction ?? this.indicator.direction;
  }

  private floorSize(rawSize: number, step: number, decimals: number): number {
    return Number((Math.floor(rawSize / step) * step).toFixed(decimals));
  }

  private async reconcileDirection(direction: TrendDirection, clientOrderId: string): Promise<void> {
    if (this.config.accountId === "all") {
      const accounts = await this.client.listAccounts();
      if (accounts.length === 0) throw new Error("No active sandbox accounts are accessible to this API key");
      for (const account of accounts) {
        await this.reconcileAccountDirection(account.id, direction, `${clientOrderId}-${account.id}`);
      }
      this.lastAction = `Aligned ${accounts.length} active sandbox account(s) to ${direction === 1 ? "LONG" : "SHORT"}`;
      return;
    }
    await this.reconcileAccountDirection(this.config.accountId, direction, clientOrderId);
  }

  private async reconcileAccountDirection(
    accountId: string,
    direction: TrendDirection,
    clientOrderId: string,
  ): Promise<void> {
    const positions = await this.client.getPositions(accountId, this.config.marketId);
    if (positions.length > 1) throw new Error("Found multiple positions for the configured BTC perpetual market");

    const position = positions[0];
    if (position) {
      if (position.leverage !== this.config.leverage || position.margin_mode !== this.config.marginMode) {
        throw new Error("Existing BTC perpetual position does not use the configured leverage and cross-margin settings");
      }
      const alreadyAligned =
        (direction === 1 && position.side === "long") ||
        (direction === -1 && position.side === "short");
      if (alreadyAligned) {
        this.lastAction = `Existing position already ${position.side.toUpperCase()}`;
        return;
      }
      const quote = await this.client.getQuote(
        this.config.marketId,
        direction === 1 ? "buy" : "sell",
        position.size,
      );
      if (quote.fillable !== true) throw new Error("MyFundedPerps returned an unfillable reversal quote");
      const expectedPrice = quote.mid;
      if (!expectedPrice) throw new Error("No usable execution quote for reversing the open position");
      await this.client.reversePosition(position.id, expectedPrice, clientOrderId);
      return;
    }

    const [account, market, quote] = await Promise.all([
      this.client.getAccount(accountId),
      this.client.getMarket(this.config.marketId),
      this.client.getQuote(this.config.marketId),
    ]);
    const price = quote.mid;
    if (!price) throw new Error("No usable execution quote for opening a position");
    if (market.trading_enabled === false) throw new Error("Configured BTC perpetual market is disabled");
    if (market.reduce_only === true) throw new Error("Configured BTC perpetual market is reduce-only");
    if (market.max_leverage < this.config.leverage) throw new Error("Market leverage cap is below configured leverage");

    const accountEquity = account.risk?.equity;
    if (
      account.risk?.marks_complete !== true ||
      typeof accountEquity !== "number" ||
      !Number.isFinite(accountEquity) ||
      accountEquity <= 0
    ) {
      throw new Error("Account equity is unavailable or its market marks are incomplete");
    }
    const allocatedMargin = accountEquity * this.config.accountFraction;
    const availableBalance = account.risk.available_balance;
    if (!Number.isFinite(availableBalance) || availableBalance < allocatedMargin) {
      throw new Error("Available margin is below the configured 98% total-equity allocation");
    }
    const size = this.floorSize(
      (allocatedMargin * this.config.leverage) / price,
      market.size_step,
      market.size_decimals,
    );
    if (size < market.min_size) throw new Error("Calculated size is below the market minimum size");
    if (size * price < market.min_notional) throw new Error("Calculated notional is below the market minimum");

    const side = direction === 1 ? "buy" : "sell";
    const sizedQuote = await this.client.getQuote(this.config.marketId, side, size);
    if (sizedQuote.fillable !== true) throw new Error("MyFundedPerps returned an unfillable opening quote");
    const expectedPrice = sizedQuote.mid;
    if (!expectedPrice) throw new Error("No usable sized execution quote for opening a position");

    await this.client.openMarketOrder({
      accountId,
      marketId: this.config.marketId,
      side,
      quantity: size,
      leverage: this.config.leverage,
      marginMode: this.config.marginMode,
      clientOrderId,
    }, expectedPrice);
  }

  getStatus(): EngineStatus {
    return {
      running: true,
      tradingEnabled: this.isTradingEnabled(),
      environment: this.config.environment,
      accountId: this.config.accountId,
      apiBaseUrl: this.config.apiBaseUrl,
      marketId: this.config.marketId,
      direction: this.direction,
      lastClosedCandle: this.lastClosedCandle,
      lastAction: this.lastAction,
      lastError: this.lastError,
      startupOpeningPerformed: this.startupOpeningPerformed,
    };
  }

  recordError(error: unknown): void {
    this.lastError = error instanceof Error ? error.message : String(error);
  }

  haltTradingAfterApiError(): void {
    this.tradingHalted = true;
    this.lastAction = "Trading halted after a MyFundedPerps API error; fix the API configuration and restart the worker";
  }

  private isTradingEnabled(): boolean {
    return this.config.tradingEnabled && !this.tradingHalted;
  }
}
