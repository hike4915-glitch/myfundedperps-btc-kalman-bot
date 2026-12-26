export interface Config {
  environment: "sandbox" | "live";
  apiKey: string;
  accountId: string;
  apiBaseUrl: string;
  marketId: string;
  leverage: 1 | 2;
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

  const leverage = number("LEVERAGE", 1);
  if (leverage !== 1 && leverage !== 2) {
    throw new Error("LEVERAGE must be set to 1 or 2.");
  }
  const accountFraction = number("ACCOUNT_FRACTION", 0.98);
  if (accountFraction !== 0.98) {
    throw new Error("ACCOUNT_FRACTION is fixed at 0.98 (98% of account balance).");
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
    leverage,
    marginMode: process.env.MARGIN_MODE === "isolated" ? "isolated" : "cross",
    accountFraction,
    tradingEnabled: process.env.TRADING_ENABLED === "true",
    candleUrl: process.env.BTC_CANDLE_URL ?? "https://fapi.binance.com/fapi/v1/klines",
  };
}
