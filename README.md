# Catalyst

**What Solana did after every big US announcement.**

A few scheduled US reports move every market each month: inflation (CPI), the Federal Reserve's rate decision, jobs, and PCE. Catalyst lines up 211 of them since 2021 and shows what SOL did in the hours after each one: where the price went, how much was traded on Solana, and how the tokens in a wallet reacted.

Built by [Chemist](https://x.com/ChemistDeFi) for [Long Tail: A Solana Hackathon](https://superteam.fun/earn/hackathon/long-tail). Data by [Coingecko API](https://www.coingecko.com/en/api).

![Every past CPI release drawn from one starting point](docs/img/overview.jpg)

## What you can do with it

- **See every release of one kind at once.** Each line is one past release, and they all start together at the minute the number came out. Switch between CPI, the Fed, jobs and PCE, and between SOL, BTC and ETH.
- **Filter by what the report said.** Inflation higher or lower than the month before, the rate raised, held or cut.
- **Open a single release** and replay it minute by minute, with the dollars traded on Solana under the price.
- **Look up a wallet.** Paste a Solana address, or connect a wallet, and see what each token in it did after the last six CPI releases. Nothing is signed and nothing moves.
- **Check the method.** The Method page says where every figure comes from and what it means.

| One release, minute by minute | The tokens in a wallet |
|---|---|
| ![One release by the minute](docs/img/release.jpg) | ![Tokens after the last six CPI releases](docs/img/tokens.jpg) |

## Run it

You need Python 3.9 or newer. There is nothing to install and no build step.

```bash
python3 server.py
```

Then open http://localhost:4173. The data file is in the repository, so every chart works straight away, without a key.

Reading a real wallet and rebuilding the data need a Coingecko API key with Analyst access:

```bash
cp .env.example .env
```

Put the key in `.env`, then start the server again. To rebuild the data from scratch:

```bash
python3 pipeline/build_data.py
```

A first build makes about 360 API calls and takes about three minutes. Answers about the past are kept in `pipeline/.cache`, so later builds ask only for what is new.

## How Coingecko API is used

| Endpoint | What it gives Catalyst |
|---|---|
| `/coins/{id}/market_chart/range` (hourly) | The price of SOL, BTC and ETH around all 211 releases since 2021, and of 42 Solana tokens around the last six CPI releases |
| `/onchain/networks/solana/pools/{address}/ohlcv/minute` | SOL's price and traded volume every minute, from an hour before a release to four hours after |
| `/onchain/wallets/{address}/balances` | Which tokens a wallet holds and what share each one is |
| `/coins/markets` | Token names and symbols |

The API key is used in two places only, `pipeline/build_data.py` and `server.py`. It never reaches the browser.

## How Solana is used

- **On-chain market data.** The minute view reads the largest SOL/USDC pool on Solana (Orca), both price and dollars traded. 28 of the 211 releases have this record so far. It begins in May 2026 and grows with each new release.
- **Wallets.** A visitor pastes a Solana address or connects a wallet. Catalyst asks the wallet only for its public key and never for a signature or a transaction. Balances come from Solana through the API.

## Where the rest comes from

Release days and times were read from the publishers' own pages: the US Bureau of Labor Statistics (CPI, jobs), the Bureau of Economic Analysis (PCE) and the Federal Reserve. They are in `pipeline/calendar.json`. Whether inflation went up or down is worked out from the index published by the BLS.

## What is in here

```
web/                 the site: plain HTML, CSS and JavaScript, charts drawn on canvas
web/data/events.json the data the site reads
pipeline/            the release calendar and the script that builds the data
server.py            serves the site and reads wallets, keeping the key on the server
```

## Limits

- Hourly changes are measured from the last hourly price at or before the release. For an 08:30 report that is the 08:00 price.
- One jobs report (7 October 2022) is left out because the hourly prices around it are incomplete. PCE begins in 2025, because the release times of earlier reports could not be confirmed.
- A few CPI releases have no "higher" or "lower" label, where the BLS index needed for the comparison is missing.
- A wallet is limited to tokens that Coingecko lists. Charts exist for the 42 tokens in `pipeline/build_data.py`; the others are named without a chart.
- Catalyst describes what happened. It is not a forecast and not advice.
