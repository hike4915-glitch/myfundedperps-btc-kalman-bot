import assert from "node:assert/strict";
import test from "node:test";
import { MfpApiError, MyFundedPerpsClient, RateLimitError } from "../src/mfp-client.js";

test("pauses API requests for the cooldown returned by a 429 response", async () => {
  const originalFetch = globalThis.fetch;
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return new Response(
      JSON.stringify({
        error: {
          code: "rate_limited",
          message: "Try again in 2527 seconds",
        },
      }),
      { status: 429 },
    );
  };

  try {
    const client = new MyFundedPerpsClient("https://sandbox.myfundedperpetuals.com", "test-key");
    await assert.rejects(client.listAccounts(), RateLimitError);
    await assert.rejects(client.listAccounts(), RateLimitError);
    assert.equal(requestCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("surfaces non-rate-limited API errors with their HTTP status", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    JSON.stringify({ error: { code: "account_not_found", message: "Account not found." } }),
    { status: 404 },
  );

  try {
    const client = new MyFundedPerpsClient("https://sandbox.myfundedperpetuals.com", "test-key");
    await assert.rejects(client.getPositions("missing-account", "binance|BTCUSDT"), (error) =>
      error instanceof MfpApiError && error.statusCode === 404,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
