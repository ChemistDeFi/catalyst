#!/usr/bin/env python3
"""Builds web/data/events.json: what Solana did around every release in calendar.json.

Two views of each release, both from the Coingecko API:
  wide   the price of SOL, BTC and ETH by the hour, two hours before to a day after
  close  the price and traded volume by the minute in a SOL/USDC pool on Solana,
         one hour before to four hours after (recent releases only)

Usage:  COINGECKO_API_KEY=... python3 pipeline/build_data.py
The key is read from the environment, then from .env.
"""
import bisect, hashlib, json, os, pathlib, sys, time, urllib.error, urllib.request
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache"
OUT = ROOT / "web" / "data" / "events.json"
BASE = "https://pro-api.coingecko.com/api/v3"
NY = ZoneInfo("America/New_York")
COINS = {"sol": "solana", "btc": "bitcoin", "eth": "ethereum"}
# "Your tokens": hourly only, the last six CPI releases. Widely held tokens on Solana, by Coingecko id.
TOKENS = ["jupiter-exchange-solana", "pump-fun", "jito-staked-sol", "binance-staked-sol", "jupiter-staked-sol", "msol",
          "jupiter-perpetuals-liquidity-provider-token", "pyth-network", "raydium", "render-token", "official-trump", "grass",
          "pudgy-penguins", "bonk", "dogwifcoin", "jito-governance-token", "kamino", "meteora", "orca", "geodnet", "zebec-network",
          "collector-crypt", "debridge", "doublezero", "seeker", "backpack", "useless-3", "fight-2", "swissborg", "phantom-staked-sol",
          "socean-staked-sol", "wrapped-bitcoin", "coinbase-wrapped-btc", "chainlink", "virtual-protocol", "spx6900",
          "nvidia-xstock", "circle-xstock", "sp500-xstock", "nasdaq-xstock", "alphabet-xstock", "samoyedcoin"]
# SOL/USDC pools on Solana, newest first: (use from this day, pool address, name).
# Only the largest pool is used. Its minute record begins in May 2026; an older, thinner pool
# (Meteora BVRbyLjj...) trades in too few minutes of the hour to be measured the same way.
POOLS = [("2026-05-03", "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", "Orca")]
NOW = int(time.time())


def api_key():
    if os.environ.get("COINGECKO_API_KEY"):
        return os.environ["COINGECKO_API_KEY"].strip()
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("COINGECKO_API_KEY=") and line.split("=", 1)[1].strip():
                return line.split("=", 1)[1].strip()
    sys.exit("No API key. Set COINGECKO_API_KEY or put it in .env (see .env.example).")


KEY = api_key()
calls = 0


def get(path, keep=True, **params):
    """One API call. Answers about the past are kept on disk so a rebuild does not ask again."""
    global calls
    query = "&".join(f"{k}={v}" for k, v in params.items())
    url = f"{BASE}{path}?{query}"
    slot = CACHE / (hashlib.sha1(url.encode()).hexdigest() + ".json")
    if keep and slot.exists():
        return json.loads(slot.read_text())
    req = urllib.request.Request(url, headers={"accept": "application/json", "x-cg-pro-api-key": KEY})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=45) as r:
                data = json.load(r)
            calls += 1
            if keep:
                CACHE.mkdir(parents=True, exist_ok=True)
                slot.write_text(json.dumps(data))
            return data
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(4 + attempt * 4)
                continue
            return {"_error": e.code, "_body": e.read().decode("utf-8", "replace")[:200]}
        except Exception as e:  # a dropped connection: try again
            time.sleep(2 + attempt * 2)
    return {"_error": "gave up"}


def release_time(day, clock):
    hh, mm = map(int, clock.split(":"))
    y, m, d = map(int, day.split("-"))
    return int(datetime(y, m, d, hh, mm, tzinfo=NY).timestamp())


class Hourly:
    """A coin's hourly price series."""

    def __init__(self, coin_id, start, end):
        self.ts, self.px = [], []
        step = 90 * 86400
        a = start
        while a < end:
            b = min(a + step, end)
            j = get(f"/coins/{coin_id}/market_chart/range", keep=b < NOW - 86400, vs_currency="usd", **{"from": a, "to": b}, interval="hourly")
            if "_error" in j:
                print("  hourly", coin_id, a, j)
            for ms, p in j.get("prices", []):
                t = ms // 1000
                if not self.ts or t > self.ts[-1]:
                    self.ts.append(t); self.px.append(p)
            a = b

    def at_or_before(self, t):
        i = bisect.bisect_right(self.ts, t) - 1
        return (self.ts[i], self.px[i]) if i >= 0 else (None, None)

    def at(self, t):
        """Price at t, a straight line between the hourly prices either side."""
        i = bisect.bisect_right(self.ts, t)
        if i == 0 or i >= len(self.ts):
            return None
        t0, t1 = self.ts[i - 1], self.ts[i]
        if t1 - t0 > 2.5 * 3600:
            return None
        return self.px[i - 1] + (self.px[i] - self.px[i - 1]) * (t - t0) / (t1 - t0)

    def wide(self, t0):
        """27 values in percent: two hours and one hour before, the release, then every hour to a day after.
        The reference is the last hourly price at or before the release."""
        ref_t, ref = self.at_or_before(t0)
        if ref is None or t0 - ref_t > 3700:
            return None
        pts = [self.at(ref_t - 7200), self.at(ref_t - 3600), ref] + [self.at(t0 + k * 3600) for k in range(1, 25)]
        if any(p is None for p in pts):
            return None
        return [round((p / ref - 1) * 100, 3) for p in pts]


def close_view(day, t0):
    """Minute prices and volume from a Solana pool, or None when the pool has too little on that day."""
    for since, pool, name in POOLS:
        if day < since:
            continue
        j = get(f"/onchain/networks/solana/pools/{pool}/ohlcv/minute", aggregate=1, limit=320, before_timestamp=t0 + 242 * 60, currency="usd")
        if "_error" in j:
            print("  close", day, name, j); continue
        candles = {c[0]: c for c in j["data"]["attributes"]["ohlcv_list"]}
        window = [t0 + m * 60 for m in range(-61, 241)]
        have = sum(1 for t in window if t in candles)
        if have < 240 or (t0 - 60) not in candles and (t0 - 120) not in candles:
            continue
        price, last = [], None
        for m in range(-60, 241):  # the price at minute m is the close of the candle that ended then
            c = candles.get(t0 + (m - 1) * 60)
            if c: last = c[4]
            price.append(last)
        if price[0] is None or price[60] is None:
            continue
        ref = price[60]
        vol = [round(candles[t0 + m * 60][5]) if (t0 + m * 60) in candles else 0 for m in range(-60, 241)]
        return {"close": [round((p / ref - 1) * 100, 3) for p in price], "vol": vol, "pool": name, "minutes": have}
    return None


def cpi_readings():
    """Was the 12-month inflation rate higher or lower than the month before? From the BLS's own series."""
    req = urllib.request.Request("https://api.bls.gov/publicAPI/v2/timeseries/data/",
                                 data=json.dumps({"seriesid": ["CUUR0000SA0"], "startyear": "2019", "endyear": "2026"}).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        rows = json.load(urllib.request.urlopen(req, timeout=30))["Results"]["series"][0]["data"]
    except Exception as e:
        print("  BLS not reachable, CPI readings left out:", e); return {}
    index = {}
    for r in rows:
        if r["period"].startswith("M") and r["period"] != "M13":
            try: index[(int(r["year"]), int(r["period"][1:]))] = float(r["value"])
            except ValueError: pass
    def rate(y, m):
        a, b = index.get((y, m)), index.get((y - 1, m))
        return round((a / b - 1) * 100, 1) if a and b else None
    return {"rate": rate}


def main():
    cal = json.loads((ROOT / "pipeline" / "calendar.json").read_text())["kinds"]
    start = release_time("2021-01-01", "00:00") - 5 * 86400
    print("hourly prices")
    series = {a: Hourly(cid, start, NOW) for a, cid in COINS.items()}
    for a, s in series.items():
        print(f"  {a}: {len(s.ts)} hours, {datetime.fromtimestamp(s.ts[0], timezone.utc):%Y-%m-%d} to {datetime.fromtimestamp(s.ts[-1], timezone.utc):%Y-%m-%d %H:%M}")
    cpi = cpi_readings()

    out = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "kinds": {}, "upcoming": [], "tokens": {}}
    for kind, spec in cal.items():
        events, skipped = [], []
        hikes, cuts, unknown = (set(spec.get("readings", {}).get(k, [])) for k in ("hike", "cut", "unknown"))
        for entry in spec["dates"]:
            day, _, clock = entry.partition("@")
            t0 = release_time(day, clock or spec["time"])
            if t0 + 24 * 3600 > NOW - 3600:
                skipped.append(day + " (the day after is not over yet)"); continue
            wide = {a: s.wide(t0) for a, s in series.items()}
            if any(v is None for v in wide.values()):
                skipped.append(day + " (hourly prices incomplete)"); continue
            reading = None
            if kind == "fomc":
                reading = None if day in unknown else "hike" if day in hikes else "cut" if day in cuts else "hold"
            elif kind == "cpi" and cpi:
                y, m = int(day[:4]), int(day[5:7])
                ry, rm = (y, m - 1) if m > 1 else (y - 1, 12)       # the month the report is about
                py, pm = (ry, rm - 1) if rm > 1 else (ry - 1, 12)   # the month before that
                now_, before = cpi["rate"](ry, rm), cpi["rate"](py, pm)
                if now_ is not None and before is not None:
                    reading = "hotter" if now_ > before else "cooler" if now_ < before else "same"
            ev = {"id": day, "t0": t0, "reading": reading, "wide": wide}
            cv = close_view(day, t0)
            if cv: ev.update(cv)
            events.append(ev)
        out["kinds"][kind] = {"source": spec["source"], "events": events}
        for day in spec.get("upcoming", []):
            d, _, clock = day.partition("@")
            t0 = release_time(d, clock or spec["time"])
            if t0 > NOW - 86400: out["upcoming"].append({"kind": kind, "date": d, "t0": t0})
        n_close = sum(1 for e in events if "close" in e)
        print(f"{kind}: {len(events)} releases, {n_close} with minute data" + (f", left out: {', '.join(skipped)}" if skipped else ""))
    out["upcoming"].sort(key=lambda u: u["t0"])

    print("tokens")
    names = {c["id"]: c for c in get("/coins/markets", keep=False, vs_currency="usd", ids=",".join(TOKENS), per_page=250)}
    recent = [e for e in out["kinds"]["cpi"]["events"]][-6:]
    for cid in TOKENS:
        if cid not in names:
            print("  not listed:", cid); continue
        symbol = names[cid]["symbol"]
        name, long = symbol.upper(), names[cid]["name"]
        paths = {}
        for e in recent:
            s = Hourly(cid, e["t0"] - 4 * 3600, e["t0"] + 26 * 3600)
            w = s.wide(e["t0"]) if s.ts else None
            if w: paths[e["id"]] = w
        if len(paths) == len(recent):
            out["tokens"][cid] = {"name": name, "long": long, "cpi": paths}
        print(f"  {name}: {len(paths)} of {len(recent)} releases")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB), {calls} API calls this run")


if __name__ == "__main__":
    main()
