---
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
    <div class="lc-stat"><b>44</b><span>pages</span></div>
    <div class="lc-stat"><b>248</b><span>diagrams</span></div>
    <div class="lc-stat"><b>39</b><span>concepts</span></div>
  </div>
</div>

## Use cases

Full systems explained end to end.

<div class="lc-cards">
<a class="lc-card" href="use-cases/payment-processing.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/></svg></span><b>Payment Processing Architecture</b></span><span>Moving real money: idempotency, a double-entry ledger, authorize and capture, webhooks and reconciliation.</span></a>
<a class="lc-card" href="use-cases/part-11-practical-end-to-end-business-scenarios.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/></svg></span><b>Practical End-to-End Business Scenarios</b></span><span>Requests traced end to end, from the browser click down to the disk and back.</span></a>
<a class="lc-card" href="use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/></svg></span><b>Incident Case Library</b></span><span>Real incident shapes, what the graphs looked like, and what actually fixed them.</span></a>
<a class="lc-card" href="use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/></svg></span><b>Practical Engineering Examples</b></span><span>The same patterns shown twice: in a familiar system, then in an unfamiliar one.</span></a>
</div>

## Topics

<div class="lc-cards">
<a class="lc-card" href="foundations/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M4 4h16v4H4zm0 6h16v4H4zm0 6h16v4H4z"/></svg></span><b>Foundations</b></span><em>4 pages</em><span>Schema design, modelling, and writing code and queries that stay fast.</span></a>
<a class="lc-card" href="databases/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M12 3c4.4 0 8 1.3 8 3v12c0 1.7-3.6 3-8 3s-8-1.3-8-3V6c0-1.7 3.6-3 8-3m0 2C8.1 5 6 6 6 6s2.1 1 6 1 6-1 6-1-2.1-1-6-1z"/></svg></span><b>Databases in depth</b></span><em>4 pages</em><span>How PostgreSQL really works inside, and how to grow a database to millions of reads and writes.</span></a>
<a class="lc-card" href="caching/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6z"/></svg></span><b>Caching & Redis</b></span><em>2 pages</em><span>When a cache helps, how it fails, and Redis far beyond GET and SET.</span></a>
<a class="lc-card" href="eda/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M4 7h10l-3-3 1.4-1.4L17.8 7l-5.4 4.4L11 10l3-3H4zm16 10H10l3 3-1.4 1.4L6.2 17l5.4-4.4L13 14l-3 3h10z"/></svg></span><b>Event-driven architecture</b></span><em>2 pages</em><span>Kafka, RabbitMQ, streams, ordering, outbox and inbox, and choosing a communication style.</span></a>
<a class="lc-card" href="reliability/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5zm0 5 1.6 3.4 3.4.4-2.6 2.4.8 3.6-3.2-1.9-3.2 1.9.8-3.6L7 10.8l3.4-.4z"/></svg></span><b>Reliability & workflows</b></span><em>4 pages</em><span>Retries, circuit breakers, high availability, sagas, ledgers and audit trails.</span></a>
<a class="lc-card" href="scalability/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M4 20V9h4v11zm6 0V4h4v16zm6 0v-7h4v7z"/></svg></span><b>Scalability</b></span><em>4 pages</em><span>Capacity thinking, the levers you can pull, and getting more from the machines you already pay for.</span></a>
<a class="lc-card" href="runtime/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M9 2h2v2h2V2h2v2h1a3 3 0 0 1 3 3v1h2v2h-2v2h2v2h-2v1a3 3 0 0 1-3 3h-1v2h-2v-2h-2v2H9v-2H8a3 3 0 0 1-3-3v-1H3v-2h2v-2H3V8h2V7a3 3 0 0 1 3-3h1zm0 6v8h6V8z"/></svg></span><b>Runtime & resources</b></span><em>8 pages</em><span>CPU, memory, garbage collection, thread pools, TCP connections, batch versus stream.</span></a>
<a class="lc-card" href="realtime/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4M7.8 7.8 6.4 6.4a8 8 0 0 0 0 11.2l1.4-1.4a6 6 0 0 1 0-8.4m8.4 0a6 6 0 0 1 0 8.4l1.4 1.4a8 8 0 0 0 0-11.2zM4.9 4.9 3.5 3.5a12 12 0 0 0 0 17l1.4-1.4a10 10 0 0 1 0-14.2m14.2 0a10 10 0 0 1 0 14.2l1.4 1.4a12 12 0 0 0 0-17z"/></svg></span><b>Real-time & streaming</b></span><em>2 pages</em><span>WebSocket against SSE, and streaming rows from the database all the way to the browser.</span></a>
<a class="lc-card" href="observability/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M12 5c5 0 9 4.5 9 7s-4 7-9 7-9-4.5-9-7 4-7 9-7m0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8"/></svg></span><b>Observability</b></span><em>2 pages</em><span>Thinking in failures, service levels, tracing and the metrics that actually tell you something.</span></a>
<a class="lc-card" href="delivery/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M12 2c3.5 2.5 5.5 6.3 5.5 10.5L20 15v3l-4-1.5v2L13 21h-2l-3-2.5v-2L4 18v-3l2.5-2.5C6.5 8.3 8.5 4.5 12 2m0 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4"/></svg></span><b>Delivery & AI</b></span><em>2 pages</em><span>CI/CD with GitHub Actions, and retrieval-augmented generation with vector databases.</span></a>
<a class="lc-card" href="practice/index.md"><span class="lc-card-top"><span class="lc-ico"><svg viewBox="0 0 24 24"><path d="M12 3 1 9l11 6 9-4.9V17h2V9zM5 13.2V17c0 1.7 3.1 3 7 3s7-1.3 7-3v-3.8l-7 3.8z"/></svg></span><b>Practice & review</b></span><em>4 pages</em><span>Product mindset, code-review red flags, cheat sheets and the senior-engineer ladder.</span></a>
</div>

## Concepts

<div class="chips"><a href="concepts/retry-and-backoff/">Retry and backoff</a><a href="concepts/partitioning/">Partitioning</a><a href="concepts/caching/">Caching</a><a href="concepts/indexing/">Indexing</a><a href="concepts/replication/">Replication</a><a href="concepts/idempotency/">Idempotency</a><a href="concepts/redis/">Redis</a><a href="concepts/sharding/">Sharding</a><a href="concepts/garbage-collection/">Garbage collection</a><a href="concepts/kafka/">Kafka</a><a href="concepts/outbox-pattern/">Outbox pattern</a><a href="concepts/postgresql/">PostgreSQL</a><a href="concepts/server-sent-events/">Server-Sent Events</a><a href="concepts/saga/">Saga</a><a href="concepts/rabbitmq/">RabbitMQ</a><a href="concepts/rag-and-vector-search/">RAG and vector search</a><a href="concepts/high-availability-and-spof/">High availability and SPOF</a><a href="concepts/dead-letter-queue/">Dead-letter queue</a><a href="concepts/websocket/">WebSocket</a><a href="concepts/write-ahead-log/">Write-ahead log</a><a href="concepts/docker/">Docker</a><a href="concepts/rate-limiting/">Rate limiting</a><a href="concepts/object-storage-s3/">Object storage (S3)</a><a href="concepts/slo-and-error-budget/">SLO and error budget</a></div>

[See all 39 concepts](concepts/) · [Reference and glossary](reference/)
