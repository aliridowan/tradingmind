// Backtest page: chart with drawing tools, EMA + sessions, bar replay and a
// practice-trade journal. Candles come from static/market/ (tools/prices.py).
(() => {
  "use strict";
  const kc = window.klinecharts;
  const BASE = (document.querySelector('meta[name="base-url"]')?.content || "/").replace(/\/$/, "");
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem("bt." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("bt." + k, JSON.stringify(v)); } catch (e) {} },
  };

  const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800, MN: 2592000 };
  const BULL = "#089981", BEAR = "#f23645";
  const FONT = getComputedStyle(document.body).fontFamily;
  const COLORS = ["#2962ff", "#f23645", "#089981", "#ff9800", "#9c27b0", "#00bcd4", "#e91e63", "#fbc02d", "#787b86", "#131722"];
  const EMA_COLORS = ["#ff9800", "#2962ff", "#e91e63", "#00bcd4", "#8bc34a"];
  const DEFAULT_SESSIONS = [
    { name: "Asia", tz: "Asia/Tokyo", start: "09:00", end: "18:00", color: "#9c27b0", on: true },
    { name: "London", tz: "Europe/London", start: "08:00", end: "17:00", color: "#2962ff", on: true },
    { name: "New York", tz: "America/New_York", start: "08:00", end: "17:00", color: "#ff9800", on: true },
  ];

  const prefs = Object.assign({
    sym: "EURUSD", tf: "H1", tz: "", ema: true, emaPeriods: [20, 50, 200], sessions: true,
    sessionList: DEFAULT_SESSIONS, toolStyle: {}, magnet: true, chartType: "candle", candle: {},
  }, store.get("prefs", {}));
  const savePrefs = () => store.set("prefs", prefs);

  let INDEX = null;
  const SYM = {};
  const S = { sym: prefs.sym, tf: prefs.tf, first: 0, last: 0, token: 0, replay: null };
  let chart = null;

  // ------------------------------------------------------------ time helpers

  function nyDst(t) {
    const y = new Date(t * 1000).getUTCFullYear();
    const mar = Date.UTC(y, 2, 8, 7), nov = Date.UTC(y, 10, 1, 6); // 2am local
    const m = mar + ((7 - new Date(mar).getUTCDay()) % 7) * 864e5;
    const n = nov + ((7 - new Date(nov).getUTCDay()) % 7) * 864e5;
    return t * 1000 >= m && t * 1000 < n;
  }
  // Forex days run 17:00 to 17:00 New York (same as tools/prices.py); BTC uses UTC.
  const shift = (sym, t) => (sym === "BTCUSD" ? 0 : (nyDst(t) ? 3 : 2) * 3600);

  // Close time of the `tf` candle that opens at t.
  function bucketEnd(sym, tf, t) {
    if (tf !== "MN") return t + TF_SEC[tf];
    const d = new Date((t + shift(sym, t)) * 1000);
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
    return next - shift(sym, next);
  }

  const dtfCache = {}, offCache = new Map();
  // Minutes to add to UTC to get wall-clock time in `tz` (cached per hour).
  function tzOffset(tz, sec) {
    const hr = Math.floor(sec / 3600), key = tz + hr;
    let v = offCache.get(key);
    if (v !== undefined) return v;
    const f = dtfCache[tz] || (dtfCache[tz] = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
    }));
    const p = {};
    for (const x of f.formatToParts(new Date(hr * 3600000))) p[x.type] = x.value;
    v = (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - hr * 3600000) / 60000;
    offCache.set(key, v);
    return v;
  }
  const chartTz = () => prefs.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  function fmtTime(sec) {
    return new Intl.DateTimeFormat("en-GB", { timeZone: chartTz(), weekday: "short", year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(sec * 1000);
  }
  const hm = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + (m || 0); };
  // Chart dates as "Wed 15 Oct 25" (plus "14:00" below D1). The x axis asks for
  // "HH:mm" between ticks of the same day and a date format when the day changes.
  const dateParts = (ms) => {
    const p = {};
    for (const { type, value } of new Intl.DateTimeFormat("en-GB", { timeZone: chartTz(), weekday: "short", day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms)) p[type] = value;
    return p;
  };
  function chartDate(_dtf, ms, format, type) {
    const p = dateParts(ms), day = `${p.weekday} ${p.day} ${p.month.slice(0, 3)} ${p.year}`, time = `${p.hour}:${p.minute}`;
    const daily = TF_SEC[S.tf] >= TF_SEC.D1;
    if (format === "HH:mm") return type === kc.FormatDateType.XAxis && daily ? day : time;
    return format.includes("HH") && !daily ? `${day} ${time}` : day;
  }

  // ------------------------------------------------------------ price data

  const chunkCache = new Map();
  const chunks = (sym, tf) => SYM[sym].tfs[tf] || [];
  // Index of the chunk that holds time t (seconds).
  function chunkAt(list, t) {
    let lo = 0, hi = list.length - 1;
    if (hi < 0) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid].from <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  function decode(buf, scale) {
    const I = new Int32Array(buf), F = new Float32Array(buf), n = I.length / 6, out = new Array(n);
    for (let i = 0, b = 0; i < n; i++, b += 6) {
      out[i] = { timestamp: I[b] * 1000, open: I[b + 1] / scale, high: I[b + 2] / scale, low: I[b + 3] / scale, close: I[b + 4] / scale, volume: F[b + 5] };
    }
    return out;
  }
  function loadChunk(sym, tf, i) {
    const c = chunks(sym, tf)[i], key = `${sym}/${tf}/${c.key}`;
    let p = chunkCache.get(key);
    if (p) { chunkCache.delete(key); chunkCache.set(key, p); return p; } // keep recently used last
    busy(+1);
    p = fetch(`${BASE}/market/${key}.bin?v=${INDEX.generated}`) // new build, new URL: no stale cache
      .then((r) => { if (!r.ok) throw new Error(`${key}: ${r.status}`); return r.arrayBuffer(); })
      .then((buf) => decode(buf, SYM[sym].scale))
      .finally(() => busy(-1));
    p.catch(() => chunkCache.delete(key));
    chunkCache.set(key, p);
    while (chunkCache.size > 30) chunkCache.delete(chunkCache.keys().next().value);
    return p;
  }
  // 1-minute candles with from <= time < to.
  async function m1Range(sym, from, to) {
    const list = chunks(sym, "M1"), out = [];
    for (let i = Math.max(0, chunkAt(list, from)); i < list.length && list[i].from < to; i++) {
      if (list[i].to < from) continue;
      for (const b of await loadChunk(sym, "M1", i)) {
        const t = b.timestamp / 1000;
        if (t >= to) break;
        if (t >= from) out.push(b);
      }
    }
    return out;
  }
  function merge(bars, ts) {
    if (!bars.length) return null;
    const a = { timestamp: ts, open: bars[0].open, high: -Infinity, low: Infinity, close: bars[bars.length - 1].close, volume: 0 };
    for (const b of bars) {
      if (b.high > a.high) a.high = b.high;
      if (b.low < a.low) a.low = b.low;
      a.volume += b.volume || 0;
    }
    return a;
  }

  let busyN = 0;
  function busy(d) { busyN += d; $("loading").hidden = busyN <= 0; }

  const pip = (sym = S.sym) => (sym === "BTCUSD" ? 1 : sym === "XAUUSD" ? 0.1 : sym.endsWith("JPY") ? 0.01 : 0.0001);
  const digits = () => SYM[S.sym].digits;

  // ------------------------------------------------------------ chart views

  function apply(bars, more) {
    chart._chartStore.barInterval = TF_SEC[S.tf] * 1000;
    chart.setPriceVolumePrecision(digits(), 2);
    chart.applyNewData(bars, more);
    restoreDrawings();
  }

  async function showLatest() {
    const token = ++S.token, list = chunks(S.sym, S.tf);
    let i = list.length - 1;
    let bars = (await loadChunk(S.sym, S.tf, i)).slice();
    while (bars.length < 500 && i > 0) bars = (await loadChunk(S.sym, S.tf, --i)).concat(bars);
    if (token !== S.token) return;
    S.first = i; S.last = list.length - 1;
    apply(bars, i > 0);
  }

  async function showAt(t) {
    const token = ++S.token, list = chunks(S.sym, S.tf);
    let first = chunkAt(list, t), last = first;
    let bars = (await loadChunk(S.sym, S.tf, first)).slice();
    while (bars.length < 500 && first > 0) bars = (await loadChunk(S.sym, S.tf, --first)).concat(bars);
    if (last < list.length - 1) bars = bars.concat(await loadChunk(S.sym, S.tf, ++last));
    if (token !== S.token) return;
    S.first = first; S.last = last;
    apply(bars, first > 0);
    chart.scrollToTimestamp(t * 1000);
  }

  // Older candles when scrolling left; newer ones only outside replay.
  async function onLoadMore({ type, callback }) {
    const token = S.token, list = chunks(S.sym, S.tf);
    if (type === "forward") {
      if (S.first <= 0) return callback([], false);
      const bars = await loadChunk(S.sym, S.tf, S.first - 1);
      if (token !== S.token) return;
      S.first--;
      callback(bars, S.first > 0);
    } else if (type === "backward") {
      if (S.replay || S.last >= list.length - 1) return callback([], false);
      const bars = await loadChunk(S.sym, S.tf, S.last + 1);
      if (token !== S.token) return;
      S.last++;
      callback(bars, S.last < list.length - 1);
    }
  }

  const reload = () => (S.replay ? loadReplayView() : showLatest());

  // ------------------------------------------------------------ bar replay

  // Show everything before the replay cursor. A higher-timeframe candle that is
  // still forming at the cursor is rebuilt from 1-minute candles.
  async function loadReplayView() {
    const token = ++S.token, R = S.replay, C = R.cursor, { sym, tf } = S, list = chunks(sym, tf);
    const i = Math.max(0, chunkAt(list, C - 1));
    const chunk = await loadChunk(sym, tf, i);
    let bars = chunk.filter((b) => b.timestamp / 1000 < C);
    let first = i;
    while (bars.length < 500 && first > 0) bars = (await loadChunk(sym, tf, --first)).concat(bars);
    let pending = null, held = null;
    const last = bars[bars.length - 1];
    if (last && tf !== "M1" && bucketEnd(sym, tf, last.timestamp / 1000) > C) {
      const part = merge(await m1Range(sym, last.timestamp / 1000, C), last.timestamp);
      if (part) { bars[bars.length - 1] = part; pending = last; } else { bars.pop(); held = last; }
    }
    if (token !== S.token) return;
    R.pendingFull = pending;
    R.queue = chunk; R.qChunk = i;
    R.qi = chunk.findIndex((b) => b.timestamp / 1000 >= C);
    if (R.qi < 0) R.qi = chunk.length;
    if (held) R.qi = chunk.indexOf(held);
    S.first = first; S.last = i;
    apply(bars, first > 0);
    replayLabel();
  }

  async function nextBar() {
    const R = S.replay, list = chunks(S.sym, S.tf);
    while (R.qi >= R.queue.length) {
      if (R.qChunk >= list.length - 1) return null;
      R.queue = await loadChunk(S.sym, S.tf, ++R.qChunk);
      R.qi = 0;
    }
    return R.queue[R.qi++];
  }

  let stepping = false;
  async function step() {
    if (stepping || !S.replay) return;
    stepping = true;
    try {
      const R = S.replay, token = S.token, prev = R.cursor;
      let bar = R.pendingFull;
      R.pendingFull = null;
      if (!bar) bar = await nextBar();
      if (token !== S.token || !S.replay) return;
      if (!bar) { pause(); $("rp-time").textContent = "End of data"; return; }
      chart.updateData(bar);
      R.cursor = bucketEnd(S.sym, S.tf, bar.timestamp / 1000);
      replayLabel();
      await advancePositions(prev, R.cursor);
    } finally {
      stepping = false;
    }
  }

  function play() {
    if (!S.replay) return;
    pause();
    S.replay.timer = setInterval(step, 1000 / +$("rp-speed").value);
    $("rp-play").textContent = "⏸";
  }
  function pause() {
    if (S.replay?.timer) clearInterval(S.replay.timer);
    if (S.replay) S.replay.timer = null;
    $("rp-play").textContent = "▶";
  }
  const replayLabel = () => { if (S.replay) $("rp-time").textContent = fmtTime(S.replay.cursor); };

  function startReplay(cursor) {
    stopPicking();
    if (S.replay) pause();
    S.replay = { cursor: Math.floor(cursor / 60) * 60, queue: [], qi: 0, qChunk: 0, pendingFull: null, timer: null };
    $("rp-start").hidden = true;
    $("rp-controls").hidden = false;
    $("bt").classList.add("replaying");
    loadReplayView();
  }
  async function exitReplay() {
    pause();
    S.replay = null;
    $("rp-controls").hidden = true;
    $("rp-start").hidden = false;
    await showLatest();
    evaluateAll();
  }

  let picking = false, crosshair = null;
  function startPicking() {
    cancelTool();
    picking = true;
    $("rp-start").hidden = true;
    $("rp-pick").hidden = false;
  }
  function stopPicking() {
    picking = false;
    $("rp-pick").hidden = true;
    $("pick-line").hidden = true;
    if (!S.replay) $("rp-start").hidden = false;
  }

  // ------------------------------------------------------------ drawings

  const drawKey = (sym) => "draw." + sym;
  const loadDrawings = (sym = S.sym) => store.get(drawKey(sym), []);
  const isPos = (r) => r.name === "longPosition" || r.name === "shortPosition";
  let drawings = [];
  let selectedId = null, restoring = false, activeTool = null, pointer = { x: 0, y: 0 };

  const alpha = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const DASH = { solid: [], dashed: [6, 4], dotted: [1.5, 3] };
  // Overlay styles from a drawing's colour, width and dash.
  const styleFor = ({ color: c = COLORS[0], width = 1.5, dash = "solid" } = {}) => {
    const style = dash === "solid" ? "solid" : "dashed", dv = DASH[dash] || [];
    return {
      line: { color: c, size: width, style, dashedValue: dv },
      polygon: { style: "stroke_fill", color: alpha(c, 0.12), borderColor: c, borderSize: width, borderStyle: style, borderDashedValue: dv },
      text: { color: c, backgroundColor: "transparent", borderSize: 0, paddingLeft: 2, paddingRight: 2, size: 11, family: FONT },
      point: { color: c, borderColor: alpha(c, 0.35), activeColor: c, activeBorderColor: alpha(c, 0.35) },
    };
  };
  // Tool options, settings dialog, templates and the trend line / rectangle /
  // Fib overlays live in drawings.js.
  const kit = window.btDrawings({
    kc, FONT, COLORS, DASH, TF_SEC, alpha, prefs, savePrefs, tzOffset, chartTz,
    pip: () => pip(), fmtP: (v) => fmtP(v),
    barIndex: (ms) => chart._chartStore.getTimeScaleStore().timestampToDataIndex(ms),
    find: (id) => drawings.find((r) => r.id === id),
    selectedId: () => selectedId,
    surface: () => getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "#fff",
    labelOf: (name) => TOOLS.find((t) => t[0] === name)?.[1] || name,
    // Put a changed record on the chart (and in storage when `save`).
    show: (rec, save) => {
      const i = drawings.findIndex((r) => r.id === rec.id);
      if (i < 0) return;
      drawings[i] = rec;
      chart.overrideOverlay({ id: rec.id, styles: styleFor(rec), extendData: rec.ext, points: rec.points.map((p) => ({ timestamp: p.t, value: p.v })) });
      if (save) saveDrawings();
    },
    menuAction: (act, id) => menuAction(act, id),
  });
  const lastStyle = kit.lastStyle, TEXT_TOOLS = kit.TEXT_TOOLS;

  function saveDrawings() { store.set(drawKey(S.sym), drawings); }
  function recordOf(o, extra) {
    const prev = drawings.find((r) => r.id === o.id) || {};
    return Object.assign({}, prev, {
      id: o.id, name: o.name,
      points: o.points.map((p) => ({ t: p.timestamp, v: p.value })),
      ext: o.extendData || prev.ext || {},
    }, extra);
  }
  function upsert(rec) {
    const i = drawings.findIndex((r) => r.id === rec.id);
    if (i >= 0) drawings[i] = rec; else drawings.push(rec);
    saveDrawings();
  }

  const events = {
    onDrawEnd: ({ overlay }) => {
      const rec = recordOf(overlay, Object.assign(lastStyle(overlay.name), { tf: S.tf }));
      if (isPos(rec)) placePosition(rec);
      upsert(rec);
      setTool(null);
      // The finished drawing stays selected, so show its toolbar.
      selectedId = rec.id;
      showDrawBar();
      if (rec.name === "note") editText(rec.id);
      if (isPos(rec)) evaluate(rec);
      return false;
    },
    onPressedMoveEnd: ({ overlay }) => {
      const rec = recordOf(overlay);
      upsert(rec);
      if (isPos(rec)) evaluate(rec);
      return false;
    },
    onRemoved: ({ overlay }) => {
      if (restoring) return false;
      drawings = drawings.filter((r) => r.id !== overlay.id);
      saveDrawings();
      if (selectedId === overlay.id) { selectedId = null; showDrawBar(); }
      renderJournal();
      return false;
    },
    onSelected: ({ overlay }) => { selectedId = overlay.id; showDrawBar(); return false; },
    onDeselected: ({ overlay }) => {
      if (selectedId === overlay.id) selectedId = null;
      setTimeout(showDrawBar); // another drawing may be selected right after
      return false;
    },
    // Double-click opens the settings, like TradingView (a note goes straight to its text).
    onDoubleClick: ({ overlay }) => { if (overlay.name === "note") editText(overlay.id); else kit.open(overlay.id); return false; },
    // Right-click opens the drawing's menu instead of deleting it.
    onRightClick: ({ overlay }) => { kit.openMenu(overlay.id, pointer.x, pointer.y); return true; },
  };

  function createDrawing(rec) {
    chart.createOverlay(Object.assign({
      id: rec.id, name: rec.name, groupId: "draw",
      points: rec.points.map((p) => ({ timestamp: p.t, value: p.v })),
      extendData: rec.ext, styles: styleFor(rec), lock: !!rec.lock,
      mode: prefs.magnet ? "weak_magnet" : "normal", visible: !hidden, zLevel: rec.z || 0,
    }, events));
  }
  function restoreDrawings() {
    restoring = true;
    chart.removeOverlay({ groupId: "draw" });
    restoring = false;
    selectedId = null;
    showDrawBar();
    drawings = loadDrawings();
    for (const r of drawings) createDrawing(r);
  }

  // A new long/short position: entry where clicked, 1R stop from recent range, 2R target.
  function placePosition(rec) {
    const long = rec.name === "longPosition";
    const list = chart.getDataList();
    const p = rec.points[0];
    const idx = Math.min(list.length - 1, chart._chartStore.getTimeScaleStore().timestampToDataIndex(p.t));
    let range = 0, n = 0;
    for (let i = Math.max(0, idx - 14); i <= idx && i < list.length; i++, n++) range += list[i].high - list[i].low;
    const risk = (n ? range / n : p.v * 0.002) * 1.5;
    const width = TF_SEC[S.tf] * 1000 * 20;
    rec.points = [
      { t: p.t, v: p.v },
      { t: p.t + width, v: p.v + (long ? 2 : -2) * risk },
      { t: p.t, v: p.v + (long ? -1 : 1) * risk },
    ];
    // In replay the trade can only fill after the current candle.
    rec.ext = { tf: S.tf, from: S.replay ? S.replay.cursor : Math.floor(p.t / 1000), res: { s: "pending" } };
    rec.created = Date.now();
    chart.overrideOverlay({ id: rec.id, points: rec.points.map((q) => ({ timestamp: q.t, value: q.v })), extendData: rec.ext });
  }

  // ------------------------------------------------------------ custom overlays

  const box = (x1, y1, x2, y2) => [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];
  const fmtP = (v) => v.toFixed(digits());
  const label = (bg, color = "#fff") => ({ color, family: FONT, backgroundColor: bg, borderColor: bg, borderSize: 0, borderRadius: 3, paddingLeft: 5, paddingRight: 5, paddingTop: 3, paddingBottom: 3, size: 11 });

  kc.registerOverlay({
    name: "measure", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c, overlay }) => {
      if (c.length < 2) return [];
      const [p0, p1] = overlay.points;
      const d = p1.value - p0.value, up = d >= 0;
      const bars = Math.round((p1.timestamp - p0.timestamp) / (TF_SEC[S.tf] * 1000));
      const text = `${up ? "+" : ""}${fmtP(d)}  (${(d / pip()).toFixed(1)} pips, ${((d / p0.value) * 100).toFixed(2)}%)  ${bars} bars`;
      const col = up ? BULL : BEAR;
      return [
        { type: "polygon", attrs: { coordinates: box(c[0].x, c[0].y, c[1].x, c[1].y) }, styles: { style: "fill", color: alpha(col, 0.15) } },
        { type: "line", attrs: { coordinates: [{ x: (c[0].x + c[1].x) / 2, y: c[0].y }, { x: (c[0].x + c[1].x) / 2, y: c[1].y }] }, styles: { color: col } },
        { type: "text", ignoreEvent: true, attrs: { x: (c[0].x + c[1].x) / 2, y: c[1].y + (up ? -6 : 6), text, align: "center", baseline: up ? "bottom" : "top" }, styles: label(col) },
      ];
    },
  });

  kc.registerOverlay({
    name: "note", totalStep: 2, needDefaultPointFigure: true,
    createPointFigures: ({ coordinates: c, overlay }) => {
      const color = overlay.styles?.line?.color || COLORS[0];
      const o = kit.opts(overlay);
      return [{ type: "text", attrs: { x: c[0].x, y: c[0].y, text: overlay.extendData?.text || "Note", align: "left", baseline: "bottom" }, styles: Object.assign(label(color, o.textColor || "#fff"), { size: o.fontSize, weight: kit.weight(o) }) }];
    },
  });

  function positionOverlay(name, long) {
    kc.registerOverlay({
      name, totalStep: 2, needDefaultPointFigure: true, needDefaultYAxisFigure: true,
      createPointFigures: ({ coordinates: c, overlay }) => {
        if (c.length < 3) return [];
        const [e, tp, sl] = overlay.points.map((p) => p.value);
        const x1 = Math.min(c[0].x, c[1].x), x2 = Math.max(c[0].x, c[1].x, x1 + 30), xm = (x1 + x2) / 2;
        const rr = Math.abs(tp - e) / (Math.abs(e - sl) || 1);
        const res = overlay.extendData?.res || { s: "pending" };
        const status = { pending: "Waiting for entry", open: "Open", win: `WIN +${(res.r || 0).toFixed(2)}R`, loss: "LOSS −1R" }[res.s];
        const sBg = { pending: "#787b86", open: "#ff9800", win: BULL, loss: BEAR }[res.s];
        const tpUp = tp > e;
        const roomy = x2 - x1 > 150; // price labels only when the box is wide enough
        return [
          { type: "polygon", attrs: { coordinates: box(x1, c[0].y, x2, c[1].y) }, styles: { style: "fill", color: alpha(BULL, 0.2) } },
          { type: "polygon", attrs: { coordinates: box(x1, c[0].y, x2, c[2].y) }, styles: { style: "fill", color: alpha(BEAR, 0.2) } },
          { type: "line", attrs: { coordinates: [{ x: x1, y: c[0].y }, { x: x2, y: c[0].y }] }, styles: { color: "#787b86", size: 1 } },
          roomy && { type: "text", ignoreEvent: true, attrs: { x: xm, y: c[1].y + (tpUp ? -4 : 4), text: `Target ${fmtP(tp)}  ${(Math.abs(tp - e) / pip()).toFixed(1)} pips`, align: "center", baseline: tpUp ? "bottom" : "top" }, styles: label(BULL) },
          roomy && { type: "text", ignoreEvent: true, attrs: { x: xm, y: c[2].y + (tpUp ? 4 : -4), text: `Stop ${fmtP(sl)}  ${(Math.abs(e - sl) / pip()).toFixed(1)} pips`, align: "center", baseline: tpUp ? "top" : "bottom" }, styles: label(BEAR) },
          { type: "text", ignoreEvent: true, attrs: { x: xm, y: c[0].y, text: roomy ? `${long ? "Long" : "Short"} ${fmtP(e)} · R:R ${rr.toFixed(2)} · ${status}` : status, align: "center", baseline: "middle" }, styles: label(sBg) },
        ].filter(Boolean);
      },
      // The stop handle stays under the entry handle.
      performEventPressedMove: ({ points, performPointIndex }) => {
        if (performPointIndex === 0 || performPointIndex === 2) {
          points[2].timestamp = points[0].timestamp;
          points[2].dataIndex = points[0].dataIndex;
        }
      },
    });
  }
  positionOverlay("longPosition", true);
  positionOverlay("shortPosition", false);

  // ------------------------------------------------------------ positions

  const rrOf = (r) => Math.abs(r.points[1].v - r.points[0].v) / (Math.abs(r.points[0].v - r.points[2].v) || 1);
  // Walk 1-minute candles: the trade fills when price touches the entry, then
  // whichever of stop/target is touched first decides it (stop wins a tie).
  function runPosition(r, bars, res) {
    const long = r.name === "longPosition";
    const e = r.points[0].v, tp = r.points[1].v, sl = r.points[2].v;
    const start = r.ext.from ?? r.points[0].t / 1000;
    for (const b of bars) {
      const t = b.timestamp / 1000;
      if (t < start) continue;
      if (res.s === "pending") {
        if (b.low <= e && b.high >= e) res = { s: "open", fill: t };
        else continue;
      }
      if (long ? b.low <= sl : b.high >= sl) return { s: "loss", r: -1, fill: res.fill, exit: t };
      if (long ? b.high >= tp : b.low <= tp) return { s: "win", r: rrOf(r), fill: res.fill, exit: t };
    }
    return res;
  }

  function setResult(r, res) {
    r.ext = Object.assign({}, r.ext, { res });
    chart.overrideOverlay({ id: r.id, extendData: r.ext });
  }

  const evalToken = {};
  async function evaluate(r) {
    const token = (evalToken[r.id] = (evalToken[r.id] || 0) + 1), sym = S.sym;
    const start = r.ext.from ?? r.points[0].t / 1000;
    const end = Math.min(S.replay ? S.replay.cursor : Infinity, start + 366 * 86400);
    const list = chunks(sym, "M1");
    let res = { s: "pending" };
    for (let i = Math.max(0, chunkAt(list, start)); i < list.length && list[i].from < end; i++) {
      const bars = await loadChunk(sym, "M1", i);
      const lim = bars.findIndex((b) => b.timestamp / 1000 >= end);
      res = runPosition(r, lim < 0 ? bars : bars.slice(0, lim), res);
      if (res.s === "win" || res.s === "loss") break;
    }
    if (token !== evalToken[r.id] || sym !== S.sym) return;
    const cur = drawings.find((d) => d.id === r.id);
    if (!cur) return;
    setResult(cur, res);
    saveDrawings();
    renderJournal();
  }
  function evaluateAll() {
    for (const r of drawings) if (isPos(r) && (!r.ext.res || r.ext.res.s === "pending" || r.ext.res.s === "open" || S.replay)) evaluate(r);
  }

  async function advancePositions(from, to) {
    const open = drawings.filter((r) => isPos(r) && (!r.ext.res || r.ext.res.s === "pending" || r.ext.res.s === "open"));
    if (!open.length) return;
    const bars = await m1Range(S.sym, from, to);
    let changed = false;
    for (const r of open) {
      const before = r.ext.res || { s: "pending" };
      const res = runPosition(r, bars, before);
      if (res !== before) { setResult(r, res); changed = true; }
    }
    if (changed) { saveDrawings(); renderJournal(); }
  }

  // ------------------------------------------------------------ journal

  function allPositions() {
    const out = [];
    for (const s of INDEX.symbols) for (const r of loadDrawings(s.name)) if (isPos(r)) out.push(Object.assign({ sym: s.name }, r));
    return out.sort((a, b) => b.points[0].t - a.points[0].t);
  }
  function renderJournal() {
    if ($("journal").hidden || !INDEX) return;
    const all = allPositions();
    const closed = all.filter((r) => r.ext.res && (r.ext.res.s === "win" || r.ext.res.s === "loss"));
    const wins = closed.filter((r) => r.ext.res.s === "win").length;
    const net = closed.reduce((a, r) => a + r.ext.res.r, 0);
    $("stats").innerHTML = [
      [closed.length, `closed trades (${all.length - closed.length} open)`],
      [closed.length ? Math.round((wins / closed.length) * 100) + "%" : "–", "win rate"],
      [(net >= 0 ? "+" : "") + net.toFixed(2) + "R", "net result"],
      [closed.length ? (net / closed.length).toFixed(2) + "R" : "–", "average per trade"],
    ].map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join("");
    if (!all.length) {
      $("trades").innerHTML = `<p class="empty">No practice trades yet. Pick the long or short tool on the left, click the chart, then drag the target and stop. Use Replay to trade candle by candle without seeing the future.</p>`;
      return;
    }
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    $("trades").innerHTML = all.map((r) => {
      const res = r.ext.res || { s: "pending" };
      const long = r.name === "longPosition";
      const resTxt = res.s === "win" ? `+${res.r.toFixed(2)}R` : { pending: "waiting", open: "open", loss: "−1R" }[res.s];
      return `<div class="trade" data-sym="${r.sym}" data-id="${r.id}" data-t="${r.points[0].t}">
        <div class="trade-top"><span><span class="dir ${long ? "long" : "short"}">${long ? "LONG" : "SHORT"}</span> ${r.sym} <span class="muted">${r.ext.tf || ""}</span></span><span><span class="res ${res.s === "pending" ? "open" : res.s}">${resTxt}</span> <button class="del" title="Delete this trade">✕</button></span></div>
        <div class="meta">${fmtTime(r.points[0].t / 1000)} · R:R ${rrOf(r).toFixed(2)}</div>
        <textarea placeholder="Why did you take it? What did you see?" rows="1">${esc(r.ext.note || "")}</textarea>
      </div>`;
    }).join("");
  }
  function saveNote(sym, id, note) {
    const list = sym === S.sym ? drawings : loadDrawings(sym);
    const r = list.find((d) => d.id === id);
    if (!r) return;
    r.ext = Object.assign({}, r.ext, { note });
    store.set(drawKey(sym), list);
    if (sym === S.sym) chart.overrideOverlay({ id, extendData: r.ext });
  }

  function deleteTrade(sym, id) {
    if (sym === S.sym) chart.removeOverlay({ id }); // onRemoved updates storage
    else store.set(drawKey(sym), loadDrawings(sym).filter((r) => r.id !== id));
    renderJournal();
  }

  // ------------------------------------------------------------ drawing toolbar

  // Floating bar for the selected drawing, like TradingView's: colour, width,
  // line style, text, lock and delete.
  const selected = () => (selectedId ? drawings.find((d) => d.id === selectedId) : null);
  const LINE_TOOLS = new Set(["segment", "rayLine", "straightLine", "horizontalStraightLine", "horizontalRayLine",
    "verticalStraightLine", "parallelStraightLine", "rect", "fib", "measure"]);

  function buildDrawBar() {
    $("db-colors").innerHTML = COLORS.map((c) => `<button data-c="${c}" style="background:${c}" title="${c}"></button>`).join("") +
      `<label title="Custom colour"><input type="color" id="db-custom"></label>`;
    $("db-color").onclick = () => { $("db-colors").hidden = !$("db-colors").hidden; };
    $("db-colors").onclick = (e) => { const b = e.target.closest("[data-c]"); if (b) { setStyle({ color: b.dataset.c }); $("db-colors").hidden = true; } };
    $("db-custom").oninput = (e) => setStyle({ color: e.target.value });
    $("db-width").onchange = (e) => setStyle({ width: +e.target.value });
    $("db-dash").onchange = (e) => setStyle({ dash: e.target.value });
    $("db-text").onclick = () => { if (selectedId) editText(selectedId); };
    $("db-set").onclick = () => { if (selectedId) kit.open(selectedId); };
    $("db-lock").onclick = () => {
      const r = selected();
      if (!r) return;
      r.lock = !r.lock;
      chart.overrideOverlay({ id: r.id, lock: r.lock });
      saveDrawings();
      showDrawBar();
    };
    $("db-del").onclick = () => { if (selectedId) chart.removeOverlay({ id: selectedId }); };
  }
  function showDrawBar() {
    const r = selected(), bar = $("draw-bar");
    bar.hidden = !r;
    if (!r) { $("db-colors").hidden = true; return; }
    const pos = isPos(r);
    $("db-swatch").style.background = r.color || COLORS[0];
    $("db-custom").value = r.color && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : COLORS[0];
    $("db-width").value = String(r.width || 1.5);
    $("db-dash").value = r.dash || "solid";
    $("db-color").hidden = pos;
    $("db-width").hidden = $("db-dash").hidden = !LINE_TOOLS.has(r.name);
    $("db-text").hidden = !TEXT_TOOLS.has(r.name);
    $("db-set").hidden = pos;
    $("db-lock").classList.toggle("on", !!r.lock);
    $("db-lock").title = r.lock ? "Unlock" : "Lock (stop accidental moves)";
  }
  // Change the selected drawing's style and remember it for that tool.
  function setStyle(change) {
    const r = selected();
    if (!r) return;
    Object.assign(r, change);
    prefs.toolStyle[r.name] = kit.pick(r);
    savePrefs();
    chart.overrideOverlay({ id: r.id, styles: styleFor(r) });
    saveDrawings();
    showDrawBar();
  }

  // Right-click menu choices (Settings opens in drawings.js).
  function menuAction(act, id) {
    const r = drawings.find((d) => d.id === id);
    if (!r) return;
    if (act === "clone") {
      const copy = JSON.parse(JSON.stringify(r));
      copy.id = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      drawings.push(copy);
      saveDrawings();
      createDrawing(copy);
    } else if (act === "front" || act === "back") {
      const zs = drawings.map((d) => d.z || 0);
      r.z = act === "front" ? Math.max(...zs) + 1 : Math.min(...zs) - 1;
      chart.overrideOverlay({ id, zLevel: r.z });
      saveDrawings();
    } else if (act === "lock") {
      r.lock = !r.lock;
      chart.overrideOverlay({ id, lock: r.lock });
      saveDrawings();
      showDrawBar();
    } else if (act === "remove") chart.removeOverlay({ id });
  }

  function editText(id) {
    const r = drawings.find((d) => d.id === id);
    if (!r) return;
    const input = $("note-input");
    $("note-edit").hidden = false;
    input.value = r.ext?.text || "";
    input.placeholder = r.name === "note" ? "Type a note, Enter to save" : "Text on the drawing, Enter to save";
    input.dataset.id = id;
    input.focus();
  }
  function finishText(save) {
    const input = $("note-input"), id = input.dataset.id;
    $("note-edit").hidden = true;
    const r = drawings.find((d) => d.id === id);
    if (!save || !r) return;
    r.ext = Object.assign({}, r.ext, { text: input.value.trim() || (r.name === "note" ? "Note" : "") });
    chart.overrideOverlay({ id, extendData: r.ext });
    saveDrawings();
  }

  // ------------------------------------------------------------ indicators

  // Session boxes are worked out at draw time for the candles on screen only
  // (plus a day either side), so the cost does not grow with history.
  const NO_VALUES = {};
  function sessionBoxes(list, from, to, sessions) {
    const boxes = [];
    for (const s of sessions) {
      if (!s.on) continue;
      const a = hm(s.start), b = hm(s.end);
      let cur = null, hour = NaN, off = 0;
      for (let i = from; i < to; i++) {
        const t = list[i].timestamp / 1000;
        const h = Math.floor(t / 3600);
        if (h !== hour) { hour = h; off = tzOffset(s.tz, t); }
        const local = t / 60 + off;
        const m = ((local % 1440) + 1440) % 1440;
        const day = Math.floor(local / 1440);
        let key = null;
        if (a < b) { if (m >= a && m < b) key = day; }
        else if (m >= a) key = day;
        else if (m < b) key = day - 1;
        if (key === null) { cur = null; continue; }
        if (cur && cur.key === key) {
          cur.end = i;
          if (list[i].high > cur.high) cur.high = list[i].high;
          if (list[i].low < cur.low) cur.low = list[i].low;
        } else {
          cur = { key, start: i, end: i, high: list[i].high, low: list[i].low, s };
          boxes.push(cur);
        }
      }
    }
    return boxes;
  }
  kc.registerIndicator({
    name: "SESSIONS", shortName: "Sessions", series: "price", figures: [],
    calc: (list) => new Array(list.length).fill(NO_VALUES),
    draw: ({ ctx, kLineDataList: list, indicator, visibleRange, barSpace, xAxis, yAxis }) => {
      if (TF_SEC[S.tf] > 3600) return true;
      const pad = Math.ceil(86400 / TF_SEC[S.tf]);
      const from = Math.max(0, visibleRange.from - pad), to = Math.min(list.length, visibleRange.to + pad);
      ctx.save();
      ctx.setLineDash([]);
      ctx.font = "11px " + FONT;
      for (const b of sessionBoxes(list, from, to, indicator.extendData || [])) {
        if (b.end < visibleRange.from || b.start > visibleRange.to) continue;
        const x1 = xAxis.convertToPixel(b.start) - barSpace.halfBar, x2 = xAxis.convertToPixel(b.end) + barSpace.halfBar;
        const y1 = yAxis.convertToPixel(b.high), y2 = yAxis.convertToPixel(b.low);
        ctx.fillStyle = alpha(b.s.color, 0.07);
        ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
        ctx.strokeStyle = alpha(b.s.color, 0.55);
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(x1) + 0.5, Math.round(y1) + 0.5, Math.round(x2 - x1), Math.round(y2 - y1));
        ctx.fillStyle = b.s.color;
        if (x2 - x1 > 40) ctx.fillText(b.s.name, x1 + 3, y1 - 4);
      }
      ctx.restore();
      return true;
    },
  });

  // EMA that only recalculates the candles that changed (the built-in one
  // redoes the whole history on every replay step).
  let emaCache = null;
  const emaFigures = (params) => params.map((p, i) => ({ key: "e" + i, title: `EMA${p}: `, type: "line" }));
  kc.registerIndicator({
    name: "EMA", shortName: "EMA", series: "price", precision: 5, shouldOhlc: true, calcParams: [20, 50, 200],
    figures: emaFigures([20, 50, 200]),
    regenerateFigures: emaFigures,
    calc: (list, ind) => {
      const params = ind.calcParams, n = list.length, key = `${S.sym}/${S.tf}/${params}`;
      const c = emaCache;
      let out, start = 0;
      if (c && c.key === key && n && c.first === list[0].timestamp && c.n > 0 && c.n <= n) {
        out = c.out; start = c.n - 1;
      } else {
        out = new Array(n);
      }
      for (let i = start; i < n; i++) {
        const o = { run: new Array(params.length) }, prev = i > 0 ? out[i - 1].run : null, close = list[i].close;
        for (let j = 0; j < params.length; j++) {
          const v = prev ? prev[j] + (close - prev[j]) * (2 / (params[j] + 1)) : close;
          o.run[j] = v;
          if (i >= params[j] - 1) o["e" + j] = v;
        }
        out[i] = o;
      }
      out.length = n;
      emaCache = { key, first: n ? list[0].timestamp : 0, n, out };
      return out;
    },
  });

  function applyIndicators() {
    chart.removeIndicator("candle_pane", "EMA");
    chart.removeIndicator("candle_pane", "SESSIONS");
    if (prefs.sessions) chart.createIndicator({ name: "SESSIONS", extendData: prefs.sessionList }, true, { id: "candle_pane" });
    if (prefs.ema && prefs.emaPeriods.length) chart.createIndicator({ name: "EMA", calcParams: prefs.emaPeriods, precision: digits() }, true, { id: "candle_pane" });
  }

  // ------------------------------------------------------------ theme

  // Chart colours the user can change (Chart settings); "" background / line = theme's.
  const CANDLE_DEFAULT = { bg: "", up: BULL, down: BEAR, upBorder: BULL, downBorder: BEAR, upWick: BULL, downWick: BEAR, line: "" };
  const candleColors = () => Object.assign({}, CANDLE_DEFAULT, prefs.candle);
  const CLEAR = [{ offset: 0, color: "rgba(0,0,0,0)" }, { offset: 1, color: "rgba(0,0,0,0)" }];

  function themeStyles() {
    const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
    const cc = candleColors();
    const muted = v("--muted"), line = v("--line"), text = v("--text");
    const axis = { axisLine: { color: line }, tickLine: { color: line }, tickText: { color: muted, family: FONT } };
    const cross = { line: { color: muted }, text: { backgroundColor: text, borderColor: text, color: v("--surface"), family: FONT } };
    return {
      grid: { horizontal: { color: alpha(hexOf(line), 0.6) }, vertical: { color: alpha(hexOf(line), 0.6) } },
      candle: {
        type: prefs.chartType === "line" ? "area" : "candle_solid",
        bar: { upColor: cc.up, downColor: cc.down, noChangeColor: muted, upBorderColor: cc.upBorder, downBorderColor: cc.downBorder, noChangeBorderColor: muted, upWickColor: cc.upWick, downWickColor: cc.downWick, noChangeWickColor: muted },
        area: { lineSize: 2, lineColor: cc.line || text, value: "close", backgroundColor: CLEAR, point: { show: false } },
        priceMark: { high: { color: muted, textFamily: FONT }, low: { color: muted, textFamily: FONT }, last: { upColor: cc.up, downColor: cc.down, noChangeColor: muted, text: { family: FONT } } },
        tooltip: {
          showRule: "always", showType: "standard", text: { color: muted, size: 12, family: FONT },
          custom: [{ title: "", value: "{time}" }, { title: "O", value: "{open}" }, { title: "H", value: "{high}" }, { title: "L", value: "{low}" }, { title: "C", value: "{close}" }],
        },
      },
      indicator: {
        tooltip: { text: { color: muted, size: 12, family: FONT } },
        lines: EMA_COLORS.map((color) => ({ style: "solid", smooth: false, size: 1.5, dashedValue: [2, 2], color })),
      },
      xAxis: axis, yAxis: axis, separator: { color: line },
      crosshair: { horizontal: cross, vertical: cross },
    };
  }
  function applyChartStyle() {
    chart.setStyles(themeStyles());
    $("chart").style.background = candleColors().bg;
  }
  // CSS colors are hex in style.css; fall back to a grey if not.
  const hexOf = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : "#888888");

  // ------------------------------------------------------------ toolbar UI

  const ICON = {
    cursor: '<path d="M5 3l11 7-5 1.2L8.6 16z"/>',
    segment: '<path d="M4.5 15.5l11-11"/><circle cx="4" cy="16" r="1.6"/><circle cx="16" cy="4" r="1.6"/>',
    rayLine: '<path d="M5 15l14-14"/><circle cx="4" cy="16" r="1.6"/>',
    straightLine: '<path d="M1 19L19 1"/>',
    horizontalStraightLine: '<path d="M1 10h18"/>',
    horizontalRayLine: '<path d="M6 10h13"/><circle cx="4.5" cy="10" r="1.6"/>',
    verticalStraightLine: '<path d="M10 1v18"/>',
    parallelStraightLine: '<path d="M2 13L13 2M7 18L18 7"/>',
    rect: '<rect x="3" y="5" width="14" height="10" rx="1"/>',
    fib: '<path d="M2 4h16M2 8h16M2 11h16M2 16h16" />',
    measure: '<path d="M10 2v16M6 6l4-4 4 4M6 14l4 4 4-4"/>',
    note: '<path d="M4 4h12M10 4v12"/>',
    longPosition: '<rect x="3" y="3" width="14" height="7" fill="currentColor" opacity=".25"/><rect x="3" y="10" width="14" height="4"/><path d="M7 7l3-3 3 3"/>',
    shortPosition: '<rect x="3" y="6" width="14" height="4"/><rect x="3" y="10" width="14" height="7" fill="currentColor" opacity=".25"/><path d="M7 13l3 3 3-3"/>',
    magnet: '<path d="M5 3v7a5 5 0 0010 0V3M5 6h3M12 6h3"/>',
    eye: '<path d="M1.5 10S5 4 10 4s8.5 6 8.5 6-3.5 6-8.5 6-8.5-6-8.5-6z"/><circle cx="10" cy="10" r="2.5"/>',
    trash: '<path d="M3 5h14M8 5V3h4v2M5 5l1 12h8l1-12"/>',
  };
  const TOOLS = [
    ["cursor", "Cursor (Esc)"], "-",
    ["segment", "Trend line"], ["rayLine", "Ray"], ["straightLine", "Extended line"],
    ["horizontalStraightLine", "Horizontal line"], ["horizontalRayLine", "Horizontal ray"], ["verticalStraightLine", "Vertical line"],
    ["parallelStraightLine", "Parallel channel"], ["rect", "Rectangle"], ["fib", "Fib retracement"],
    ["measure", "Measure (price, pips, bars)"], ["note", "Text note"], "-",
    ["longPosition", "Long position"], ["shortPosition", "Short position"], "-",
  ];
  let hidden = false, confirmClear = null;

  function buildTools() {
    const el = $("tools");
    const btn = (name, title, icon = name) => `<button data-tool="${name}" title="${title}" aria-label="${title}"><svg viewBox="0 0 20 20">${ICON[icon]}</svg></button>`;
    el.innerHTML = TOOLS.map((t) => (t === "-" ? "<hr>" : btn(t[0], t[1]))).join("") +
      btn("magnet", "Magnet: snap to candle OHLC", "magnet") + btn("hide", "Hide / show drawings", "eye") +
      btn("clear", "Delete all drawings on this symbol (click twice)", "trash");
    el.addEventListener("click", (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      const t = b.dataset.tool;
      if (t === "magnet") {
        prefs.magnet = !prefs.magnet; savePrefs();
        chart.overrideOverlay({ groupId: "draw", mode: prefs.magnet ? "weak_magnet" : "normal" });
      } else if (t === "hide") {
        hidden = !hidden;
        chart.overrideOverlay({ groupId: "draw", visible: !hidden });
      } else if (t === "clear") {
        if (confirmClear) {
          clearTimeout(confirmClear); confirmClear = null;
          chart.removeOverlay({ groupId: "draw" });
          drawings = []; saveDrawings(); renderJournal();
          b.title = "Delete all drawings on this symbol (click twice)";
        } else {
          b.title = "Click again to delete everything";
          b.classList.add("on");
          confirmClear = setTimeout(() => { confirmClear = null; b.classList.remove("on"); }, 2500);
          return;
        }
        b.classList.remove("on");
      } else if (t === "cursor") cancelTool();
      else setTool(t);
      paintTools();
    });
    paintTools();
  }
  function paintTools() {
    for (const b of $("tools").querySelectorAll("[data-tool]")) {
      const t = b.dataset.tool;
      b.classList.toggle("on", t === "magnet" ? prefs.magnet : t === "hide" ? hidden : t === "cursor" ? !activeTool : t === activeTool);
    }
  }
  let drawingId = null;
  function setTool(name) {
    // Drop a drawing that was started but never finished.
    if (drawingId && !drawings.some((r) => r.id === drawingId)) {
      restoring = true;
      chart.removeOverlay({ id: drawingId });
      restoring = false;
    }
    drawingId = null;
    activeTool = name;
    if (name) {
      stopPicking();
      drawingId = chart.createOverlay(Object.assign({
        name, groupId: "draw", styles: styleFor(lastStyle(name)), mode: prefs.magnet ? "weak_magnet" : "normal",
        extendData: {},
      }, events));
    }
    paintTools();
  }
  const cancelTool = () => setTool(null);

  function buildSymbolMenu() {
    const render = (q = "") => {
      q = q.trim().toUpperCase();
      let html = "";
      for (const g of ["Majors", "Minors", "Metals", "Crypto"]) {
        const items = INDEX.symbols.filter((s) => s.group === g && s.name.includes(q));
        if (!items.length) continue;
        html += `<h5>${g}</h5>` + items.map((s) => `<button data-sym="${s.name}" class="${s.name === S.sym ? "on" : ""}">${s.name}<span class="muted">${s.name === "XAUUSD" ? "Gold" : s.name === "BTCUSD" ? "Bitcoin" : ""}</span></button>`).join("");
      }
      $("sym-list").innerHTML = html || `<p class="muted" style="padding:6px">No match</p>`;
      $("sym-list").querySelector("button")?.classList.add("hl");
    };
    $("sym-btn").onclick = () => {
      const m = $("sym-menu");
      m.hidden = !m.hidden;
      if (!m.hidden) { $("sym-q").value = ""; render(); $("sym-q").focus(); }
    };
    $("sym-q").oninput = (e) => render(e.target.value);
    $("sym-q").onkeydown = (e) => {
      if (e.key === "Enter") { const b = $("sym-list").querySelector(".hl"); if (b) setSymbol(b.dataset.sym); }
      if (e.key === "Escape") $("sym-menu").hidden = true;
    };
    $("sym-list").onclick = (e) => { const b = e.target.closest("button[data-sym]"); if (b) setSymbol(b.dataset.sym); };
  }

  function buildTfs() {
    $("tfs").innerHTML = INDEX.timeframes.map((tf) => `<button class="bt-btn" data-tf="${tf}">${tf}</button>`).join("");
    $("tfs").onclick = (e) => { const b = e.target.closest("[data-tf]"); if (b) setTf(b.dataset.tf); };
  }
  const paintTfs = () => { for (const b of $("tfs").children) b.classList.toggle("on", b.dataset.tf === S.tf); };

  function buildIndicatorMenu() {
    $("ind-btn").onclick = () => { $("ind-menu").hidden = !$("ind-menu").hidden; };
    $("ema-on").checked = prefs.ema;
    $("ema-periods").value = prefs.emaPeriods.join(", ");
    $("ses-on").checked = prefs.sessions;
    $("ses-rows").innerHTML = prefs.sessionList.map((s, i) => `<div class="ses-row" data-i="${i}">
      <input type="checkbox" data-k="on" ${s.on ? "checked" : ""}><span class="swatch" style="background:${s.color}"></span><span class="name">${s.name}</span>
      <input type="time" data-k="start" value="${s.start}"> – <input type="time" data-k="end" value="${s.end}"></div>`).join("") +
      `<div class="row sub">Times are local to each market (${prefs.sessionList.map((s) => s.tz.split("/")[1].replace("_", " ")).join(", ")}), so summer time is handled.</div>`;
    $("ind-menu").onchange = (e) => {
      const t = e.target;
      if (t.id === "ema-on") prefs.ema = t.checked;
      else if (t.id === "ema-periods") prefs.emaPeriods = t.value.split(/[^0-9]+/).map(Number).filter((n) => n > 0 && n < 1000).slice(0, 5);
      else if (t.id === "ses-on") prefs.sessions = t.checked;
      else if (t.dataset.k) {
        const s = prefs.sessionList[+t.closest(".ses-row").dataset.i];
        s[t.dataset.k] = t.type === "checkbox" ? t.checked : t.value;
      }
      savePrefs();
      applyIndicators();
    };
  }

  // Chart type (candles / line) and the chart settings menu: background and candle colours.
  function buildChartMenu() {
    const paint = () => { for (const b of $("ctype").children) b.classList.toggle("on", b.dataset.ct === prefs.chartType); };
    $("ctype").onclick = (e) => {
      const b = e.target.closest("[data-ct]");
      if (!b) return;
      prefs.chartType = b.dataset.ct; savePrefs();
      paint();
      applyChartStyle();
    };
    paint();
    const fill = () => {
      const cc = candleColors(), v = (n) => hexOf(getComputedStyle(document.documentElement).getPropertyValue(n).trim());
      for (const el of $("cs-menu").querySelectorAll("[data-c]")) el.value = cc[el.dataset.c] || v(el.dataset.c === "line" ? "--text" : "--surface");
    };
    $("cs-btn").onclick = () => { $("cs-menu").hidden = !$("cs-menu").hidden; if (!$("cs-menu").hidden) fill(); };
    $("cs-menu").oninput = (e) => {
      const k = e.target.dataset.c;
      if (!k) return;
      prefs.candle = Object.assign({}, prefs.candle, { [k]: e.target.value }); savePrefs();
      applyChartStyle();
    };
    $("cs-reset").onclick = () => { prefs.candle = {}; savePrefs(); fill(); applyChartStyle(); };
  }

  function buildTz() {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const opts = [["", `Local (${local})`], ["UTC", "UTC"], ["America/New_York", "New York"], ["Europe/London", "London"], ["Asia/Tokyo", "Tokyo"]];
    $("tz").innerHTML = opts.map(([v, n]) => `<option value="${v}" ${v === prefs.tz ? "selected" : ""}>${n}</option>`).join("");
    $("tz").onchange = (e) => { prefs.tz = e.target.value; savePrefs(); chart.setTimezone(chartTz()); replayLabel(); renderJournal(); };
  }

  // ------------------------------------------------------------ switching

  function setSymbol(sym) {
    $("sym-menu").hidden = true;
    if (!SYM[sym]) return;
    S.sym = prefs.sym = sym; savePrefs();
    $("sym-name").textContent = sym;
    document.title = `${sym} ${S.tf} · Backtest`;
    applyIndicators();
    reload().then(evaluateAll);
  }
  function setTf(tf) {
    if (!SYM[S.sym].tfs[tf]) return;
    S.tf = prefs.tf = tf; savePrefs();
    paintTfs();
    document.title = `${S.sym} ${tf} · Backtest`;
    reload();
  }

  // ------------------------------------------------------------ wiring

  function wire() {
    chart.setLoadDataCallback(onLoadMore);
    chart.subscribeAction("onCrosshairChange", (d) => {
      crosshair = d;
      if (!picking) return;
      const line = $("pick-line");
      line.hidden = !d || d.x == null;
      if (!line.hidden) line.style.left = `${d.x}px`;
    });
    $("chart").addEventListener("click", () => {
      if (!picking || !crosshair?.kLineData) return;
      const t = crosshair.kLineData.timestamp / 1000;
      startReplay(bucketEnd(S.sym, S.tf, t));
    });

    $("rp-start").onclick = startPicking;
    $("rp-cancel").onclick = stopPicking;
    $("rp-go").onclick = () => {
      const v = $("rp-date").value;
      if (!v) return;
      const [d, tm] = v.split("T"), [y, mo, da] = d.split("-").map(Number), [h, mi] = tm.split(":").map(Number);
      const wall = Date.UTC(y, mo - 1, da, h, mi) / 1000;
      startReplay(wall - tzOffset(chartTz(), wall) * 60);
    };
    $("rp-play").onclick = () => (S.replay?.timer ? pause() : play());
    $("rp-step").onclick = () => { pause(); step(); };
    $("rp-speed").onchange = () => { if (S.replay?.timer) play(); };
    $("rp-exit").onclick = exitReplay;

    $("journal-btn").onclick = () => {
      $("journal").hidden = !$("journal").hidden;
      $("journal-btn").classList.toggle("on", !$("journal").hidden);
      renderJournal();
      chart.resize();
    };
    $("journal-close").onclick = () => $("journal-btn").click();
    $("trades").addEventListener("click", (e) => {
      const el = e.target.closest(".trade");
      if (!el || e.target.tagName === "TEXTAREA") return;
      if (e.target.closest(".del")) return deleteTrade(el.dataset.sym, el.dataset.id);
      const t = +el.dataset.t / 1000;
      if (S.replay) return;
      if (el.dataset.sym !== S.sym) {
        S.sym = prefs.sym = el.dataset.sym; savePrefs();
        $("sym-name").textContent = S.sym;
      }
      showAt(t).then(evaluateAll);
    });
    $("trades").addEventListener("change", (e) => {
      if (e.target.tagName !== "TEXTAREA") return;
      const el = e.target.closest(".trade");
      saveNote(el.dataset.sym, el.dataset.id, e.target.value);
    });

    $("note-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") finishText(true);
      if (e.key === "Escape") finishText(false);
    });
    $("note-input").addEventListener("blur", () => { if (!$("note-edit").hidden) finishText(true); });

    document.addEventListener("click", (e) => {
      for (const [menu, btn] of [["sym-menu", "sym-btn"], ["ind-menu", "ind-btn"], ["cs-menu", "cs-btn"]]) {
        if (!$(menu).hidden && !$(menu).contains(e.target) && !$(btn).contains(e.target)) $(menu).hidden = true;
      }
    });
    document.addEventListener("keydown", (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
      if (typing || kit.isOpen()) return;
      if (e.key === "Escape") { cancelTool(); stopPicking(); kit.closeMenu(); }
      else if ((e.key === "Delete" || e.key === "Backspace") && selectedId) chart.removeOverlay({ id: selectedId });
      else if (e.key === "ArrowRight" && S.replay) { e.preventDefault(); pause(); step(); }
      else if (e.key === " " && S.replay) { e.preventDefault(); $("rp-play").click(); }
      else if (/^[a-z]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // start typing a symbol name to open the picker
        $("sym-menu").hidden = false; $("sym-q").value = ""; $("sym-q").focus();
      }
    });

    // Where the pointer was pressed, for placing the right-click menu.
    $("chart").addEventListener("mousedown", (e) => {
      const box = $("chart").getBoundingClientRect();
      pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
    }, true);
    new ResizeObserver(() => chart.resize()).observe($("chart"));
    const retheme = applyChartStyle;
    new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", retheme);
  }

  async function init() {
    try {
      const r = await fetch(`${BASE}/market/index.json`, { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      INDEX = await r.json();
    } catch (e) {
      $("empty").hidden = false;
      return;
    }
    for (const s of INDEX.symbols) SYM[s.name] = s;
    if (!SYM[S.sym]) S.sym = INDEX.symbols[0].name;
    if (!SYM[S.sym].tfs[S.tf]) S.tf = "H1";
    $("sym-name").textContent = S.sym;
    document.title = `${S.sym} ${S.tf} · Backtest`;

    chart = kc.init("chart", { timezone: chartTz(), styles: themeStyles() });
    chart.setOffsetRightDistance(80);
    chart.setCustomApi({ formatDate: chartDate });
    $("chart").style.background = candleColors().bg;
    buildTools(); buildDrawBar(); buildSymbolMenu(); buildTfs(); paintTfs(); buildIndicatorMenu(); buildChartMenu(); buildTz();
    wire();
    applyIndicators();
    await showLatest();
    evaluateAll();
  }
  init();
})();
