# Part 10 – Decision-Making Cheat Sheets

> **Related deep dives:** [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability), [Part 31 – Real-Time Delivery Lab: WebSocket vs. Server-Sent Events (and the Alternatives)](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#part-31--real-time-delivery-lab-websocket-vs-server-sent-events-and-the-alternatives), [Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md#part-39--scalability-levers-config-driven-design-and-the-technique--benefit-matrix)




> Every comparison answers: **when A, when B, why, trade-offs, watch-outs.** None of these says "X is better"; they say "X is better *when*".

## 10.1 Normalization vs. Denormalization

| | Normalize | Denormalize |
|---|---|---|
| Choose when | Data changes, must stay consistent, write-heavy | Reads are hot and JOIN-heavy, or value is a historical snapshot |
| Why | One source of truth | Fewer JOINs, simpler reads |
| Trade-off | More JOINs | Copies can drift; writes touch several places |
| Watch out | Missing FK indexes | Who keeps the copy in sync? |

## 10.2 Boolean vs. Enum/Status vs. Separate Table

```mermaid
flowchart TD
    A[Property] --> B{Has attributes, history,<br/>or many values?}
    B -- Yes --> C[Separate table]
    B -- No --> D{More than 2 states<br/>or has transitions?}
    D -- Yes --> E{Changes with deployments<br/>or by admins at runtime?}
    E -- Deployments --> F[Enum / status + CHECK]
    E -- Runtime --> G[Lookup table + FK]
    D -- No --> H[Boolean, but expect it to grow]
```

## 10.3 API Call vs. Message Broker, and Sync vs. Async

| | API call (sync) | Broker (async) |
|---|---|---|
| Choose when | Caller needs the result now; low volume; simple | Work is slow/spiky/retry-prone; caller doesn't need result immediately |
| Why | Simplest, immediate error feedback | Decouples time and rate, absorbs spikes |
| Trade-off | Coupled availability and latency | Eventual results, duplicates, ordering, ops cost |
| Watch out | Cascading timeouts | Poison messages, DLQ, lag, idempotency |

## 10.4 Sequential vs. Parallel vs. Bulk

| | Sequential | Parallel (bounded) | Bulk |
|---|---|---|---|
| Choose when | Steps depend on each other, or order matters | Independent calls to different/rate-tolerant targets | Many rows to the same DB/endpoint |
| Why | Simplicity, determinism | Overlaps waiting time | Pays fixed cost once |
| Trade-off | Slowest | Pool/rate-limit pressure, ordering lost | Memory, long transactions, partial failure handling |
| Watch out | N+1 | Unbounded `WhenAll` | Batch size, lock duration |

## 10.5 Redis vs. Database, Cache vs. Read Replica

| | Redis | Database | Read replica |
|---|---|---|---|
| Choose when | Hot, rebuildable, short-lived data; counters; locks | Source of truth, relational integrity | Heavy reads that tolerate lag; reports |
| Trade-off | Can be stale/lost; extra dependency | Slower under heavy reads | No write scaling; lag; reads still cost DB CPU |
| Cache vs. replica | Cache avoids the query entirely for repeat reads | Replica runs the query elsewhere | Use cache for *repeated identical* reads, replica for *varied heavy* reads |

## 10.6 View vs. Materialized View, PostgreSQL vs. ClickHouse

| | View | Materialized view | PostgreSQL | ClickHouse |
|---|---|---|---|---|
| Choose when | Simplify SQL/security | Expensive aggregate, staleness OK | OLTP, transactions, moderate analytics | 100M+ rows, ad-hoc aggregations, append-only |
| Trade-off | No speedup | Refresh cost, staleness | Analytics slows at scale | Another system; weak updates/transactions |

## 10.7 Replication vs. Sharding

| | Replication | Sharding |
|---|---|---|
| Solves | Read scale, availability | Write/storage scale |
| Costs | Lag, failover care | Cross-shard queries, rebalancing, ops burden |
| Try first? | Yes (after indexes/cache/partitioning) | Last resort |

## 10.8 Retry vs. Fallback

| | Retry | Fallback |
|---|---|---|
| Choose when | Transient failure, idempotent operation | Dependency unavailable but a safe substitute exists |
| Trade-off | More load and latency | Stale/default data; incorrect business behavior if misused |
| Watch out | Retry storms, duplicates | Fallback for money/auth decisions |

Use both: retry briefly → circuit breaker opens → fallback.

## 10.9 RabbitMQ vs. Kafka

| | RabbitMQ | Kafka |
|---|---|---|
| Choose when | Task queues, routing, per-message ack/retry/DLQ, delayed retry | Event streaming, replay, many independent consumers, high throughput |
| Ordering | Per queue (fragile with many consumers) | Per partition (by key) |
| Watch out | Requeue breaks ordering; queue growth | Partition count planning; consumer ≤ partitions; offset commit semantics |

## 10.10 BackgroundService (consumer) vs. Scheduled Job

| | BackgroundService / consumer | Scheduled job (Hangfire/Quartz/cron) |
|---|---|---|
| Trigger | Event/message or continuous loop | Time |
| Choose when | React to work as it arrives | Periodic maintenance, aggregation, cleanup |
| Watch out | Graceful shutdown, reconnection | Overlapping runs (use locks), missed runs, running on every instance |

## 10.11 Strategy vs. Factory vs. Direct DI

| | Direct DI | Strategy | Factory/Resolver |
|---|---|---|---|
| Choose when | One implementation | Multiple interchangeable algorithms | Selection needs runtime data or non-trivial logic |
| Trade-off | Least flexible | More classes | Another place that knows all variants |
| Watch out | `if/switch` growing | Strategies with different failure semantics | Service-locator abuse |

## 10.12 Communication Pattern Quick Pick (full version in Part 12)

| Need | Start with |
|------|-----------|
| Client asks, needs answer | REST |
| Internal service-to-service, strongly typed, streaming | gRPC |
| External provider tells you something happened | Webhook → ack fast → queue |
| Server pushes updates to browser (one-way) | SSE |
| Two-way real-time | WebSocket |
| Guaranteed async work | Broker + worker |

---

