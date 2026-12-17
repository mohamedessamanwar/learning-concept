# Part 23 – Incident Case Library: Diagnose, Mitigate, Fix, Prevent

> **Related deep dives:** [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability), [Part 32 – Terminology Map, Senior Ladder and Question Bank](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md#part-32--terminology-map-senior-ladder-and-question-bank)




> **How to use this part:** each case is a realistic production failure that combines concepts from earlier parts. Cover the answer, read the **signals**, and try to name the root cause before reading on. The goal is pattern recognition: **the same few failure shapes appear again and again** in different domains.
>
> Each case lists: **Signals** (what telemetry shows) → **Root cause** → **Mitigate now** (stop the bleeding) → **Permanent fix** → **Prevention** (alert/test/design rule) → **Cross-domain twin**.

```mermaid
flowchart LR
    A[Signals] --> B[Root cause hypothesis]
    B --> C[Verify with a second signal]
    C --> D[Mitigate first]
    D --> E[Permanent fix]
    E --> F[Prevention: alert, test, design rule]
```

---

## Case 1: Double Charge After a Timeout and Retry

| | |
|---|---|
| **Signals** | A few customers report two charges. Logs show `HttpRequestException: timeout` followed by a successful retry. Retry counter elevated that day. Payment provider shows two distinct charges with different request IDs |
| **Root cause** | Retry policy on a non-idempotent `POST /charge` without an idempotency key. The first request succeeded at the provider but the response was lost (**unknown outcome**) |
| **Mitigate now** | Disable automatic retry for the charge call; run a reconciliation query between our `payments` and the provider's list; refund duplicates |
| **Permanent fix** | Generate an **idempotency key per business operation** (e.g., per swap/order) and send it on every attempt; unique constraint `(provider, idempotency_key)`; on timeout **query status first** instead of blind retry |
| **Prevention** | Code-review rule: no retry on unsafe verbs without a key; metric `payment_duplicate_detected_total`; scheduled reconciliation with alert on mismatches |
| **Twin** | *Familiar:* duplicate `UnlockBattery` command after station-API timeout (harmless if idempotent, costly if it triggers a physical action twice). *New:* bank transfer, ride fare capture |

## Case 2: Scaling Out Consumers Made the Queue Worse

| | |
|---|---|
| **Signals** | Queue depth and oldest-message age rising; autoscaler adds consumers; DB CPU and lock waits spike; `Timeout while getting a connection from the pool`; error and retry rates rise; throughput **drops** |
| **Root cause** | The bottleneck was the **database**, not consumers. More consumers = more concurrent DB work = more contention. Retries added more load (feedback loop) |
| **Mitigate now** | Cap/scale down consumers to the level where DB latency was healthy; lower prefetch/concurrency; pause low-priority queues |
| **Permanent fix** | Batch writes (one transaction per N messages), add missing indexes, reduce per-message queries, bound concurrency by DB pool math (`instances × concurrency ≤ pool`), set autoscaler `max` from downstream capacity |
| **Prevention** | Autoscale on queue age but **cap by downstream limits**; dashboard linking queue age with DB waits/pool wait; load test with realistic DB size |
| **Twin** | *New:* order-fulfillment workers overloading a warehouse API; thumbnail workers saturating object-storage rate limits |

## Case 3: Cache Stampede After Redis Restart

| | |
|---|---|
| **Signals** | Right after a Redis failover/restart: cache hit ratio → ~0, DB CPU 100%, API latency and 5xx spike, then slow recovery; many identical queries in `pg_stat_statements` |
| **Root cause** | Cold cache + synchronized misses on hot keys (no single-flight, same TTL for many keys) |
| **Mitigate now** | Rate-limit cache rebuilds/shed non-essential traffic; temporarily raise TTLs; serve stale where safe |
| **Permanent fix** | **Single-flight** per key, TTL **jitter**, serve-stale-while-revalidate, warm hottest keys on startup, circuit breaker around Redis so DB isn't swamped, replicas sized for degraded mode |
| **Prevention** | Failover drills measuring DB load with an empty cache; alert on hit-ratio collapse |
| **Twin** | *New:* product-page cache before a flash sale; CDN purge-all on deploy |

## Case 4: "My Update Disappeared" (Replica Lag)

| | |
|---|---|
| **Signals** | Support tickets: user updates profile/starts swap, next screen shows old data, refresh later fixes it. Replica lag graph shows spikes during batch jobs |
| **Root cause** | Read-after-write routed to a lagging replica |
| **Mitigate now** | Route that flow to the primary; kill or reschedule the heavy batch causing lag |
| **Permanent fix** | Consistency-aware routing (read-your-writes via recent-write marker or primary), lag-based replica ejection, separate analytics replica from user-facing replica |
| **Prevention** | Replica lag alert; contract test: "write then read" scenarios; document which endpoints may use replicas |
| **Twin** | *New:* e-commerce order confirmation page showing "no orders yet"; social post not visible after publishing |

## Case 5: Kafka Rebalance Storm / Consumer Keeps Getting Kicked

| | |
|---|---|
| **Signals** | Consumer lag grows in sawtooth pattern; logs show repeated rebalances and "max poll interval exceeded"; duplicate processing reports; CPU normal |
| **Root cause** | A handler (or batch) sometimes takes longer than `max.poll.interval.ms` (slow downstream call), so the member is evicted, partitions reassigned, uncommitted work replayed → duplicates and repeated stalls |
| **Mitigate now** | Increase `max.poll.interval.ms` temporarily, reduce `max.poll.records`, pause the slow downstream path |
| **Permanent fix** | Bound handler time with timeouts; move slow work off the poll loop (per-partition worker channels with pause/resume); cooperative-sticky + static membership; idempotent handlers |
| **Prevention** | Alert on rebalance count and lag growth; handler duration histogram; chaos test with slow dependency |
| **Twin** | *Familiar:* RabbitMQ consumer exceeding ack timeout → redelivery. *New:* telemetry processor blocked on a slow enrichment API |

## Case 6: Poison Message Blocks a Partition (Head-of-Line Blocking)

| | |
|---|---|
| **Signals** | One partition/queue shows zero progress while others flow; same offset/message ID repeats in error logs; lag for that partition grows linearly |
| **Root cause** | A malformed or unexpected message is retried in place forever (or requeued to the head) |
| **Mitigate now** | Manually dead-letter the message (copy to DLQ with metadata, commit/ack past it) |
| **Permanent fix** | Error classification (permanent vs. transient), **bounded retries with backoff, then DLQ**, schema validation at the boundary, tolerant reader |
| **Prevention** | DLQ depth alert; per-message-type failure metrics; replay tool with safeguards |
| **Twin** | *New:* a payment webhook with an unknown enum value after the provider upgrades its API |

## Case 7: Thread Pool Starvation After a "Small" Change

| | |
|---|---|
| **Signals** | After a release, p95 latency jumps while CPU stays low; `ThreadPool Queue Length` climbing; thread count slowly increasing; DB and Redis look idle; timeouts everywhere |
| **Root cause** | A new code path used `.Result` on an async call (sync-over-async) inside request handling; blocked threads exhausted the pool |
| **Mitigate now** | Roll back; temporarily raise minimum threads only as a stopgap |
| **Permanent fix** | `await` end-to-end; analyzers to flag `.Result/.Wait()`; review lock usage |
| **Prevention** | Dashboards with thread-pool metrics; load test in CI/staging; canary release gated on latency |
| **Twin** | *Any* ASP.NET Core service; same shape with blocking Redis/HTTP/file calls |

## Case 8: Connection Pool Exhausted Because of an External Call Inside a Transaction

| | |
|---|---|
| **Signals** | Intermittent "pool exhausted" errors under moderate load; DB has many sessions `idle in transaction`; DB CPU low; external API latency elevated |
| **Root cause** | Transaction opened, then a 1 to 3 s external HTTP call executed before commit; connections held during network waits |
| **Mitigate now** | Reduce concurrency; temporarily raise pool (with DB capacity check); add `idle_in_transaction_session_timeout` |
| **Permanent fix** | Call the external API **before** opening the transaction or after commit (use outbox/worker); keep DB scopes short |
| **Prevention** | Code-review checklist item; metric on transaction duration; `idle in transaction` alert |
| **Twin** | *New:* order service calling a tax API mid-transaction; ride service calling maps API while holding a lock |

## Case 9: FinishSwap Processed Before StartSwap After Adding a Second Consumer

| | |
|---|---|
| **Signals** | New error: "swap not in progress" appearing right after consumer scale-out; messages succeed on retry; only some swaps affected; correlates with consumer count > 1 |
| **Root cause** | Competing consumers on a single queue break per-swap order; the system had implicitly relied on one consumer |
| **Mitigate now** | Scale back to one active consumer (single-active-consumer) or enable delayed retry for "not yet started" |
| **Permanent fix** | Ordering key = `swapId` (consistent-hash queues / Kafka key), state machine + version guard, defer-and-retry with delay for early arrivals |
| **Prevention** | Design review question "what is the ordering key?"; test with ≥2 consumers and injected reordering |
| **Twin** | *New:* `Deposit` vs `Withdraw` ordering per account; `LabelCreated` vs `Delivered` per shipment |

## Case 10: SSE Streams Die Every 60 Seconds and Clients Reconnect in Waves

| | |
|---|---|
| **Signals** | Open-connection graph sawtooths; reconnect rate spikes every minute; backend CPU periodic spikes; users see progress freeze then jump; LB logs show 60 s idle timeouts |
| **Root cause** | Proxy/LB idle timeout closed quiet streams; no heartbeat; clients reconnected in sync without jitter and without cursor, causing replay load |
| **Mitigate now** | Raise LB idle timeout on the SSE route; add heartbeat comments |
| **Permanent fix** | Heartbeat < shortest idle timeout; `id:`/`Last-Event-ID` resume from Redis Stream; client backoff + jitter; snapshot fallback when cursor too old; disable proxy buffering |
| **Prevention** | Metric for reconnect rate; synthetic SSE probe; documented timeout inventory per hop |
| **Twin** | *New:* WebSocket-based trading UI behind a cloud load balancer; live order tracking |

## Case 11: Outbox Publisher Stalls, and Events Arrive Hours Late

| | |
|---|---|
| **Signals** | Downstream systems (billing, notifications) lag; broker looks healthy; `outbox_pending_messages` and **oldest pending age** climbing; publisher logs quiet or repeating one error; outbox table large |
| **Root cause** | Publisher stuck on a bad row (serialization error) at the head of the `ORDER BY created_at` batch, retrying forever and blocking the rest |
| **Mitigate now** | Mark the bad row as failed/quarantined; restart publisher |
| **Permanent fix** | Per-row error handling (increment `attempts`, move to a failed state after N), batch continues past failures, backoff, cleanup of processed rows (partition/delete in batches) |
| **Prevention** | Alert on oldest pending outbox age; synthetic event end-to-end probe |
| **Twin** | *Any* service using the outbox pattern |

## Case 12: One Giant Tenant Overloads a Single Shard/Partition

| | |
|---|---|
| **Signals** | One Kafka partition lag or one shard CPU saturated while others idle; one tenant/device ID dominates the key distribution; p99 latency for that tenant only |
| **Root cause** | Shard/partition key concentrates a very high-volume entity (hot key) |
| **Mitigate now** | Throttle that tenant; move them to a dedicated partition/shard/consumer; temporary rate limit |
| **Permanent fix** | Better key design (composite key / salting when ordering allows), dedicated lanes for large tenants, per-tenant quotas |
| **Prevention** | Partition/shard skew dashboards; capacity review for top tenants |
| **Twin** | *New:* a celebrity account in a social feed; a marketplace seller with flash-sale traffic |

## Case 13: Retry Storm After a Dependency Recovers

| | |
|---|---|
| **Signals** | Partner API recovers but immediately collapses again; our outbound request rate shows large synchronized bursts; many instances log retries at the same seconds; breaker flaps |
| **Root cause** | Fixed-delay retries without jitter across many instances and queues, no retry budget, breaker thresholds too sensitive |
| **Mitigate now** | Lower consumer concurrency; open breaker manually; rate-limit outbound calls |
| **Permanent fix** | Exponential backoff **with jitter**, retry budgets, bounded concurrency per dependency (bulkhead), half-open probes limited, `Retry-After` honored |
| **Prevention** | Retry-rate metrics; chaos test of dependency recovery |
| **Twin** | *New:* thousands of mobile apps retrying after an outage; webhook senders retrying together |

## Case 14: A Dashboard Query Takes Down the Primary

| | |
|---|---|
| **Signals** | Periodic latency spikes on the core API; `pg_stat_activity` shows a long aggregation over the 50M-row table; buffer cache hit ratio drops; WAL/IO high; spikes coincide with business-hour report usage |
| **Root cause** | OLAP-style aggregation running on the OLTP primary, evicting hot pages and consuming I/O/CPU |
| **Mitigate now** | Cancel the query; restrict dashboard concurrency; move to replica |
| **Permanent fix** | Summary tables/materialized views, analytics replica or columnar store, statement timeouts for reporting roles, cache with single-flight |
| **Prevention** | Separate DB roles/pools with limits; alert on long-running queries on the primary |
| **Twin** | *New:* finance month-end reports on the order database |

## Case 15: Redis Pub/Sub Message Lost During Deploy → Stuck Order

| | |
|---|---|
| **Signals** | A handful of orders stay "processing" forever after a deployment; no errors; logs show the event was published once |
| **Root cause** | A critical state-change event was sent via Redis Pub/Sub; the subscriber was restarting and missed it (no persistence) |
| **Mitigate now** | Run a repair script for stuck orders |
| **Permanent fix** | Use outbox + durable queue/stream for business events; keep Pub/Sub only for UI hints; add a **stuck-entity reaper** that re-drives old `processing` rows |
| **Prevention** | Design rule: "Pub/Sub is never the only path for a business-critical event"; stuck-entity metric and alert |
| **Twin** | *Familiar:* swap stuck `InProgress` because a completion event was missed |

---

## Cross-Case Failure Shapes

| Shape | Cases | Core lesson |
|-------|-------|-------------|
| **Unknown outcome** | 1, 13 | A timeout isn't failure: use idempotency + status checks |
| **Scaling into a bottleneck** | 2, 12, 14 | Find the saturated resource before adding capacity |
| **Synchronized behavior** | 3, 10, 13 | Add jitter, single-flight, staggering |
| **Hidden coupling to ordering** | 6, 9 | Make ordering explicit, keyed, and guarded by state machines |
| **Resource held too long** | 7, 8 | Short scopes; never block threads; never hold DB across I/O |
| **Weak delivery guarantee used for critical data** | 15 | Match tool durability to the stakes |
| **Silent stall** | 11, 15, 5 | Measure **age/freshness**, not only error counts |
| **Consistency expectations vs. replicas/caches** | 4, 3 | Declare which reads may be stale |

## Incident Habits

1. **Mitigate first, then root-cause**, with telemetry preserved.
2. **Write the timeline** (what changed, when, what signals fired or didn't).
3. For every incident, add **one detection improvement** (alert/metric) and **one prevention** (test/design rule).
4. Keep **runbooks** next to alerts; practice them (game days, failover drills).
5. **Blameless reviews**: ask "what made this failure easy to cause and hard to see?"

---

