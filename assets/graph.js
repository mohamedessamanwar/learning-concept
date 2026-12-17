/* Learning Concept — Obsidian-style knowledge graph: a local graph per page and a full map. */
(function () {
  "use strict";

  var DATA = null, live = [];

  function base() { return (typeof __md_scope !== "undefined") ? __md_scope : new URL(".", location); }
  function cssv(n, f) { var v = getComputedStyle(document.body).getPropertyValue(n).trim(); return v || f; }

  function load() {
    if (DATA) return Promise.resolve(DATA);
    return fetch(new URL("assets/graph.json", base())).then(function (r) { return r.json(); }).then(function (d) {
      d.byId = {};
      d.nodes.forEach(function (n) { n.href = new URL(n.url, base()).pathname; d.byId[n.id] = n; });
      d.adj = {};
      d.edges.forEach(function (e) {
        (d.adj[e[0]] = d.adj[e[0]] || []).push([e[1], e[2]]);
        (d.adj[e[1]] = d.adj[e[1]] || []).push([e[0], e[2]]);
      });
      return (DATA = d);
    });
  }

  function currentId(d) {
    var p = decodeURIComponent(location.pathname).replace(/index\.html$/, "");
    for (var i = 0; i < d.nodes.length; i++) if (decodeURIComponent(d.nodes[i].href) === p) return d.nodes[i].id;
    return null;
  }

  function colour(n, C) {
    return n.type === "concept" ? C.concept : n.type === "usecase" ? C.usecase : C.part;
  }

  /* ------------------------------------------------------------------ */
  function Graph(canvas, nodes, edges, opts) {
    var ctx = canvas.getContext("2d"), dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = 0, H = 0, raf, t0 = performance.now(), hover = null, drag = null, dragged = false;
    var zoom = opts.global ? .9 : 1, panX = 0, panY = 0, panning = null, alive = true, ticks = 0;

    function size() {
      var r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    size();
    if (!W) { W = 320; H = 240; }

    var idx = {};
    nodes.forEach(function (n, i) {
      idx[n.id] = n; n.i = i;
      var a = (i / nodes.length) * 6.283 + (n.center ? 0 : .7);
      var r = n.center ? 0 : (opts.global ? 90 + (i % 7) * 42 : 46 + (i % 4) * 22);
      n.x = W / 2 + Math.cos(a) * r; n.y = H / 2 + Math.sin(a) * r * .8;
      n.vx = n.vy = 0;
      n.delay = (n.order || 0) * 85;
      n.r = n.center ? 10 : 4 + Math.min(7, Math.sqrt(n.w || 1) * (opts.big ? .95 : .62));
    });
    var es = edges.filter(function (e) { return idx[e[0]] && idx[e[1]]; })
                  .map(function (e) { return { a: idx[e[0]], b: idx[e[1]], w: e[2] || 1, trail: e[3] }; });

    var K = opts.global ? 128 : opts.big ? 92 : 62;
    var REP = opts.global ? 5200 : 950;

    function step() {
      var cx = W / 2, cy = H / 2, i, j, n, m;
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i];
        for (j = i + 1; j < nodes.length; j++) {
          m = nodes[j];
          var dx = n.x - m.x, dy = n.y - m.y, d2 = dx * dx + dy * dy + 40, d = Math.sqrt(d2), f = REP / d2;
          n.vx += dx / d * f; n.vy += dy / d * f; m.vx -= dx / d * f; m.vy -= dy / d * f;
        }
        var g = opts.global ? .0045 : .013;
        n.vx += (cx - n.x) * g; n.vy += (cy - n.y) * g;
      }
      es.forEach(function (e) {
        var dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.sqrt(dx * dx + dy * dy) + .01, f = (d - K) * .02;
        e.a.vx += dx / d * f; e.a.vy += dy / d * f; e.b.vx -= dx / d * f; e.b.vy -= dy / d * f;
      });
      nodes.forEach(function (n) {
        if (n === drag) return;
        n.vx *= .8; n.vy *= .8;
        var sp = Math.hypot(n.vx, n.vy);
        if (sp > 5) { n.vx *= 5 / sp; n.vy *= 5 / sp; }
        n.x += n.vx; n.y += n.vy;
        if (!opts.global) { n.x = Math.max(16, Math.min(W - 16, n.x)); n.y = Math.max(16, Math.min(H - 16, n.y)); }
      });
    }

    function ease(t) { t = Math.max(0, Math.min(1, t)); return 1 - Math.pow(1 - t, 3); }

    function draw(now) {
      if (!alive) return;
      var el = now - t0;
      if (++ticks % 20 === 0) { var rr = canvas.getBoundingClientRect(); if (Math.abs(rr.width - W) > 1 || Math.abs(rr.height - H) > 1) size(); }
      if (ticks < 700 || drag || hover) step();

      var C = { part: cssv("--kg-part", "#4f46e5"), concept: cssv("--kg-concept", "#0d9488"), usecase: cssv("--kg-usecase", "#d97706") };
      var ce = cssv("--kg-edge", "rgba(120,120,150,.3)"), ct = cssv("--kg-text", "#555"),
          ca = cssv("--kg-accent", "#ea580c"), halo = cssv("--kg-halo", "rgba(79,70,229,.16)");

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(W / 2 + panX, H / 2 + panY); ctx.scale(zoom, zoom); ctx.translate(-W / 2, -H / 2);

      var near = {};
      if (hover) { near[hover.id] = 1; es.forEach(function (e) { if (e.a === hover) near[e.b.id] = 1; if (e.b === hover) near[e.a.id] = 1; }); }

      es.forEach(function (e) {
        var p = ease((el - Math.max(e.a.delay, e.b.delay) - 110) / 480);
        if (p <= 0) return;
        var hl = hover && (e.a === hover || e.b === hover);
        var dim = hover && !hl ? .25 : 1;
        ctx.globalAlpha = dim;
        ctx.beginPath();
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.a.x + (e.b.x - e.a.x) * p, e.a.y + (e.b.y - e.a.y) * p);
        ctx.strokeStyle = e.trail ? ca : hl ? C.part : ce;
        ctx.lineWidth = e.trail ? 2.2 : hl ? 1.7 : Math.min(2, .55 + e.w * .07);
        if (e.trail) ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        if (e.trail && p >= 1) {
          var q = (el / 950) % 1;
          ctx.beginPath(); ctx.arc(e.a.x + (e.b.x - e.a.x) * q, e.a.y + (e.b.y - e.a.y) * q, 3.2, 0, 6.3);
          ctx.fillStyle = ca; ctx.fill();
        }
        ctx.globalAlpha = 1;
      });

      nodes.forEach(function (n) {
        var p = ease((el - n.delay) / 430);
        if (p <= 0) return;
        var dim = hover && !near[n.id] ? .28 : 1;
        var r = n.r * p * (hover === n ? 1.4 : 1);
        ctx.globalAlpha = dim;
        if (n.center) {
          var pulse = 1 + .3 * Math.sin(el / 420);
          ctx.beginPath(); ctx.arc(n.x, n.y, r + 7 * pulse, 0, 6.3); ctx.fillStyle = halo; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 6.3);
        ctx.fillStyle = n.trail ? ca : colour(n, C);
        ctx.fill();
        if (hover === n || n.center) { ctx.lineWidth = 1.5; ctx.strokeStyle = cssv("--lc-surface", "#fff"); ctx.stroke(); }

        var show = n.center || hover === n || n.trail ||
          (opts.global ? (n.type === "usecase" || zoom > 1.15 || (n.type === "concept" && (n.w || 0) > 7))
                       : (opts.big ? (n.order || 0) < 9 : near[n.id] && (n.order || 0) < 4));
        if (show && p > .55) {
          ctx.font = (n.center || hover === n ? "600 " : "") + (opts.global ? 11 : 10.5) + "px Inter, system-ui, sans-serif";
          ctx.textAlign = "center";
          var lab = n.label.length > 26 ? n.label.slice(0, 24) + "…" : n.label;
          var tw = ctx.measureText(lab).width;
          ctx.fillStyle = cssv("--lc-surface", "#fff");
          ctx.globalAlpha = dim * .75;
          ctx.fillRect(n.x - tw / 2 - 3, n.y + r + 3, tw + 6, 13);
          ctx.globalAlpha = dim;
          ctx.fillStyle = hover === n ? colour(n, C) : ct;
          ctx.fillText(lab, n.x, n.y + r + 13);
        }
        ctx.globalAlpha = 1;
      });
      raf = requestAnimationFrame(draw);
    }

    function pos(ev) {
      var r = canvas.getBoundingClientRect();
      var x = ev.clientX - r.left, y = ev.clientY - r.top;
      return [(x - W / 2 - panX) / zoom + W / 2, (y - H / 2 - panY) / zoom + H / 2];
    }
    function pick(p) {
      var best = null, bd = 1e9;
      nodes.forEach(function (n) { var d = Math.hypot(n.x - p[0], n.y - p[1]); if (d < n.r + 10 && d < bd) { bd = d; best = n; } });
      return best;
    }

    canvas.addEventListener("pointermove", function (ev) {
      var p = pos(ev);
      if (drag) { drag.x = p[0]; drag.y = p[1]; dragged = true; }
      else if (panning) { panX = panning.px + (ev.clientX - panning.x); panY = panning.py + (ev.clientY - panning.y); dragged = true; }
      else hover = pick(p);
      canvas.style.cursor = drag || panning ? "grabbing" : hover ? "pointer" : (opts.global ? "grab" : "default");
    });
    canvas.addEventListener("pointerdown", function (ev) {
      dragged = false;
      var n = pick(pos(ev));
      if (n && opts.big) { drag = n; canvas.setPointerCapture(ev.pointerId); }
      else if (opts.global) { panning = { x: ev.clientX, y: ev.clientY, px: panX, py: panY }; canvas.setPointerCapture(ev.pointerId); }
    });
    canvas.addEventListener("pointerup", function (ev) {
      var n = pick(pos(ev));
      drag = null; panning = null;
      if (n && !dragged && n.href) location.href = n.href;
    });
    canvas.addEventListener("pointerleave", function () { hover = null; drag = null; panning = null; });
    if (opts.big) canvas.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      zoom = Math.max(.45, Math.min(2.6, zoom * (ev.deltaY < 0 ? 1.12 : .89)));
    }, { passive: false });

    raf = requestAnimationFrame(draw);
    return { stop: function () { alive = false; cancelAnimationFrame(raf); } };
  }

  /* ------------------------------------------------------------------ */
  function subgraph(d, id, max) {
    var nb = (d.adj[id] || []).slice().sort(function (a, b) { return b[1] - a[1]; }).slice(0, max);
    var ids = {}; ids[id] = 0;
    var list = [{ id: id, order: 0, center: true }];
    nb.forEach(function (x, i) { if (ids[x[0]] === undefined) { ids[x[0]] = i + 1; list.push({ id: x[0], order: i + 1 }); } });
    var edges = [];
    Object.keys(ids).forEach(function (a) {
      (d.adj[a] || []).forEach(function (x) { if (ids[x[0]] !== undefined && a < x[0]) edges.push([a, x[0], x[1]]); });
    });
    var prev = null;
    try { prev = sessionStorage.getItem("kg-prev"); } catch (e) { /* ignore */ }
    if (prev && prev !== id && d.byId[prev]) {
      if (ids[prev] === undefined) list.push({ id: prev, order: 1, trail: true });
      else list.forEach(function (n) { if (n.id === prev) n.trail = true; });
      edges = edges.filter(function (e) { return !((e[0] === prev && e[1] === id) || (e[1] === prev && e[0] === id)); });
      edges.push([prev, id, 3, true]);
    }
    var nodes = list.map(function (n) {
      var s = d.byId[n.id];
      return { id: n.id, label: s.label, type: s.type, href: s.href, w: s.w, order: n.order, center: n.center, trail: n.trail };
    });
    return { nodes: nodes, edges: edges };
  }

  function stopAll() {
    live.forEach(function (g) { g.stop(); });
    live = [];
    var m = document.querySelector(".kg-modal");
    if (m) m.remove();
  }

  function openModal(d, id) {
    var m = document.createElement("div");
    m.className = "kg-modal";
    m.innerHTML = '<div class="kg-box"><button class="kg-x" aria-label="Close">&times;</button><canvas></canvas></div>';
    document.body.appendChild(m);
    var g = Graph(m.querySelector("canvas"), subgraph(d, id, 26).nodes, subgraph(d, id, 26).edges, { big: true });
    live.push(g);
    m.addEventListener("click", function (e) {
      if (e.target === m || e.target.className === "kg-x") { g.stop(); m.remove(); }
    });
  }

  function mount() {
    stopAll();
    load().then(function (d) {
      var gl = document.getElementById("kg-global");
      if (gl) {
        gl.innerHTML = '<canvas></canvas><div class="kg-hint">drag to pan · scroll to zoom · click a node to open it</div>';
        var cur = currentId(d);
        var nodes = d.nodes.map(function (n, i) {
          return { id: n.id, label: n.label, type: n.type, href: n.href, w: n.w, order: 8 + Math.floor(i / 4), center: n.id === cur };
        });
        live.push(Graph(gl.querySelector("canvas"), nodes, d.edges.filter(function (e) { return e[2] >= 3.5; }), { big: true, global: true }));
        return;
      }
      var id = currentId(d), side = document.querySelector(".md-sidebar--secondary .md-sidebar__inner");
      if (!id || !side) { try { sessionStorage.removeItem("kg-prev"); } catch (e) { /* ignore */ } return; }
      var old = document.querySelector(".kg-panel");
      if (old) old.remove();
      var p = document.createElement("div");
      p.className = "kg-panel";
      p.innerHTML =
        '<div class="kg-head"><span>Connections</span><span><a href="' + new URL("graph/", base()).pathname + '">full map</a> ' +
        '<button title="Expand" aria-label="Expand">&#10530;</button></span></div>' +
        '<canvas></canvas>' +
        '<div class="kg-legend"><span><i class="p"></i>topic</span><span><i class="c"></i>concept</span><span><i class="u"></i>use case</span></div>';
      side.appendChild(p);
      var sg = subgraph(d, id, 8);
      live.push(Graph(p.querySelector("canvas"), sg.nodes, sg.edges, {}));
      p.querySelector("button").onclick = function () { openModal(d, id); };
      try { sessionStorage.setItem("kg-prev", id); } catch (e) { /* ignore */ }
    });
  }

  if (window.document$ && window.document$.subscribe) window.document$.subscribe(mount);
  else document.addEventListener("DOMContentLoaded", mount);
})();
