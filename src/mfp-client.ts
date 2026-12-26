export interface Position {
  id: string;
  account_id: string;
  market_id: string;
  side: "long" | "short";
  size: number;
  leverage: number;
  margin_mode: "cross" | "isolated";
}

export interface Account {
  id: string;
  balance: number;
  status?: "active" | "passed" | "failed" | "closed";
  risk?: {
    marks_complete: boolean;
    equity: number | null;
    available_balance: number;
  };
}

export interface Market {
  market_id: string;
  size_decimals: number;
  size_step: number;
  min_size: number;
  min_notional: number;
  max_leverage: number;
  trading_enabled?: boolean;
  reduce_only?: boolean;
}

export interface Quote {
  mid: number | null;
  bid: number | null;
  ask: number | null;
  fillable?: boolean;
  estimated_fill_price?: number;
}

export interface OpenOrderRequest {
  accountId: string;
  marketId: string;
  side: "buy" | "sell";
  quantity: number;
  leverage: number;
  marginMode: "cross" | "isolated";
  clientOrderId: string;
}

export interface TradingClient {
  listAccounts(): Promise<Account[]>;
  getAccount(accountId: string): Promise<Account>;
  getMarket(marketId: string): Promise<Market>;
  getQuote(marketId: string, side?: "buy" | "sell", size?: number): Promise<Quote>;
  getPositions(accountId: string, marketId: string): Promise<Position[]>;
  openMarketOrder(request: OpenOrderRequest, expectedPrice: number): Promise<unknown>;
  reversePosition(positionId: string, expectedPrice: number, clientOrderId: string): Promise<unknown>;
}

export class MfpApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "MfpApiError";
  }
}

export class RateLimitError extends MfpApiError {
  constructor(
    message: string,
    readonly retryAfterMs: number,
  ) {
    super(message, 429);
    this.name = "RateLimitError";
  }
}

export class MyFundedPerpsClient implements TradingClient {
  private rateLimitedUntil = 0;

  constructor(
    baseUrl: string,
    private readonly apiKey: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private readonly baseUrl: string;

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    const remainingCooldownMs = this.rateLimitedUntil - Date.now();
    if (remainingCooldownMs > 0) {
      throw new RateLimitError(
        `MyFundedPerps requests paused for ${Math.ceil(remainingCooldownMs / 1000)} more seconds after rate limiting`,
        remainingCooldownMs,
      );
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (!response.ok) {
      const message = `MFP ${init.method ?? "GET"} ${path} failed (${response.status}): ${text}`;
      if (response.status === 429) {
        const retryAfterHeader = Number(response.headers.get("Retry-After"));
        const retryAfterMessage = text.match(/try again in (\d+) seconds/i);
        const retryAfterSeconds =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? retryAfterHeader
            : Number(retryAfterMessage?.[1] ?? 60);
        const retryAfterMs = retryAfterSeconds * 1000 + 5000;
        this.rateLimitedUntil = Date.now() + retryAfterMs;
        throw new RateLimitError(message, retryAfterMs);
      }
      throw new MfpApiError(message, response.status);
    }
    return body;
  }

  async getAccount(accountId: string): Promise<Account> {
    const response = await this.request(`/v1/accounts/${encodeURIComponent(accountId)}`);
    return (response as { data: Account }).data;
  }

  async listAccounts(): Promise<Account[]> {
    const response = await this.request("/v1/accounts");
    return (response as { data: Account[] }).data.filter((account) =>
      account.status === "active",
    );
  }

  async getMarket(marketId: string): Promise<Market> {
    const response = await this.request(`/v1/markets/${encodeURIComponent(marketId)}`);
    return (response as { data: Market }).data;
  }

  async getQuote(marketId: string, side?: "buy" | "sell", size?: number): Promise<Quote> {
    const url = new URL(`/v1/markets/${encodeURIComponent(marketId)}/quote`, this.baseUrl);
    if (side) url.searchParams.set("side", side);
    if (size !== undefined) url.searchParams.set("size", String(size));
    const response = await this.request(`${url.pathname}${url.search}`);
    return (response as { data: Quote }).data;
  }

  async getPositions(accountId: string, marketId: string): Promise<Position[]> {
    const url = new URL("/v1/positions", this.baseUrl);
    url.searchParams.set("account_id", accountId);
    const response = await this.request(`${url.pathname}${url.search}`);
    const positions = (response as { data: Position[] }).data;
    return positions.filter((position) =>
      position.account_id === accountId && position.market_id === marketId,
    );
  }

  async openMarketOrder(request: OpenOrderRequest, expectedPrice: number): Promise<unknown> {
    return this.request("/v1/orders", {
      method: "POST",
      headers: { "Idempotency-Key": request.clientOrderId },
      body: JSON.stringify({
        client_order_id: request.clientOrderId,
        type: "market",
        account_id: request.accountId,
        market_id: request.marketId,
        side: request.side,
        size: request.quantity,
        expected_price: expectedPrice,
        leverage: request.leverage,
        margin_mode: request.marginMode,
      }),
    });
  }

  async reversePosition(
    positionId: string,
    expectedPrice: number,
    clientOrderId: string,
  ): Promise<unknown> {
    return this.request(`/v1/positions/${encodeURIComponent(positionId)}/reverse`, {
      method: "POST",
      headers: { "Idempotency-Key": clientOrderId },
      body: JSON.stringify({
        client_order_id: clientOrderId,
        expected_price: expectedPrice,
      }),
    });
  }
}
