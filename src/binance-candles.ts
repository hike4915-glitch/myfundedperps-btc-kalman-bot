import type { Candle } from "./kalman.js";

export async function fetchClosedCandles(url: string, limit = 500): Promise<Candle[]> {
  const requestUrl = new URL(url);
  requestUrl.searchParams.set("symbol", "BTCUSDT");
  requestUrl.searchParams.set("interval", "5m");
  requestUrl.searchParams.set("limit", String(limit));

  const response = await fetch(requestUrl, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    throw new Error(`Binance candle request failed (${response.status})`);
  }

  const rows = await response.json() as unknown[];
  const now = Date.now();
  const candles: Candle[] = [];

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const closeTime = Number(row[6]);
    if (!Number.isFinite(closeTime) || closeTime >= now) continue;
    candles.push({
      openTime: Number(row[0]),
      closeTime,
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
    });
  }
  return candles;
}
