/* Learning Concept — hand-drawn architecture sketches (Excalidraw style) from ```arch JSON blocks. */
(function () {
  "use strict";

  var GAP_X = 124, GAP_Y = 58, PAD = 54, LINE = 19;

  var PALETTE = {
    light: {
      service: "#a5d8ff", client: "#d0bfff", db: "#b2f2bb", cache: "#ffc9c9", kafka: "#ffd8a8",
      queue: "#ffec99", s3: "#fcc2d7", worker: "#99e9f2", external: "#e3e5ec", gateway: "#eebefa",
      lb: "#c5f6fa", doc: "#fff3bf", ledger: "#d8f5a2", psp: "#ffd8a8", shield: "#ffe3e3"
    },
    dark: {
      service: "#3b5a86", client: "#4b4484", db: "#2f6650", cache: "#73404f", kafka: "#75562f",
      queue: "#5f5129", s3: "#6a3d5e", worker: "#265f69", external: "#363b4d", gateway: "#583c74",
      lb: "#255a66", doc: "#5f5129", ledger: "#4c5f2d", psp: "#75562f", shield: "#6a4149"
    }
  };

  var NS = "http://www.w3.org/2000/svg";
  function el(n, a, p) { var e = document.createElementNS(NS, n); for (var k in a) e.setAttribute(k, a[k]); if (p) p.appendChild(e); return e; }
  function cssv(n, f) { var v = getComputedStyle(document.body).getPropertyValue(n).trim(); return v || f; }
  function hash(s) { var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h) + 1; }
  function dark() { return document.body.getAttribute("data-md-color-scheme") === "slate"; }
  function wrap(s, n) {
    return String(s).split("\n").reduce(function (acc, line) {
      if (line.length <= n) { acc.push(line); return acc; }
      var cur = "";
      line.split(" ").forEach(function (w) {
        if ((cur + " " + w).trim().length > n && cur) { acc.push(cur); cur = w; } else cur = (cur + " " + w).trim();
      });
      if (cur) acc.push(cur);
      return acc;
    }, []);
  }

  function text(parent, lines, x, y, size, fill, anchor, weight) {
    var t = el("text", {
      x: x, y: y - (lines.length - 1) * size * 0.56, "text-anchor": anchor || "middle",
      "font-size": size, fill: fill, "font-family": "Caveat, 'Segoe Print', 'Comic Sans MS', cursive",
      "font-weight": weight || 600
    }, parent);
    lines.forEach(function (l, i) { var s = el("tspan", { x: x, dy: i ? size * 1.06 : 0 }, t); s.textContent = l; });
    return t;
  }

  function layout(spec) {
    var N = {}, cols = {}, rows = {};
    spec.nodes.forEach(function (n) {
      var lines = wrap(n.label, 16);
      var w = Math.max(132, Math.min(220, 9.6 * Math.max.apply(null, lines.map(function (l) { return l.length; })) + 36));
      var h = 62 + (lines.length - 1) * LINE;
      N[n.id] = { n: n, lines: lines, w: w, h: h, col: n.col, row: n.row };
      cols[n.col] = Math.max(cols[n.col] || 0, w);
      rows[n.row] = Math.max(rows[n.row] || 0, h);
    });
    var cx = {}, x = PAD;
    Object.keys(cols).map(Number).sort(function (a, b) { return a - b; }).forEach(function (c) {
      cx[c] = x + cols[c] / 2; x += cols[c] + GAP_X;
    });
    var cy = {}, y = PAD, rk = Object.keys(rows).map(Number).sort(function (a, b) { return a - b; });
    rk.forEach(function (r, i) {
      if (i) y += (r - rk[i - 1]) * (Math.max(rows[r], 62) + GAP_Y) / Math.max(1, r - rk[i - 1]) * (r - rk[i - 1]);
      cy[r] = y + rows[r] / 2;
    });
    // simple uniform row placement keyed on the fractional row value
    var minR = rk[0], unit = 62 + GAP_Y;
    rk.forEach(function (r) { cy[r] = PAD + (r - minR) * unit + rows[r] / 2; });
    Object.keys(N).forEach(function (k) { N[k].x = cx[N[k].col]; N[k].y = cy[N[k].row]; });
    var W = x - GAP_X + PAD;
    var H = PAD * 2 + (rk[rk.length - 1] - minR) * unit + rows[rk[rk.length - 1]];
    return { N: N, W: W, H: H };
  }

  function shape(rc, g, node, ink, fill, bg, seed, soft_) {
    var x = node.x - node.w / 2, y = node.y - node.h / 2, w = node.w, h = node.h, cx = node.x, cy = node.y;
    var t = node.n.type || "service", ty = cy;
    var o = { stroke: ink, strokeWidth: 1.6, roughness: 1.25, seed: seed, fill: fill, fillStyle: "hachure", hachureGap: 5.5, fillWeight: 1.1 };
    var plain = { stroke: ink, strokeWidth: 1.4, roughness: .9, seed: seed + 3 };
    function add(n) { g.appendChild(n); }

    if (t === "db" || t === "ledger") {
      add(rc.path("M" + x + " " + (y + 11) + " v" + (h - 22) + " a" + (w / 2) + " 11 0 0 0 " + w + " 0 v" + (-(h - 22)), o));
      add(rc.ellipse(cx, y + 11, w, 22, o));
      add(rc.path("M" + x + " " + (y + 24) + " a" + (w / 2) + " 11 0 0 0 " + w + " 0", plain));
      ty = cy + 11;
    } else if (t === "kafka") {
      add(rc.rectangle(x, y, w, h, o));
      [0, 1, 2].forEach(function (i) { add(rc.line(x + 13, y + 13 + i * 9, x + w - 13, y + 13 + i * 9, plain)); });
      ty = cy + 15;
    } else if (t === "queue") {
      add(rc.rectangle(x, y, w, h, o));
      for (var i = 0; i < 4; i++) add(rc.rectangle(x + 14 + i * ((w - 28) / 4), y + 9, (w - 34) / 4, 13, plain));
      ty = cy + 13;
    } else if (t === "s3") {
      add(rc.polygon([[x + 9, y + 15], [x + w - 9, y + 15], [x + w - 26, y + h], [x + 26, y + h]], o));
      add(rc.ellipse(cx, y + 15, w - 18, 19, o));
      ty = cy + 12;
    } else if (t === "cache") {
      add(rc.rectangle(x, y, w, h, o));
      add(rc.polygon([[x + 15, y + 8], [x + 25, y + 8], [x + 20, y + 18], [x + 28, y + 18], [x + 14, y + 34], [x + 18, y + 22], [x + 11, y + 22]],
        { stroke: ink, strokeWidth: 1.2, roughness: .7, seed: seed + 5, fill: "#ffd43b", fillStyle: "solid" }));
      ty = cy + 6;
    } else if (t === "client") {
      add(rc.rectangle(x, y, w, h - 11, o));
      add(rc.line(cx, y + h - 11, cx, y + h, plain));
      add(rc.line(cx - 17, y + h, cx + 17, y + h, plain));
      ty = cy - 5;
    } else if (t === "gateway" || t === "shield") {
      add(rc.polygon([[x + 17, y], [x + w - 17, y], [x + w, cy], [x + w - 17, y + h], [x + 17, y + h], [x, cy]], o));
    } else if (t === "lb" || t === "external" || t === "psp") {
      add(rc.ellipse(cx, cy, w, h, o));
    } else if (t === "doc") {
      add(rc.polygon([[x, y], [x + w - 17, y], [x + w, y + 17], [x + w, y + h], [x, y + h]], o));
      add(rc.line(x + w - 17, y, x + w - 17, y + 17, plain));
      add(rc.line(x + w - 17, y + 17, x + w, y + 17, plain));
    } else if (t === "worker") {
      add(rc.rectangle(x, y, w, h, o));
      add(rc.linearPath([[x + 7, y - 6], [x + w + 7, y - 6], [x + w + 7, y + h - 6]],
        { stroke: soft_, strokeWidth: 1.2, roughness: 1.1, seed: seed + 2 }));
    } else {
      add(rc.rectangle(x, y, w, h, o));
    }
    return ty;
  }

  /* Orthogonal routing. Forward edges use an elbow in the gap between columns;
     backward edges drop into a lane under the diagram so they never cross the boxes. */
  function route(a, b, laneY) {
    var dx = b.x - a.x, dy = b.y - a.y, pts, label;
    if (Math.abs(dx) < 6) {
      var s = dy > 0 ? 1 : -1;
      pts = [[a.x, a.y + s * a.h / 2], [b.x, b.y - s * b.h / 2 - s * 4]];
      label = [a.x, (pts[0][1] + pts[1][1]) / 2];
    } else if (dx > 0 && Math.abs(dy) < 6) {
      pts = [[a.x + a.w / 2, a.y], [b.x - b.w / 2 - 4, b.y]];
      label = [(pts[0][0] + pts[1][0]) / 2, a.y - 13];
    } else if (dx > 0) {
      var x1 = a.x + a.w / 2, x2 = b.x - b.w / 2 - 4, mx = (x1 + x2) / 2;
      pts = [[x1, a.y], [mx, a.y], [mx, b.y], [x2, b.y]];
      label = [mx, (a.y + b.y) / 2];
    } else {
      var sy = a.y + a.h / 2, ey = b.y + b.h / 2;
      pts = [[a.x, sy], [a.x, laneY], [b.x, laneY], [b.x, ey + 4]];
      label = [(a.x + b.x) / 2, laneY - 12];
    }
    return { pts: pts, label: label };
  }

  function render(fig) {
    var spec;
    try { spec = JSON.parse(fig.dataset.spec); } catch (e) { fig.textContent = "arch: bad JSON"; return; }
    var host = fig.querySelector(".lc-scroll");
    host.innerHTML = "";
    var D = dark(), P = PALETTE[D ? "dark" : "light"];
    var ink = cssv("--arch-ink", "#22222c"), soft = cssv("--arch-soft", "#525a6b"),
        bg = cssv("--arch-bg", "#fff"), labelBg = cssv("--arch-label", "#fff");
    var L = layout(spec);
    var hasBack = (spec.edges || []).some(function (e) {
      var a = L.N[e[0]], b = L.N[e[1]];
      return a && b && b.x < a.x - 6;
    });
    if (hasBack) L.H += 52;
    var svg = el("svg", { viewBox: "0 0 " + L.W + " " + L.H, width: L.W, role: "img" });
    svg.style.maxWidth = "100%";
    if (spec.title) svg.setAttribute("aria-label", spec.title);
    host.appendChild(svg);
    var rc = rough.svg(svg);

    /* groups */
    var gg = el("g", {}, svg);
    (spec.groups || []).forEach(function (grp, gi) {
      var ns = grp.nodes.map(function (i) { return L.N[i]; }).filter(Boolean);
      if (!ns.length) return;
      var x0 = Math.min.apply(null, ns.map(function (n) { return n.x - n.w / 2; })) - 22,
          x1 = Math.max.apply(null, ns.map(function (n) { return n.x + n.w / 2; })) + 22,
          y0 = Math.min.apply(null, ns.map(function (n) { return n.y - n.h / 2; })) - 30,
          y1 = Math.max.apply(null, ns.map(function (n) { return n.y + n.h / 2; })) + 18;
      var g = el("g", { "class": "arch-group", style: "animation-delay:" + (gi * 90) + "ms" }, gg);
      g.appendChild(rc.rectangle(x0, y0, x1 - x0, y1 - y0,
        { stroke: soft, strokeWidth: 1.2, roughness: 1.4, strokeLineDash: [9, 7], seed: hash(grp.label) }));
      text(g, [grp.label], x0 + 12, y0 + 17, 15, soft, "start", 600);
    });

    /* edges */
    var eg = el("g", {}, svg), lg = el("g", {}, svg);
    var order = (spec.edges || []).slice().sort(function (p, q) {
      var a = L.N[p[0]], b = L.N[q[0]];
      return ((a && a.col) || 0) - ((b && b.col) || 0);
    });
    var laneY = L.H - PAD * 0.55;
    order.forEach(function (e, i) {
      var a = L.N[e[0]], b = L.N[e[1]];
      if (!a || !b) return;
      var opt = e[3] || {}, r = route(a, b, laneY), pts = r.pts, delay = 220 + i * 110;
      var g = el("g", { "class": "arch-edge " + (opt.dashed ? "dashed" : "solid"), style: "animation-delay:" + delay + "ms" }, eg);
      var lo = { stroke: opt.accent ? cssv("--kg-accent", "#ea580c") : soft, strokeWidth: 1.8, roughness: 1, seed: i + 3 };
      if (opt.dashed) lo.strokeLineDash = [8, 6];
      g.appendChild(rc.linearPath(pts, lo));
      var p1 = pts[pts.length - 2], p2 = pts[pts.length - 1];
      var ang = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]), AL = 12;
      [-0.46, 0.46].forEach(function (d) {
        g.appendChild(rc.line(p2[0], p2[1], p2[0] - AL * Math.cos(ang + d), p2[1] - AL * Math.sin(ang + d),
          { stroke: lo.stroke, strokeWidth: 1.8, roughness: .5, seed: i + 9 }));
      });
      Array.prototype.forEach.call(g.querySelectorAll("path"), function (p) { if (!opt.dashed) p.setAttribute("pathLength", "1"); });

      if (e[2]) {
        var lines = wrap(e[2], 16);
        var mid = r.label;
        var w = Math.max.apply(null, lines.map(function (l) { return l.length; })) * 6.6 + 14;
        var lgr = el("g", { "class": "arch-label", style: "animation-delay:" + (delay + 260) + "ms" }, lg);
        el("rect", { x: mid[0] - w / 2, y: mid[1] - 11 - (lines.length - 1) * 8, width: w,
          height: 21 + (lines.length - 1) * 16, rx: 5, fill: labelBg, opacity: .94 }, lgr);
        text(lgr, lines, mid[0], mid[1] + 5, 15, ink, "middle", 600);
      }
    });

    /* nodes */
    var ng = el("g", {}, svg);
    spec.nodes.forEach(function (n, i) {
      var node = L.N[n.id];
      var g = el("g", { "class": "arch-node", style: "animation-delay:" + (node.col * 110 + i * 18) + "ms" }, ng);
      var ty = shape(rc, g, node, ink, P[n.type] || P.service, bg, hash(n.id), soft);
      text(g, node.lines, node.x, ty + 5, 17, D ? "#edeffb" : "#1e1e1e", "middle", 650);
      if (n.note) text(g, wrap(n.note, 22), node.x, node.y + node.h / 2 + 15, 14, soft, "middle", 500);
    });

    var cap = fig.querySelector("figcaption");
    if (cap) cap.textContent = spec.title || "";
    fig.classList.remove("in");
    void fig.offsetWidth;
    fig.classList.add("in");
  }

  function mount() {
    document.querySelectorAll("pre.arch").forEach(function (pre) {
      var fig = document.createElement("figure");
      fig.className = "lc-fig lc-arch";
      fig.dataset.spec = pre.textContent;
      fig.innerHTML = '<div class="lc-scroll"></div><figcaption></figcaption>';
      pre.replaceWith(fig);
      try { render(fig); } catch (err) { fig.textContent = "arch diagram error: " + err.message; return; }
      if (window.lcFigureTools) window.lcFigureTools(fig, function () { render(fig); });
      fig.classList.remove("in");
      if ("IntersectionObserver" in window) {
        var io = new IntersectionObserver(function (es) {
          es.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add("in"); io.disconnect(); } });
        }, { threshold: .18 });
        io.observe(fig);
      } else fig.classList.add("in");
    });
  }

  new MutationObserver(function () {
    setTimeout(function () { document.querySelectorAll("figure.lc-arch").forEach(function (f) { try { render(f); } catch (e) { /* ignore */ } }); }, 40);
  }).observe(document.body, { attributes: true, attributeFilter: ["data-md-color-scheme"] });

  if (window.document$ && window.document$.subscribe) window.document$.subscribe(mount);
  else document.addEventListener("DOMContentLoaded", mount);
})();
