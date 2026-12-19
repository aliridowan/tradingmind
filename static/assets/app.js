(() => {
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const esc = s => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const secs = t => t.split(":").reduce((a, p) => a * 60 + +p, 0);

  // theme
  const root = document.documentElement;
  document.getElementById("theme")?.addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    store.set("theme", root.dataset.theme);
  });

  // "## Heading @12:34" in the notes -> heading + "watch from 12:34" link
  const art = document.querySelector("article[data-yt]");
  if (art) {
    const yt = art.dataset.yt;
    art.querySelectorAll(".notes h2, .notes h3, .notes h4").forEach(h => {
      const m = h.textContent.match(/^(.*?)\s*@(\d{1,2}(?::\d{2}){1,2})\s*$/);
      if (!m) return;
      h.textContent = m[1];
      const a = document.createElement("a");
      a.className = "watch"; a.target = "_blank"; a.rel = "noopener";
      a.href = `https://www.youtube.com/watch?v=${yt}&t=${secs(m[2])}s`;
      a.title = "Watch this part on YouTube"; a.textContent = `▶ ${m[2]}`;
      h.append(" ", a);
    });
    // make links in the YouTube description clickable
    const desc = art.querySelector(".desc");
    if (desc) desc.innerHTML = esc(desc.textContent).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    // open the transcript when linked to it
    const openT = () => { if (location.hash === "#transcript") document.getElementById("transcript").open = true; };
    addEventListener("hashchange", openT); openT();
  }

  // mobile menu
  const menu = document.getElementById("menu"), nav = document.getElementById("nav");
  menu?.addEventListener("click", () => { const o = nav.classList.toggle("open"); menu.setAttribute("aria-expanded", o); });

  // progress (keyed by page URL)
  const done = new Set(store.get("studied2", []));
  // migrate checkmarks saved before the multi-creator layout (episode numbers)
  const old = store.get("studied", null);
  if (Array.isArray(old)) { old.forEach(n => done.add(`/brad-goh/ep${String(n).padStart(2, "0")}/`)); store.set("studied2", [...done]); store.set("studied", null); }
  document.querySelectorAll(".done-box").forEach(b => {
    const k = b.dataset.key;
    b.checked = done.has(k);
    b.addEventListener("change", () => { b.checked ? done.add(k) : done.delete(k); store.set("studied2", [...done]); });
  });
  document.querySelectorAll(".card").forEach(c => c.classList.toggle("studied", done.has(c.dataset.key)));
  document.querySelectorAll(".progress").forEach(el => {
    const pre = el.dataset.prefix;
    const total = document.querySelectorAll(`.card[data-key^="${pre}"]`).length;
    const n = [...done].filter(k => k.startsWith(pre)).length;
    el.textContent = total && el.closest(".creator") ? `${n}/${total}` : `${n} studied`;
  });
  const pa = document.getElementById("progress-all");
  if (pa) pa.textContent = done.size;

  // remember the last lesson opened, offer it on the home page
  const artEl = document.querySelector("article[data-yt]");
  if (artEl) store.set("last", { url: location.pathname, title: document.querySelector("article h1").textContent });
  const last = store.get("last", null), cont = document.getElementById("continue");
  if (cont && last) { cont.hidden = false; document.getElementById("continue-link").href = last.url; document.getElementById("continue-title").textContent = last.title; }

  // lightbox
  const lb = document.getElementById("lightbox");
  document.addEventListener("click", e => {
    const a = e.target.closest("a.zoom");
    if (a) { e.preventDefault(); lb.querySelector("img").src = a.href; lb.querySelector("p").textContent = a.dataset.cap; lb.hidden = false; }
    else if (e.target.closest("#lightbox")) lb.hidden = true;
  });
  addEventListener("keydown", e => { if (e.key === "Escape") lb.hidden = true; });

  // active TOC item
  const links = [...document.querySelectorAll(".toc a")];
  if (links.length) {
    const targets = links.map(a => document.getElementById(decodeURIComponent(a.hash.slice(1)))).filter(Boolean);
    const onScroll = () => {
      let cur = targets[0];
      for (const t of targets) if (t.getBoundingClientRect().top < 120) cur = t;
      links.forEach(a => a.classList.toggle("active", decodeURIComponent(a.hash.slice(1)) === cur?.id));
    };
    addEventListener("scroll", onScroll, { passive: true }); onScroll();
  }

  // search
  const q = document.getElementById("q");
  if (q) {
    const out = document.getElementById("results"), intx = document.getElementById("intx");
    let data = null;
    const base = (document.querySelector('meta[name="base-url"]')?.content || "/").replace(/\/$/, "");
    fetch(`${base}/search-data/`).then(r => r.text()).then(t => JSON.parse(t.slice(0, t.lastIndexOf("]") + 1))).then(d => {
      data = d;
      const s = new URLSearchParams(location.search).get("q");
      if (s) { q.value = s; run(); }
    });
    const re = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const snip = (text, terms) => {
      const i = text.toLowerCase().indexOf(terms[0]);
      let s = esc(text.slice(Math.max(0, i - 90), i + 180));
      terms.forEach(t => { s = s.replace(new RegExp(`(${re(t)})`, "gi"), "<mark>$1</mark>"); });
      return (i > 90 ? "…" : "") + s + "…";
    };
    const run = () => {
      if (!data) return;
      const terms = q.value.toLowerCase().trim().split(/\s+/).filter(t => t.length > 1);
      if (!terms.length) { out.innerHTML = ""; return; }
      const hits = [];
      for (const ep of data) {
        if (terms.every(t => ep.notes.toLowerCase().includes(t)))
          hits.push(`<div class="hit"><h3><span class="who">${esc(ep.creator)}</span><a href="${ep.url}">${esc(ep.title)}</a> <span class="muted">· notes</span></h3><p>${snip(ep.notes, terms)}</p></div>`);
        if (intx.checked) {
          let c = 0;
          for (const l of ep.transcript) {
            if (terms.every(x => l.text.toLowerCase().includes(x))) {
              hits.push(`<div class="hit"><h3><span class="who">${esc(ep.creator)}</span><a href="${ep.url}#transcript">${esc(ep.title)}</a> <span class="muted">· transcript ${l.t}</span></h3><p>${snip(l.text, terms)}</p></div>`);
              if (++c >= 3) break;
            }
          }
        }
      }
      out.innerHTML = hits.length ? `<p class="muted">${hits.length} results</p>` + hits.join("") : `<p class="muted">No results.</p>`;
    };
    q.addEventListener("input", run); intx.addEventListener("change", run);
  }
})();
