import { loadConfig } from "./config.js";
import { fetchClosedCandles } from "./binance-candles.js";
import { TradingEngine } from "./trading-engine.js";
import { MyFundedPerpsClient, RateLimitError } from "./mfp-client.js";

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.environment === "live" && config.tradingEnabled) {
    throw new Error("Live trading is blocked until the OpenAPI endpoints are configured and verified.");
  }
  if (config.leverage !== 1) {
    throw new Error("This project is configured for 1x leverage only.");
  }
  if (config.marginMode !== "cross") {
    throw new Error("This project is configured for cross margin only.");
  }
  if (config.accountFraction !== 1) {
    throw new Error("This project is configured to use 100% of account allocation.");
  }

  const client = new MyFundedPerpsClient(config.apiBaseUrl, config.apiKey);
  const engine = new TradingEngine(config, client);

  const pollIntervalMs = 10_000;
  const run = async () => {
    let nextDelayMs = pollIntervalMs;
    try {
      const candles = await fetchClosedCandles(config.candleUrl);
      await engine.processClosedCandles(candles);
      console.log(engine.getStatus());
    } catch (error) {
      engine.recordError(error);
      console.error(error);
      if (error instanceof RateLimitError) {
        nextDelayMs = error.retryAfterMs;
        console.error(`Pausing the worker for ${Math.ceil(nextDelayMs / 1000)} seconds before retrying.`);
      }
    }
    setTimeout(run, nextDelayMs);
  };

  await run();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
