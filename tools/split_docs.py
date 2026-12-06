#!/usr/bin/env python3
"""Build the Learning Concept site sources from the master markdown.
Usage: python tools/split_docs.py System-Design-Tricks-and-Tips.md
Produces docs/ (topic pages, concept pages, home, graph), nav.yml and docs/assets/graph.json."""
import re, sys, json, pathlib, shutil, posixpath, collections
import yaml
from pymdownx.slugs import slugify
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from concepts import CONCEPTS, CASE_SENSITIVE

root = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8").split("\n")
docs = root / "docs"
if docs.exists(): shutil.rmtree(docs)
(docs / "assets").mkdir(parents=True)
for f in ("rough.js", "arch.js", "graph.js", "extra.css"):
    shutil.copy(root / "assets_src" / f, docs / "assets" / f)
sl = slugify(case="lower")

# ---- 1. chunks
chunks, cur, infence = [], None, False
for line in src:
    if line.startswith("```"): infence = not infence
    if not infence and line.startswith("# "):
        cur = {"title": line[2:].strip(), "lines": []}; chunks.append(cur)
    if cur is not None: cur["lines"].append(line)
parts = {}
for c in chunks:
    m = re.match(r"(Part (\d+)|Appendix ([AB]))\b", c["title"])
    if m: parts[m.group(2) or "App" + m.group(3)] = c

ICONS = {"foundations":"database","caching":"lightning-bolt","eda":"swap-horizontal","reliability":"shield-check","scalability":"chart-line",
 "runtime":"memory","realtime":"broadcast","observability":"eye","delivery":"rocket-launch","practice":"school","reference":"book-open-variant"}
GROUPS = [
 ("Foundations: Data & Code Design", "foundations", ["1","2","3","4","35","27","34"], "Schema, modeling, query performance and how the database really works."),
 ("Caching & Redis", "caching", ["5","22"], "When to cache, how it fails, and Redis beyond GET/SET."),
 ("Event-Driven Architecture", "eda", ["6","12"], "Kafka, RabbitMQ, streams, ordering, outbox/inbox and communication patterns."),
 ("Reliability & Distributed Workflows", "reliability", ["13","29","30","37","23"], "Resilience, HA, sagas, ledgers and an incident library."),
 ("Scalability & Capacity", "scalability", ["8","19","20","39","17"], "Scaling reads and writes, capacity math and configuration levers."),
 ("Runtime, Resources & Connections", "runtime", ["25","15","16","26","38","14","33","28"], "CPU, RAM, GC, thread pools, TCP connections and batch vs stream."),
 ("Real-Time & Streaming", "realtime", ["31","36"], "WebSocket vs SSE, and streaming from the database to Angular."),
 ("Observability", "observability", ["7","21"], "Failure thinking, SLOs, tracing and metrics for async systems."),
 ("Delivery & Data/AI", "delivery", ["40","41"], "CI/CD with GitHub Actions, and RAG with vector databases."),
 ("Practice & Review", "practice", ["24","9","10","11","18","32"], "Product mindset, red flags, cheat sheets, scenarios and interview ladder."),
 ("Reference", "reference", ["AppA","AppB"], "Glossary and sources."),
]
assert not (set(parts) - {k for g in GROUPS for k in g[2]})

def short(c):
    t = re.sub(r"^(Part \d+|Appendix [AB]) – ", "", c["title"]); t = re.split(r"[:(]", t)[0].strip()
    return t if len(t) <= 34 else t[:32].rstrip() + "…"
for gt, gd, keys, _ in GROUPS:
    for k in keys:
        c = parts[k]; c["key"] = k; c["group"] = gd
        c["file"] = f"{gd}/" + re.sub(r"[^a-z0-9]+", "-", c["title"].lower()).strip("-")[:60].strip("-") + ".md"
by_file = {c["file"]: c for c in parts.values()}

# ---- 2. architecture sketches
for k in parts:
    num = k if k.isdigit() else None
    f = root / "tools" / "arch" / f"p{num}.json"
    if num and f.exists():
        spec = json.loads(f.read_text())
        block = ["", "## Architecture sketch", "", "```arch", json.dumps(spec, indent=1), "```", ""]
        L = parts[k]["lines"]
        pos = next((i for i, l in enumerate(L[:6]) if l.startswith("> **Related deep dives")), 0)
        parts[k]["lines"] = L[:pos + 1] + block + L[pos + 1:]

# ---- 3. anchors, link rewrite, part-part edges
anchor_page, headings = {}, collections.defaultdict(list)
for c in parts.values():
    fence = False
    for line in c["lines"]:
        if line.startswith("```"): fence = not fence
        m = re.match(r"(#{1,6})\s+(.*)", line)
        if not fence and m:
            a = sl(m.group(2).strip(), "-"); anchor_page.setdefault(a, c["file"])
            headings[c["key"]].append((len(m.group(1)), m.group(2).strip(), a))
link_edges = collections.Counter()
def rewrite(text, curfile, curkey=None):
    def sub(m):
        a = m.group(1); f = anchor_page.get(a)
        if not f: return m.group(0)
        if f == curfile: return f"](#{a})"
        if curkey and f in by_file: link_edges[tuple(sorted((curkey, by_file[f]["key"])))] += 1
        return f"]({posixpath.relpath(f, posixpath.dirname(curfile) or '.')}#{a})"
    return re.sub(r"\]\(#([^)\s]+)\)", sub, text)

# ---- 4. concepts
text_of = {k: "\n".join(c["lines"]) for k, c in parts.items() if k not in ("AppA", "AppB")}
cslug = lambda n: re.sub(r"[^a-z0-9]+", "-", n.lower()).strip("-")
counts = {}
for name, rx, _ in CONCEPTS:
    r = re.compile(rx, 0 if name in CASE_SENSITIVE else re.I)
    counts[name] = {k: len(r.findall(t)) for k, t in text_of.items()}
    counts[name] = {k: v for k, v in counts[name].items() if v >= 4}
    # headings matching
for name in list(counts):
    if not counts[name]: del counts[name]
related = {}
for a in counts:
    sc = []
    for b in counts:
        if a != b:
            s = sum(min(counts[a][k], counts[b][k]) for k in set(counts[a]) & set(counts[b]))
            if s >= 8: sc.append((s, b))
    related[a] = [b for _, b in sorted(sc, reverse=True)[:6]]

# ---- 5. write topic pages
nav_groups = []
for gt, gd, keys, desc in GROUPS:
    (docs / gd).mkdir(); items = []
    for k in keys:
        c = parts[k]
        (docs / c["file"]).write_text(rewrite("\n".join(c["lines"]), c["file"], k) + "\n", encoding="utf-8")
        items.append({re.sub(r"^Part (\d+) – ", r"\1. ", c["title"]): c["file"]})
    idx = f"# {gt}\n\n{desc}\n\n" + "\n".join(f"- [{parts[k]['title']}]({parts[k]['file'].split('/',1)[1]})" for k in keys) + "\n"
    (docs / gd / "index.md").write_text(idx, encoding="utf-8")
    nav_groups.append({gt: [{"Overview": f"{gd}/index.md"}] + items})

# ---- 6. concept pages
(docs / "concepts").mkdir()
cdefs = {n: d for n, _, d in CONCEPTS}
for name, per in counts.items():
    rx = re.compile([r for n, r, _ in CONCEPTS if n == name][0], 0 if name in CASE_SENSITIVE else re.I)
    out = [f"# {name}", "", f"> {cdefs[name]}", "", "## Where it is covered", "", "| Topic page | Mentions | Key sections |", "|---|---|---|"]
    for k, v in sorted(per.items(), key=lambda kv: -kv[1]):
        c = parts[k]; rel = posixpath.relpath(c["file"], "concepts")
        hs = [h for h in headings[k] if h[0] in (2, 3, 4) and rx.search(h[1])][:4]
        sec = "<br>".join(f"[{h[1][:60]}]({rel}#{h[2]})" for h in hs) or "—"
        out.append(f"| [{short(c)}]({rel}) | {v} | {sec} |")
    if related[name]:
        out += ["", "## Related concepts", "", " · ".join(f"[{r}]({cslug(r)}.md)" for r in related[name])]
    (docs / "concepts" / f"{cslug(name)}.md").write_text("\n".join(out) + "\n", encoding="utf-8")
alpha = sorted(counts)
(docs / "concepts" / "index.md").write_text("# Concepts\n\nEvery concept links to the places in the playbook where it is explained. Open one and watch its connections in the graph panel.\n\n<div class=\"chips\" markdown>\n" +
    " ".join(f"[{n}]({cslug(n)}.md)" for n in alpha) + "\n</div>\n", encoding="utf-8")

# ---- 7. graph.json
nodes, edges = [], []
for k, c in parts.items():
    if k.startswith("App"): continue
    nodes.append({"id": f"p{k}", "label": f"{k} · {short(c)}", "type": "part", "url": c["file"][:-3] + "/", "w": 3})
for n in alpha:
    nodes.append({"id": "c-" + cslug(n), "label": n, "type": "concept", "url": f"concepts/{cslug(n)}/", "w": round(sum(counts[n].values()) / 12, 1)})
    for k, v in counts[n].items(): edges.append([f"p{k}", "c-" + cslug(n), round(min(10, 1 + v / 6), 1)])
for (a, b), v in link_edges.items():
    if not a.startswith("App") and not b.startswith("App") and a != b: edges.append([f"p{a}", f"p{b}", 3 + v])
seen = set()
for a in alpha:
    for b in related[a][:3]:
        key = tuple(sorted((a, b)))
        if key not in seen: seen.add(key); edges.append(["c-" + cslug(a), "c-" + cslug(b), 4])
(docs / "assets" / "graph.json").write_text(json.dumps({"nodes": nodes, "edges": edges}, separators=(",", ":")))

# ---- 8. home, start-here, graph
intro_end = next(i for i, l in enumerate(src) if l.startswith("# Table of Contents"))
sh = rewrite("\n".join(src[:intro_end]), "start-here.md").replace("# System Design Tricks & Tips", "# Start here", 1)
(docs / "start-here.md").write_text(sh + "\n", encoding="utf-8")
cards = []
for gt, gd, keys, desc in GROUPS[:-1]:
    cards.append(f"-   :material-{ICONS[gd]}:{{ .lg .middle }} __[{gt}]({gd}/index.md)__\n\n    ---\n\n    {desc}\n")
top = sorted(counts, key=lambda n: -sum(counts[n].values()))[:22]
home = f"""---
hide:
  - toc
---

<div class="hero" markdown>

# Learning Concept

Practical system design for backend engineers. Pick a topic, go deep, and follow the connections between concepts.

[Browse topics](topics-start){{ .md-button .md-button--primary }} [Explore the knowledge graph](graph.md){{ .md-button }} [Start here](start-here.md){{ .md-button }}

</div>

<div class="grid cards" markdown id="topics-start">

""" + "\n".join(cards) + """
</div>

## Popular concepts

<div class="chips" markdown>
""" + " ".join(f"[{n}](concepts/{cslug(n)}.md)" for n in top) + "\n</div>\n"
home = home.replace("(topics-start)", "(foundations/index.md)")
(docs / "index.md").write_text(home, encoding="utf-8")
(docs / "graph.md").write_text("---\nhide:\n  - toc\n---\n\n# Knowledge graph\n\nEvery topic page and concept, and how they connect. Drag nodes, scroll to zoom, click to open.\n\n<div id=\"kg-global\"></div>\n", encoding="utf-8")

# ---- 9. nav
nav = [{"Home": "index.md"}, {"Start here": "start-here.md"}, {"Topics": nav_groups},
       {"Concepts": [{"All concepts": "concepts/index.md"}] + [{n: f"concepts/{cslug(n)}.md"} for n in alpha]},
       {"Knowledge graph": "graph.md"}]
(root / "nav.yml").write_text(yaml.safe_dump({"nav": nav}, allow_unicode=True, sort_keys=False, width=200), encoding="utf-8")
print("pages", len(parts), "concepts", len(alpha), "nodes", len(nodes), "edges", len(edges))
