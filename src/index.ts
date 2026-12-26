import { loadConfig } from "./config.js";
import { fetchClosedCandles } from "./binance-candles.js";
import { TradingEngine } from "./trading-engine.js";
import { MfpApiError, MyFundedPerpsClient, RateLimitError } from "./mfp-client.js";

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.environment === "live" && config.tradingEnabled) {
    throw new Error("Live trading is blocked until the OpenAPI endpoints are configured and verified.");
  }
  if (config.marginMode !== "cross") {
    throw new Error("This project is configured for cross margin only.");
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
      } else if (error instanceof MfpApiError) {
        engine.haltTradingAfterApiError();
        console.error("Trading has been halted after a MyFundedPerps API error. Fix the API configuration and restart the worker.");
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
