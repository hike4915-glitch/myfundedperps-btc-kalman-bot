export interface Config {
  environment: "sandbox" | "live";
  apiKey: string;
  accountId: string;
  apiBaseUrl: string;
  marketId: string;
  leverage: number;
  marginMode: "cross" | "isolated";
  accountFraction: number;
  tradingEnabled: boolean;
  candleUrl: string;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function number(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid numeric environment variable: ${name}`);
  return parsed;
}

export function loadConfig(): Config {
  const environment = process.env.ENVIRONMENT === "live" ? "live" : "sandbox";
  const apiKey = required("MFP_API_KEY");
  const expectedKeyPrefix = environment === "sandbox" ? "fp_test_" : "fp_live_";
  if (!apiKey.startsWith(expectedKeyPrefix)) {
    throw new Error(`API key for ${environment} must start with ${expectedKeyPrefix}`);
  }

  return {
    environment,
    apiKey,
    accountId: process.env.MFP_ACCOUNT_ID?.trim() || "all",
    apiBaseUrl: process.env.MFP_API_BASE_URL ?? (
      environment === "sandbox"
        ? "https://sandbox.myfundedperpetuals.com"
        : "https://developers.myfundedperpetuals.com"
    ),
    marketId: process.env.MFP_MARKET_ID ?? "binance|BTCUSDT",
    leverage: number("LEVERAGE", 1),
    marginMode: process.env.MARGIN_MODE === "isolated" ? "isolated" : "cross",
    accountFraction: number("ACCOUNT_FRACTION", 1),
    tradingEnabled: process.env.TRADING_ENABLED === "true",
    candleUrl: process.env.BTC_CANDLE_URL ?? "https://fapi.binance.com/fapi/v1/klines",
  };
}
