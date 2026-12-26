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
  positionRequests = 0;
  accounts: Account[] = [{
    id: "account-1",
    balance: 1000,
    risk: { marks_complete: true, equity: 1000, available_balance: 1000 },
    status: "active",
  }];

  async listAccounts(): Promise<Account[]> {
    return this.accounts;
  }

  async getAccount(accountId: string): Promise<Account> {
    return {
      id: accountId,
      balance: 1000,
      risk: { marks_complete: true, equity: 1000, available_balance: 1000 },
    };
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

  async getQuote(_marketId: string, side?: "buy" | "sell", _size?: number): Promise<Quote> {
    return {
      mid: 50_000,
      bid: 49_999,
      ask: 50_001,
      fillable: side !== undefined,
      estimated_fill_price: 50_002,
    };
  }

  async getPositions(_accountId: string, _marketId: string): Promise<Position[]> {
    this.positionRequests += 1;
    return this.positions.filter((position) => position.account_id === _accountId);
  }

  async openMarketOrder(request: OpenOrderRequest): Promise<unknown> {
    this.opened.push(request);
    this.positions = this.positions.filter((position) => position.account_id !== request.accountId);
    this.positions.push({
      id: "position-1",
      account_id: request.accountId,
      market_id: request.marketId,
      side: request.side === "buy" ? "long" : "short",
      size: request.quantity,
      leverage: request.leverage,
      margin_mode: request.marginMode,
    });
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
  accountFraction: 0.98,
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

test("opens in the startup trend using 98% allocation at 1x", async () => {
  const client = new FakeTradingClient();
  const engine = new TradingEngine(config, client);
  const direction = await engine.processClosedCandles(candles(60));

  assert.equal(direction, 1);
  assert.equal(client.opened.length, 1);
  assert.equal(client.opened[0]?.side, "buy");
  assert.equal(client.opened[0]?.quantity, 0.019);
  assert.equal(client.opened[0]?.leverage, 1);
  assert.equal(client.opened[0]?.marginMode, "cross");
});

test("does not retry account reconciliation after trading is halted", async () => {
  const client = new FakeTradingClient();
  const engine = new TradingEngine(config, client);

  client.getPositions = async () => {
    client.positionRequests += 1;
    throw new Error("MFP GET /v1/positions failed (404): account_not_found");
  };
  await assert.rejects(engine.processClosedCandles(candles(60)), /account_not_found/);
  engine.haltTradingAfterApiError();
  await engine.processClosedCandles(candles(60));

  assert.equal(client.positionRequests, 1);
  assert.equal(client.opened.length, 0);
  const status = engine.getStatus();
  assert.equal(status.tradingEnabled, false);
  assert.equal(status.accountId, config.accountId);
  assert.equal(status.apiBaseUrl, config.apiBaseUrl);
  assert.match(status.lastAction, /trading halted/i);
});

test("opens with twice the notional when configured for 2x leverage", async () => {
  const client = new FakeTradingClient();
  const engine = new TradingEngine({ ...config, leverage: 2 }, client);
  await engine.processClosedCandles(candles(60));

  assert.equal(client.opened.length, 1);
  assert.equal(client.opened[0]?.quantity, 0.039);
  assert.equal(client.opened[0]?.leverage, 2);
});

test("sizes from documented total equity rather than realized balance", async () => {
  const client = new FakeTradingClient();
  client.getAccount = async (accountId) => ({
    id: accountId,
    balance: 1000,
    risk: { marks_complete: true, equity: 1500, available_balance: 1500 },
  });
  const engine = new TradingEngine(config, client);
  await engine.processClosedCandles(candles(60));

  assert.equal(client.opened[0]?.quantity, 0.029);
});

test("refuses to size an opening trade when equity marks are incomplete", async () => {
  const client = new FakeTradingClient();
  client.getAccount = async (accountId) => ({
    id: accountId,
    balance: 1000,
    risk: { marks_complete: false, equity: null, available_balance: 1000 },
  });
  const engine = new TradingEngine(config, client);

  await assert.rejects(engine.processClosedCandles(candles(60)), /equity is unavailable/i);
  assert.equal(client.opened.length, 0);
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

test("supports all active sandbox accounts", async () => {
  const client = new FakeTradingClient();
  client.accounts = [
    {
      id: "account-1",
      balance: 1000,
      risk: { marks_complete: true, equity: 1000, available_balance: 1000 },
      status: "active",
    },
    {
      id: "account-2",
      balance: 2000,
      risk: { marks_complete: true, equity: 2000, available_balance: 2000 },
      status: "active",
    },
  ];
  const allAccountsConfig = { ...config, accountId: "all" };
  const engine = new TradingEngine(allAccountsConfig, client);
  const direction = await engine.processClosedCandles(candles(60));

  assert.equal(direction, 1);
  assert.equal(client.opened.length, 2);
  assert.equal(client.opened[0]?.accountId, "account-1");
  assert.equal(client.opened[1]?.accountId, "account-2");
});
