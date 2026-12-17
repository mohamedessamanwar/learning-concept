# Learning Concept

System design / backend playbook as a topic-organized website.

- MkDocs Material: tabs per topic, instant search, dark mode
- All diagrams render hand-drawn (Excalidraw style) and animate as you scroll
- `assets_src/arch.js` renders ```arch JSON blocks as architecture sketches with rough.js
- `assets_src/diagrams.js` renders ```mermaid blocks with mermaid 11 (`look: handDrawn`), bundled locally — no CDN
- `assets_src/graph.js` draws the Obsidian-style knowledge graph (per-page panel + full map)
- Use cases live in `tools/usecases/*.md`; add one there and list it in `USE_CASES` in `tools/split_docs.py`

## Run locally
    pip install -r requirements.txt
    mkdocs serve        # http://127.0.0.1:8000

## Deploy free on GitHub Pages
1. Create a GitHub repo and push this folder to branch `main`.
2. Repo Settings > Pages > Source: **GitHub Actions**.
3. Push; the workflow in `.github/workflows/deploy.yml` builds and publishes to `https://<user>.github.io/<repo>/`.
(Free Pages for private repos needs a paid plan; public repos are free.)

## Other free hosts
Cloudflare Pages / Netlify / Vercel: build command `pip install -r requirements.txt && mkdocs build`, output dir `site`.
A custom domain such as learningconcept.xyz costs money; the free subdomain is fine.

## Regenerate pages from the master markdown (also rebuilds concepts + graph)
    python tools/split_docs.py path/to/System-Design-Tricks-and-Tips.md
Edit the GROUPS list in that script to change topics.
