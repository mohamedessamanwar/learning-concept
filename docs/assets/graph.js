/* Obsidian-style knowledge graph: local graph in the sidebar, global graph page, "just linked" trail animation */
(function () {
  var DATA = null;
  function base() { return (typeof __md_scope !== "undefined") ? __md_scope : new URL(".", location); }
  function load() {
    if (DATA) return Promise.resolve(DATA);
    return fetch(new URL("assets/graph.json", base())).then(function (r) { return r.json(); }).then(function (d) {
      d.byId = {}; d.nodes.forEach(function (n) { n.href = new URL(n.url, base()).pathname; d.byId[n.id] = n; });
      d.adj = {}; d.edges.forEach(function (e) { (d.adj[e[0]] = d.adj[e[0]] || []).push([e[1], e[2]]); (d.adj[e[1]] = d.adj[e[1]] || []).push([e[0], e[2]]); });
      return (DATA = d);
    });
  }
  function cssv(n, f) { var v = getComputedStyle(document.body).getPropertyValue(n).trim(); return v || f; }
  function currentId(d) {
    var p = decodeURIComponent(location.pathname).replace(/index\.html$/, "");
    for (var i = 0; i < d.nodes.length; i++) if (decodeURIComponent(d.nodes[i].href) === p) return d.nodes[i].id;
    return null;
  }
  function Graph(canvas, nodes, edges, opts) {
    var ctx = canvas.getContext("2d"), dpr = window.devicePixelRatio || 1, W, H, raf, t0 = performance.now();
    var hover = null, drag = null, zoom = 1, alive = true, tickN = 0;
    function size() { var r = canvas.getBoundingClientRect(); if (!r.width || !r.height) { W = W || 300; H = H || 200; return; } W = r.width; H = r.height; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    size();
    var idx = {}; nodes.forEach(function (n, i) {
      idx[n.id] = n; n.i = i; var a = Math.random() * 6.28, r = n.center ? 0 : (opts.global ? 80 + Math.random() * 220 : 40 + Math.random() * 60);
      n.x = W / 2 + Math.cos(a) * r; n.y = H / 2 + Math.sin(a) * r; n.vx = n.vy = 0; n.delay = (n.order || 0) * 90;
      n.r = n.center ? 9 : 4 + Math.min(7, Math.sqrt(n.w || 1) * (opts.big ? 0.9 : 0.6));
    });
    var es = edges.filter(function (e) { return idx[e[0]] && idx[e[1]]; }).map(function (e) { return { a: idx[e[0]], b: idx[e[1]], w: e[2] || 1, trail: e[3] }; });
    var K = opts.global ? 130 : opts.big ? 90 : 60, REP = opts.global ? 5200 : 900;
    function step() {
      var cx = W / 2, cy = H / 2, i, j, n, m;
      for (i = 0; i < nodes.length; i++) { n = nodes[i];
        for (j = i + 1; j < nodes.length; j++) { m = nodes[j]; var dx = n.x - m.x, dy = n.y - m.y, d2 = dx * dx + dy * dy + 30, f = REP / d2, d = Math.sqrt(d2);
          n.vx += dx / d * f; n.vy += dy / d * f; m.vx -= dx / d * f; m.vy -= dy / d * f; }
        var gr = opts.global ? 0.004 : 0.012; n.vx += (cx - n.x) * gr; n.vy += (cy - n.y) * gr; }
      es.forEach(function (e) { var dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.sqrt(dx * dx + dy * dy) + .01, f = (d - K) * 0.02;
        e.a.vx += dx / d * f; e.a.vy += dy / d * f; e.b.vx -= dx / d * f; e.b.vy -= dy / d * f; });
      nodes.forEach(function (n) { if (n === drag) return; n.vx *= 0.8; n.vy *= 0.8; var sp = Math.hypot(n.vx, n.vy); if (sp > 5) { n.vx *= 5 / sp; n.vy *= 5 / sp; } n.x += n.vx; n.y += n.vy;
        n.x = Math.max(14, Math.min(W - 14, n.x)); n.y = Math.max(14, Math.min(H - 14, n.y)); });
    }
    function ease(t) { t = Math.max(0, Math.min(1, t)); return 1 - Math.pow(1 - t, 3); }
    function draw(now) {
      if (!alive) return; var el = now - t0; tickN++; if (tickN % 20 === 0) { var rr = canvas.getBoundingClientRect(); if (Math.abs(rr.width - W) > 1 || Math.abs(rr.height - H) > 1 || canvas.width !== Math.round(W * dpr)) size(); } if (tickN < 600 || drag || hover) step();
      var cp = cssv("--kg-part", "#7c6cff"), cc = cssv("--kg-concept", "#14b8a6"), ce = cssv("--kg-edge", "#8884"), ct = cssv("--kg-text", "#ccc"), ca = cssv("--kg-accent", "#f59e0b");
      ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, W * dpr * (1 - zoom) / 2, H * dpr * (1 - zoom) / 2); ctx.clearRect(-W, -H, W * 3, H * 3);
      es.forEach(function (e) {
        var s = e.a.delay > e.b.delay ? e.a : e.b, p = ease((el - Math.max(e.a.delay, e.b.delay) - 120) / 500); if (p <= 0) return;
        var hl = hover && (e.a === hover || e.b === hover);
        ctx.beginPath(); ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.a.x + (e.b.x - e.a.x) * p, e.a.y + (e.b.y - e.a.y) * p);
        ctx.strokeStyle = e.trail ? ca : hl ? cp : ce; ctx.lineWidth = e.trail ? 2.2 : hl ? 1.8 : Math.min(2.2, .6 + e.w * .08);
        if (e.trail) ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
        if (e.trail && p >= 1) { var q = ((el / 900) % 1); ctx.beginPath(); ctx.arc(e.a.x + (e.b.x - e.a.x) * q, e.a.y + (e.b.y - e.a.y) * q, 3, 0, 6.3); ctx.fillStyle = ca; ctx.fill(); }
      });
      nodes.forEach(function (n) {
        var p = ease((el - n.delay) / 450); if (p <= 0) return; var r = n.r * p * (hover === n ? 1.35 : 1);
        if (n.center) { var pulse = 1 + .35 * Math.sin(el / 380); ctx.beginPath(); ctx.arc(n.x, n.y, r + 6 * pulse, 0, 6.3); ctx.fillStyle = cp + "33"; ctx.fill(); }
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 6.3); ctx.fillStyle = n.trail ? ca : n.type === "concept" ? cc : cp; ctx.fill();
        var showLabel = (opts.big && !opts.global) || (opts.global && n.type === 'concept' && n.w > 5) || n.center || hover === n || n.trail || (n.order || 0) < 4;
        if (showLabel && p > .6) { ctx.font = (n.center ? "600 11px " : "11px ") + "system-ui,sans-serif"; ctx.fillStyle = ct; ctx.textAlign = "center";
          var lab = n.label.length > 24 && !opts.big ? n.label.slice(0, 22) + "…" : n.label; ctx.fillText(lab, n.x, n.y + r + 12); }
      });
      raf = requestAnimationFrame(draw);
    }
    function pos(ev) { var r = canvas.getBoundingClientRect(); return [(ev.clientX - r.left - W / 2) / zoom + W / 2, (ev.clientY - r.top - H / 2) / zoom + H / 2]; }
    function pick(p) { var best = null, bd = 1e9; nodes.forEach(function (n) { var d = Math.hypot(n.x - p[0], n.y - p[1]); if (d < n.r + 8 && d < bd) { bd = d; best = n; } }); return best; }
    var moved = false;
    canvas.addEventListener("pointermove", function (ev) { var p = pos(ev); if (drag) { drag.x = p[0]; drag.y = p[1]; moved = true; } hover = pick(p); canvas.style.cursor = hover ? "pointer" : "default"; });
    canvas.addEventListener("pointerdown", function (ev) { moved = false; var n = pick(pos(ev)); if (n && opts.big) { drag = n; canvas.setPointerCapture(ev.pointerId); } });
    canvas.addEventListener("pointerup", function (ev) { var n = pick(pos(ev)); var was = drag; drag = null; if (n && !moved && n.href) { if (window.location$ && false) {} location.href = n.href; } });
    canvas.addEventListener("pointerleave", function () { hover = null; });
    if (opts.big) canvas.addEventListener("wheel", function (ev) { ev.preventDefault(); zoom = Math.max(.5, Math.min(2.5, zoom * (ev.deltaY < 0 ? 1.1 : .9))); }, { passive: false });
    raf = requestAnimationFrame(draw);
    return { stop: function () { alive = false; cancelAnimationFrame(raf); } };
  }
  function subgraph(d, id, max) {
    var nb = (d.adj[id] || []).slice().sort(function (a, b) { return b[1] - a[1]; }).slice(0, max), ids = {}; ids[id] = 0;
    var list = [{ id: id, order: 0, center: true }]; nb.forEach(function (x, i) { ids[x[0]] = i + 1; list.push({ id: x[0], order: i + 1 }); });
    var edges = []; Object.keys(ids).forEach(function (a) { (d.adj[a] || []).forEach(function (x) { if (ids[x[0]] !== undefined && a < x[0]) edges.push([a, x[0], x[1]]); }); });
    var prev = null; try { prev = sessionStorage.getItem("kg-prev"); } catch (e) {}
    if (prev && prev !== id && d.byId[prev]) {
      if (ids[prev] === undefined) { list.push({ id: prev, order: 1, trail: true }); } else list.forEach(function (n) { if (n.id === prev) n.trail = true; });
      edges = edges.filter(function (e) { return !((e[0] === prev && e[1] === id) || (e[1] === prev && e[0] === id)); });
      edges.push([prev, id, 3, true]);
    }
    var nodes = list.map(function (n) { var s = d.byId[n.id]; return { id: n.id, label: s.label, type: s.type, href: s.href, w: s.w, order: n.order, center: n.center, trail: n.trail }; });
    return { nodes: nodes, edges: edges };
  }
  var live = [];
  function clear() { live.forEach(function (g) { g.stop(); }); live = []; var o = document.querySelector(".kg-modal"); if (o) o.remove(); }
  function openModal(d, id) {
    var m = document.createElement("div"); m.className = "kg-modal";
    m.innerHTML = '<div class="kg-box"><button class="kg-x" aria-label="Close">×</button><canvas></canvas></div>';
    document.body.appendChild(m); var c = m.querySelector("canvas"), sg = subgraph(d, id, 24);
    var g = Graph(c, sg.nodes, sg.edges, { big: true }); live.push(g);
    m.addEventListener("click", function (e) { if (e.target === m || e.target.className === "kg-x") { g.stop(); m.remove(); } });
  }
  function mount() {
    clear();
    load().then(function (d) {
      var gl = document.getElementById("kg-global");
      if (gl) { buildGlobal(d, gl); return; }
      var id = currentId(d), side = document.querySelector(".md-sidebar--secondary .md-sidebar__inner");
      if (!id || !side) { try { sessionStorage.removeItem("kg-prev"); } catch (e) {} return; }
      var old = document.querySelector(".kg-panel"); if (old) old.remove();
      var p = document.createElement("div"); p.className = "kg-panel";
      p.innerHTML = '<div class="kg-head"><span>Connections</span><span><a href="' + new URL("graph/", base()).pathname + '" title="Full graph">all</a> <button title="Expand">⤢</button></span></div><canvas></canvas><div class="kg-legend"><i class="p"></i>topic <i class="c"></i>concept</div>';
      side.appendChild(p);
      var sg = subgraph(d, id, 11), g = Graph(p.querySelector("canvas"), sg.nodes, sg.edges, {}); live.push(g);
      p.querySelector("button").onclick = function () { openModal(d, id); };
      try { sessionStorage.setItem("kg-prev", id); } catch (e) {}
    });
  }
  function buildGlobal(d, host) {
    host.innerHTML = '<canvas></canvas>'; var c = host.querySelector("canvas"), cur = currentId(d);
    var nodes = d.nodes.map(function (n, i) { return { id: n.id, label: n.label, type: n.type, href: n.href, w: n.w, order: 10 + Math.floor(i / 3) }; });
    var ge = d.edges.filter(function (e) { return e[2] >= 3.5; });
    live.push(Graph(c, nodes, ge, { big: true, global: true }));
  }
  if (window.document$) document$.subscribe(mount); else document.addEventListener("DOMContentLoaded", mount);
})();
