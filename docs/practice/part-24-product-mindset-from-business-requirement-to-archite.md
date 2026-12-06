# Part 24 – Product Mindset: From Business Requirement to Architecture

> **Related deep dives:** [Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md#part-39--scalability-levers-config-driven-design-and-the-technique--benefit-matrix), [Part 35 – Data Modeling in Depth: From Business Rules to Bytes](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md#part-35--data-modeling-in-depth-from-business-rules-to-bytes)



> **The mindset:** architecture is an **answer to a business question**. If you don't know the question, any architecture is a guess. A senior engineer's first reflex is not "which technology?" but **"what does the business actually need, what does failure cost, and how fast will it grow?"** Everything in Parts 1 to 23 becomes a tool you pick *because* of those answers.

**Terms you must own after this part:** functional vs. non-functional requirements, quality attributes ("-ilities"), SLI/SLO, RPO/RTO, invariant, consistency requirement, back-of-envelope estimation, hot set, ADR (Architecture Decision Record), blast radius, cost of failure.

---

## 24.1 Why Product Thinking Changes Architecture

```mermaid
flowchart LR
    B[Business goal<br/>e.g. instant, trusted payments] --> R[Requirements<br/>functional + non-functional]
    R --> Q[Quality attributes<br/>consistency, latency, availability, auditability]
    Q --> D[Design decisions<br/>stores, communication, patterns]
    D --> O[Operations<br/>metrics, alerts, runbooks]
    O -. feedback .-> B
```

| Without product thinking | With product thinking |
|--------------------------|-----------------------|
| "Let's use Kafka because it scales" | "Do we have multiple independent consumers, replay needs, or volume that a simple queue can't carry?" |
| Same consistency everywhere | Strong consistency for money, eventual for feeds, per flow |
| Optimize everything | Optimize the flow that earns or protects money/trust |
| "Five nines!" | "What does one hour of downtime cost, and what does each extra nine cost?" |
| Copy a big company's design | Design for **your** volume, team, and budget, with a path to grow |

> **Rule:** *the cost of the solution must be justified by the cost of the problem.* A design that is 10× more complex than the business risk is a bad design, even if it is technically beautiful.

---

## 24.2 The Discovery Questions (Ask Before You Design)

| # | Question to ask the business/product owner | Why it matters | Architectural decision it drives |
|---|--------------------------------------------|----------------|----------------------------------|
| 1 | **Who are the actors?** (customers, operators, partners, regulators, devices) | Different trust levels and load patterns | AuthN/AuthZ, API shape, rate limits, tenancy |
| 2 | **What is the core value flow?** (the thing that earns money or trust) | Where reliability must be highest | Which flows get strong consistency, redundancy, audit |
| 3 | **What happens if this operation is lost / duplicated / delayed / wrong?** | Defines the **cost of failure** | Idempotency, outbox, reconciliation, sync vs. async |
| 4 | **How many users/transactions now, in 1 year, in 3 years? Peaks?** | Capacity and growth path | Single node vs. replicas vs. partitioning vs. sharding |
| 5 | **Read-heavy or write-heavy? Burst or steady?** | Shapes the scaling ladder | Cache/replicas vs. batching/queues |
| 6 | **How fresh must data be?** (real-time, seconds, hourly) | Freshness vs. cost | Live queries vs. summaries vs. streaming |
| 7 | **How fast must it feel?** (human-perceived thresholds) | Latency budget | Sync vs. async; caching; where to place work |
| 8 | **How much downtime is tolerable? How much data loss?** | RTO / RPO | Redundancy, replication mode, backups, DR |
| 9 | **Must we prove what happened later?** (audit, disputes, regulators) | Auditability | Append-only history, immutable logs, retention |
| 10 | **Legal/compliance constraints?** (PCI, GDPR, central-bank rules, data residency) | Hard constraints | Data location, encryption, retention, access logging |
| 11 | **Who operates it? Team size/skills? Budget?** | Operational feasibility | Managed vs. self-hosted; simplicity |
| 12 | **What is likely to change?** (pricing rules, providers, regions) | Flexibility where it counts | Strategy/config boundaries, event contracts |

**Senior habit:** write the answers down. They become your **non-functional requirements** and later your **SLOs**.

---

## 24.3 Functional vs. Non-Functional Requirements

| Type | Describes | Example (Battery Swapping) | Example (Instant Payments) |
|------|-----------|----------------------------|----------------------------|
| **Functional** | *What* the system does | Start swap, finish swap, calculate cost | Transfer money A → B, show status |
| **Non-functional (quality attributes)** | *How well* it does it | p95 start-swap < 1 s; no double billing | Never lose or double-apply a transfer; end-to-end under a few seconds; audit trail |

| Quality attribute | Business phrasing | Typical technical answers |
|-------------------|-------------------|---------------------------|
| **Consistency** | "Never show wrong balance" | Single-writer, transactions, constraints, sync replication |
| **Availability** | "Must work at 3 a.m." | Redundancy, failover, no SPOF (Part 29) |
| **Latency** | "Feels instant" | Caching, async side effects, fewer round trips |
| **Throughput / scalability** | "Black Friday" | Horizontal scale, queues, partitioning |
| **Durability** | "Never lose a transaction" | WAL + replication, backups, sync commit |
| **Auditability** | "Prove it to the regulator" | Append-only ledger, immutable audit log |
| **Security** | "Only authorized users" | AuthZ, encryption, secrets, least privilege |
| **Maintainability / evolvability** | "Change pricing weekly" | Modular design, strategies, feature flags |
| **Cost efficiency** | "Within budget" | Right-sizing, tiered storage, avoid over-engineering |
| **Operability** | "On-call can fix it" | Observability, runbooks, simple topology |

> **Quality attributes conflict.** Strong consistency vs. availability, latency vs. durability, flexibility vs. simplicity. The skill is choosing **per flow**, and writing down why.

---

## 24.4 Classify Flows by Stakes

```mermaid
quadrantChart
    title Flow classification by cost of failure and volume
    x-axis Low volume --> High volume
    y-axis Low cost of failure --> High cost of failure
    quadrant-1 Hardest - money at scale
    quadrant-2 Protect carefully
    quadrant-3 Keep simple
    quadrant-4 Scale cheaply
    Payments and ledger: [0.55, 0.95]
    Battery unlock authorization: [0.35, 0.85]
    Swap status updates: [0.6, 0.6]
    Notifications: [0.8, 0.35]
    Location pings: [0.95, 0.15]
    Admin settings: [0.1, 0.3]
```

| Flow class | Examples | Stance |
|------------|----------|--------|
| **Money / safety / authority** | Payments, ledger, unlock authorization, permissions | Strong consistency, idempotency, audit, reconciliation, no loss, conservative fallbacks |
| **Experience** | Progress screens, notifications, search | Eventual consistency OK, caching, graceful degradation |
| **Insight** | Dashboards, analytics, ML features | Async pipelines, staleness OK, cheap storage |
| **Telemetry / best-effort** | Location pings, heartbeats | Loss/duplication tolerable, sampling, backpressure by dropping |

> **Do not use one reliability level for everything.** Over-protecting telemetry wastes money; under-protecting payments loses it.

---

## 24.5 The Design Method (Use It Every Time)

```mermaid
flowchart TD
    S1[1 Clarify goals and constraints<br/>discovery questions] --> S2[2 Estimate scale<br/>back-of-envelope]
    S2 --> S3[3 Identify entities and owners<br/>who is the source of truth?]
    S3 --> S4[4 List critical flows and invariants<br/>what must never be violated?]
    S4 --> S5[5 Choose consistency per invariant]
    S5 --> S6[6 Choose stores and communication<br/>simplest that works]
    S6 --> S7[7 Walk failure scenarios<br/>what if X fails or repeats?]
    S7 --> S8[8 Define observability, SLOs, runbooks]
    S8 --> S9[9 Write ADRs and a growth plan]
```

**Invariant** = a statement that must always be true. Examples: *"a swap is billed at most once"*, *"a wallet balance never goes negative"*, *"an unlock command executes at most once per swap"*. **Every pattern in this document exists to protect an invariant.** If you can't name the invariant, you can't judge the design.

---

## 24.6 Back-of-Envelope Estimation

### Formulas

| Quantity | Formula | Notes |
|----------|---------|-------|
| Average rate | `events per day ÷ 86,400` | Seconds in a day |
| Peak rate | `average × peak factor` | Measure the factor; shift changes and promotions spike |
| Storage | `rows per day × bytes per row × retention days × replication/index overhead` | Include indexes (often as large as data) and replicas |
| Bandwidth | `rate × payload bytes` | Both ingress and egress |
| Cache size (hot set) | `hot entities × bytes per entity` | Usually a small % of all data (Pareto behavior is common, verify) |
| Concurrent connections | `rate × average duration` (Little's Law) | Pools, sockets, SSE/WebSocket counts |
| Servers needed | `peak rate ÷ per-server capacity ÷ target utilization` | Use measured per-server capacity; add N+1 |

### Worked Example (illustrative inputs, not facts)
EV fleet: 50,000 swaps/day, each generating ~40 events (state changes, telemetry summaries) = 2,000,000 events/day.
- Average ≈ 2,000,000 ÷ 86,400 ≈ **23 events/s**. With an 8× peak ≈ **185/s**. This is **small**: one PostgreSQL node handles it; no Kafka or sharding needed.
- Storage: 2,000,000 × 300 bytes ≈ 600 MB/day raw; with indexes and overhead say ×3 ≈ 1.8 GB/day ≈ 650 GB/year → partition by month, plan retention.
- If telemetry is separate at 1 sample/10 s from 20,000 batteries: 2,000 samples/s ≈ 173M/day: **this** is where batching, partitioning, and maybe a queue enter the picture.

> **Insight:** estimation tells you *which part* of the system is the scaling problem. Usually one data stream dominates; design for it and keep everything else simple.

---

## 24.7 Trade-offs and Architecture Decision Records (ADRs)

An **ADR** is a short document: *context → options → decision → consequences*. It stops re-arguing old decisions and lets new engineers see the reasoning.

```markdown
# ADR-014: Use RabbitMQ (not Kafka) for swap command processing
Status: Accepted   Date: 2026-03-02   Owners: Platform team

## Context
~200 commands/s peak, need per-message retry with delay, DLQ, priority lanes, ordering per swapId.
Team has RabbitMQ experience; no one operates Kafka.

## Options
1. RabbitMQ + consistent-hash exchange (chosen)  2. Kafka  3. DB-backed queue (SKIP LOCKED)

## Decision
RabbitMQ quorum queues, sharded by swapId, outbox publisher, inbox deduplication.

## Consequences
+ Rich routing/retry model, low ops cost.  - No replay beyond DLQ re-injection; revisit if analytics consumers need history.
Revisit when: sustained > 5k msgs/s or multiple teams need event replay.
```
Always include **"revisit when"**: the trigger that makes the decision wrong.

**Start-simple ladder (growth path):**
1. Modular monolith + one PostgreSQL + good indexes.
2. Add cache/replicas where measured.
3. Add queue + workers for slow/spiky work (outbox).
4. Extract a service only for independent scaling/ownership/deploy needs.
5. Partition, then shard, then specialized stores (columnar, search) only when numbers demand.

---

## 24.8 Product Metrics → System Metrics

| Business metric | System SLI | Alert |
|-----------------|-----------|-------|
| Swap completion rate | `Completed ÷ Started` per hour | Drop vs. baseline |
| Time to swap | p95 of `FinishedAt − StartedAt` | Above SLO |
| Payment success rate | Successful ÷ attempted (excluding user errors) | Fast burn |
| "My money is missing" tickets | Reconciliation mismatches | Any mismatch |
| Notification usefulness | Delivered within X seconds ÷ sent | Oldest queued age |
| Revenue per hour | Sum of settled amounts | Sudden drop = likely outage |

> **Business-metric alerts catch failures technical alerts miss** (e.g., everything "green" but swaps are stuck).

---

## 24.9 Mini Cases: Business Question → Architecture

### Case 1: "Notify the user when their battery is ready"
- *Questions:* what if the notification is late? lost? duplicated? Is it security-critical (OTP) or convenience?
- *Answer:* convenience → at-least-once with dedupe key, delayed retries, TTL so stale notifications aren't sent; separate lane from OTPs. No need for strong consistency or distributed transactions.

### Case 2: "Customers pay instantly from their phones" (InstaPay-style)
- *Questions:* what if money is debited but the credit fails? duplicate submissions? regulator audit? bank connection timeouts?
- *Answer:* ledger with double-entry, idempotency keys, state machine, saga/compensation, reconciliation, append-only audit, strict ordering per account (Part 30).

### Case 3: "Flash sale at midnight"
- *Questions:* is overselling acceptable? is a queue acceptable ("you're in line")?
- *Answer:* absorb with CDN/cache + admission control; atomic stock reservation; queue orders; fast "sold out" (Part 19.7).

### Case 4: "Ops managers want a live fleet dashboard"
- *Questions:* how fresh? which filters? how many users?
- *Answer:* near-real-time summaries, replica/columnar, cache; "as of" timestamp; no load on OLTP (Part 4.4).

---

## 24.10 Product-Thinking Anti-Patterns

| Anti-pattern | Why it hurts | Better |
|--------------|-------------|--------|
| **Resume-driven design** | Technology chosen for learning/prestige | Pick the simplest tool that meets the invariants |
| **Premature microservices** | Distributed complexity before need | Modular monolith first |
| **Copying big-tech architecture** | Their constraints aren't yours | Estimate your own numbers |
| **"Make it scalable" without numbers** | Unbounded effort | Define targets, load test |
| **Ignoring operations** | Unobservable, unmaintainable | Design telemetry and runbooks with the feature |
| **One consistency model everywhere** | Over/under-protecting | Per-flow consistency |
| **No invariants stated** | Can't judge correctness | Write them first |

## 24.11 Senior Thinking Checklist
- Can I state the **business goal** and the **cost of failure** of this flow?
- Have I estimated **average, peak, storage, concurrency**?
- Which **invariants** must hold, and which component enforces each?
- What consistency, latency, and availability does *each flow* need (not the whole system)?
- What is the **simplest design** that satisfies this, and what is the **trigger** to evolve it?
- Who operates this at 3 a.m., and what will they see?

---

