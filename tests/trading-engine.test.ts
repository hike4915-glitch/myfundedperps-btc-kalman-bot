import assert from "node:assert/strict";
import test from "node:test";
import type { Config } from "../src/config.js";
import type { Candle } from "../src/kalman.js";
import type {
  Account,
  Market,
  OpenOrderRequest,
  Position,
  Quote,
  TradingClient,
} from "../src/mfp-client.js";
import { TradingEngine } from "../src/trading-engine.js";

class FakeTradingClient implements TradingClient {
  positions: Position[] = [];
  readonly opened: OpenOrderRequest[] = [];
  readonly reversed: string[] = [];

  async getAccount(accountId: string): Promise<Account> {
    return { id: accountId, balance: 1000, risk: { available_balance: 1000 } };
  }

  async getMarket(marketId: string): Promise<Market> {
    return {
      market_id: marketId,
      size_decimals: 3,
      size_step: 0.001,
      min_size: 0.001,
      min_notional: 10,
      max_leverage: 20,
      trading_enabled: true,
      reduce_only: false,
    };
  }

  async getQuote(_marketId: string, _side?: "buy" | "sell", _size?: number): Promise<Quote> {
    return { mid: 50_000, bid: 49_999, ask: 50_001, estimated_fill_price: 50_000 };
  }

  async getPositions(_accountId: string, _marketId: string): Promise<Position[]> {
    return this.positions;
  }

  async openMarketOrder(request: OpenOrderRequest): Promise<unknown> {
    this.opened.push(request);
    this.positions = [{
      id: "position-1",
      account_id: request.accountId,
      market_id: request.marketId,
      side: request.side === "buy" ? "long" : "short",
      size: request.quantity,
      leverage: request.leverage,
      margin_mode: request.marginMode,
    }];
    return {};
  }

  async reversePosition(positionId: string, _expectedPrice: number, _clientOrderId: string): Promise<unknown> {
    this.reversed.push(positionId);
    const current = this.positions[0];
    if (current) {
      this.positions = [{
        ...current,
        side: current.side === "long" ? "short" : "long",
      }];
    }
    return {};
  }
}

const config: Config = {
  environment: "sandbox",
  apiKey: "test-key",
  accountId: "account-1",
  apiBaseUrl: "https://sandbox.myfundedperpetuals.com",
  marketId: "binance|BTCUSDT",
  leverage: 1,
  marginMode: "cross",
  accountFraction: 1,
  tradingEnabled: true,
  candleUrl: "https://fapi.binance.com/fapi/v1/klines",
};

function candles(count: number, reverseAt = Number.POSITIVE_INFINITY): Candle[] {
  let close = 50_000;
  return Array.from({ length: count }, (_, index) => {
    close += index < reverseAt ? 20 : -100;
    return {
      openTime: index * 300_000,
      closeTime: index * 300_000 + 299_999,
      open: close - 10,
      high: close + 20,
      low: close - 20,
      close,
    };
  });
}

test("opens in the startup trend using 100% allocation at 1x", async () => {
  const client = new FakeTradingClient();
  const engine = new TradingEngine(config, client);
  const direction = await engine.processClosedCandles(candles(60));

  assert.equal(direction, 1);
  assert.equal(client.opened.length, 1);
  assert.equal(client.opened[0]?.side, "buy");
  assert.equal(client.opened[0]?.quantity, 0.02);
  assert.equal(client.opened[0]?.leverage, 1);
  assert.equal(client.opened[0]?.marginMode, "cross");
});

test("reverses once when the 5-minute Kalman direction flips", async () => {
  const client = new FakeTradingClient();
  const engine = new TradingEngine(config, client);
  await engine.processClosedCandles(candles(60));
  const direction = await engine.processClosedCandles(candles(75, 60));

  assert.equal(direction, -1);
  assert.deepEqual(client.reversed, ["position-1"]);
  assert.equal(client.positions[0]?.side, "short");
});
