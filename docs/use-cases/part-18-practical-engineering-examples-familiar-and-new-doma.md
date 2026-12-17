# Part 18 – Practical Engineering Examples: Familiar and New Domains

> **Related deep dives:** [Part 24 – Product Mindset: From Business Requirement to Architecture](../practice/part-24-product-mindset-from-business-requirement-to-archite.md#part-24--product-mindset-from-business-requirement-to-architecture), [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 32 – Terminology Map, Senior Ladder and Question Bank](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md#part-32--terminology-map-senior-ladder-and-question-bank), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability)




> **Why this part exists:** knowledge that only works in one domain is fragile. The same engineering problems repeat across industries with different **stakes** (money, safety, user experience) and different **tolerances** (staleness, loss, duplication). Practice recognizing the **underlying shape** of a problem, then adjust the solution to the stakes.

Throughout Parts 12 to 17, each major concept paired a **familiar** example (EV swapping, ASP.NET Core, RabbitMQ, Redis Streams, Angular + SSE, PostgreSQL) with a **new** one. This part consolidates them and gives you a method for transferring ideas.

---

## 18.1 The Transfer Method

```mermaid
flowchart LR
    A[Familiar problem<br/>e.g. FinishSwap before StartSwap] --> B[Extract the shape<br/>ordering per aggregate]
    B --> C[Find the same shape elsewhere<br/>PaymentCompleted before PaymentCreated]
    C --> D[Adjust to stakes<br/>money: reconciliation + constraints]
    D --> E[Write the design rule<br/>never trust arrival order]
```

Four questions to transfer any design:
1. **What is the aggregate/unit of consistency?** (swap, order, account, trip, device)
2. **What is the cost of loss, duplication, delay, and staleness here?**
3. **Who controls timing, and can they retry or reorder?**
4. **What is the source of truth, and how do we repair drift?**

---

## 18.2 Concept Map: Familiar ↔ New

| Concept | Familiar (your context) | New domain example | Same underlying shape | What differs |
|---------|------------------------|--------------------|----------------------|--------------|
| **Normalization / snapshots** | Swap stores `price_per_kwh_snapshot` | E-commerce order item stores `unit_price_at_purchase` | Historical facts must not change when reference data changes | Retention/legal requirements differ |
| **Status vs. flags** | `Swap` status machine | Ride `Trip` status; Order `Pending→Paid→Shipped` | Process = status + transitions | Number and reversibility of states |
| **Outbox** | Swap state change + `SwapFinished` event | Order placed + `OrderPlaced` event | State and event must commit together | Event consumers: billing vs. fulfillment vs. analytics |
| **Idempotency** | Start/Finish operation keys | Payment authorization keys; bank transfer IDs | Same request twice = one effect | Financial stakes require provider keys + ledger uniqueness |
| **Ordering** | Start before Finish per swap | Deposit before withdrawal per account; trip lifecycle per trip | Order per aggregate, not global | Banking needs strict, audited ordering |
| **Webhook** | Station vendor callbacks | Payment gateway, shipping carrier | Third party initiates, retries, reorders | Money → reconciliation mandatory |
| **Burn rate** | Speed at which an error budget is being consumed relative to the SLO window |
| **Cell-based architecture** | Independent full-stack "cells" serving subsets of tenants to contain failures |
| **Claim check** | Store a large payload elsewhere and send only a reference in the message |
| **Error budget** | `1 − SLO`; allowed unreliability over a window |
| **Exemplar** | A trace ID attached to a metric sample, linking a spike to a concrete trace |
| **Fencing token** | Monotonic number issued with a lock so the protected resource can reject stale holders |
| **Hash slot (Redis Cluster)** | One of 16,384 key partitions distributed across cluster nodes |
| **Hot key / hot partition** | A key or partition receiving disproportionate traffic and saturating one node |
| **ISR (in-sync replicas)** | Kafka replicas that are caught up with the partition leader |
| **PEL (pending entries list)** | Redis Streams list of delivered-but-unacked entries per consumer |
| **Read-your-writes** | Guarantee that a user sees their own recent write |
| **SLI / SLO** | A measured service-quality ratio / the target for it |
| **Tail sampling** | Deciding which traces to keep after they complete (keep errors and slow ones) |
| **Universal Scalability Law** | Model showing throughput can flatten or fall as workers increase due to contention and coherence costs |
| **ADR** | Architecture Decision Record: context, options, decision, consequences, revisit trigger |
| **Amdahl's law** | Maximum speedup from parallelism is limited by the serial fraction of the work |
| **Blast radius** | How much of the system a single failure can affect |
| **Bloat (MVCC)** | Dead row versions occupying space until vacuum reclaims them |
| **Compensating transaction** | A new action that semantically undoes an earlier completed step in a saga |
| **Double-entry ledger** | Every movement recorded as balanced debit and credit entries that sum to zero |
| **Dual write** | Changing two systems in sequence without a shared transaction, risking inconsistency |
| **Event time vs. processing time** | When something happened vs. when the system saw it |
| **Failover / fencing** | Promoting a standby / preventing the old primary from accepting writes (avoids split brain) |
| **Generational GC** | Garbage collection that separates young (frequently collected) and old objects |
| **HOT update** | Heap-only tuple update: new row version stays on the page without touching indexes |
| **High watermark (Kafka)** | Highest offset replicated to all in-sync replicas; consumers read only up to it |
| **Invariant** | A statement that must always be true in the business domain |
| **LOH (Large Object Heap)** | .NET heap area for objects of about 85 KB or more, collected with Gen 2 |
| **LSM tree** | Write-optimized storage: memtable + immutable sorted files merged by compaction |
| **Micro-batch** | Stream processing implemented as very small, frequent batches |
| **Page cache** | OS memory used to cache file data, making repeated disk reads RAM-speed |
| **Quorum** | A majority of nodes (⌊N/2⌋ + 1) required to agree or accept an operation |
| **Raft** | Consensus algorithm using leader election and majority-replicated logs |
| **Reconciliation** | Comparing records between systems to detect and repair drift |
| **Saturation** | Work waiting because a resource is fully busy (queues forming) |
| **SPOF** | Single point of failure: a component whose failure stops the function |
| **Split brain** | Two nodes both acting as primary and accepting divergent writes |
| **State machine** | Defined states and allowed transitions governing an entity's lifecycle |
| **Stream processing** | Continuous computation over unbounded events with state and windows |
| **Unknown outcome** | A timeout where the operation may or may not have succeeded; requires status query/idempotency |
| **Watermark (streaming)** | Assertion that no events older than a time will arrive, letting windows close |
| **WAL** | Write-ahead log: sequential durability log used for recovery and replication |
| **Working set** | The data (and indexes) actively used; should fit in RAM for good performance |
| **Zero-copy** | Sending file data to the network without copying through user space (used by Kafka) |
| **Backpressure chain** | A slow consumer slowing every upstream hop through full buffers instead of exhausting memory |
| **Channel (AMQP)** | Lightweight virtual connection multiplexed inside one TCP connection |
| **Committed offset** | The next offset a consumer group will read after a restart |
| **Config knob / kill switch** | A named, bounded setting or flag that changes behavior without a code deploy |
| **Multiplexing** | Carrying many logical streams over a single connection |
| **NDJSON** | Newline-delimited JSON: one JSON object per line, ideal for streaming |
| **Pivot step** | The saga step after which the process must complete (point of no return) |
| **Selectivity / cardinality estimate** | Fraction of rows a predicate keeps / the optimizer's predicted row count |
| **Semantic lock** | Application-level pending state that blocks conflicting actions during a saga |
| **Tombstone (saga)** | Marker recording a cancellation so a late original message is ignored |
| **SSE + Redis Streams** | Angular swap progress | Order tracking; live auction price feed | Cursor-based resume, replay window | Auctions need strict sequencing and snapshots |
| **WebSocket** | Operator console | Ride-sharing driver app; collaborative editing | Two-way real-time with resync | Location updates can drop; edits cannot |
| **gRPC** | Swap → Billing tariff calls | Matching ↔ Pricing in ride-sharing | Internal, high-frequency, typed | Streaming for live pricing vs. unary tariffs |
| **Bulk operations** | `COPY` for telemetry | IoT sensor ingestion; ledger batch posting | One round trip for many rows | Ledger entries must be all-or-nothing |
| **Partitioning** | `Transactions` by month | Clickstream events by day; payments by month | Time-based pruning and retention | Regulatory retention for banking (years) |
| **Dashboard / OLAP** | Station revenue dashboard | Video platform engagement analytics | Pre-aggregate; maybe columnar | Cardinality and ad-hoc dimensions much higher |
| **Rate limiting** | Station vendor API quota | Payment gateway or maps API quota | Respect provider limits | Cost per call and penalties differ |
| **Circuit breaker + fallback** | Vendor API outage → queue ops | Recommendations down → trending list | Stop hammering, degrade | Fallback legality: never fake authorization/payment |
| **Bulkhead** | Isolate vendor API calls | Isolate checkout from catalog | One slow dependency must not starve others | Priority differs: checkout is revenue-critical |
| **Backpressure / load shedding** | Slow telemetry consumer | Black Friday order spikes; streaming start-up surges | Bound the queue, shed low priority | What is "low priority" is business-specific |
| **Long-running ops** | Finish swap + settlement | Video transcode; statement generation | `202 + job + progress + final state` | CPU-bound vs. I/O-bound workers |
| **Reconnection / resume** | Consumer & SSE reconnect | Live sports scores; trading feed | Reconnect ≠ replay ≠ resume | Loss tolerance differs |

---

## 18.3 Worked Cross-Domain Walk-Throughs

### E-commerce Order Processing (New)

```mermaid
flowchart LR
    C[Customer] -->|POST /orders + Idempotency-Key| API
    API --> DB[(Orders + OrderItems<br/>+ Outbox)]
    DB --> MQ[[Broker]]
    MQ --> INV[Inventory reservation worker]
    MQ --> PAY[Payment worker → gateway]
    PAY -- webhook --> WH[Webhook API → inbox → queue]
    MQ --> SHIP[Fulfillment worker]
    MQ --> NOTI[Notification worker]
```
- **Same as swapping:** aggregate = order; state machine; outbox; idempotency; per-order ordering (`PaymentCompleted` before `Ship`).
- **Different:** inventory is a **contended resource** (many orders, same SKU): use atomic `UPDATE stock SET qty = qty - @n WHERE qty >= @n` or reservations with expiry, and **saga compensation** (release stock if payment fails).

### Ride-Sharing (New)
- **Driver location updates:** IoT-like stream: high volume, last-write-wins, **loss tolerant**, partition by `driverId`, store latest in Redis (TTL), not every point in OLTP.
- **Trip lifecycle:** strict per-trip state machine and ordering; payments via gateway with idempotency.
- **Rider app:** WebSocket/SSE for driver position and ETA with resync after reconnect.
- **Same as swapping:** device telemetry + operation lifecycle. **Different:** matching is latency-critical and geospatial; surge pricing needs fresh aggregates.

### Banking Transactions (New)
- **Ledger:** append-only entries, double-entry, unique transaction/idempotency IDs; balances derived or maintained atomically with constraint `balance >= 0`.
- **Ordering:** per account; use `SELECT ... FOR UPDATE` or optimistic version on the account row; never "eventual" for balance checks.
- **Failure:** unknown outcome after timeout → **query status**, never blindly retry.
- **Same as payments in swapping:** idempotency and reconciliation. **Different:** regulatory audit, immutability, stricter consistency (CP), no "approximate" fallbacks.

### Video Streaming Platform (New)
- **Upload → transcode (CPU-bound) → publish:** long-running job pattern, dedicated CPU workers, chunked + resumable.
- **Playback telemetry:** huge event volume → Kafka → columnar store; **loss-tolerant**, sampled.
- **Entitlement check:** strongly consistent, no fallback for DRM.
- **Same as notification/telemetry systems:** fan-out and batching. **Different:** egress bandwidth and CDN caching dominate cost.

### Inventory Management (New)
- **Contention:** many writers on the same row → atomic updates, optimistic concurrency, reservation tables with TTL, idempotent adjustments.
- **Multi-warehouse sync:** events with versions, reconciliation job.
- **Same as battery availability counts:** counters need atomic updates and periodic reconciliation. **Different:** stock oversell has a financial/customer-trust cost; battery availability errors cause operational friction.

### IoT Device Telemetry (New)
- **Ingest:** MQTT/HTTP → broker → batch consumers → `COPY` into partitioned tables; latest-state table with version guard.
- **Out-of-order readings:** `WHERE updated_at < EXCLUDED.updated_at` upsert.
- **Backpressure:** bounded channels; drop-oldest policy for non-critical readings.
- **Same as battery telemetry:** exactly the same. **Different:** scale (millions of devices) may justify Kafka and time-series/columnar stores sooner.

### High-Volume Analytics Platform (New)
- **Pipeline:** events → Kafka → stream processor/aggregator → ClickHouse → API with caching.
- **Late data:** watermark + trailing-window reprocessing; idempotent upserts.
- **Same as station dashboards:** pre-aggregation + freshness SLA. **Different:** ad-hoc query diversity makes columnar nearly mandatory.

---

## 18.4 Stakes Matrix: Same Pattern, Different Tolerance

| Dimension | Low stakes (location pings, trending lists, chat) | High stakes (payments, ledgers, entitlements, unlock authorizations) |
|-----------|--------------------------------------------------|----------------------------------------------------------------------|
| Loss | Often acceptable | Never acceptable → durable, outbox |
| Duplication | Usually harmless | Must be prevented → idempotency keys + unique constraints |
| Ordering | Latest wins | Strict per aggregate |
| Staleness | Seconds fine | Must be current or fail |
| Fallback | Cached/default OK | Fail closed or queue |
| Consistency | Eventual | Strong where money/authority is decided |
| Retries | Aggressive OK | Only with idempotency |
| Verification | Logs/metrics | Reconciliation jobs + audit trail |

> **Design habit:** before choosing a pattern, place the operation on this spectrum. Many designs fail because a **low-stakes pattern** was used for a **high-stakes operation** (e.g., Redis Pub/Sub for payment events) or a **high-stakes pattern** was over-applied to a low-stakes one (distributed transactions for notification counters).

---

## 18.5 Practice Prompts (Think Before Reading Solutions)

1. *Familiar:* A swap's `FinishSwap` arrives twice 50 ms apart on different consumers. What guarantees a single cost charge? *(New twin: two `RefundRequested` webhooks for one order.)*
2. *Familiar:* Angular loses the SSE stream for 3 minutes. How does it recover with no gaps and no dupes? *(New twin: live order tracker during a subway ride.)*
3. *Familiar:* Vendor station API is slow (8 s). What protects unrelated endpoints? *(New twin: tax API slowdown during checkout.)*
4. *New:* A ride-sharing driver app sends GPS every second from 200k drivers. What do you store, where, and what can you drop?
5. *New:* Black Friday: orders arrive 30× faster than the payment gateway allows. Which patterns apply, in what order?
6. *Familiar + New:* In both, which operations are idempotent *by nature* and which need keys?

For each, answer using: **shape → stakes → source of truth → failure → recovery**.

---

