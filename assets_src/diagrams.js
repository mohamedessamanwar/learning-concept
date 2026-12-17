/* Learning Concept — Mermaid in hand-drawn (Excalidraw) style, rendered lazily and animated. */
(function () {
  "use strict";

  var HAND = "Caveat, 'Segoe Print', 'Comic Sans MS', cursive";
  var seq = 0, mounted = [], ready = false, currentScheme = null;

  var THEMES = {
    light: {
      background: "#ffffff", primaryColor: "#a5d8ff", primaryBorderColor: "#2a2a35", primaryTextColor: "#1e1e1e",
      secondaryColor: "#b2f2bb", secondaryBorderColor: "#2a2a35", secondaryTextColor: "#1e1e1e",
      tertiaryColor: "#ffd8a8", tertiaryBorderColor: "#2a2a35", tertiaryTextColor: "#1e1e1e",
      lineColor: "#4a5160", textColor: "#22222c", mainBkg: "#a5d8ff", nodeBorder: "#2a2a35",
      clusterBkg: "rgba(79,70,229,.05)", clusterBorder: "#aab1c4", titleColor: "#22222c",
      edgeLabelBackground: "#ffffff", labelBackground: "#ffffff",
      noteBkgColor: "#fff3bf", noteBorderColor: "#2a2a35", noteTextColor: "#1e1e1e",
      actorBkg: "#d0bfff", actorBorder: "#2a2a35", actorTextColor: "#1e1e1e", actorLineColor: "#8d93a6",
      signalColor: "#4a5160", signalTextColor: "#22222c", sequenceNumberColor: "#ffffff",
      labelBoxBkgColor: "#ffd8a8", labelBoxBorderColor: "#2a2a35", labelTextColor: "#1e1e1e",
      loopTextColor: "#22222c", activationBkgColor: "#ffc9c9", activationBorderColor: "#2a2a35",
      altBackground: "#f5f6f9", attributeBackgroundColorOdd: "#ffffff", attributeBackgroundColorEven: "#f5f6f9",
      pie1: "#a5d8ff", pie2: "#b2f2bb", pie3: "#ffd8a8", pie4: "#ffc9c9", pie5: "#d0bfff", pie6: "#99e9f2"
    },
    dark: {
      background: "#151823", primaryColor: "#2f4668", primaryBorderColor: "#cbd2e8", primaryTextColor: "#edeffb",
      secondaryColor: "#27503f", secondaryBorderColor: "#cbd2e8", secondaryTextColor: "#edeffb",
      tertiaryColor: "#5a4327", tertiaryBorderColor: "#cbd2e8", tertiaryTextColor: "#edeffb",
      lineColor: "#9aa3bb", textColor: "#e7eaf7", mainBkg: "#2f4668", nodeBorder: "#cbd2e8",
      clusterBkg: "rgba(139,133,255,.10)", clusterBorder: "#5b647f", titleColor: "#e7eaf7",
      edgeLabelBackground: "#151823", labelBackground: "#151823",
      noteBkgColor: "#4a4021", noteBorderColor: "#cbd2e8", noteTextColor: "#edeffb",
      actorBkg: "#3b3566", actorBorder: "#cbd2e8", actorTextColor: "#edeffb", actorLineColor: "#767d93",
      signalColor: "#9aa3bb", signalTextColor: "#d9dded", sequenceNumberColor: "#151823",
      labelBoxBkgColor: "#5a4327", labelBoxBorderColor: "#cbd2e8", labelTextColor: "#edeffb",
      loopTextColor: "#d9dded", activationBkgColor: "#5c3340", activationBorderColor: "#cbd2e8",
      altBackground: "#1b1f2d", attributeBackgroundColorOdd: "#151823", attributeBackgroundColorEven: "#1b1f2d",
      pie1: "#2f4668", pie2: "#27503f", pie3: "#5a4327", pie4: "#5c3340", pie5: "#3b3566", pie6: "#1f4a52"
    }
  };

  function scheme() {
    return document.body.getAttribute("data-md-color-scheme") === "slate" ? "dark" : "light";
  }

  function configure() {
    if (!window.mermaid) return false;
    var s = scheme();
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      look: "handDrawn",
      handDrawnSeed: 11,
      theme: "base",
      themeVariables: THEMES[s],
      fontFamily: HAND,
      fontSize: 16,
      flowchart: { htmlLabels: true, curve: "basis", padding: 10, nodeSpacing: 46, rankSpacing: 56, useMaxWidth: true },
      sequence: { useMaxWidth: true, actorMargin: 44, boxMargin: 8, noteMargin: 8, mirrorActors: false, wrap: false },
      gantt: { useMaxWidth: true, fontSize: 13 },
      er: { useMaxWidth: true },
      state: { useMaxWidth: true },
      journey: { useMaxWidth: true },
      quadrantChart: { useMaxWidth: true },
      pie: { useMaxWidth: true }
    });
    currentScheme = s;
    return true;
  }

  /* ---------- shared figure chrome (also used by arch.js) ---------- */
  function tools(fig, onReplay) {
    var bar = document.createElement("div");
    bar.className = "lc-tools";
    bar.innerHTML =
      '<button type="button" data-a="replay" title="Replay animation" aria-label="Replay animation">&#8635;</button>' +
      '<button type="button" data-a="zoom" title="Enlarge" aria-label="Enlarge">&#10530;</button>';
    bar.addEventListener("click", function (ev) {
      var b = ev.target.closest("button");
      if (!b) return;
      ev.preventDefault();
      if (b.dataset.a === "replay") onReplay();
      else zoom(fig);
    });
    fig.appendChild(bar);
  }

  function zoom(fig) {
    var box = document.createElement("div");
    box.className = "lc-zoom";
    var clone = fig.cloneNode(true);
    var t = clone.querySelector(".lc-tools");
    if (t) t.remove();
    clone.classList.add("in");
    box.appendChild(clone);
    box.addEventListener("click", function (e) { if (!e.target.closest("figure") || e.target.closest(".lc-scroll") === null) box.remove(); });
    document.addEventListener("keydown", function esc(e) { if (e.key === "Escape") { box.remove(); document.removeEventListener("keydown", esc); } });
    document.body.appendChild(box);
  }
  window.lcFigureTools = tools;
  window.lcFigureZoom = zoom;

  /* ---------- animation ---------- */
  function animate(fig, svg) {
    var nodes = svg.querySelectorAll(
      ".node, .cluster, .actor, g.note, .statediagram-state, .classGroup, .entityBox, .nodeLabel > *, .er--entity"
    );
    var i = 0;
    Array.prototype.forEach.call(nodes, function (n) {
      if (n.closest(".edgeLabel")) return;
      n.classList.add("mnode");
      n.style.animationDelay = Math.min(900, i++ * 55) + "ms";
    });
    var edges = svg.querySelectorAll(".edgePaths path, path.flowchart-link, .transition, .relationshipLine, .messageLine0, .messageLine1");
    var base = Math.min(500, i * 55);
    Array.prototype.forEach.call(edges, function (e, k) {
      e.style.animationDelay = (base + k * 45) + "ms";
      try { e.setAttribute("pathLength", "1"); e.classList.add("lc-draw"); } catch (err) { /* ignore */ }
    });
    var labels = svg.querySelectorAll(".edgeLabel, .messageText, .loopText, .edgeTerminals");
    Array.prototype.forEach.call(labels, function (e, k) { e.style.animationDelay = (base + 250 + k * 40) + "ms"; });
    fig.classList.remove("lc-anim");
    void fig.offsetWidth;
    fig.classList.add("lc-anim");
  }

  /* ---------- rendering ---------- */
  function draw(fig) {
    if (!window.mermaid) return;
    if (currentScheme !== scheme()) configure();
    var host = fig.querySelector(".lc-scroll");
    var id = "lcmmd-" + (++seq);
    window.mermaid.render(id, fig.dataset.src).then(function (res) {
      host.innerHTML = res.svg;
      var svg = host.querySelector("svg");
      if (!svg) return;
      svg.classList.add("mmd-svg");
      /* mermaid sets max-width to the diagram's natural width; give small diagrams more presence
         without blowing up the text, and let big ones scale down to the column. */
      var nat = parseFloat((svg.style.maxWidth || "").replace("px", "")) ||
                (svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width) || 0;
      svg.removeAttribute("height");
      svg.style.height = "auto";
      if (nat) svg.style.maxWidth = (nat < 520 ? Math.min(nat * 1.55, 680) : nat) + "px";
      if (res.bindFunctions) { try { res.bindFunctions(host); } catch (e) { /* ignore */ } }
      fig.dataset.done = "1";
      animate(fig, svg);
    }).catch(function (err) {
      host.innerHTML = '<pre class="lc-skeleton">diagram failed to render</pre>';
      if (window.console) console.warn("mermaid:", err && err.message);
    });
  }

  function build(pre) {
    var src = pre.textContent;
    var fig = document.createElement("figure");
    fig.className = "lc-fig lc-mermaid";
    fig.dataset.src = src;
    fig.innerHTML = '<div class="lc-scroll"><div class="lc-skeleton">drawing…</div></div>';
    pre.replaceWith(fig);
    tools(fig, function () { if (fig.dataset.done) draw(fig); });
    return fig;
  }

  function mount() {
    mounted.forEach(function (o) { o.disconnect(); });
    mounted = [];
    if (!ready) { ready = configure(); }
    var figs = [];
    document.querySelectorAll("pre.mmd").forEach(function (pre) { figs.push(build(pre)); });
    if (!figs.length) return;
    if (!("IntersectionObserver" in window)) { figs.forEach(draw); return; }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting && !en.target.dataset.done) { draw(en.target); io.unobserve(en.target); }
      });
    }, { rootMargin: "300px 0px" });
    figs.forEach(function (f) { io.observe(f); });
    mounted.push(io);
  }

  /* re-render everything when the colour scheme flips */
  new MutationObserver(function () {
    if (!window.mermaid || currentScheme === scheme()) return;
    configure();
    document.querySelectorAll("figure.lc-mermaid[data-done]").forEach(draw);
  }).observe(document.body, { attributes: true, attributeFilter: ["data-md-color-scheme"] });

  if (window.document$ && window.document$.subscribe) window.document$.subscribe(mount);
  else document.addEventListener("DOMContentLoaded", mount);
})();
