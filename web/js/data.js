// The record, as built by pipeline/build_data.py from the release calendar and the Coingecko API.
// This module loads it and shapes it for the views.

export const IS_SAMPLE = false;

const median = (xs) => {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const quantile = (xs, q) => {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const p = (a.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
  return a[lo] + (a[hi] - a[lo]) * (p - lo);
};
export const stats = { median, quantile };

// Minutes relative to the release. Wide: one point an hour. Close-up: one a minute.
export const WIDE_T = Array.from({ length: 27 }, (_, i) => (i - 2) * 60);
export const CLOSE_T = Array.from({ length: 301 }, (_, i) => i - 60);

const ALL_KINDS = {
  cpi: {
    id: 'cpi', short: 'CPI', name: 'Consumer Price Index', plain: 'inflation', subject: 'US inflation report (CPI)',
    what: 'The monthly US inflation report: how much prices rose over the past year.',
    why: 'Inflation shapes what the Federal Reserve does with interest rates, so every market, crypto included, waits for this number.',
    when: 'Comes out once a month at 08:30 in New York',
    publisher: 'US Bureau of Labor Statistics',
    readings: { hotter: 'Inflation higher than the month before', cooler: 'Inflation lower than the month before', same: 'Inflation unchanged' },
    readingShort: { hotter: 'Inflation rose', cooler: 'Inflation fell', same: 'Unchanged' },
  },
  fomc: {
    id: 'fomc', short: 'FOMC', name: 'Federal Reserve rate decision', plain: 'Fed interest rate', subject: 'Federal Reserve rate decision (FOMC)',
    what: 'The US central bank announces its interest rate. FOMC is the committee that decides it.',
    why: 'The rate sets what it costs to borrow dollars, and traders reprice almost everything when it changes.',
    when: 'Comes out eight times a year at 14:00 in New York',
    publisher: 'Federal Reserve',
    readings: { hike: 'Rate raised', hold: 'Rate held', cut: 'Rate cut' },
    readingShort: { hike: 'Rate raised', hold: 'Rate held', cut: 'Rate cut' },
  },
  nfp: {
    id: 'nfp', short: 'Jobs', name: 'Employment report', plain: 'employment', subject: 'US jobs report',
    what: 'How many jobs the US added last month, and the unemployment rate.',
    why: 'A strong or a weak jobs number changes what traders expect the Federal Reserve to do next.',
    when: 'Usually comes out on the first Friday of the month at 08:30 in New York',
    publisher: 'US Bureau of Labor Statistics', readings: {}, readingShort: {},
  },
  pce: {
    id: 'pce', short: 'PCE', name: 'PCE price index', plain: 'spending prices', subject: 'PCE inflation report',
    what: 'A second monthly US inflation report, built from what people actually spend. PCE stands for personal consumption expenditures.',
    why: 'It is the measure the Federal Reserve writes its own inflation target in.',
    when: 'Comes out once a month, usually at 08:30 in New York',
    publisher: 'US Bureau of Economic Analysis', readings: {}, readingShort: {},
  },
};
export const KINDS = {};   // the kinds that have a record, filled on load
export const ASSETS = {
  sol: { id: 'sol', name: 'SOL', long: 'Solana' },
  btc: { id: 'btc', name: 'BTC', long: 'Bitcoin' },
  eth: { id: 'eth', name: 'ETH', long: 'Ethereum' },
};
export const UPCOMING = [];
export const meta = { generated: null, closeFrom: null };

// An example wallet for the "your tokens" view. The shares are made up; the token records are real.
export const SAMPLE_WALLET = {
  holdings: [
    { id: 'sol', name: 'SOL', long: 'Solana', share: 0.46 },
    { id: 'jupiter-exchange-solana', name: 'JUP', long: 'Jupiter', share: 0.17 },
    { id: 'jito-staked-sol', name: 'JitoSOL', long: 'Jito Staked SOL', share: 0.14 },
    { id: 'pyth-network', name: 'PYTH', long: 'Pyth Network', share: 0.09 },
    { id: 'raydium', name: 'RAY', long: 'Raydium', share: 0.08 },
    { id: 'usdc', name: 'USDC', long: 'USD Coin', share: 0.06, flat: true },
  ],
};

// Tokens made to hold a price: there is no reaction to draw.
const STABLE = new Set(['usd-coin', 'tether', 'usds', 'paypal-usd', 'ethena-usde', 'usd1-wlfi', 'global-dollar', 'euro-coin', 'cash-4', 'usx', 'agora-dollar', 'first-digital-usd', 'dai', 'open-usd', 'usdgo']);
const NATIVE = new Set(['solana', 'wrapped-solana']);

// The small server beside the site (server.py, or web/api/wallet/index.php on a PHP host) keeps the API key and reads
// wallets. This asks whether it can: 'live', 'no-key', 'ended' (the key is past its date or refused) or 'no-server'.
export async function walletService() {
  let res;
  try { res = await fetch('api/wallet/', { cache: 'no-store' }); } catch { return 'live'; }   // a bad connection is not an answer
  if (!(res.headers.get('content-type') || '').includes('json')) return 'no-server';
  return (await res.json().catch(() => ({}))).state ?? 'live';
}

// Asks it which tokens an address holds. The address goes in the body, so it stays out of access logs.
export async function readWallet(address) {
  let res;
  try { res = await fetch('api/wallet/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }), signal: AbortSignal.timeout(30000) }); } catch { throw new Error('upstream'); }
  if (!(res.headers.get('content-type') || '').includes('json')) throw new Error(res.status >= 500 && res.status !== 501 ? 'upstream' : 'no-server');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || 'upstream');
  const seen = new Map();
  for (const h of body.holdings) {
    const id = NATIVE.has(h.id) ? 'sol' : h.id, known = names.get(id);
    const held = seen.get(id) ?? { id, name: known?.name ?? h.symbol, long: known?.long ?? h.name, share: 0, flat: STABLE.has(id) };
    held.share += h.share; seen.set(id, held);
  }
  const all = [...seen.values()].sort((a, b) => b.share - a.share), drawn = (h) => h.flat || store.has(`cpi|${h.id}`);
  return { holdings: all.filter(drawn), others: all.filter((h) => !drawn(h)) };
}

// Every token with a record, for choosing by hand when no wallet is read.
export const tokenList = () => [...names].map(([id, t]) => ({ id, name: t.name, long: t.long })).filter((t) => store.has(`cpi|${t.id}`));

const names = new Map([['sol', { name: 'SOL', long: 'Solana' }]]);
const store = new Map();   // "kind|asset" -> events

function shape(kind, asset, id, t0, reading, wide, raw) {
  const close = asset === 'sol' && raw?.close ? raw.close : null, vol = close ? raw.vol : null;
  let volX = NaN;
  if (vol) {
    let before = 0, after = 0;
    for (let i = 0; i < 60; i++) before += vol[i];
    for (let i = 60; i < 120; i++) after += vol[i];
    volX = before ? after / before : NaN;
  }
  const post = wide.slice(2), m15 = close ? close[75] : NaN;
  return {
    id, kind, asset, t0: t0 * 1000, reading, wide, close, vol, pool: close ? raw.pool : null,
    m15, h1: wide[3], h4: wide[6], h24: wide[26],
    range: Math.max(...post) - Math.min(...post), volX,
    held4: close ? Math.sign(m15) === Math.sign(close[300]) : null,
  };
}

async function load() {
  const res = await fetch('data/events.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`The record could not be loaded (${res.status}).`);
  const data = await res.json();
  meta.generated = data.generated;
  for (const [kind, k] of Object.entries(data.kinds)) {
    if (!ALL_KINDS[kind] || !k.events.length) continue;
    KINDS[kind] = { ...ALL_KINDS[kind], source: k.source, since: k.events[0].id.slice(0, 4) };
    if (!k.events.some((e) => e.reading)) { KINDS[kind].readings = {}; KINDS[kind].readingShort = {}; }
    for (const asset of Object.keys(ASSETS)) store.set(`${kind}|${asset}`, k.events.map((e) => shape(kind, asset, e.id, e.t0, e.reading, e.wide[asset], e)));
    const first = k.events.find((e) => e.close);
    if (first && (!meta.closeFrom || first.id < meta.closeFrom)) meta.closeFrom = first.id;
  }
  const t0s = Object.fromEntries((data.kinds.cpi?.events ?? []).map((e) => [e.id, e.t0]));
  for (const [tid, t] of Object.entries(data.tokens ?? {})) {
    names.set(tid, { name: t.name, long: t.long });
    store.set(`cpi|${tid}`, Object.entries(t.cpi).map(([id, wide]) => shape('cpi', tid, id, t0s[id], null, wide, null)));
  }
  SAMPLE_WALLET.holdings = SAMPLE_WALLET.holdings.filter((h) => h.flat || store.has(`cpi|${h.id}`));
  for (const u of data.upcoming ?? []) if (KINDS[u.kind]) UPCOMING.push({ kind: u.kind, date: u.date, t0: u.t0 * 1000 });
}
export const ready = load();

export const getEvents = (kind, asset = 'sol') => store.get(`${kind}|${asset}`) ?? [];
export const getEvent = (kind, asset, id) => getEvents(kind, asset).find((e) => e.id === id);

export function summarize(events) {
  const minute = events.filter((e) => e.close), withVol = minute.filter((e) => Number.isFinite(e.volX));
  const buckets = [];
  if (withVol.length) {
    for (let b = 0; b < 60; b++) {
      const ratios = withVol.map((e) => {
        let pre = 0, cur = 0;
        for (let i = 0; i < 60; i++) pre += e.vol[i];
        for (let i = b * 5; i < b * 5 + 5; i++) cur += e.vol[i];
        return cur / (pre / 12);
      });
      buckets.push({ t: b * 5 - 60, med: median(ratios), lo: quantile(ratios, 0.25), hi: quantile(ratios, 0.75) });
    }
  }
  const faded = buckets.findIndex((b) => b.t >= 0 && b.med < 1.5);
  return {
    n: events.length,
    up1: events.filter((e) => e.h1 > 0).length,
    down1: events.filter((e) => e.h1 < 0).length,
    up24: events.filter((e) => e.h24 > 0).length,
    down24: events.filter((e) => e.h24 < 0).length,
    heldN: minute.length,
    held4: minute.filter((e) => e.held4).length,
    medAbs1: median(events.map((e) => Math.abs(e.h1))),
    medRange: median(events.map((e) => e.range)),
    volN: withVol.length,
    volX: median(withVol.map((e) => e.volX)),
    volLo: Math.min(...withVol.map((e) => e.volX)),
    volHi: Math.max(...withVol.map((e) => e.volX)),
    volUp: withVol.filter((e) => e.volX > 1).length,
    fadeMin: faded > 0 ? buckets[faded].t : NaN,
    profile: buckets,
  };
}

// One scale for all the rings of a kind, so they can be compared: a large move for that kind.
// Anything beyond it is drawn at the edge.
export const ringScale = (events) => Math.max(1, quantile(events.flatMap((e) => e.wide.slice(2).map(Math.abs)), 0.9));
