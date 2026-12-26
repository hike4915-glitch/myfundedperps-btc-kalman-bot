# MyFundedPerps BTC 5-Minute Kalman Bot

A sandbox-first, 24/7 Node.js trading worker for MyFundedPerps.

## Strategy implemented

- Uses the **5-minute chart Kalman trend only**.
- A long trend is direction `1`.
- A short trend is direction `-1`.
- At startup, the worker opens immediately in the current 5-minute direction.
- Every confirmed 5-minute Binance USD-M perpetual candle close is checked.
- When the direction changes, the worker reverses.
- The 15-minute, 30-minute, 1-hour, 4-hour, and 1-day compass readings are not used.
- No indicator stop loss, wait period, confirmation period, or extra filter is added.

The implementation does not use the Compass majority signal or background timeframes. Execution prices and orders use the MyFundedPerps quote and order API.

## Safety status

The bot defaults to sandbox and `TRADING_ENABLED=false`. The MyFundedPerps API's production ("live") host provides simulated execution for live challenge accounts; it does not place trades on an external real-money exchange account. Use an `fp_live_` key and an account `id` returned by `GET /v1/accounts` for the production host. The `account_number` field (for example, a dashboard-style `FP-...` number) is not the API account ID.

## What you need

1. A private MyFundedPerps API key beginning with `fp_test_` for sandbox or `fp_live_` for the production challenge environment.
2. The exact `id` from the matching environment's `GET /v1/accounts` response, or `MFP_ACCOUNT_ID=all` to run on every active accessible account. Do not use `account_number`.
3. The exact market ID returned by `GET /v1/markets` for BTC/USD in that environment.
4. Confirmation that the account allows the BTC market and selected cross-margin leverage.

Do not put API keys in the repository or in this README.

## Environment variables

Copy `.env.example` to `.env` for local use.
On EthioDeploy, add the same values in the service's private environment-variable settings; never commit `.env`.

| Variable | Purpose |
|---|---|
| `ENVIRONMENT` | `sandbox` or `live` |
| `MFP_API_KEY` | Private MyFundedPerps API key |
| `MFP_ACCOUNT_ID` | Exact account `id` from `GET /v1/accounts`, or `all` for every active accessible account |
| `MFP_API_BASE_URL` | Official API host |
| `MFP_MARKET_ID` | Exact market ID, for example `binance|BTCUSDT` only if confirmed |
| `LEVERAGE` | Choose `1` or `2`; change this setting to switch leverage |
| `MARGIN_MODE` | Must remain `cross` |
| `ACCOUNT_FRACTION` | Fixed at `0.98`; the worker uses 98% of documented account equity (`risk.equity`) as margin allocation and refuses sizing if marks are incomplete or available margin is insufficient |
| `TRADING_ENABLED` | `false` for observation, `true` to allow trading in the selected API environment |
| `BTC_CANDLE_URL` | Binance USD-M perpetual candle endpoint |

## Run locally

```bash
npm install
cp .env.example .env
npm test
npm run dev
```

The worker logs its active environment, account ID, API host, market, direction, and last action to the console; it never logs the API key. It checks for a newly closed candle every 10 seconds, but only acts on completed 5-minute bars. At 2x leverage, the target position notional is twice the 98% margin allocation. A leverage change applies to future openings; an existing position with a different leverage must be closed or aligned before the bot will manage it.
If MyFundedPerps temporarily rate-limits the API, the worker waits for the cooldown period reported by the API before retrying. For other MyFundedPerps HTTP errors, including an invalid account ID, trading is halted until the API configuration is fixed and the worker is restarted; this prevents repeated rejected order attempts.

## Deploy on EthioDeploy

EthioDeploy supports Docker-based Node.js services. The included `Dockerfile` starts a persistent worker:

1. Push this repository to GitHub.
2. Create a **Background Worker** using the Dockerfile builder.
3. Set the environment variables above.
4. Keep `TRADING_ENABLED=false` while checking the selected environment, API host, key scope, account ID, market ID, leverage, and allocation. When enabled, the worker may open or reverse a position immediately on startup.
5. Use repository root `/` and Dockerfile path `Dockerfile`.
6. Configure restart-on-failure if available.

GitHub Actions is not suitable for continuous monitoring because its scheduled runs can pause between checks. A persistent service is the correct runtime.

## Important

Free hosting is not an unconditional guarantee of 100% uptime. Verify EthioDeploy's uptime, sleep, restart, and free-tier limits before relying on it.
