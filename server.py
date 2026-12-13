#!/usr/bin/env python3
"""Runs Catalyst on this machine: the site in web/, and the one answer that needs the API key.

Usage:  python3 server.py [port]        (4173 by default, then open http://localhost:4173)

The site itself is static. "Your tokens" sends an address to /api/wallet/; the server asks the Coingecko API
which tokens it holds and passes on names and shares. The key stays here: it is read from COINGECKO_API_KEY or
.env and never reaches the browser. Without a key, or once the key stops working, the rest of the site still
works and visitors choose their tokens from a list. web/api/wallet/index.php does the same on a PHP host.
"""
import functools, http.server, json, os, pathlib, re, sys, threading, time, urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
ADDRESS = re.compile(r"^[1-9A-HJ-NP-Za-km-z]{32,44}$")
KEEP = 60            # seconds an answer is reused
PER_MINUTE = 60      # wallet reads a minute, all visitors together
ASK_AGAIN = 3600     # seconds before a key the API refused is tried again
_cache, _asked, _refused, _lock = {}, [], [0.0], threading.Lock()


def api_key():
    key = os.environ.get("COINGECKO_API_KEY", "").strip()
    env = ROOT / ".env"
    if not key and env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("COINGECKO_API_KEY="):
                key = line.split("=", 1)[1].strip()
    return key


def service_state():
    """What the site is told: 'live', 'no-key', or 'ended' when the API no longer takes the key."""
    return "no-key" if not api_key() else "ended" if time.time() - _refused[0] < ASK_AGAIN else "live"


def read_wallet(address):
    """(status, answer) for an address. Only tokens Coingecko lists are passed on, with their share of the total."""
    key, state, now = api_key(), service_state(), time.time()
    if state != "live":
        return 503, {"error": state}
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
        if e.code in (401, 403):
            _refused[0] = time.time()
            return 503, {"error": "ended"}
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
        if self.path.split("?", 1)[0] == "/api/wallet/":
            return self.answer(200, {"state": service_state()})
        return self.answer(404, {"error": "unknown"}) if self.path.startswith("/api/") else super().do_GET()

    def do_POST(self):
        if self.path != "/api/wallet/" or "json" not in self.headers.get("Content-Type", ""):
            return self.answer(404, {"error": "unknown"})
        try:
            address = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 500)))["address"]
        except (ValueError, KeyError, TypeError):
            address = ""
        ok = isinstance(address, str) and ADDRESS.match(address)
        self.answer(*(read_wallet(address) if ok else (400, {"error": "address"})))

    def answer(self, status, body):
        body = json.dumps(body).encode()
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


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    handler = functools.partial(Handler, directory=str(ROOT / "web"))
    print(f"Catalyst on http://localhost:{port}" + ("" if api_key() else "  (no API key: reading a wallet is off, the rest works)"))
    http.server.ThreadingHTTPServer(("127.0.0.1", port), handler).serve_forever()
