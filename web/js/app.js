import { KINDS, ASSETS, UPCOMING, SAMPLE_WALLET, IS_SAMPLE, meta, ready, walletService, readWallet, tokenList, getEvents, getEvent, summarize, ringScale } from './data.js?v=20261213c';
import { Fan, play, still, drawTrace, drawProfile, sparkPath, sparkKnotX, ringSvg, pct, shortDate, whenLabel } from './fan.js?v=20261213c';

const view = document.getElementById('view');
const tip = document.getElementById('tip');
const caution = document.getElementById('caution');
const state = { hero: 'cpi', asset: 'sol', layer: 'wide', reading: 'all', showAll: false, wallet: null, service: 'live' };
let live = [];   // fans and timers owned by the current view
let redraw = []; // canvases to repaint when the theme changes
let quick = false; // a control was used: redraw briskly, without the arrival sequence
let tracePlayer = null;
let steps = {};  // where the arrow keys lead from the current page

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const times = (v) => (Number.isFinite(v) ? `${v.toFixed(1)}×` : 'n/a');
const sign = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const none = (text) => `<span class="none">${text}</span>`;
const longDate = (id) => new Date(id + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthYear = (id) => new Date(id + 'T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const clock = (t, zone) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone });
const localWhen = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const zoneName = () => (Intl.DateTimeFormat().resolvedOptions().timeZone || 'your time').split('/').pop().replace(/_/g, ' ');
const readingOf = (e) => KINDS[e.kind].readings[e.reading] ?? '';
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

function countdown(t) {
  let s = Math.max(0, Math.floor((t - Date.now()) / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const two = (n) => String(n).padStart(2, '0');
  return d ? `${d}d ${two(h)}h ${two(m)}m` : `${two(h)}h ${two(m)}m ${two(s)}s`;
}

function choice(name, options, current, label = name) {
  return `<div class="choice" role="group" aria-label="${esc(label)}">${options
    .map(([value, text, note]) => `<button type="button" data-set="${name}" data-value="${value}" aria-pressed="${value === current}">${esc(text)}${note ? `<small>${esc(note)}</small>` : ''}</button>`)
    .join('')}</div>`;
}
const pick = (label, name, options, current) => `<div class="pick"><span>${label}</span>${choice(name, options, current, label)}</div>`;
const nameOf = (e) => ASSETS[e.asset]?.name ?? e.asset.toUpperCase();
const lastEvent = () => Object.keys(KINDS).map((id) => getEvents(id).at(-1)).sort((x, y) => x.t0 - y.t0).at(-1);
// The archive: the API key has ended, or every release on the calendar has passed. The record stays as it is.
const isArchive = () => state.service === 'ended' || !UPCOMING.some((u) => u.t0 > Date.now());
const releases = (n) => `${n} release${n === 1 ? '' : 's'}`;

// What a reader needs beside a chart: what each mark is, how to read it, where the numbers come from.
const legend = (items) => `<ul class="legend">${items.map(([cls, text]) => `<li><i class="sw ${cls}" aria-hidden="true"></i>${text}</li>`).join('')}</ul>`;
function fanLegend(events, name, layer, mine) {
  const end = layer === 'close' ? (e) => e.close[300] : (e) => e.h24, word = layer === 'close' ? 'four hours later' : 'a day later';
  const up = events.filter((e) => end(e) > 0).length, down = events.filter((e) => end(e) < 0).length;
  return legend([
    ...(mine ? [['ink', 'this release']] : []),
    ['up', `${releases(up)} that left ${name} higher ${word}`],
    ['down', `${down} that left it lower`],
    ['gold', 'the typical release (the median)'],
    ['wash', 'where the middle half of them ran'],
  ]);
}
const howTo = (name, layer) => `<b>How to read it.</b> Every line is one past release. They all start together at the moment the number came out, then each goes its own way. A line that climbs means ${name} rose afterwards; a line that drops means it fell. ${layer === 'close' ? 'The first hour is drawn wider than the rest.' : 'The first four hours are drawn wider than the rest of the day.'}`;
const source = (k, a, layer, pool) => `<p class="source">Data: ${layer === 'close'
  ? `SOL price every minute in the ${esc(pool || 'largest')} SOL and USDC pool on Solana`
  : `${a.long} price every hour`}, from the Coingecko API. Release times from the ${esc(k.publisher)}.</p>`;
const tally = (when, up, down) => `<div class="tally" style="--p:${up + down ? (up / (up + down)).toFixed(4) : 0.5}">
  <p>${when}</p><div class="bar" aria-hidden="true"><i></i><i></i></div>
  <p class="split"><span class="up"><b class="n">${up}</b> higher</span><span class="down"><b class="n">${down}</b> lower</span></p></div>`;

function showTip(hit, x, y) {
  if (!hit) { tip.hidden = true; return; }
  const e = hit.e, reading = readingOf(e), name = nameOf(e);
  const when = hit.t === undefined ? '' : Math.abs(hit.t) < 1 ? 'at the release' : whenLabel(hit.t);
  tip.innerHTML = `<strong>${KINDS[e.kind].short} release, ${shortDate(e.id)}</strong>${reading ? `<span>${esc(reading)}</span>` : ''}
    ${when ? `<p class="at"><span>${name}, ${when}</span><b class="${sign(hit.v)}">${pct(hit.v)}</b></p>` : ''}
    <dl><dt>${name} 1 hour later</dt><dd class="${sign(e.h1)}">${pct(e.h1)}</dd><dt>4 hours later</dt><dd class="${sign(e.h4)}">${pct(e.h4)}</dd><dt>24 hours later</dt><dd class="${sign(e.h24)}">${pct(e.h24)}</dd></dl>
    <em>Select to open this day</em>`;
  tip.hidden = false;
  const w = tip.offsetWidth, left = Math.min(window.innerWidth - w - 12, Math.max(12, x + 16));
  tip.style.left = `${left}px`; tip.style.top = `${Math.max(12, y - tip.offsetHeight - 14)}px`;
}

function mountFan(id, opts, data) {
  const canvas = document.getElementById(id);
  if (!canvas) return null;
  const fan = new Fan(canvas, opts);
  fan.set({ ...data, speed: quick ? 1.7 : 1 });
  live.push(() => fan.destroy());
  redraw.push(() => fan.kick(true));
  return fan;
}
const open = (e) => (location.hash = `#/e/${e.kind}/${e.id}`);

// ---------- home ----------

function home() {
  if (!KINDS[state.hero]) state.hero = Object.keys(KINDS)[0];
  const archive = isArchive(), last = lastEvent();
  const next = archive ? null : UPCOMING.find((u) => u.t0 > Date.now());
  const k = KINDS[state.hero], events = getEvents(state.hero, 'sol'), s = summarize(events);
  const kinds = Object.values(KINDS), total = kinds.reduce((n, x) => n + getEvents(x.id).length, 0);
  const first = kinds.map((x) => x.since).sort()[0];

  const monday = archive ? new Date(last.t0) : new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d; });
  const today = new Date().toDateString();
  const dayOf = (t) => new Date(t).toDateString();
  const week = days.map((d) => {
    const coming = archive ? [] : UPCOMING.filter((u) => dayOf(u.t0) === d.toDateString());
    const done = kinds.flatMap((kind) => getEvents(kind.id).filter((e) => dayOf(e.t0) === d.toDateString()));
    return `<li class="${d.toDateString() === today ? 'is-today' : ''} ${d < new Date(today) ? 'is-past' : ''}">
      <span class="day">${d.toLocaleDateString('en-GB', { weekday: 'short' })} <b>${d.getDate()}</b></span>
      <span class="knot" aria-hidden="true"></span>
      ${coming.map((u) => `<a class="hang" href="#/e/${u.kind}"><b>${KINDS[u.kind].short}</b><span>${esc(KINDS[u.kind].plain)}, at ${clock(u.t0)}</span><em>see the ${getEvents(u.kind).length} before it</em></a>`).join('')}
      ${done.map((e) => `<a class="hang" href="#/e/${e.kind}/${e.id}"><b>${KINDS[e.kind].short}</b><span>${esc(KINDS[e.kind].plain)}</span><em class="${sign(e.h1)}">SOL ${pct(e.h1)} an hour later</em></a>`).join('')}
    </li>`;
  }).join('');

  const ledger = kinds.map((kind) => {
    const sum = summarize(getEvents(kind.id, 'sol'));
    return `<a class="row" href="#/e/${kind.id}">
      <div class="row-name"><h3>${kind.short}</h3><p class="full">${esc(kind.name)}</p><p>${esc(kind.what)}</p></div>
      <canvas class="mini" id="mini-${kind.id}" aria-hidden="true"></canvas>
      <dl>
        <div><dt>Past releases, since ${kind.since}</dt><dd>${sum.n}</dd></div>
        <div><dt>SOL higher an hour later</dt><dd>${sum.up1} of ${sum.n}</dd></div>
        <div><dt>Trading in the hour after, against the hour before</dt><dd>${times(sum.volX)}</dd></div>
      </dl>
    </a>`;
  }).join('');

  view.innerHTML = `
  <section class="intro">
    <div>
      <h1>What Solana did after ${total} US economic announcements</h1>
      <p class="lede">A few scheduled US reports move every market each month: inflation, the Federal Reserve's interest rate, jobs. Catalyst lines them up, going back to ${first}, and shows what happened to SOL in the hours after each one: where the price went and how much was traded.</p>
      ${archive ? `<p class="archive"><b>This is the archive.</b> It holds every one of these releases up to ${longDate(last.id)}. New ones are no longer added, and everything on record still opens.</p>` : ''}
    </div>
    ${next ? `<aside class="next">
      <p>The next announcement</p>
      <h2><a href="#/e/${next.kind}">${esc(KINDS[next.kind].name)}</a></h2>
      <p class="when">${localWhen(next.t0)}, ${esc(zoneName())} time</p>
      <p class="count"><small>comes out in</small><span data-countdown="${next.t0}">${countdown(next.t0)}</span></p>
    </aside>` : `<aside class="next">
      <p>The last one in the record</p>
      <h2><a href="#/e/${last.kind}/${last.id}">${esc(KINDS[last.kind].name)}</a></h2>
      <p class="when">${longDate(last.id)}</p>
      <p class="count"><small>SOL an hour later</small><span class="${sign(last.h1)}">${pct(last.h1)}</span></p>
    </aside>`}
  </section>

  <section class="plate">
    <header class="fig">
      <div>
        <h2>SOL in the day after each ${esc(k.subject)}</h2>
        <p class="says">You are looking at <b>${s.n} past releases</b>, ${k.since} to ${longDate(events.at(-1).id)}. One hour after the number came out, SOL was <b class="up">higher ${s.up1} times</b> and <b class="down">lower ${s.down1} times</b>.</p>
      </div>
      ${pick('Announcement', 'hero', kinds.map((x) => [x.id, x.short, x.plain]), state.hero)}
    </header>
    ${fanLegend(events, 'SOL', 'wide')}
    <canvas class="fan fan-hero" id="hero" role="img" aria-label="SOL price paths after each ${esc(k.short)} release. ${s.up1} of ${s.n} were higher an hour later."></canvas>
    <p class="caption">${howTo('SOL', 'wide')} Point at a line to read that day, select it to open it.</p>
    ${source(k, ASSETS.sol, 'wide')}
  </section>

  <section class="week">
    <h2>${archive ? 'The last week in the record' : 'This week'}</h2>
    <p class="caption">${archive ? `The week of ${longDate(last.id)}, and what SOL did after each release in it.` : `What is due this week, in ${esc(zoneName())} time. A day that has passed shows what SOL did.`}</p>
    <ol class="thread">${week}</ol>
  </section>

  <section class="ledger">
    <h2>The ${['', 'one', 'two', 'three', 'four', 'five'][kinds.length] ?? kinds.length} announcements Catalyst follows</h2>
    <p class="caption">Each small chart is the same picture as above for that announcement. Select a row to open it.</p>
    ${ledger}
  </section>`;

  mountFan('hero', { onHover: showTip, onPick: open }, { events, layer: 'wide', animate: true });
  kinds.forEach((kind, i) => {
    const mini = mountFan(`mini-${kind.id}`, { compact: true, delay: 250 + i * 160 }, { events: getEvents(kind.id, 'sol'), layer: 'wide', animate: true });
    document.getElementById(`mini-${kind.id}`).closest('.row').addEventListener('pointerenter', () => mini.replay(1.5));
  });

  const timer = setInterval(() => document.querySelectorAll('[data-countdown]').forEach((el) => (el.textContent = countdown(+el.dataset.countdown))), 1000);
  live.push(() => clearInterval(timer));
}

// ---------- one kind of event ----------

function eventPage(kindId) {
  const k = KINDS[kindId];
  if (!k) return notFound();
  const all = getEvents(kindId, state.asset);
  const readings = Object.keys(k.readings), hasReadings = readings.length > 0;
  if (state.reading !== 'all' && !k.readings[state.reading]) state.reading = 'all';
  const events = state.reading === 'all' ? all : all.filter((e) => e.reading === state.reading);
  const s = summarize(events), a = ASSETS[state.asset];
  const minuteN = getEvents(kindId, 'sol').filter((e) => e.close).length;
  if (state.layer === 'close' && !minuteN) state.layer = 'wide';
  const close = state.layer === 'close';
  const shown = close ? events.filter((e) => e.close) : events;
  const after1 = close ? (e) => e.close[120] : (e) => e.h1;
  const up = shown.filter((e) => after1(e) > 0).length, down = shown.filter((e) => after1(e) < 0).length;
  const rows = [...events].reverse();
  const visible = state.showAll ? rows : rows.slice(0, 12);
  const since = meta.closeFrom ? monthYear(meta.closeFrom) : '';
  const minuteBasis = `From the ${releases(s.volN)} since ${since}, when the minute record of the largest SOL and USDC pool on Solana begins.`;
  const solOnly = state.asset !== 'sol';
  // a second rise in the bars has a plain cause in the day's timetable; name it rather than leave it a puzzle
  const paceAt = (t) => s.profile.find((x) => x.t === t)?.med ?? NaN;
  const second = /08:30/.test(k.when) && paceAt(60) > paceAt(55) * 1.5 ? ' The second rise, an hour in, is when the US stock market opens at 09:30 in New York.'
    : kindId === 'fomc' && paceAt(30) > paceAt(25) * 1.5 ? " The second peak, half an hour in, is when the Fed chair's press conference starts at 14:30." : '';

  view.innerHTML = `
  <nav class="crumb"><a href="#/">Overview</a><span>${esc(k.name)}</span></nav>
  <section class="head">
    <h1>${esc(k.name)}</h1>
    <p class="lede">${esc(k.what)} ${esc(k.why)}</p>
    <p class="facts">${esc(k.when)}. ${all.length} releases on this page, ${monthYear(all[0].id)} to ${monthYear(all[all.length - 1].id)}.</p>
  </section>

  <section class="plate">
    <header class="fig">
      <div>
        <h2>${a.name} in the ${close ? 'four hours' : 'day'} after each ${esc(k.subject)}</h2>
        ${shown.length ? `<p class="says">You are looking at <b>${a.name}</b> around <b>${releases(shown.length)}</b>${state.reading === 'all' ? '' : ` (${esc(k.readings[state.reading].toLowerCase())})`}, ${monthYear(shown[0].id)} to ${monthYear(shown[shown.length - 1].id)}, priced ${close ? 'every minute on Solana' : 'every hour'}. One hour after the number came out, ${a.name} was <b class="up">higher ${up} time${up === 1 ? '' : 's'}</b> and <b class="down">lower ${down} time${down === 1 ? '' : 's'}</b>.</p>` : ''}
      </div>
    </header>
    <div class="controls">
      ${pick('Coin', 'asset', Object.values(ASSETS).map((x) => [x.id, x.name, x.long]), state.asset)}
      ${pick('Detail', 'layer', [['wide', 'Hour by hour', `every release since ${k.since}`], ...(minuteN ? [['close', 'Minute by minute', `SOL on Solana, since ${since}`]] : [])], state.layer)}
      ${hasReadings ? pick('Which releases', 'reading', [['all', 'All of them', releases(all.length)], ...readings.map((r) => [r, k.readingShort[r], releases(all.filter((e) => e.reading === r).length)])], state.reading) : ''}
    </div>
    ${shown.length ? `${fanLegend(shown, a.name, state.layer)}
    <canvas class="fan" id="fan" role="img" aria-label="${a.name} after ${shown.length} ${esc(k.short)} releases"></canvas>
    <p class="caption">${howTo(a.name, state.layer)} Point at a line to read that day, select it to open it.</p>
    ${source(k, a, state.layer, shown[0].pool)}` : `<p class="empty">None of these releases is on the minute record yet. It begins in ${since}. Choose "Hour by hour" to see them.</p>`}
  </section>

  <section class="findings">
    <h2>What happened after these ${releases(s.n)}</h2>
    <div class="qa">
      <article>
        <h3>Did ${a.name} go up or down?</h3>
        ${tally('One hour later', s.up1, s.down1)}
        ${tally('A day later', s.up24, s.down24)}
        <p class="basis">All ${releases(s.n)}, hourly prices.</p>
      </article>
      <article>
        <h3>How far did it move?</h3>
        <p class="answer"><b class="n">${Number.isFinite(s.medAbs1) ? s.medAbs1.toFixed(1) : 'n/a'}%</b> in the first hour, up or down, in the usual release.</p>
        <p class="answer"><b class="n">${Number.isFinite(s.medRange) ? s.medRange.toFixed(1) : 'n/a'}%</b> between the highest and the lowest hour of the day that followed.</p>
        <p class="basis">All ${releases(s.n)}, hourly prices. "Usual" is the median: half moved more, half less.</p>
      </article>
      <article>
        <h3>Was more traded afterwards?</h3>
        ${s.volN ? `<p class="answer"><b class="n">${s.volUp} of ${s.volN}</b> releases saw more SOL traded on Solana in the hour after than in the hour before.</p>
        <p class="answer"><b class="n">${times(s.volX)}</b> as much in the usual one${s.volN > 1 ? `, from ${times(s.volLo)} to ${times(s.volHi)}` : ''}.</p>
        <p class="basis">${minuteBasis}</p>`
        : `<p class="basis">${solOnly ? 'Trading is measured on Solana, for SOL only. Choose SOL above to see it.' : `None of these releases is on the minute record yet. It begins in ${since}.`}</p>`}
      </article>
      <article>
        <h3>Did the first move last?</h3>
        ${s.heldN ? `<p class="answer"><b class="n">${s.held4} of ${s.heldN}</b> times, the direction SOL took in the first fifteen minutes was still its direction four hours later.</p>
        <p class="basis">${minuteBasis}</p>`
        : `<p class="basis">${solOnly ? 'This needs minute prices, which are kept for SOL only. Choose SOL above to see it.' : `This needs minute prices, and none of these releases has them yet. The minute record begins in ${since}.`}</p>`}
      </article>
    </div>
  </section>

  ${s.profile.length ? `<section class="plate">
    <header class="fig"><div>
      <h2>How long the extra trading lasts</h2>
      <p class="says">Each bar is five minutes of SOL trading on Solana, compared with the pace of the hour before the release. A bar at 4× means four times as much was traded.</p>
    </div></header>
    ${legend([['bar before', 'before the release'], ['bar', 'after it, the usual release'], ['whisker', 'the middle half of releases']])}
    <canvas class="strip" id="profile" role="img" aria-label="Typical traded volume around the release, relative to the hour before"></canvas>
    <p class="caption">${!Number.isFinite(s.fadeMin) ? 'Trading was still above the pace of the hour before four hours after the release.'
      : s.fadeMin < 60 ? `The first burst is short: about ${s.fadeMin} minutes after the release, trading is back near the pace of the hour before.`
      : `Trading stays above the pace of the hour before for about ${(s.fadeMin / 60).toFixed(1)} hours.`}${second} ${minuteBasis}</p>
  </section>` : ''}

  <section class="almanac">
    <h2>Every release as a ring</h2>
    ${ringGuide(events[events.length - 1], ringScale(all), a.name)}
    ${almanac(kindId, events, all)}
  </section>

  <section class="table">
    <h2>Every release as numbers</h2>
    <p class="caption">Each percentage is the change in ${a.name}'s price from the moment of the release. Trading is the hour after against the hour before, on Solana. Select a row to open that day.</p>
    <div class="scroll"><table>
      <thead><tr><th>Date</th>${hasReadings ? '<th>What the report said</th>' : ''}<th class="num opt">15 min later</th><th class="num">1 hour later</th><th class="num opt">4 hours later</th><th class="num">24 hours later</th><th class="num">Trading</th><th class="opt num">The day's shape</th></tr></thead>
      <tbody>${visible.map((e) => `<tr data-href="#/e/${kindId}/${e.id}" tabindex="0">
        <td><a href="#/e/${kindId}/${e.id}">${shortDate(e.id)}</a></td>${hasReadings ? `<td>${esc(readingOf(e)) || none('not compared')}</td>` : ''}
        <td class="num opt ${sign(e.m15)}">${Number.isFinite(e.m15) ? pct(e.m15) : none('hourly only')}</td><td class="num ${sign(e.h1)}">${pct(e.h1)}</td>
        <td class="num opt ${sign(e.h4)}">${pct(e.h4)}</td><td class="num ${sign(e.h24)}">${pct(e.h24)}</td>
        <td class="num">${Number.isFinite(e.volX) ? times(e.volX) : none('not recorded')}</td>
        <td class="opt"><svg class="spark ${sign(e.h24)}" viewBox="0 0 96 26" aria-hidden="true"><path d="${sparkPath(e.wide)}"/><circle cx="${sparkKnotX()}" cy="13" r="2"/></svg></td>
      </tr>`).join('')}</tbody>
    </table></div>
    ${rows.length > 12 ? `<button type="button" class="more" data-set="showAll" data-value="${!state.showAll}">${state.showAll ? 'Show the latest twelve' : `Show all ${rows.length} releases`}</button>` : ''}
  </section>`;

  mountFan('fan', { onHover: showTip, onPick: open }, { events, layer: state.layer, animate: true, name: a.name });
  const profile = document.getElementById('profile');
  if (profile) { const p = play(profile, (x) => drawProfile(profile, s.profile, x), { dur: quick ? 900 : 1700 }); live.push(p.stop); redraw.push(p.repaint); }
}

// One ring, taken apart: the same explanation every ring on the page follows.
function ringGuide(e, scale, name) {
  if (!e) return '';
  return `<div class="guide">
    <figure>${ringSvg(e, { size: 190, scale, detail: true })}<figcaption>${shortDate(e.id)}, as an example</figcaption></figure>
    <ul>
      <li><b>One ring is one release.</b> The gold dot on top is the moment the number came out.</li>
      <li><b>The line runs clockwise</b> through the 24 hours that followed, back round to the top.</li>
      <li><b>Outside the grey circle</b> ${name} was above its price at the release. <b>Inside it</b>, below.</li>
      <li><b class="up">A green ring</b> ended the day higher, <b class="down">a red one</b> lower. All rings share one scale, so a bigger bulge is a bigger move.</li>
    </ul>
  </div>`;
}

function almanac(kindId, events, all) {
  const scale = ringScale(all), years = {};
  for (const e of events) (years[e.id.slice(0, 4)] ||= []).push(e);
  return `<div class="years">${Object.entries(years).map(([year, es]) => `<div class="year"><h3>${year}</h3><ol>${es.map((e, i) => `<li style="--i:${i}"><a href="#/e/${kindId}/${e.id}" data-ring="${e.id}" aria-label="${shortDate(e.id)}, ${pct(e.h24)} a day later">${ringSvg(e, { size: 76, scale })}<span>${new Date(e.id + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</span></a></li>`).join('')}</ol></div>`).join('')}</div>`;
}

// ---------- one release ----------

function releasePage(kindId, id) {
  const k = KINDS[kindId], e = k && getEvent(kindId, state.asset, id);
  if (!e) return notFound();
  const all = getEvents(kindId, state.asset), i = all.indexOf(e), a = ASSETS[state.asset];
  const sol = getEvent(kindId, 'sol', id);   // the minute record follows SOL
  const prev = all[i - 1], next = all[i + 1];
  const rank = [...all].sort((x, y) => Math.abs(y.h1) - Math.abs(x.h1)).indexOf(e) + 1;
  const scale = ringScale(all), reading = readingOf(e);
  const moved = (v) => (v > 0 ? 'rose' : v < 0 ? 'fell' : 'did not move');
  steps = { ArrowLeft: prev && `#/e/${kindId}/${prev.id}`, ArrowRight: next && `#/e/${kindId}/${next.id}` };
  const step = (x, dir, cls, rel) => x
    ? `<a class="step ${cls}" href="#/e/${kindId}/${x.id}" rel="${rel}">${ringSvg(x, { size: 84, scale })}<span class="dir"><i class="arrow" aria-hidden="true"></i>${dir}</span><b>${shortDate(x.id)}</b><em class="${sign(x.h1)}">${a.name} ${pct(x.h1)} an hour later</em></a>`
    : `<p class="step ${cls} none">${cls === 'earlier' ? 'This is the first release on this page.' : 'This is the latest release.'}</p>`;
  let lastYear = '', n = 0;
  const beads = all.map((x) => {
    const year = x.id.slice(0, 4), first = year !== lastYear; lastYear = year;
    return `<li class="${first ? 'new-year' : ''}" style="--n:${n++}"${first ? ` data-year="${year}"` : ''}><a href="#/e/${kindId}/${x.id}" class="${sign(x.h24)}"${x === e ? ' aria-current="true"' : ''} data-label="${shortDate(x.id)}" aria-label="${shortDate(x.id)}"></a></li>`;
  }).join('');

  view.innerHTML = `
  <nav class="crumb"><a href="#/">Overview</a><a href="#/e/${kindId}">${esc(k.name)}</a><span>${shortDate(id)}</span></nav>
  <section class="head with-ring">
    <div>
      <h1>${k.short} release, ${longDate(id)}</h1>
      <p class="lede">${esc(k.what)} This one came out at ${clock(e.t0, 'America/New_York')} in New York${clock(e.t0) === clock(e.t0, 'America/New_York') ? '' : `, ${clock(e.t0)} ${esc(zoneName())} time`}.${reading ? ` ${esc(reading)}.` : ''}</p>
      <p class="facts">This page follows ${a.name} through that one day, from the hour before the release to 24 hours after.</p>
    </div>
    <figure>${ringSvg(e, { size: 236, scale, detail: true })}<figcaption><b class="${sign(e.h24)}">${a.name} ${pct(e.h24)} a day later.</b> The day as a ring: it starts at the gold dot and runs clockwise for 24 hours. Outside the grey circle ${a.name} was above its price at the release, inside it was below.</figcaption></figure>
  </section>

  <section class="readout">
    <h2>${a.name}'s price, measured from the moment of the release</h2>
    <dl>
      ${sol.close ? `<div><dt>15 minutes later</dt><dd class="${sign(sol.m15)}">${pct(sol.m15)}</dd></div>` : ''}
      <div><dt>1 hour later</dt><dd class="${sign(e.h1)}">${pct(e.h1)}</dd></div>
      <div><dt>4 hours later</dt><dd class="${sign(e.h4)}">${pct(e.h4)}</dd></div>
      <div><dt>24 hours later</dt><dd class="${sign(e.h24)}">${pct(e.h24)}</dd></div>
      ${sol.close ? `<div><dt>Trading, against the hour before</dt><dd>${times(sol.volX)}</dd></div>` : ''}
    </dl>
    <p><b>In plain words.</b> ${a.name} ${moved(e.h1)} ${Math.abs(e.h1).toFixed(2)}% in the first hour and ${e.h24 > 0 ? 'was up' : e.h24 < 0 ? 'was down' : 'was flat'} ${Math.abs(e.h24).toFixed(2)}% a day later. Of ${all.length} ${k.short} releases, this was the ${ordinal(rank)} largest first hour.${sol.close ? (sol.held4 ? ' The direction of the first fifteen minutes was still the direction four hours later.' : ' The first fifteen minutes pointed one way and the next four hours went the other.') : ''}</p>
    ${sol.close && state.asset === 'sol' && Math.abs(sol.close[120] - e.h1) > 0.3 ? `<p class="basis">The 15 minute figure is measured from the price at the exact minute of release, the hourly ones from the last hourly price before it, so they can disagree a little. <a href="#/method">How each is measured</a></p>` : ''}
  </section>

  <section class="plate">
    <header class="fig">
      <div>
        <h2>This release next to the other ${all.length - 1}</h2>
        <p class="says">The dark line is ${shortDate(id)}. Behind it is every other ${k.short} release since ${k.since}, so you can see whether this day was ordinary or unusual.</p>
      </div>
      ${pick('Coin', 'asset', Object.values(ASSETS).map((x) => [x.id, x.name]), state.asset)}
    </header>
    ${fanLegend(all, a.name, 'wide', true)}
    <canvas class="fan" id="fan" role="img" aria-label="This release drawn over every other ${k.short} release"></canvas>
    <p class="caption">${howTo(a.name, 'wide')}</p>
    ${source(k, a, 'wide')}
  </section>

  <section class="plate">
    <header class="fig">
      <div>
        <h2>The same release, minute by minute</h2>
        ${sol.close ? `<p class="says">The line is SOL's price every minute, from one hour before the release to four hours after. The bars under it are the dollars traded on Solana every five minutes.</p>` : ''}
      </div>
      ${sol.close ? '<button type="button" class="more" data-replay>Replay the release</button>' : ''}
    </header>
    ${sol.close ? `${legend([['ink2', 'SOL before the release'], [sign(sol.close[300]) || 'up', 'SOL after it'], ['bar before', 'traded before'], ['bar', 'traded after']])}
    <canvas class="trace" id="trace" role="img" aria-label="Price and traded volume by the minute around the release"></canvas>
    ${source(k, ASSETS.sol, 'close', sol.pool)}`
    : `<p class="empty">Minute prices from Solana begin in ${monthYear(meta.closeFrom)}. This release is older, so it is on record by the hour only.</p>`}
  </section>

  <nav class="strand" aria-label="Other ${k.short} releases">
    <h2>Other ${k.short} releases</h2>
    <div class="steps">${step(prev, 'The one before', 'earlier', 'prev')}${step(next, 'The one after', 'later', 'next')}</div>
    <ol class="beads">${beads}</ol>
    <p class="caption">Each dot is one ${k.short} release, the oldest on the left. Green ended the day higher, red lower, and the ringed one is the day you are on. The arrow keys step from one to the next.</p>
  </nav>`;
  const here = view.querySelector('.beads [aria-current]');
  if (here) { const strip = here.closest('.beads'); strip.scrollLeft = here.parentNode.offsetLeft - strip.clientWidth / 2; }

  mountFan('fan', { onHover: showTip, onPick: open }, { events: all, layer: 'wide', highlight: id, animate: true, name: a.name });
  const trace = document.getElementById('trace');
  tracePlayer = null;
  if (trace) { tracePlayer = play(trace, (x) => drawTrace(trace, sol, x, 'SOL'), { dur: 3200 }); live.push(tracePlayer.stop); redraw.push(tracePlayer.repaint); }
}

// ---------- your tokens ----------

const WALLET_TROUBLE = {
  address: 'That does not look like a Solana address. It should be 32 to 44 letters and digits. Check it and try again.',
  busy: 'Too many wallets are being read right now. Try again in a minute, or choose your tokens below.',
  upstream: 'The wallet could not be read just now. Try again in a moment, or choose your tokens below.',
  'no-wallet': 'No Solana wallet was found in this browser. Paste an address, or choose your tokens below.',
  refused: 'The wallet was not connected. Paste an address, or choose your tokens below.',
};
// Why wallets are not read here. The list of tokens takes their place.
const NO_WALLETS = {
  ended: 'Catalyst no longer reads wallets: its access to live balances has ended. The past record is all here.',
  'no-key': 'This copy runs without a Coingecko API key, so it cannot read wallets. The past record is all here.',
  'no-server': 'This copy runs without the small server that reads wallets. The past record is all here.',
};
const picked = new Set();
const SHOWN = 12;   // cards on the page; smaller holdings are named under them
let walletAsk = 0;

async function openWallet(address) {
  const ask = ++walletAsk;
  state.wallet = { address, loading: true }; redrawWallet();
  let next;
  try { next = { address, ...(await readWallet(address)) }; } catch (err) { next = { address, trouble: err.message }; }
  if (ask !== walletAsk) return;
  if (NO_WALLETS[next.trouble]) { state.service = next.trouble; next = null; }
  state.wallet = next; redrawWallet();
}
async function connectWallet() {
  const provider = [window.phantom?.solana, window.solflare, window.backpack, window.solana].find((p) => p?.connect);
  if (!provider) { state.wallet = { trouble: 'no-wallet' }; return redrawWallet(); }
  try {
    const answer = await provider.connect();
    openWallet(String(answer?.publicKey ?? provider.publicKey));
  } catch { state.wallet = { trouble: 'refused' }; redrawWallet(); }
}
const showLabel = () => (picked.size ? `Show ${picked.size === 1 ? 'it' : `these ${picked.size}`}` : 'Choose at least one');
function pickToken(button) {
  const id = button.dataset.token, on = !picked.has(id), go = view.querySelector('[data-show-picked]');
  if (on) picked.add(id); else picked.delete(id);
  button.setAttribute('aria-pressed', on);
  go.disabled = !picked.size; go.textContent = showLabel();
  try { localStorage.setItem('catalyst-tokens', JSON.stringify([...picked])); } catch {}
}
function redrawWallet() {
  if (!/^#\/wallet/.test(location.hash)) return;
  const y = window.scrollY; quick = true; render(); quick = false; window.scrollTo(0, y);
}

function walletPage(example) {
  const w = example ? SAMPLE_WALLET : state.wallet?.holdings ? state.wallet : null;
  const recent = getEvents('cpi', 'sol').slice(-6);
  const closed = NO_WALLETS[state.service], tokens = example ? [] : tokenList();
  if (!picked.size && !w) try { JSON.parse(localStorage.getItem('catalyst-tokens') ?? '[]').forEach((id) => picked.add(id)); } catch {}
  [...picked].forEach((id) => { if (!example && !tokens.some((t) => t.id === id)) picked.delete(id); });
  const ask = `
  ${closed ? `<p class="archive">${closed}</p>` : `<section class="connect">
    <button type="button" class="primary" data-caution-open>Connect a wallet</button>
    <p>Or paste an address to look without connecting.</p>
    <form data-form="address"><input type="text" name="address" id="address" value="${esc(state.wallet?.address ?? '')}" placeholder="Solana address" aria-label="Solana address" autocomplete="off" spellcheck="false" required><button type="submit" class="more"${state.wallet?.loading ? ' disabled' : ''}>Look</button></form>
    <p class="answer" role="status">${state.wallet?.loading ? 'Reading the wallet…' : esc(WALLET_TROUBLE[state.wallet?.trouble] ?? (state.wallet?.trouble ? WALLET_TROUBLE.upstream : ''))}</p>
  </section>`}
  <section class="choose">
    <h2>${closed ? 'Choose the tokens you hold' : 'Or choose your tokens yourself'}</h2>
    <p class="caption">${tokens.length} tokens on Solana have a record here. Nothing is read and nothing is sent: your choice stays in this browser.</p>
    <div class="choice" role="group" aria-label="Tokens">${tokens.map((t) => `<button type="button" data-token="${esc(t.id)}" aria-pressed="${picked.has(t.id)}">${esc(t.name)}<small>${esc(t.long)}</small></button>`).join('')}</div>
    <p class="go"><button type="button" class="primary" data-show-picked${picked.size ? '' : ' disabled'}>${showLabel()}</button> <a href="#/wallet/example">Look at an example wallet</a></p>
  </section>`;
  const card = (t) => {
    const share = t.share >= 0.01 ? `${Math.round(t.share * 100)}%` : 'Less than 1%';
    const head = `<header><h3>${esc(t.name)}</h3><p>${esc(t.long)}</p>${w.picked ? '' : `<span class="share" style="--s:${t.share}">${share} of the wallet</span>`}</header>`;
    if (t.flat) return `<article>${head}<p class="empty">A stablecoin: it holds its price by design, so there is nothing to draw.</p></article>`;
    const es = getEvents('cpi', t.id).slice(-6), sum = summarize(es), last = es[es.length - 1];
    return `<article>${head}
      <canvas class="small" id="tok-${esc(t.id)}" role="img" aria-label="${esc(t.name)} after the last six CPI releases"></canvas>
      <dl><div><dt>Higher an hour later</dt><dd>${sum.up1} of ${es.length}</dd></div><div><dt>Usual move in the first hour</dt><dd>${sum.medAbs1.toFixed(2)}%</dd></div><div><dt>A day after the last one, ${shortDate(last.id)}</dt><dd class="${sign(last.h24)}">${pct(last.h24)}</dd></div></dl>
    </article>`;
  };
  const most = w?.picked ? Infinity : SHOWN, shown = w ? w.holdings.slice(0, most) : [], rest = w ? w.holdings.slice(most) : [], others = w?.others ?? [];
  const list = (hs) => hs.slice(0, 20).map((h) => esc(h.name)).join(', ') + (hs.length > 20 ? ` and ${hs.length - 20} more` : '');
  const who = example ? `<b>An example wallet</b> ${none('with made-up shares. The token records are real.')}`
    : w?.picked ? `<b>Your choice</b> ${none('kept in this browser only.')}`
    : w ? `<b>${esc(w.address.slice(0, 4))}…${esc(w.address.slice(-4))}</b> ${none('read a moment ago. Shares are by dollar value, among the tokens Coingecko lists.')}` : '';
  view.innerHTML = `
  <nav class="crumb"><a href="#/">Overview</a><span>Your tokens</span></nav>
  <section class="head">
    <h1>Your tokens after the last six inflation reports</h1>
    <p class="lede">${closed ? 'Choose the tokens you hold and see what each of them did in the day after recent CPI releases.' : 'Catalyst reads which tokens a Solana wallet holds, then shows what each of them did in the day after recent CPI releases. It only reads. Nothing is signed and nothing moves.'}</p>
  </section>
  ${!w ? ask : `
  <section class="holder">
    <p>${who}</p>
    <button type="button" class="more" data-wallet-close>${w.picked ? 'Change the tokens' : example ? (closed ? 'Choose your tokens' : 'Read a wallet') : 'Close it'}</button>
  </section>
  ${shown.length ? `<p class="says">You are looking at <b>${shown.length} token${shown.length === 1 ? '' : 's'}</b> and, for each, the <b>${recent.length} CPI releases</b> from ${shortDate(recent[0].id)} to ${shortDate(recent[recent.length - 1].id)}. In every small chart a line is one release: it starts at the release on the left and runs through the next 24 hours. Up means the token rose.</p>
  ${legend([['up', 'a release that left the token higher a day later'], ['down', 'one that left it lower'], ['gold', 'the typical release']])}
  <section class="tokens">${shown.map(card).join('')}</section>` : `<p class="says">${others.length ? 'None of the tokens in this wallet has a record here yet.' : 'This wallet holds no token that Coingecko lists with a price.'}</p>`}
  ${rest.length ? `<p class="caption">Smaller holdings, not drawn: ${list(rest)}.</p>` : ''}
  ${others.length ? `<p class="caption">Also held, with no record here yet: ${list(others)}.</p>` : ''}
  <p class="source">Data: ${example || w?.picked ? '' : 'balances and '}each token's price every hour, from the Coingecko API. Release times from the ${esc(KINDS.cpi?.publisher ?? 'publisher')}.</p>`}`;

  shown.forEach((t, i) => { if (!t.flat) mountFan(`tok-${t.id}`, { compact: true, delay: 200 + i * 140 }, { events: getEvents('cpi', t.id).slice(-6), layer: 'wide', animate: true }); });
}

// ---------- method ----------

function methodPage() {
  const built = meta.generated ? new Date(meta.generated).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }) : 'not known';
  view.innerHTML = `
  <nav class="crumb"><a href="#/">Overview</a><span>Method</span></nav>
  <article class="prose">
    <h1>How the numbers are made</h1>
    <p class="lede">Every figure on this site comes from two things: an official calendar that says when something was announced, and a price or volume series from the Coingecko API. This page says which, and how they are put together.</p>

    <h2>The minute of release</h2>
    <p>A release is one scheduled announcement: a CPI report, a Federal Reserve decision, a jobs report or a PCE report, at the minute it was published. Release days and times come from the publisher of each report: the US Bureau of Labor Statistics for CPI and the employment report, the Bureau of Economic Analysis for PCE, and the Federal Reserve for rate decisions. Times are New York times, converted with the daylight saving rule in force on that day. PCE begins in 2025 because the release times of earlier reports could not be confirmed from the publisher's pages.</p>

    <h2>Two ways of looking</h2>
    <p><b>Hour by hour, since 2021.</b> The price of SOL, BTC and ETH every hour, from two hours before a release to a day after it. Changes are measured from the last hourly price at or before the release. For a report released at 08:30 that is the 08:00 price, so anything that happened in that half hour is counted in.</p>
    <p><b>Minute by minute, on Solana.</b> The price and traded volume of SOL in the largest SOL and USDC pool on Solana, every minute from an hour before to four hours after. Changes are measured from the price at the minute of release. That pool's minute record begins in ${meta.closeFrom ? monthYear(meta.closeFrom) : 'the recent past'}, so this view covers fewer releases and grows with each new one.</p>
    <p>The two views can differ for the same release, because they start from different reference prices and the hourly one is coarser.</p>

    <h2>What each figure means</h2>
    <dl class="defs">
      <div><dt>Change after the release</dt><dd>The price at a later moment against the reference price, in percent. Hourly values between two hours are read off a straight line between them.</dd></div>
      <div><dt>Trading in the hour after</dt><dd>Dollars of SOL traded in the pool in the sixty minutes after the release, divided by the sixty minutes before. 2× means twice as much.</dd></div>
      <div><dt>The first move lasted</dt><dd>On the minute record: the price was on the same side of the release price after four hours as it was after fifteen minutes.</dd></div>
      <div><dt>Typical, usual, median</dt><dd>The middle release: half were above it and half below. One extreme day does not move it.</dd></div>
      <div><dt>What the report said</dt><dd>For CPI: whether the twelve-month inflation rate in the report was higher or lower than the month before, from the BLS's own index. For the Federal Reserve: whether the target rate was raised, held or cut, from its own table. A blank could not be compared or confirmed.</dd></div>
      <div><dt>The ring</dt><dd>One release drawn round a circle: the day after it, clockwise from the gold dot at the top. Outside the circle the price was above its reference, inside it was below. Every ring of one kind is drawn to the same scale, and the largest days are held at the edge.</dd></div>
    </dl>

    <h2>Where the data comes from</h2>
    <div class="scroll"><table>
      <thead><tr><th>Used for</th><th>Coingecko API</th></tr></thead>
      <tbody>
        <tr><td>Hourly price since 2021</td><td><code>/coins/{id}/market_chart/range</code></td></tr>
        <tr><td>Minute price and volume on Solana</td><td><code>/onchain/networks/solana/pools/{address}/ohlcv/minute</code></td></tr>
        <tr><td>Which tokens a wallet holds</td><td><code>/onchain/wallets/{address}/balances</code></td></tr>
        <tr><td>Token names</td><td><code>/coins/markets</code></td></tr>
      </tbody>
    </table></div>
    <p>These numbers were built on ${built}.</p>

    <h2>What this is not</h2>
    <p>Catalyst describes what happened. It does not say what will happen next, and nothing here is advice to buy or sell anything. A pattern across seventy releases can fail on the seventy-first.</p>
  </article>`;
}

view.addEventListener('pointerover', (ev) => {
  const a = ev.target.closest?.('[data-ring]');
  if (!a) return;
  const [, , kind] = location.hash.replace(/^#/, '').split('/');
  const e = getEvent(kind, state.asset, a.dataset.ring), r = a.getBoundingClientRect();
  if (e) showTip({ e }, r.left + r.width / 2 - 16, r.top + 6);
});
view.addEventListener('pointerout', (ev) => { if (ev.target.closest?.('[data-ring]')) tip.hidden = true; });

function notFound() {
  view.innerHTML = `<section class="head"><h1>Nothing here</h1><p class="lede">That page does not exist. <a href="#/">Go back to the overview.</a></p></section>`;
}

// Figures count up to their value the first time they are seen.
function countUp(el, i) {
  const text = el.textContent, m = text.match(/\d+(?:\.\d+)?/);
  if (!m || still() || el.querySelector('.none')) return;
  const end = parseFloat(m[0]), dec = (m[0].split('.')[1] || '').length;
  const head = text.slice(0, m.index), tail = text.slice(m.index + m[0].length);
  const start = performance.now() + (quick ? 0 : 150 + i * 90), dur = quick ? 500 : 950;
  el.textContent = head + (0).toFixed(dec) + tail;
  const step = (now) => {
    const p = Math.max(0, Math.min(1, (now - start) / dur));
    el.textContent = head + (end * (1 - Math.pow(1 - p, 3))).toFixed(dec) + tail;
    if (p < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// Sections arrive when they are scrolled to: rules draw, rows follow one another, figures count.
function enliven() {
  const order = (sel, cap = 99) => view.querySelectorAll(sel).forEach((el) => el.style.setProperty('--i', Math.min([...el.parentNode.children].indexOf(el), cap)));
  order('.thread li'); order('.ledger .row'); order('.qa article'); order('.readout dl > div'); order('.tokens article'); order('.table tbody tr', 14);
  const groups = view.querySelectorAll('.next, .week, .ledger, .findings, .readout, .table, .tokens, .with-ring, .guide, .almanac .year, .strand');
  const arrive = (el) => { el.classList.add('seen'); el.querySelectorAll('.findings .n, .ledger dd, .readout dd, .tokens dd').forEach(countUp); };
  if (quick) {
    groups.forEach((el) => { el.classList.add('now'); arrive(el); });
    requestAnimationFrame(() => requestAnimationFrame(() => groups.forEach((el) => el.classList.remove('now'))));
    return;
  }
  const io = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { io.unobserve(en.target); arrive(en.target); } }), { rootMargin: '0px 0px -8% 0px' });
  groups.forEach((el) => io.observe(el));
  live.push(() => io.disconnect());
}

// ---------- routing ----------

const TITLE = 'Catalyst: what Solana did after every big US announcement';
function render() {
  live.forEach((stop) => stop()); live = []; redraw = []; tip.hidden = true; steps = {};
  const [, a, b, c] = location.hash.replace(/^#/, '').split('/');
  document.querySelectorAll('[data-nav]').forEach((el) => el.toggleAttribute('aria-current', el.dataset.nav === (a || 'home')));
  if (!a) home();
  else if (a === 'e' && c) releasePage(b, c);
  else if (a === 'e') eventPage(b);
  else if (a === 'wallet') walletPage(b === 'example');
  else if (a === 'method') methodPage();
  else notFound();
  enliven();
  const h1 = view.querySelector('h1');
  document.title = a && h1 ? `${h1.textContent} | Catalyst` : TITLE;
  if (!quick) { view.classList.remove('in'); void view.offsetWidth; view.classList.add('in'); }
}

let lastRoute = '';
window.addEventListener('hashchange', () => {
  const route = location.hash.split('/').slice(0, 3).join('/');
  if (route !== lastRoute) { state.showAll = false; state.reading = 'all'; }
  lastRoute = route; render(); window.scrollTo(0, 0);
});

function set(key, value) {
  state[key] = value === 'true' ? true : value === 'false' ? false : value;
  // the minute record follows SOL, so the two choices keep each other in step
  if (key === 'layer' && value === 'close') state.asset = 'sol';
  if (key === 'asset' && value !== 'sol') state.layer = 'wide';
  const y = window.scrollY; quick = true; render(); quick = false; window.scrollTo(0, y);
}

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-set]');
  if (el) return set(el.dataset.set, el.dataset.value);
  const token = ev.target.closest('[data-token]');
  if (token) return pickToken(token);
  if (ev.target.closest('[data-show-picked]')) {
    walletAsk++; state.wallet = { picked: true, holdings: tokenList().filter((t) => picked.has(t.id)) };
    redrawWallet(); window.scrollTo(0, 0); return;
  }
  if (ev.target.closest('[data-wallet-close]')) {
    walletAsk++; state.wallet = null;
    if (location.hash === '#/wallet') return redrawWallet();
    location.hash = '#/wallet'; return;
  }
  if (ev.target.closest('[data-replay]')) return void tracePlayer?.replay(9000);
  if (ev.target.closest('[data-caution-open]')) return caution.showModal();
  const answer = ev.target.closest('[data-caution]')?.dataset.caution;
  if (answer) {
    caution.close();
    if (answer === 'connect') connectWallet();
    if (answer === 'paste') document.getElementById('address')?.focus();
    return;
  }
  if (ev.target === caution) return caution.close();   // a click on the backdrop
  const row = ev.target.closest('tr[data-href]');
  if (row && !ev.target.closest('a')) location.hash = row.dataset.href;
  if (ev.target.closest('[data-theme-toggle]')) {
    const root = document.documentElement, dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('catalyst-theme', root.dataset.theme); } catch {}
    redraw.forEach((paint) => paint());
  }
});
document.addEventListener('keydown', (ev) => {
  const row = ev.target.closest?.('tr[data-href]');
  if (row && ev.key === 'Enter') location.hash = row.dataset.href;
  if (steps[ev.key] && !caution.open && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.target.closest?.('input, textarea, select')) { ev.preventDefault(); location.hash = steps[ev.key]; }
});
document.addEventListener('submit', (ev) => {
  if (ev.target.matches('[data-form="address"]')) {
    ev.preventDefault();
    const address = ev.target.elements.address.value.trim();
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) openWallet(address);
    else { walletAsk++; state.wallet = { address, trouble: 'address' }; redrawWallet(); }
  }
});

document.getElementById('sample').hidden = !IS_SAMPLE;
lastRoute = location.hash.split('/').slice(0, 3).join('/');
// The pages do not wait long for the wallet service: if it answers late, only a page that depends on it is drawn again.
const service = walletService().then((found) => { state.service = found; });
const soon = Promise.race([service, new Promise((go) => setTimeout(go, 1200))]);
Promise.all([ready, document.fonts.ready, soon]).then(() => {
  const then = state.service;
  render();
  service.then(() => {
    const at = location.hash.split('/')[1] ?? '';
    if (state.service === then || !['', 'wallet'].includes(at)) return;
    const y = window.scrollY; quick = true; render(); quick = false; window.scrollTo(0, y);
  });
}, (err) => {
  view.innerHTML = `<section class="head"><h1>The data did not load</h1><p class="lede">${esc(err.message)} Run <code>python3 pipeline/build_data.py</code> to build it, then reload.</p></section>`;
});
