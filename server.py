#!/usr/bin/env python3
"""Runs Catalyst on this machine: the site in web/, and the one answer that needs the API key.

Usage:  python3 server.py [port]        (4173 by default, then open http://localhost:4173)

The site itself is static. "Your tokens" asks this server for /api/wallet/{address}; the server asks the
Coingecko API which tokens the address holds and passes on names and shares. The key stays here: it is read
from COINGECKO_API_KEY or .env and never reaches the browser. Without a key the rest of the site still works.
"""
import functools, http.server, json, os, pathlib, re, sys, threading, time, urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
ADDRESS = re.compile(r"^[1-9A-HJ-NP-Za-km-z]{32,44}$")
KEEP = 60            # seconds an answer is reused
PER_MINUTE = 60      # wallet reads a minute, all visitors together
_cache, _asked, _lock = {}, [], threading.Lock()


def api_key():
    key = os.environ.get("COINGECKO_API_KEY", "").strip()
    env = ROOT / ".env"
    if not key and env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("COINGECKO_API_KEY="):
                key = line.split("=", 1)[1].strip()
    return key


def read_wallet(address):
    """(status, answer) for an address. Only tokens Coingecko lists are passed on, with their share of the total."""
    key = api_key()
    if not key:
        return 503, {"error": "no-key"}
    now = time.time()
    with _lock:
        hit = _cache.get(address)
        if hit and now - hit[0] < KEEP:
            return 200, hit[1]
        _asked[:] = [t for t in _asked if now - t < 60]
        if len(_asked) >= PER_MINUTE:
            return 429, {"error": "busy"}
        _asked.append(now)
    url = f"https://pro-api.coingecko.com/api/v3/onchain/wallets/{address}/balances?networks=solana&per_page=100&value_usd_min=0.01"
    req = urllib.request.Request(url, headers={"accept": "application/json", "x-cg-pro-api-key": key})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            rows = json.load(r)["data"]["attributes"]["balances"]
    except urllib.error.HTTPError as e:
        return (429, {"error": "busy"}) if e.code == 429 else (400, {"error": "address"}) if e.code in (400, 404, 422) else (502, {"error": "upstream"})
    except Exception:
        return 502, {"error": "upstream"}
    held = {}
    for b in rows:
        coin, value = b.get("coingecko_coin_id"), float(b.get("value_usd") or 0)
        if not coin or value <= 0:
            continue
        h = held.setdefault(coin, {"id": coin, "symbol": b.get("symbol") or "", "name": b.get("name") or "", "value": 0.0})
        h["value"] += value
    total = sum(h["value"] for h in held.values())
    answer = {"holdings": [{"id": h["id"], "symbol": h["symbol"], "name": h["name"], "share": round(h["value"] / total, 4)}
                           for h in sorted(held.values(), key=lambda h: -h["value"])]}
    with _lock:
        if len(_cache) > 500:
            _cache.clear()
        _cache[address] = (now, answer)
    return 200, answer


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if not path.startswith("/api/"):
            return super().do_GET()
        address = path[len("/api/wallet/"):] if path.startswith("/api/wallet/") else ""
        status, answer = read_wallet(address) if ADDRESS.match(address) else (400, {"error": "address"})
        body = json.dumps(answer).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        if not self.path.startswith("/api/"):  # ask again each time, so an edited file shows on reload
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):  # addresses people look up are not written to the log
        if not self.path.startswith("/api/"):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    handler = functools.partial(Handler, directory=str(ROOT / "web"))
    print(f"Catalyst on http://localhost:{port}" + ("" if api_key() else "  (no API key: reading a wallet is off, the rest works)"))
    http.server.ThreadingHTTPServer(("127.0.0.1", port), handler).serve_forever()
