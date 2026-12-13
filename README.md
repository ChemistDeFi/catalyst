# Catalyst

**What Solana did after every big US announcement.**

A few scheduled US reports move every market each month: inflation (CPI), the Federal Reserve's rate decision, jobs, and PCE. Everyone knows the dates. What is harder to find is the record: the last time this number came out, and the seventy times before it, what did SOL do in the hours that followed?

Catalyst lines up **211 announcements since 2021** and draws that record. Every line starts at the minute the number was published.

**Open it: [catalyst.chemistdefi.com](https://catalyst.chemistdefi.com)**

![The overview: 71 inflation reports drawn from one starting point, with the next announcement counting down](docs/img/overview.jpg)

Built by [Chemist](https://x.com/ChemistDeFi) for [Long Tail: A Solana Hackathon](https://superteam.fun/earn/hackathon/long-tail). Data by [Coingecko API](https://www.coingecko.com/en/api).

## Contents

- [A walk through the site](#a-walk-through-the-site)
- [What the record shows](#what-the-record-shows)
- [Run it](#run-it)
- [How Coingecko API is used](#how-coingecko-api-is-used)
- [How Solana is used](#how-solana-is-used)
- [How it works](#how-it-works)
- [How each figure is measured](#how-each-figure-is-measured)
- [Design decisions](#design-decisions)
- [Limits](#limits)

## A walk through the site

### 1. The week, and the four announcements

The overview shows what is due this week, and what SOL did on the days that have already passed. Below it, each announcement has one row: how many past releases are on record, how often SOL was higher an hour later, and how much more was traded.

![This week's dates and one row for each of the four announcements](docs/img/four-announcements.jpg)

### 2. One announcement, every release

Open an announcement to see all of its releases together. Switch between SOL, BTC and ETH, or keep only the releases where the report said a certain thing: inflation rose, fell or did not change; the rate was raised, held or cut. The sentence above the chart always says how many releases you are looking at and from when.

![CPI releases filtered to the 29 where inflation was lower than the month before](docs/img/filter.jpg)

The same chart can be read **minute by minute**, from prices in a SOL/USDC pool on Solana.

![The eight CPI releases on the minute record](docs/img/minute-fan.jpg)

### 3. Four plain questions

Did SOL go up or down? How far did it move? Was more traded afterwards? Did the first move last? Each answer says which releases it was counted from.

![Four questions answered for CPI](docs/img/findings.jpg)

### 4. How long the extra trading lasts

Each bar is five minutes of SOL trading on Solana, compared with the hour before the release. For CPI the first burst fades in about 25 minutes. The second rise is the US stock market opening at 09:30 in New York.

![Trading around a CPI release, in five minute bars](docs/img/trading.jpg)

### 5. Every release as a ring

One ring is one release: the day after it, drawn clockwise from the gold dot. Outside the grey circle SOL was above its price at the release, inside it was below. Six years fit on one page, and the unusual days stand out.

![Every CPI release since 2021 as a ring](docs/img/rings.jpg)

<details>
<summary>The same releases as a table</summary>

![The latest twelve CPI releases as numbers](docs/img/table.jpg)

</details>

### 6. A single release

Every release has its own page. It says in words what happened, then puts that day in front of all the others, so you can see whether it was ordinary.

![The Federal Reserve decision of 9 December 2026, next to the other 47](docs/img/release.jpg)

Below that is the same release minute by minute, with the dollars traded on Solana under the price. **Replay the release** plays the hours back. The dots at the bottom, or the arrow keys, step through the other releases.

![The same decision by the minute, with trading on Solana under the price](docs/img/minute.jpg)

### 7. Your tokens

Paste a Solana address, or connect a wallet, and Catalyst shows what each token in it did after the last six inflation reports.

![An example wallet: six tokens, six CPI releases each](docs/img/tokens.jpg)

Before connecting, it asks you to think twice. A pasted address is enough to show a chart, and the site says so.

![The message shown before a wallet is connected](docs/img/before-you-connect.jpg)

No wallet at hand? Choose your tokens from the list. The choice stays in your browser.

![Choosing tokens by hand, from the 43 that have a record](docs/img/choose.jpg)

### 8. Day, night and phone

![The overview at night](docs/img/night.jpg)

![Three pages on a phone](docs/img/phone.jpg)

### 9. When the API is not there

The record does not depend on a live connection, so the site keeps working without one.

- **A wallet cannot be read right now:** the page says so and offers the token list instead.
- **The API key has ended:** the site turns into an archive. It says where the record stops, shows the last release in place of the countdown, and takes tokens from the list. Every chart, ring and table still opens.

![The overview as an archive](docs/img/archive.jpg)

## What the record shows

Counted from the data file in this repository, built on 13 December 2026.

| Announcement | Releases | SOL higher / lower an hour later | Usual move in the first hour | Trading in the hour after, against the hour before |
|---|---|---|---|---|
| CPI, inflation | 71 | 42 / 29 | 1.2% | 5.0× (8 releases) |
| FOMC, the Fed's rate | 48 | 27 / 21 | 1.2% | 6.2× (5 releases) |
| Jobs | 70 | 36 / 34 | 1.2% | 2.9× (8 releases) |
| PCE, spending prices | 22 | 11 / 11 | 0.7% | 2.8× (7 releases) |

"Usual" is the median. The clearest pattern is in the trading: on **all 28 releases** with a minute record, more SOL was traded on Solana in the hour after the number than in the hour before. The direction is far less settled. That is why the site leads with every release and not with an average.

## Run it

You need Python 3.9 or newer. There is nothing to install and no build step.

```bash
git clone https://github.com/ChemistDeFi/catalyst.git
cd catalyst
python3 server.py
```

Open http://localhost:4173. The data file is in the repository, so every chart works straight away, **without a key**. You can choose your tokens from the list, and the example wallet works too.

### With a Coingecko API key

Reading a real wallet and rebuilding the data need a key with Analyst access.

```bash
cp .env.example .env
```

Put the key in `.env` as `COINGECKO_API_KEY=...` and start the server again. `.env` is in `.gitignore`.

To rebuild the data:

```bash
python3 pipeline/build_data.py
```

A first build makes about 360 API calls and takes about three minutes. Answers about the past are kept in `pipeline/.cache`, so later builds ask only for what is new.

### On a PHP host

`web/` can be uploaded as it is. `web/api/wallet/index.php` then does the work of `server.py`; it reads the key from `catalyst-private/config.php`, a file outside the web root. The live site runs this way. On a host without PHP everything but reading a wallet works.

### Adding a release

When a new number comes out, add its date to `pipeline/calendar.json` and run the pipeline once the day after it is over. It appears on every page.

## How Coingecko API is used

Every price, volume and balance on the site comes from Coingecko API.

| Endpoint | What it gives Catalyst | Where you see it |
|---|---|---|
| `/coins/{id}/market_chart/range` | Hourly prices of SOL, BTC and ETH since 2021, and of 42 Solana tokens around the last six CPI releases | Every chart marked "Hour by hour", the rings, the table, the token cards |
| `/onchain/networks/solana/pools/{address}/ohlcv/minute` | SOL's price and traded volume by the minute, from an hour before a release to four hours after | "Minute by minute", the trading bars, the replay |
| `/onchain/wallets/{address}/balances` | Which tokens a wallet holds and how much of it each one is | Your tokens |
| `/coins/markets` | Token names and symbols | Your tokens |

**The key stays on the server.** Only `pipeline/build_data.py` and the small server (`server.py`, or `index.php` on a PHP host) use it. The browser gets a finished data file, and for a wallet, names and shares.

**Calls are spent once.** Past prices do not change, so they are asked for once and cached. A visitor to the charts costs no API call at all. A wallet costs one call, and the answer is reused for a minute.

## How Solana is used

- **On-chain market data.** The minute view reads the largest SOL/USDC pool on Solana (Orca): its price and the dollars traded in it, minute by minute. 28 of the 211 releases have this record so far. It begins in May 2026 and grows with every new release.
- **Wallets.** A visitor pastes a Solana address or connects a wallet. Catalyst asks the wallet for its public key and nothing else: no signature, no approval, no transaction. Balances on Solana are then read through the API.
- **Solana's own tokens.** Staked SOL, DeFi tokens, community tokens, wrapped assets and tokenized stocks are read around the same six releases, so a holder sees their own wallet and not only SOL.

## How it works

```mermaid
flowchart LR
  A["Release calendar<br/>BLS, BEA, Federal Reserve"] --> P["pipeline/build_data.py"]
  B["Coingecko API<br/>hourly prices"] --> P
  C["Coingecko API<br/>Solana pool, by the minute"] --> P
  P --> D["web/data/events.json"]
  D --> S["The site in web/"]
  S -- "a wallet address" --> V["server.py or index.php<br/>holds the API key"]
  V --> W["Coingecko API<br/>wallet balances"]
  V -- "names and shares" --> S
```

```
web/
  index.html           one page; the sections are routes after the #
  js/app.js            the pages and everything you can press
  js/fan.js            the charts, drawn on canvas
  js/figure.js         the moving figure: the opening, the rings and the page changes
  js/data.js           loads the data, works out the figures, asks for a wallet
  css/catalyst.css     day and night, desktop and phone
  data/events.json     the record the site reads
  api/wallet/index.php reads wallets on a PHP host
pipeline/
  calendar.json        release days and times, with their sources
  build_data.py        builds events.json from the calendar and the API
server.py              serves the site and reads wallets
```

No framework, no packages and no build step: plain HTML, CSS and JavaScript, and Python's standard library.

## How each figure is measured

| Figure | How |
|---|---|
| **Change after a release, by the hour** | The price at that hour against the last hourly price at or before the release. For an 08:30 report that is the 08:00 price |
| **Change after a release, by the minute** | The pool's price at that minute against its price at the minute of release |
| **Trading, "5.0×"** | Dollars traded in the pool in the sixty minutes after the release, divided by the sixty minutes before |
| **The first move lasted** | After four hours the price was on the same side of the release price as after fifteen minutes |
| **Typical, usual** | The median: half the releases were above it, half below. One extreme day does not move it |
| **Inflation rose or fell** | The twelve-month rate in the report against the month before, worked out from the index published by the BLS |

Release days and times were read from the publishers' own pages: the US Bureau of Labor Statistics (CPI, jobs), the Bureau of Economic Analysis (PCE) and the Federal Reserve. Times are New York times, converted with the daylight saving rule in force on that day. The Method page on the site says the same in full.

## Design decisions

- **Show every release, not an average.** An average of +1% can hide dozens of days that fell. The lines show the spread, and the gold one is the median.
- **Say what the chart is.** Each one has a sentence with the coin, the number of releases and the dates, a legend with counts, and a note on how to read it.
- **Name the sample.** Minute data covers far fewer releases than hourly data, so every figure says how many it was counted from.
- **Ask for as little as possible.** An address is enough, or no address at all. Connecting is optional, and looked-up addresses are not stored.
- **Outlive the key.** The past is kept in a file, so losing the API takes away live wallets and nothing else.
- **Easy to use for everyone.** Pages work with a keyboard, charts have text descriptions, and the drawing stops for people who prefer reduced motion.

## Limits

- The minute record is young: 28 releases, since May 2026. Figures based on it will shift as it grows.
- One jobs report (7 October 2022) is left out because the hourly prices around it are incomplete.
- PCE begins in 2025, because the release times of earlier reports could not be confirmed from the publisher's pages.
- Three CPI releases (18 December 2025, 10 November and 10 December 2026) have no "rose" or "fell" label, because the index needed for the comparison was missing.
- A wallet shows tokens that Coingecko lists. 42 tokens have charts; the others are named without one.
- Catalyst describes what happened. It is not a forecast and not advice.
