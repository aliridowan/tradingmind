// Drawing options like TradingView's for the Backtest page: what each tool can
// be set to, the settings dialog (Style / Text / Coordinates), templates, and
// the trend line, rectangle and Fib overlays that draw with those options.
// backtest.js calls window.btDrawings(env) once and keeps the returned API.
window.btDrawings = (env) => {
  "use strict";
  const { kc, FONT, COLORS, DASH, alpha, prefs, savePrefs } = env;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const lineStyle = (color, size, dash) => ({ color, size, style: dash === "solid" ? "solid" : "dashed", dashedValue: DASH[dash] || [] });

  // ------------------------------------------------------------ options

  const TEXT = { textColor: "", fontSize: 12, bold: false, italic: false, hAlign: "center", vAlign: "top" };
  // TradingView's default Fib levels; the first seven are on.
  const FIB_LEVELS = [
    [0, "#787b86"], [0.236, "#f23645"], [0.382, "#ff9800"], [0.5, "#4caf50"], [0.618, "#089981"], [0.786, "#00bcd4"], [1, "#787b86"],
    [1.618, "#2962ff"], [2.618, "#f23645"], [3.618, "#9c27b0"], [4.236, "#e91e63"], [1.272, "#ff9800"], [1.414, "#f23645"],
    [2.272, "#ff9800"], [2.414, "#4caf50"], [2, "#089981"], [3, "#00bcd4"], [3.272, "#787b86"], [3.414, "#2962ff"],
    [4, "#f23645"], [4.272, "#9c27b0"], [4.414, "#e91e63"], [4.618, "#ff9800"], [4.764, "#089981"],
  ].map(([v, c], i) => ({ v, c, on: i < 7 }));
  const DEF = {
    segment: { extL: false, extR: false, leftEnd: "normal", rightEnd: "normal", midPoint: false, priceLabels: false, stats: "hidden", statsPos: "right", statsAlways: false },
    rect: { fill: true, fillColor: "", fillAlpha: 0.12, midLine: false, midColor: "", midWidth: 1, midDash: "dashed", extL: false, extR: false, vAlign: "middle" },
    fib: {
      color: "#787b86", width: 1, dash: "dashed", trend: true, levelWidth: 1, levelDash: "solid", extend: "none", levels: FIB_LEVELS,
      oneColorOn: false, oneColor: "#2962ff", bg: true, bgAlpha: 0.12, reverse: false, prices: true, showLevels: true, levelsAs: "values",
      labelH: "left", labelV: "middle", fontSize: 12,
    },
  };
  const BASE = { color: COLORS[0], width: 1.5, dash: "solid" };
  const NO_STYLE = new Set(["longPosition", "shortPosition"]);

  const merged = {};
  // Every option a tool has, at its default (shared object: don't mutate).
  function full(name) {
    return merged[name] || (merged[name] = Object.assign({}, BASE, TEXT_TOOLS.has(name) ? TEXT : {}, DEF[name]));
  }
  // The style part of a drawing (what templates and "last used" keep).
  const pick = (r) => { const o = {}; for (const k of Object.keys(full(r.name))) o[k] = r[k] ?? full(r.name)[k]; return clone(o); };
  // A new drawing starts with the style last used for its tool, like TradingView.
  const lastStyle = (name) => clone(Object.assign({}, full(name), prefs.toolStyle[name]));
  // Options for an overlay being drawn (no record yet) or already saved.
  const opts = (o) => Object.assign({}, full(o.name), env.find(o.id) || prefs.toolStyle[o.name]);

  // ------------------------------------------------------------ text

  const weight = (o) => `${o.italic ? "italic " : ""}${o.bold ? "bold" : "500"}`;
  // "rtext": multi-line label turned to an angle; baseline places the block
  // above (bottom), across (middle) or below (top) its anchor.
  kc.registerFigure({
    name: "rtext",
    checkEventOn: () => false,
    draw: (ctx, a, st) => {
      const lines = String(a.text).split("\n"), lh = Math.round(st.size * 1.3), h = lines.length * lh;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.angle || 0);
      ctx.font = `${st.weight || "500"} ${st.size}px ${FONT}`;
      ctx.fillStyle = st.color;
      ctx.textAlign = a.align || "center";
      ctx.textBaseline = "middle";
      const top = (a.dy || 0) + (a.baseline === "top" ? 0 : a.baseline === "bottom" ? -h : -h / 2);
      lines.forEach((s, i) => ctx.fillText(s, 0, top + lh * (i + 0.5)));
      ctx.restore();
    },
  });
  const textFig = (o, text, at) => ({
    type: "rtext", ignoreEvent: true, attrs: Object.assign({ text }, at),
    styles: { color: o.textColor || o.color, size: o.fontSize, weight: weight(o) },
  });
  // Text above, on or below a line.
  const vPlace = (v) => (v === "middle" ? { baseline: "middle" } : v === "bottom" ? { baseline: "top", dy: 4 } : { baseline: "bottom", dy: -4 });
  function lineText(o, text, a, b) {
    const [l, r] = a.x <= b.x ? [a, b] : [b, a];
    const at = o.hAlign === "left" ? { x: l.x, y: l.y, align: "left" }
      : o.hAlign === "right" ? { x: r.x, y: r.y, align: "right" }
      : { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2, align: "center" };
    return textFig(o, text, Object.assign(at, { angle: Math.atan2(r.y - l.y, r.x - l.x) }, vPlace(o.vAlign)));
  }
  const label = (bg, size = 11) => ({ color: "#fff", family: FONT, size, backgroundColor: bg, borderColor: bg, borderSize: 0, borderRadius: 3, paddingLeft: 5, paddingRight: 5, paddingTop: 3, paddingBottom: 3 });

  // ------------------------------------------------------------ trend line

  // Far point past `to`, so an extended line leaves the chart.
  const farPoint = (from, to, b) => {
    const dx = to.x - from.x, dy = to.y - from.y, k = ((b.width + b.height) * 2) / (Math.hypot(dx, dy) || 1);
    return { x: to.x + dx * k, y: to.y + dy * k };
  };
  const arrow = (tip, from, size, color) => {
    const a = Math.atan2(tip.y - from.y, tip.x - from.x);
    const side = (d) => ({ x: tip.x - size * Math.cos(a + d), y: tip.y - size * Math.sin(a + d) });
    return { type: "polygon", ignoreEvent: true, attrs: { coordinates: [tip, side(0.45), side(-0.45)] }, styles: { style: "fill", color } };
  };
  const span = (sec) => {
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ") || "0m";
  };
  function statLines(o, overlay, a, b) {
    const [p0, p1] = overlay.points, d = p1.value - p0.value, sg = d >= 0 ? "+" : "";
    const pct = (d / p0.value) * 100, pips = d / env.pip();
    const bars = env.barIndex(p1.timestamp) - env.barIndex(p0.timestamp);
    const angle = (Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI;
    if (o.stats === "compact") return [`${sg}${env.fmtP(d)} (${sg}${pct.toFixed(2)}%) · ${bars} bars`];
    return [
      `${sg}${env.fmtP(d)} (${sg}${pct.toFixed(2)}%) ${sg}${pips.toFixed(1)} pips`,
      `${bars} bars, ${span(Math.abs(p1.timestamp - p0.timestamp) / 1000)}`,
      `${angle.toFixed(1)}°`,
    ];
  }
  kc.registerOverlay({
    name: "segment", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c, bounding, overlay }) => {
      if (c.length < 2) return [];
      const o = opts(overlay), [a, b] = c, size = 6 + o.width * 2;
      const from = o.extL ? farPoint(b, a, bounding) : a, to = o.extR ? farPoint(a, b, bounding) : b;
      const figs = [{ type: "line", attrs: { coordinates: [from, to] } }];
      if (o.leftEnd === "arrow" && !o.extL) figs.push(arrow(a, b, size, o.color));
      if (o.rightEnd === "arrow" && !o.extR) figs.push(arrow(b, a, size, o.color));
      if (o.midPoint) figs.push({ type: "circle", ignoreEvent: true, attrs: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: 3.5 }, styles: { style: "stroke_fill", color: env.surface(), borderColor: o.color, borderSize: 1.5 } });
      const pts = overlay.points;
      if (o.priceLabels && pts.length > 1 && pts[1].value != null) {
        for (const [p, q, v] of [[a, b, pts[0].value], [b, a, pts[1].value]]) {
          const up = p.y <= q.y;
          figs.push({ type: "text", ignoreEvent: true, attrs: { x: p.x, y: p.y + (up ? -8 : 8), text: env.fmtP(v), align: "center", baseline: up ? "bottom" : "top" }, styles: label(o.color) });
        }
      }
      const text = overlay.extendData?.text;
      if (text) figs.push(lineText(o, text, a, b));
      if (o.stats !== "hidden" && (o.statsAlways || env.selectedId() === overlay.id) && pts.length > 1 && pts[1].value != null) {
        const [l, r] = a.x <= b.x ? [a, b] : [b, a];
        const at = o.statsPos === "left" ? l : o.statsPos === "center" ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : r;
        const lines = statLines(o, overlay, a, b), lh = 20, y0 = Math.max(a.y, b.y) + (o.priceLabels ? 36 : 14);
        figs.push({ type: "text", ignoreEvent: true, attrs: lines.map((t, i) => ({ x: at.x, y: y0 + i * lh, text: t, align: "center", baseline: "top" })), styles: label(alpha(o.color, 0.9), 12) });
      }
      return figs;
    },
  });

  // ------------------------------------------------------------ rectangle

  kc.registerOverlay({
    name: "rect", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c, bounding, overlay }) => {
      if (c.length < 2) return [];
      const o = opts(overlay);
      const x1 = o.extL ? 0 : Math.min(c[0].x, c[1].x), x2 = o.extR ? bounding.width : Math.max(c[0].x, c[1].x);
      const y1 = Math.min(c[0].y, c[1].y), y2 = Math.max(c[0].y, c[1].y), ym = (y1 + y2) / 2;
      const border = lineStyle(o.color, o.width, o.dash);
      const figs = [{
        type: "polygon",
        attrs: { coordinates: [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }] },
        styles: { style: o.fill ? "stroke_fill" : "stroke", color: alpha(o.fillColor || o.color, o.fillAlpha), borderColor: o.color, borderSize: o.width, borderStyle: border.style, borderDashedValue: border.dashedValue },
      }];
      if (o.midLine) figs.push({ type: "line", ignoreEvent: true, attrs: { coordinates: [{ x: x1, y: ym }, { x: x2, y: ym }] }, styles: lineStyle(o.midColor || o.color, o.midWidth, o.midDash) });
      const text = overlay.extendData?.text;
      if (text) {
        const pad = 6;
        const at = o.hAlign === "left" ? { x: x1 + pad, align: "left" } : o.hAlign === "right" ? { x: x2 - pad, align: "right" } : { x: (x1 + x2) / 2, align: "center" };
        Object.assign(at, o.vAlign === "top" ? { y: y1 + pad, baseline: "top" } : o.vAlign === "bottom" ? { y: y2 - pad, baseline: "bottom" } : { y: ym, baseline: "middle" });
        figs.push(textFig(o, text, at));
      }
      return figs;
    },
  });

  // ------------------------------------------------------------ fib retracement

  kc.registerOverlay({
    name: "fib", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates: c, bounding, overlay }) => {
      if (c.length < 2) return [];
      const o = opts(overlay), pts = overlay.points;
      if (pts.length < 2 || pts[1].value == null) return [];
      // Level 1 at the first point, 0 at the second (swapped by Reverse).
      const [c0, c1] = o.reverse ? [c[1], c[0]] : [c[0], c[1]];
      const [v0, v1] = o.reverse ? [pts[1].value, pts[0].value] : [pts[0].value, pts[1].value];
      const yAt = (f) => c1.y + (c0.y - c1.y) * f, vAt = (f) => v1 + (v0 - v1) * f;
      const bx1 = Math.min(c0.x, c1.x), bx2 = Math.max(c0.x, c1.x);
      const x1 = o.extend === "left" || o.extend === "both" ? 0 : bx1;
      const x2 = o.extend === "right" || o.extend === "both" ? bounding.width : bx2;
      const levels = o.levels.filter((l) => l.on && Number.isFinite(+l.v)).sort((a, b) => a.v - b.v);
      const col = (l) => (o.oneColorOn ? o.oneColor : l.c);
      const figs = [];
      if (o.bg) {
        for (let i = 1; i < levels.length; i++) {
          const ya = yAt(levels[i - 1].v), yb = yAt(levels[i].v);
          figs.push({ type: "polygon", ignoreEvent: true, attrs: { coordinates: [{ x: x1, y: ya }, { x: x2, y: ya }, { x: x2, y: yb }, { x: x1, y: yb }] }, styles: { style: "fill", color: alpha(col(levels[i]), o.bgAlpha) } });
        }
      }
      if (o.trend) figs.push({ type: "line", attrs: { coordinates: [c0, c1] }, styles: lineStyle(o.color, o.width, o.dash) });
      for (const l of levels) {
        figs.push({ type: "line", attrs: { coordinates: [{ x: x1, y: yAt(l.v) }, { x: x2, y: yAt(l.v) }] }, styles: lineStyle(col(l), o.levelWidth, o.levelDash) });
      }
      if (o.showLevels || o.prices) {
        const ax = o.labelH === "left" ? { x: bx1 - 4, align: "right" } : o.labelH === "right" ? { x: bx2 + 4, align: "left" } : { x: (bx1 + bx2) / 2, align: "center" };
        const base = o.labelV === "top" ? { baseline: "bottom", dy: -2 } : o.labelV === "bottom" ? { baseline: "top", dy: 2 } : { baseline: "middle", dy: 0 };
        for (const l of levels) {
          const name = o.levelsAs === "percents" ? `${+(l.v * 100).toFixed(2)}%` : `${l.v}`;
          const text = [o.showLevels && name, o.prices && `(${env.fmtP(vAt(l.v))})`].filter(Boolean).join(" ");
          figs.push({ type: "text", ignoreEvent: true, attrs: { x: ax.x, y: yAt(l.v) + base.dy, text, align: ax.align, baseline: base.baseline }, styles: { color: col(l), size: o.fontSize, family: FONT, backgroundColor: "transparent", borderSize: 0, paddingLeft: 0, paddingRight: 0 } });
        }
      }
      return figs;
    },
  });

  // ------------------------------------------------------------ text on other lines

  const alongLine = (o, text, { coordinates: [a, b] }) => b && lineText(o, text, a, b);
  const TEXT_PLACES = {
    rayLine: alongLine, straightLine: alongLine, parallelStraightLine: alongLine,
    horizontalStraightLine: (o, text, { coordinates: [a], bounding }) => textFig(o, text, Object.assign({ x: bounding.width - 8, y: a.y, align: "right" }, vPlace(o.vAlign))),
    horizontalRayLine: (o, text, { coordinates: [a, b], bounding }) => textFig(o, text, Object.assign(b && b.x < a.x ? { x: 8, y: a.y, align: "left" } : { x: bounding.width - 8, y: a.y, align: "right" }, vPlace(o.vAlign))),
    verticalStraightLine: (o, text, { coordinates: [a] }) => textFig(o, text, Object.assign({ x: a.x, y: 12, angle: Math.PI / 2, align: "left" }, vPlace(o.vAlign))),
  };
  const TEXT_TOOLS = new Set([...Object.keys(TEXT_PLACES), "segment", "rect", "note"]);
  for (const [name, place] of Object.entries(TEXT_PLACES)) {
    const base = new (kc.getOverlayClass(name))();
    kc.registerOverlay({
      name, totalStep: base.totalStep, styles: base.styles,
      needDefaultPointFigure: base.needDefaultPointFigure, needDefaultXAxisFigure: base.needDefaultXAxisFigure, needDefaultYAxisFigure: base.needDefaultYAxisFigure,
      performEventPressedMove: base.performEventPressedMove, performEventMoveForDrawing: base.performEventMoveForDrawing,
      createPointFigures: (params) => {
        const figures = [].concat(base.createPointFigures?.(params) ?? []);
        const text = params.overlay.extendData?.text, fig = text && params.coordinates.length && place(opts(params.overlay), text, params);
        if (fig) figures.push(fig);
        return figures;
      },
    });
  }

  // ------------------------------------------------------------ settings dialog

  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const sel = (k, options, num) => `<select data-k="${k}"${num ? " data-n" : ""}>${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`;
  const WIDTHS = [1, 1.5, 2, 3, 4].map((w) => [w, `${w}px`]);
  const DASHES = [["solid", "── Solid"], ["dashed", "- - Dashed"], ["dotted", "··· Dotted"]];
  const ctl = {
    check: (k, text = "") => `<label class="ds-check"><input type="checkbox" data-k="${k}">${text}</label>`,
    color: (k, fb) => `<input type="color" data-k="${k}"${fb ? ` data-fb="${fb}"` : ""} title="Colour">`,
    width: (k) => sel(k, WIDTHS, true),
    dash: (k) => sel(k, DASHES),
    sel,
    alpha: (k) => `<input type="range" min="0" max="100" data-k="${k}" data-pct title="Opacity">`,
  };
  const row = (name, ...parts) => `<div class="ds-row"><span class="ds-name">${name}</span><span class="ds-ctl">${parts.join("")}</span></div>`;
  const H = [["left", "Left"], ["center", "Center"], ["right", "Right"]], V = [["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]];
  const SIZES = [10, 11, 12, 14, 16, 20, 24, 28, 32, 40].map((s) => [s, s]);

  function styleTab(name) {
    const line = row("Line", ctl.color("color"), ctl.width("width"), ctl.dash("dash"));
    if (name === "segment") {
      return line +
        row("Extend", ctl.check("extL", "Left"), ctl.check("extR", "Right")) +
        row("Left end", ctl.sel("leftEnd", [["normal", "Normal"], ["arrow", "Arrow"]])) +
        row("Right end", ctl.sel("rightEnd", [["normal", "Normal"], ["arrow", "Arrow"]])) +
        row("", ctl.check("midPoint", "Middle point")) +
        row("", ctl.check("priceLabels", "Price labels")) +
        row("Stats", ctl.sel("stats", [["hidden", "Hidden"], ["compact", "Compact"], ["values", "Values"]])) +
        row("Stats position", ctl.sel("statsPos", H)) +
        row("", ctl.check("statsAlways", "Always show stats"));
    }
    if (name === "rect") {
      return row("Border", ctl.color("color"), ctl.width("width"), ctl.dash("dash")) +
        row("Background", ctl.check("fill"), ctl.color("fillColor", "color"), ctl.alpha("fillAlpha")) +
        row("Middle line", ctl.check("midLine"), ctl.color("midColor", "color"), ctl.width("midWidth"), ctl.dash("midDash")) +
        row("Extend", ctl.check("extL", "Left"), ctl.check("extR", "Right"));
    }
    if (name === "fib") {
      const lv = (l, i) => `<div class="ds-lv"><input type="checkbox" data-lv="${i}" data-f="on"><input type="number" step="any" data-lv="${i}" data-f="v"><input type="color" data-lv="${i}" data-f="c"></div>`;
      return row("Trend line", ctl.check("trend"), ctl.color("color"), ctl.width("width"), ctl.dash("dash")) +
        row("Levels line", ctl.width("levelWidth"), ctl.dash("levelDash")) +
        row("Extend", ctl.sel("extend", [["none", "Don't extend"], ["left", "Left"], ["right", "Right"], ["both", "Both"]])) +
        `<div class="ds-levels">${full("fib").levels.map(lv).join("")}</div>` +
        row("Use one color", ctl.check("oneColorOn"), ctl.color("oneColor")) +
        row("Background", ctl.check("bg"), ctl.alpha("bgAlpha")) +
        row("", ctl.check("reverse", "Reverse")) +
        row("", ctl.check("prices", "Prices")) +
        row("Levels", ctl.check("showLevels"), ctl.sel("levelsAs", [["values", "Values"], ["percents", "Percents"]])) +
        row("Labels", ctl.sel("labelH", H), ctl.sel("labelV", V)) +
        row("Font size", ctl.sel("fontSize", SIZES, true));
    }
    return row(name === "note" ? "Background" : "Line", ctl.color("color"), ...(name === "note" || name === "measure" ? [] : [ctl.width("width"), ctl.dash("dash")]));
  }
  function textTab(name) {
    return `<textarea class="ds-text" data-text rows="3" placeholder="Add text"></textarea>` +
      row("Style", ctl.color("textColor", name === "note" ? "" : "color"), ctl.sel("fontSize", SIZES, true),
        `<label class="ds-tog" title="Bold"><input type="checkbox" data-k="bold"><b>B</b></label>`,
        `<label class="ds-tog" title="Italic"><input type="checkbox" data-k="italic"><i>I</i></label>`) +
      (name === "note" ? "" : row("Alignment", ctl.sel("vAlign", name === "rect" ? V : [["top", "Above line"], ["middle", "On line"], ["bottom", "Below line"]]), ctl.sel("hAlign", H)));
  }
  // datetime-local value for a time in the chart's time zone, and back.
  const toLocal = (ms) => new Date(ms + env.tzOffset(env.chartTz(), ms / 1000) * 60000).toISOString().slice(0, 16);
  function fromLocal(v) {
    const [d, tm] = v.split("T"), [y, mo, da] = d.split("-").map(Number), [h, mi] = tm.split(":").map(Number);
    const wall = Date.UTC(y, mo - 1, da, h, mi) / 1000;
    return (wall - env.tzOffset(env.chartTz(), wall) * 60) * 1000;
  }
  const coordTab = (r) => r.points.map((p, i) => row(`#${i + 1}`,
    `<input type="number" step="any" data-pt="${i}" data-f="v" title="Price">`,
    `<input type="datetime-local" data-pt="${i}" data-f="t" title="Time (${env.chartTz()})">`)).join("");

  const dlg = document.createElement("div");
  dlg.className = "ds";
  dlg.hidden = true;
  dlg.innerHTML = `<div class="ds-box" role="dialog" aria-modal="true">
    <div class="ds-head"><b id="ds-title"></b><button class="db-btn" data-act="cancel" title="Close">✕</button></div>
    <div class="ds-tabs" id="ds-tabs"></div>
    <div class="ds-body" id="ds-body"></div>
    <div class="ds-foot">
      <div class="db-wrap"><button class="bt-btn ds-tpl-btn" data-act="tpl">Template <span class="caret">▾</span></button>
        <div class="bt-pop ds-tpl" id="ds-tpl" hidden></div></div>
      <span class="bt-grow"></span>
      <button class="bt-btn ds-ghost" data-act="cancel">Cancel</button><button class="bt-btn ds-ok" data-act="ok">Ok</button>
    </div></div>`;
  document.querySelector(".bt-chart-wrap").appendChild(dlg);
  const q = (id) => dlg.querySelector("#" + id);

  let draft = null, before = null, tab = "style";
  function open(id, startTab = "style") {
    const r = env.find(id);
    if (!r || NO_STYLE.has(r.name)) return;
    before = clone(r);
    // Older drawings lack the newer options: fill them with the defaults.
    draft = Object.assign(clone(full(r.name)), clone(r));
    tab = startTab === "text" && !TEXT_TOOLS.has(r.name) ? "style" : startTab;
    q("ds-title").textContent = env.labelOf(r.name);
    q("ds-tpl").hidden = true;
    dlg.hidden = false;
    render();
  }
  function render() {
    const tabs = [["style", "Style"], TEXT_TOOLS.has(draft.name) && ["text", "Text"], ["coords", "Coordinates"]].filter(Boolean);
    q("ds-tabs").innerHTML = tabs.map(([k, t]) => `<button data-tab="${k}" class="${k === tab ? "on" : ""}">${t}</button>`).join("");
    q("ds-body").innerHTML = tab === "style" ? styleTab(draft.name) : tab === "text" ? textTab(draft.name) : coordTab(draft);
    fill();
  }
  // Put the draft's values into the form.
  function fill() {
    for (const el of q("ds-body").querySelectorAll("[data-k]")) {
      const v = draft[el.dataset.k];
      if (el.type === "checkbox") el.checked = !!v;
      else if (el.type === "color") el.value = v || draft[el.dataset.fb] || "#787b86";
      else if (el.dataset.pct != null) el.value = Math.round(v * 100);
      else el.value = v;
    }
    for (const el of q("ds-body").querySelectorAll("[data-lv]")) {
      const l = draft.levels[+el.dataset.lv], f = el.dataset.f;
      if (f === "on") el.checked = l.on; else el.value = l[f];
    }
    for (const el of q("ds-body").querySelectorAll("[data-pt]")) {
      const p = draft.points[+el.dataset.pt];
      el.value = el.dataset.f === "v" ? p.v : toLocal(p.t);
    }
    const t = q("ds-body").querySelector("[data-text]");
    if (t) t.value = draft.ext?.text || "";
  }
  // Read one changed control into the draft and show it on the chart.
  function read(el) {
    if (el.dataset.k) {
      const k = el.dataset.k;
      draft[k] = el.type === "checkbox" ? el.checked : el.dataset.pct != null ? el.value / 100 : el.dataset.n != null ? +el.value : el.value;
    } else if (el.dataset.lv) {
      const l = draft.levels[+el.dataset.lv], f = el.dataset.f;
      if (f === "on") l.on = el.checked;
      else if (f === "v") { if (el.value === "" || !Number.isFinite(+el.value)) return; l.v = +el.value; }
      else l.c = el.value;
    } else if (el.dataset.pt) {
      const p = draft.points[+el.dataset.pt];
      if (el.dataset.f === "v") { if (!Number.isFinite(parseFloat(el.value))) return; p.v = parseFloat(el.value); }
      else { if (!el.value) return; p.t = fromLocal(el.value); }
    } else if (el.dataset.text != null) {
      draft.ext = Object.assign({}, draft.ext, { text: el.value });
    } else return;
    env.show(draft);
  }
  function close(ok) {
    if (!draft) return;
    if (ok) {
      if (draft.ext?.text != null) draft.ext.text = draft.ext.text.trim();
      env.show(draft, true);
      prefs.toolStyle[draft.name] = pick(draft);
      savePrefs();
    } else {
      env.show(before, true);
    }
    draft = before = null;
    dlg.hidden = true;
  }

  // Templates: named styles per tool, kept with the page preferences.
  const templates = (name) => (prefs.templates ||= {})[name] ||= {};
  function renderTpl() {
    const list = Object.keys(templates(draft.name)).sort();
    q("ds-tpl").innerHTML =
      `<button data-act="tpl-new">Save as…</button>` +
      `<div class="ds-tpl-new" hidden><input id="ds-tpl-name" type="text" placeholder="Template name" maxlength="40"><button class="bt-btn ds-ok" data-act="tpl-save">Save</button></div>` +
      `<button data-act="tpl-default">Apply default</button>` +
      (list.length ? "<hr>" + list.map((n) => `<div class="ds-tpl-item"><button data-act="tpl-apply" data-name="${esc(n)}">${esc(n)}</button><button class="del" data-act="tpl-del" data-name="${esc(n)}" title="Remove template">✕</button></div>`).join("") : "");
  }
  function applyStyle(style) {
    Object.assign(draft, clone(style));
    env.show(draft);
    q("ds-tpl").hidden = true;
    render();
  }
  function saveTpl() {
    const n = q("ds-tpl-name").value.trim();
    if (!n) return;
    templates(draft.name)[n] = pick(draft);
    savePrefs();
    q("ds-tpl").hidden = true;
  }

  dlg.addEventListener("input", (e) => { if (e.target.closest("#ds-body")) read(e.target); });
  dlg.addEventListener("change", (e) => { if (e.target.closest("#ds-body")) read(e.target); });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) return close(false); // click outside the box
    const t = e.target.closest("[data-tab]");
    if (t) { tab = t.dataset.tab; return render(); }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "ok") close(true);
    else if (act === "cancel") close(false);
    else if (act === "tpl") { q("ds-tpl").hidden = !q("ds-tpl").hidden; if (!q("ds-tpl").hidden) renderTpl(); }
    else if (act === "tpl-new") { dlg.querySelector(".ds-tpl-new").hidden = false; q("ds-tpl-name").focus(); }
    else if (act === "tpl-save") saveTpl();
    else if (act === "tpl-default") applyStyle(full(draft.name));
    else if (act === "tpl-apply") applyStyle(templates(draft.name)[b.dataset.name]);
    else if (act === "tpl-del") { delete templates(draft.name)[b.dataset.name]; savePrefs(); renderTpl(); }
  });
  dlg.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(false); }
    else if (e.key === "Enter" && e.target.id === "ds-tpl-name") saveTpl();
    else if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && e.target.tagName !== "BUTTON") close(true);
  });

  // ------------------------------------------------------------ right-click menu

  const menu = document.createElement("div");
  menu.className = "bt-pop ds-menu";
  menu.hidden = true;
  document.querySelector(".bt-chart-wrap").appendChild(menu);
  let menuId = null;
  function openMenu(id, x, y) {
    const r = env.find(id);
    if (!r) return;
    menuId = id;
    const item = (act, text) => `<button data-act="${act}">${text}</button>`;
    menu.innerHTML = (NO_STYLE.has(r.name) ? "" : item("settings", "Settings…") + item("clone", "Clone")) +
      item("front", "Bring to front") + item("back", "Send to back") +
      item("lock", r.lock ? "Unlock" : "Lock") + "<hr>" + item("remove", "Remove");
    menu.hidden = false;
    const wrap = menu.parentElement.getBoundingClientRect();
    menu.style.left = `${Math.min(x, wrap.width - menu.offsetWidth - 4)}px`;
    menu.style.top = `${Math.min(y, wrap.height - menu.offsetHeight - 4)}px`;
  }
  menu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    menu.hidden = true;
    env.menuAction(b.dataset.act, menuId);
    if (b.dataset.act === "settings") open(menuId);
  });
  // (A right-click opens the menu in the same mousedown, so only left clicks close it.)
  document.addEventListener("mousedown", (e) => { if (e.button === 0 && !menu.hidden && !menu.contains(e.target)) menu.hidden = true; });

  return {
    TEXT_TOOLS, lastStyle, pick, open, openMenu, weight,
    isOpen: () => !dlg.hidden,
    closeMenu: () => { menu.hidden = true; },
    opts,
  };
};
