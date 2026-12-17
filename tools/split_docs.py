#!/usr/bin/env python3
"""Build the Learning Concept site sources from the master markdown.

Usage: python tools/split_docs.py System-Design-Tricks-and-Tips.md

Produces docs/ (topic pages, use cases, concept pages, home, graph),
nav.yml and docs/assets/graph.json.
"""
import re, sys, json, pathlib, shutil, posixpath, collections
import yaml
from pymdownx.slugs import slugify

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from concepts import CONCEPTS, CASE_SENSITIVE

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8").split("\n")
DOCS = ROOT / "docs"
sl = slugify(case="lower")

# ---------------------------------------------------------------- assets
if DOCS.exists():
    shutil.rmtree(DOCS)
(DOCS / "assets").mkdir(parents=True)
for f in ("rough.js", "arch.js", "graph.js", "diagrams.js", "theme.css", "mermaid.min.js"):
    shutil.copy(ROOT / "assets_src" / f, DOCS / "assets" / f)

# ---------------------------------------------------------------- 1. cut the master doc into parts
chunks, cur, fence = [], None, False
for line in SRC:
    if line.startswith("```"):
        fence = not fence
    if not fence and line.startswith("# "):
        cur = {"title": line[2:].strip(), "lines": []}
        chunks.append(cur)
    if cur is not None:
        cur["lines"].append(line)

parts = {}
for c in chunks:
    m = re.match(r"(Part (\d+)|Appendix ([AB]))\b", c["title"])
    if m:
        parts[m.group(2) or "App" + m.group(3)] = c

# ---------------------------------------------------------------- 2. structure
# (group title, folder, [part keys], blurb, icon path)
ICON = {
    "foundations": "M4 4h16v4H4zm0 6h16v4H4zm0 6h16v4H4z",
    "databases": "M12 3c4.4 0 8 1.3 8 3v12c0 1.7-3.6 3-8 3s-8-1.3-8-3V6c0-1.7 3.6-3 8-3m0 2C8.1 5 6 6 6 6s2.1 1 6 1 6-1 6-1-2.1-1-6-1z",
    "caching": "M13 2 4 14h6l-1 8 9-12h-6z",
    "eda": "M4 7h10l-3-3 1.4-1.4L17.8 7l-5.4 4.4L11 10l3-3H4zm16 10H10l3 3-1.4 1.4L6.2 17l5.4-4.4L13 14l-3 3h10z",
    "reliability": "M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5zm0 5 1.6 3.4 3.4.4-2.6 2.4.8 3.6-3.2-1.9-3.2 1.9.8-3.6L7 10.8l3.4-.4z",
    "scalability": "M4 20V9h4v11zm6 0V4h4v16zm6 0v-7h4v7z",
    "runtime": "M9 2h2v2h2V2h2v2h1a3 3 0 0 1 3 3v1h2v2h-2v2h2v2h-2v1a3 3 0 0 1-3 3h-1v2h-2v-2h-2v2H9v-2H8a3 3 0 0 1-3-3v-1H3v-2h2v-2H3V8h2V7a3 3 0 0 1 3-3h1zm0 6v8h6V8z",
    "realtime": "M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4M7.8 7.8 6.4 6.4a8 8 0 0 0 0 11.2l1.4-1.4a6 6 0 0 1 0-8.4m8.4 0a6 6 0 0 1 0 8.4l1.4 1.4a8 8 0 0 0 0-11.2zM4.9 4.9 3.5 3.5a12 12 0 0 0 0 17l1.4-1.4a10 10 0 0 1 0-14.2m14.2 0a10 10 0 0 1 0 14.2l1.4 1.4a12 12 0 0 0 0-17z",
    "observability": "M12 5c5 0 9 4.5 9 7s-4 7-9 7-9-4.5-9-7 4-7 9-7m0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8",
    "delivery": "M12 2c3.5 2.5 5.5 6.3 5.5 10.5L20 15v3l-4-1.5v2L13 21h-2l-3-2.5v-2L4 18v-3l2.5-2.5C6.5 8.3 8.5 4.5 12 2m0 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
    "usecases": "M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z",
    "practice": "M12 3 1 9l11 6 9-4.9V17h2V9zM5 13.2V17c0 1.7 3.1 3 7 3s7-1.3 7-3v-3.8l-7 3.8z",
    "reference": "M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m2 4v2h8V6zm0 4v2h8v-2zm0 4v2h5v-2z",
}

GROUPS = [
    ("Foundations", "foundations", ["1", "2", "35", "3"],
     "Schema design, modelling, and writing code and queries that stay fast."),
    ("Databases in depth", "databases", ["4", "27", "34", "19"],
     "How PostgreSQL really works inside, and how to grow a database to millions of reads and writes."),
    ("Caching & Redis", "caching", ["5", "22"],
     "When a cache helps, how it fails, and Redis far beyond GET and SET."),
    ("Event-driven architecture", "eda", ["6", "12"],
     "Kafka, RabbitMQ, streams, ordering, outbox and inbox, and choosing a communication style."),
    ("Reliability & workflows", "reliability", ["13", "29", "30", "37"],
     "Retries, circuit breakers, high availability, sagas, ledgers and audit trails."),
    ("Scalability", "scalability", ["8", "20", "39", "17"],
     "Capacity thinking, the levers you can pull, and getting more from the machines you already pay for."),
    ("Runtime & resources", "runtime", ["25", "15", "16", "26", "38", "14", "33", "28"],
     "CPU, memory, garbage collection, thread pools, TCP connections, batch versus stream."),
    ("Real-time & streaming", "realtime", ["31", "36"],
     "WebSocket against SSE, and streaming rows from the database all the way to the browser."),
    ("Observability", "observability", ["7", "21"],
     "Thinking in failures, service levels, tracing and the metrics that actually tell you something."),
    ("Delivery & AI", "delivery", ["40", "41"],
     "CI/CD with GitHub Actions, and retrieval-augmented generation with vector databases."),
    ("Practice & review", "practice", ["24", "9", "10", "32"],
     "Product mindset, code-review red flags, cheat sheets and the senior-engineer ladder."),
    ("Reference", "reference", ["AppA", "AppB"],
     "Glossary of terms and the sources behind the material."),
]

# Use cases: curated scenario pages. "new" entries come from tools/usecases/.
USE_CASES = [
    {"new": "payment-processing", "title": "Payment Processing Architecture",
     "blurb": "Moving real money: idempotency, a double-entry ledger, authorize and capture, webhooks and reconciliation."},
    {"part": "11", "blurb": "Requests traced end to end, from the browser click down to the disk and back."},
    {"part": "23", "blurb": "Real incident shapes, what the graphs looked like, and what actually fixed them."},
    {"part": "18", "blurb": "The same patterns shown twice: in a familiar system, then in an unfamiliar one."},
]
UC_PARTS = [u["part"] for u in USE_CASES if "part" in u]

assert not (set(parts) - ({k for g in GROUPS for k in g[2]} | set(UC_PARTS))), \
    "ungrouped parts: %s" % (set(parts) - ({k for g in GROUPS for k in g[2]} | set(UC_PARTS)))


def strip_title(t):
    """'Part 6 – Event-Driven Architecture (EDA): messaging…' -> 'Event-driven architecture'."""
    t = re.sub(r"^(Part \d+|Appendix [AB])\s*[–—-]\s*", "", t)
    t = re.split(r"[:(]", t)[0].strip().rstrip(",")
    return t


def nav_label(key, c):
    t = strip_title(c["title"])
    if key.startswith("App"):
        return "Appendix %s — %s" % (key[-1], t)
    return "%s. %s" % (key, t)


def card_title(key, c):
    t = strip_title(c["title"])
    return t if len(t) <= 46 else t[:44].rstrip() + "…"


# ---------------------------------------------------------------- 3. file names
for _gt, gd, keys, _b, in [(a, b, c, d) for a, b, c, d in GROUPS]:
    for k in keys:
        c = parts[k]
        c["key"] = k
        c["file"] = "%s/%s.md" % (gd, re.sub(r"[^a-z0-9]+", "-", c["title"].lower()).strip("-")[:60].strip("-"))
for u in USE_CASES:
    if "part" in u:
        c = parts[u["part"]]
        c["key"] = u["part"]
        c["file"] = "use-cases/%s.md" % re.sub(r"[^a-z0-9]+", "-", c["title"].lower()).strip("-")[:60].strip("-")
        u["file"] = c["file"]
        u["title"] = card_title(u["part"], c)
    else:
        u["file"] = "use-cases/%s.md" % u["new"]
by_file = {c["file"]: c for c in parts.values()}
part_file = {k: c["file"] for k, c in parts.items()}

# ---------------------------------------------------------------- 4. architecture sketches
for k in list(parts):
    f = ROOT / "tools" / "arch" / ("p%s.json" % k)
    if k.isdigit() and f.exists():
        spec = json.loads(f.read_text())
        block = ["", "## Architecture sketch", "", "```arch", json.dumps(spec, indent=1), "```", ""]
        L = parts[k]["lines"]
        pos = next((i for i, l in enumerate(L[:6]) if l.startswith("> **Related deep dives")), 0)
        parts[k]["lines"] = L[:pos + 1] + block + L[pos + 1:]

# ---------------------------------------------------------------- 5. anchors and link rewriting
anchor_page, headings = {}, collections.defaultdict(list)
for c in parts.values():
    fence = False
    for line in c["lines"]:
        if line.startswith("```"):
            fence = not fence
        m = re.match(r"(#{1,6})\s+(.*)", line)
        if not fence and m:
            a = sl(m.group(2).strip(), "-")
            anchor_page.setdefault(a, c["file"])
            headings[c["key"]].append((len(m.group(1)), m.group(2).strip(), a))

link_edges = collections.Counter()


def rewrite(text, curfile, curkey=None):
    def sub(m):
        a = m.group(1)
        f = anchor_page.get(a)
        if not f:
            return m.group(0)
        if f == curfile:
            return "](#%s)" % a
        if curkey and f in by_file:
            link_edges[tuple(sorted((curkey, by_file[f]["key"])))] += 1
        return "](%s#%s)" % (posixpath.relpath(f, posixpath.dirname(curfile) or "."), a)
    return re.sub(r"\]\(#([^)\s]+)\)", sub, text)


def fix_placeholders(text, curfile):
    def sub(m):
        f = part_file.get(m.group(1))
        return posixpath.relpath(f, posixpath.dirname(curfile) or ".") if f else "#"
    return re.sub(r"\{\{part:(\w+)\}\}", sub, text)


# ---------------------------------------------------------------- 6. concepts
text_of = {k: "\n".join(c["lines"]) for k, c in parts.items() if not k.startswith("App")}
uc_text = {}
for u in USE_CASES:
    if "new" in u:
        uc_text[u["new"]] = (ROOT / "tools" / "usecases" / (u["new"] + ".md")).read_text(encoding="utf-8")
text_of.update({("uc:" + k): v for k, v in uc_text.items()})

cslug = lambda n: re.sub(r"[^a-z0-9]+", "-", n.lower()).strip("-")
counts = {}
for name, rx, _d in CONCEPTS:
    r = re.compile(rx, 0 if name in CASE_SENSITIVE else re.I)
    hits = {k: len(r.findall(t)) for k, t in text_of.items()}
    hits = {k: v for k, v in hits.items() if v >= 4}
    if hits:
        counts[name] = hits

related = {}
for a in counts:
    sc = []
    for b in counts:
        if a != b:
            s = sum(min(counts[a][k], counts[b][k]) for k in set(counts[a]) & set(counts[b]))
            if s >= 8:
                sc.append((s, b))
    related[a] = [b for _s, b in sorted(sc, reverse=True)[:6]]

# ---------------------------------------------------------------- 7. html helpers
def icon(path):
    return '<span class="lc-ico"><svg viewBox="0 0 24 24"><path d="%s"/></svg></span>' % path


def card(href, title, blurb, kicker=None, ico=None):
    return (
        '<a class="lc-card" href="%s"><span class="lc-card-top">%s<b>%s</b></span>%s<span>%s</span></a>'
        % (href, icon(ico) if ico else "", title,
           ("<em>%s</em>" % kicker) if kicker else "", blurb)
    )


def numbered_list(rows):
    out = ['<ul class="lc-list">']
    for n, title, href, extra in rows:
        out.append('<li><a href="%s"><span class="n">%s</span><span class="t">%s</span>%s</a></li>'
                   % (href, n, title, ('<span class="d">%s</span>' % extra) if extra else ""))
    out.append("</ul>")
    return "\n".join(out)


def page_meta(c):
    body = "\n".join(c["lines"])
    return len(re.findall(r"```mermaid", body)) + len(re.findall(r"```arch", body)), len(body.split())


# ---------------------------------------------------------------- 8. write topic pages
nav_groups = []
for gt, gd, keys, blurb in GROUPS:
    (DOCS / gd).mkdir()
    items, rows = [], []
    for k in keys:
        c = parts[k]
        text = rewrite("\n".join(c["lines"]), c["file"], k)
        (DOCS / c["file"]).write_text(text + "\n", encoding="utf-8")
        items.append({nav_label(k, c): c["file"]})
        d, words = page_meta(c)
        rows.append((k if k.isdigit() else k[-1], card_title(k, c),
                     c["file"].split("/", 1)[1],
                     "%s diagrams · %s min" % (d, max(3, round(words / 220))) if d else "%s min" % max(3, round(words / 220))))
    (DOCS / gd / "index.md").write_text(
        "# %s\n\n%s\n\n%s\n" % (gt, blurb, numbered_list(rows)), encoding="utf-8")
    nav_groups.append({gt: [{"Overview": "%s/index.md" % gd}] + items})

# ---------------------------------------------------------------- 9. use cases
(DOCS / "use-cases").mkdir()
uc_cards = []
for u in USE_CASES:
    if "new" in u:
        body = fix_placeholders(uc_text[u["new"]], u["file"])
        (DOCS / u["file"]).write_text(body, encoding="utf-8")
    else:
        c = parts[u["part"]]
        (DOCS / u["file"]).write_text(rewrite("\n".join(c["lines"]), c["file"], u["part"]) + "\n", encoding="utf-8")
    uc_cards.append(card(u["file"].split("/", 1)[1], u["title"], u["blurb"], ico=ICON["usecases"]))

(DOCS / "use-cases" / "index.md").write_text(
    "# Use cases\n\nWhole systems, start to finish: the architecture, the trade-offs behind it, "
    "and the failure modes that decide whether it survives contact with production.\n\n"
    '<div class="lc-cards">\n%s\n</div>\n' % "\n".join(uc_cards), encoding="utf-8")

# ---------------------------------------------------------------- 10. concept pages
(DOCS / "concepts").mkdir()
cdefs = {n: d for n, _r, d in CONCEPTS}
uc_by_key = {("uc:" + u["new"]): u for u in USE_CASES if "new" in u}
for name, per in counts.items():
    rx = re.compile([r for n, r, _ in CONCEPTS if n == name][0], 0 if name in CASE_SENSITIVE else re.I)
    out = ["# %s" % name, "", "> %s" % cdefs[name], "", "## Where it is covered", "",
           "| Page | Mentions | Key sections |", "|---|---|---|"]
    for k, v in sorted(per.items(), key=lambda kv: -kv[1]):
        if k in uc_by_key:
            u = uc_by_key[k]
            out.append("| [%s](%s) | %s | — |" % (u["title"], posixpath.relpath(u["file"], "concepts"), v))
            continue
        c = parts[k]
        rel = posixpath.relpath(c["file"], "concepts")
        hs = [h for h in headings[k] if h[0] in (2, 3, 4) and rx.search(h[1])][:4]
        sec = "<br>".join("[%s](%s#%s)" % (h[1][:58], rel, h[2]) for h in hs) or "—"
        out.append("| [%s](%s) | %s | %s |" % (card_title(k, c), rel, v, sec))
    if related[name]:
        out += ["", "## Related concepts", "",
                '<div class="chips">%s</div>' % "".join(
                    '<a href="%s.md">%s</a>' % (cslug(r), r) for r in related[name])]
    (DOCS / "concepts" / ("%s.md" % cslug(name))).write_text("\n".join(out) + "\n", encoding="utf-8")

alpha = sorted(counts)
(DOCS / "concepts" / "index.md").write_text(
    "# Concepts\n\nEvery concept links to the places it is explained. Open one and the graph beside it "
    "shows what it connects to.\n\n"
    '<div class="chips">%s</div>\n' % "".join('<a href="%s.md">%s</a>' % (cslug(n), n) for n in alpha),
    encoding="utf-8")

# ---------------------------------------------------------------- 11. graph data
nodes, edges = [], []
for gt, gd, keys, _b in GROUPS:
    for k in keys:
        if k.startswith("App"):
            continue
        nodes.append({"id": "p" + k, "label": "%s. %s" % (k, card_title(k, parts[k])),
                      "type": "part", "url": parts[k]["file"][:-3] + "/", "w": 3})
for u in USE_CASES:
    uid = "u" + (u.get("new") or u["part"])
    nodes.append({"id": uid, "label": u["title"], "type": "usecase", "url": u["file"][:-3] + "/", "w": 5})
node_ids = {n["id"] for n in nodes}


def gid(key):
    if key.startswith("uc:"):
        return "u" + key[3:]
    return ("u" + key) if key in UC_PARTS else ("p" + key)


for n in alpha:
    cid = "c-" + cslug(n)
    nodes.append({"id": cid, "label": n, "type": "concept", "url": "concepts/%s/" % cslug(n),
                  "w": round(sum(counts[n].values()) / 12, 1)})
    for k, v in counts[n].items():
        t = gid(k)
        if t in node_ids or t.startswith("u"):
            edges.append([t, cid, round(min(10, 1 + v / 6), 1)])
for (a, b), v in link_edges.items():
    if a.startswith("App") or b.startswith("App") or a == b:
        continue
    edges.append([gid(a), gid(b), 3 + v])
seen = set()
for a in alpha:
    for b in related[a][:3]:
        key = tuple(sorted((a, b)))
        if key not in seen:
            seen.add(key)
            edges.append(["c-" + cslug(a), "c-" + cslug(b), 4])
(DOCS / "assets" / "graph.json").write_text(json.dumps({"nodes": nodes, "edges": edges}, separators=(",", ":")),
                                            encoding="utf-8")

# ---------------------------------------------------------------- 12. start here + home + graph page
intro_end = next(i for i, l in enumerate(SRC) if l.startswith("# Table of Contents"))
start = rewrite("\n".join(SRC[:intro_end]), "start-here.md").replace(
    "# System Design Tricks & Tips", "# Start here", 1)
(DOCS / "start-here.md").write_text(start + "\n", encoding="utf-8")

n_pages = len(parts) + sum(1 for u in USE_CASES if "new" in u)
n_diagrams = sum(page_meta(c)[0] for c in parts.values()) + \
    sum(len(re.findall(r"```(mermaid|arch)", t)) for t in uc_text.values())

group_cards = "\n".join(
    card("%s/index.md" % gd, gt, blurb, kicker="%d pages" % len(keys), ico=ICON[gd])
    for gt, gd, keys, blurb in GROUPS if gd != "reference")
top = sorted(counts, key=lambda n: -sum(counts[n].values()))[:24]

home = """---
hide:
  - toc
  - navigation
---

<div class="lc-hero" markdown="0">
  <h1>Learning Concept</h1>
  <p class="lc-sub">A practical system-design playbook for backend engineers. Every topic explains why
  before how, with hand-drawn architecture diagrams, real failure modes and code you can use.</p>
  <div class="lc-kbd">
    <a class="md-button md-button--primary" href="use-cases/">Start with a use case</a>
    <a class="md-button" href="foundations/">Browse topics</a>
    <a class="md-button" href="graph/">Open the map</a>
  </div>
  <div class="lc-stats">
    <div class="lc-stat"><b>%d</b><span>pages</span></div>
    <div class="lc-stat"><b>%d</b><span>diagrams</span></div>
    <div class="lc-stat"><b>%d</b><span>concepts</span></div>
  </div>
</div>

## Use cases

Full systems explained end to end.

<div class="lc-cards">
%s
</div>

## Topics

<div class="lc-cards">
%s
</div>

## Concepts

<div class="chips">%s</div>

[See all %d concepts](concepts/) · [Reference and glossary](reference/)
""" % (n_pages, n_diagrams, len(alpha),
       "\n".join(uc_cards).replace('href="', 'href="use-cases/'),
       group_cards,
       "".join('<a href="concepts/%s/">%s</a>' % (cslug(n), n) for n in top),
       len(alpha))
(DOCS / "index.md").write_text(home, encoding="utf-8")

(DOCS / "graph.md").write_text(
    "---\nhide:\n  - toc\n---\n\n# The map\n\nEvery page and concept, and how they connect. "
    "Drag to pan, scroll to zoom, click a node to open it.\n\n<div id=\"kg-global\"></div>\n",
    encoding="utf-8")

# ---------------------------------------------------------------- 13. nav
nav = [
    {"Home": "index.md"},
    {"Start here": "start-here.md"},
    {"Topics": nav_groups},
    {"Use cases": [{"Overview": "use-cases/index.md"}] +
                  [{u["title"]: u["file"]} for u in USE_CASES]},
    {"Concepts": [{"All concepts": "concepts/index.md"}] +
                 [{n: "concepts/%s.md" % cslug(n)} for n in alpha]},
    {"Map": "graph.md"},
]
(ROOT / "nav.yml").write_text(yaml.safe_dump({"nav": nav}, allow_unicode=True, sort_keys=False, width=200),
                              encoding="utf-8")

print("pages %d · use cases %d · concepts %d · graph %d nodes / %d edges · diagrams %d"
      % (n_pages, len(USE_CASES), len(alpha), len(nodes), len(edges), n_diagrams))
