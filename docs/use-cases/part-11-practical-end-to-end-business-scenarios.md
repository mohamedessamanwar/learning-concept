# Part 11 – Practical End-to-End Business Scenarios

> **Related deep dives:** [Part 24 – Product Mindset: From Business Requirement to Architecture](../practice/part-24-product-mindset-from-business-requirement-to-archite.md#part-24--product-mindset-from-business-requirement-to-architecture), [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 37 – Saga Deep Dive: Implementation, Isolation, Compensation and Testing](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#part-37--saga-deep-dive-implementation-isolation-compensation-and-testing)




> These combine many concepts. Read them as **worked reasoning**, not as templates to copy.

## Scenario 1: EV Battery Swapping System

### Requirements
Start Swap → physical battery exchange at a station → Finish Swap → cost release/payment. Operation requests go to station hardware through an external API. Events are published for billing, notifications, analytics.

### Data model

```mermaid
erDiagram
    USERS ||--o{ SWAPS : performs
    STATIONS ||--o{ SWAPS : hosts
    SWAPS ||--|{ BATTERY_TRANSACTIONS : has
    SWAPS ||--o{ OPERATION_REQUESTS : triggers
    SWAPS ||--o{ SWAP_STATUS_HISTORY : records
    SWAPS ||--o| PAYMENTS : settled_by
    SWAPS {
        uuid id PK
        uuid user_id FK
        uuid station_id FK
        text status
        int version
        numeric price_per_kwh_snapshot
        numeric cost_total
    }
    OPERATION_REQUESTS {
        uuid id PK
        uuid swap_id FK
        text type
        text status
        text idempotency_key UK
        int attempts
    }
    OUTBOX_MESSAGES {
        uuid id PK
        text type
        jsonb payload
        timestamptz processed_at
    }
    INBOX_MESSAGES {
        uuid message_id PK
        text consumer
    }
```

**Table boundaries**
- `Swaps` = the business aggregate and state machine. `BatteryTransactions` = physical facts (battery out, battery in).
- `OperationRequests` have their own retry lifecycle, so they get their own table.
- `Payments` has an independent lifecycle (refunds, reconciliation), with a **unique constraint on `swap_id`**.
- `Outbox`/`Inbox` give reliability. `SwapStatusHistory` is append-only.

### Flow

```mermaid
sequenceDiagram
    participant App as Mobile App
    participant API as Swap API
    participant DB as PostgreSQL
    participant MQ as RabbitMQ
    participant W as Worker
    participant ST as Station API (external)
    App->>API: POST /swaps/start (Idempotency-Key)
    API->>DB: TX: insert Swap(Pending), OperationRequest, Outbox(StartRequested)
    API-->>App: 202 Accepted (swapId)
    DB-->>MQ: Outbox publisher publishes StartRequested (key = swapId)
    MQ->>W: StartRequested
    W->>ST: Unlock battery (timeout, retry w/ idempotency key, breaker)
    ST-->>W: OK
    W->>DB: TX: Swap=InProgress, history row, inbox record, outbox(SwapStarted)
    App->>API: POST /swaps/finish
    API->>DB: TX: validate state, Outbox(FinishRequested)
    W->>DB: TX: compute cost, Swap=Completed, Payment(Pending), outbox(SwapFinished)
```

### Handler responsibilities
- **Controller:** HTTP, auth, idempotency header.
- **Start/Finish handlers:** orchestrate: load aggregate → call entity method → write outbox → commit.
- **`Swap` entity:** state machine (`Pending → InProgress → Completed|Failed|Cancelled`).
- **`CostCalculator` strategy:** pricing rules (pure).
- **`StationGateway`:** external API client with resilience pipeline.
- **Worker:** executes slow work (station call, payment) outside the request.

### The reasoning behind key decisions

| Concern | Decision | Why |
|---------|----------|-----|
| Idempotency | Idempotency key on request + unique constraint on `OperationRequests.idempotency_key` | Mobile retries on flaky networks |
| Ordering | Partition/shard by `swapId`; entity state machine; version column | `FinishSwap` must not run before `StartSwap` |
| Finish arrives early | Handler sees `Pending`, throws retry-later with delay (not an immediate requeue loop) | Tolerates reordering without blocking the queue |
| Station API timeout | Retry with same idempotency key; breaker; mark OperationRequest `Failed` after N attempts | Station may have executed the command despite the timeout |
| Atomicity | State change + outbox row in one transaction | No lost events |
| Money | Payment in own table, unique per swap, provider idempotency key, reconciliation job | Avoid double charge |
| Failure recovery | Stuck `InProgress` swaps older than N minutes picked up by a recovery job | Crash mid-flow |
| Observability | `SwapId` in every log, trace ID in message headers, alert on oldest pending outbox + DLQ | Debug across async hops |

## Scenario 2: Notification System (millions of users)

```mermaid
flowchart LR
    E[Event / campaign trigger] --> API[Notification API]
    API --> T[(Templates)]
    API --> N[(Notifications)]
    API --> OB[(Outbox)]
    OB --> MQ[[Broker: fan-out topics]]
    MQ --> FO[Fan-out workers<br/>expand audience in pages]
    FO --> MQ2[[Per-channel queues<br/>push / sms / email]]
    MQ2 --> PW[Push workers<br/>batch + rate limit]
    MQ2 --> SW[SMS workers]
    MQ2 --> EW[Email workers]
    PW --> FCM[FCM / APNs]
    PW --> UN[(UserNotifications<br/>partitioned by time)]
```

| Concern | Approach |
|---------|----------|
| Templates | Versioned; notification stores `template_id + version + payload`, rendering at send time |
| Fan-out | One campaign message → fan-out workers read the audience in **keyset pages** and enqueue per-user (or per-batch) messages; never load millions of users into memory |
| Batching | Push providers accept batches (e.g., hundreds of tokens per call): batch to cut round trips |
| Rate limiting | Per provider limit, shared via Redis or per-queue concurrency; honor `429/Retry-After` |
| Retry | Exponential backoff + jitter for transient errors; invalid token = permanent failure (delete the token, no retry) |
| Delivery tracking | `UserNotifications.status` (`Queued/Sent/Delivered/Failed`) updated in batches; delivery receipts via webhooks |
| Idempotency | Unique `(notification_id, user_id, channel)` so retries don't double-send |
| Ordering | Mostly unnecessary; per-user ordering only for state-like notifications |
| DB scalability | `UserNotifications` is append-heavy: partition by month, narrow rows, batched inserts, archive old partitions, read via keyset pagination |
| Priority | Separate queues: OTP/security > transactional > marketing, so a campaign never delays OTPs |
| Expiry | TTL for time-sensitive notifications (OTP), no TTL for receipts |

**Simplest suitable version:** a single queue + one worker pool + one table is fine up to modest volume. Add fan-out stages, per-channel queues and partitioning when volume or provider limits demand it.

## Scenario 3: High-Volume Dashboard (50M transactions)

| Layer | Decision |
|-------|----------|
| Indexing | `(station_id, created_at)`, `(created_at)` (BRIN if naturally ordered); covering index for hot widgets |
| Partitioning | Monthly range partitions by `created_at` if retention/maintenance justify |
| Read isolation | Dashboard reads from a **replica**, never the OLTP primary |
| Aggregation | `station_hourly_stats` / `daily_stats` tables built incrementally (trailing window, idempotent upserts) |
| Near-real-time | Current hour from live query on a narrow indexed range, merged with pre-aggregated history |
| Caching | Redis with 15 to 60 s TTL for common filter presets; single-flight on rebuild |
| Materialized view | Good for 1 to 5 fixed aggregates refreshed every few minutes (`REFRESH ... CONCURRENTLY`) |
| Columnar DB | Justified only if users slice by many dimensions ad hoc **and** summary tables can't answer sub-second **and** data is append-only |
| Freshness | Display "as of" timestamp; define the freshness SLA with the business |

```mermaid
flowchart TD
    Q{Fixed set of widgets?} -- Yes --> S[Summary tables + cache]
    Q -- No, ad-hoc slicing --> R{Over ~100M rows and<br/>summary tables too slow?}
    R -- No --> S2[Replica + indexes + MV]
    R -- Yes --> C[ClickHouse fed from outbox/CDC]
```

## Scenario 4: External API Integration

**Task:** `POST /quotes` needs data from a pricing API (500 ms typical), a tax API (200 ms), a fraud API (800 ms, optional), and an inventory DB.

```csharp
public async Task<QuoteResult> BuildQuoteAsync(QuoteRequest req, CancellationToken ct)
{
    using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
    cts.CancelAfter(TimeSpan.FromSeconds(3));                      // overall budget for this operation

    var inventory = _inventory.GetAsync(req.Items, cts.Token);       // independent → start together
    var pricing   = _pricing.GetPricesAsync(req.Items, cts.Token);
    var fraud     = GetFraudScoreOrDefaultAsync(req, cts.Token);     // optional → fallback inside

    await Task.WhenAll(inventory, pricing, fraud);
    var tax = await _tax.CalculateAsync(pricing.Result, req.Address, cts.Token);   // depends on pricing → after

    return _calculator.Build(inventory.Result, pricing.Result, tax, fraud.Result);
}
```

| Concern | Decision |
|---------|----------|
| Sequential vs. parallel | Pricing/inventory/fraud independent → parallel; tax depends on pricing → sequential after |
| Latency | ≈ max(parallel group) + tax, rather than the sum of all |
| Timeout | Per-call (1 to 2 s) inside an overall 3 s budget |
| Retry | Only idempotent reads, 1 to 2 attempts with jitter |
| Circuit breaker | Per dependency; fraud API breaker opening must not affect pricing |
| Fallback | Fraud: default "unknown/medium" score + flag for async review (safe). Pricing: **no** fallback to stale price unless business accepts it |
| Partial failure | Return `503` for required parts; degrade optional parts; include a `warnings` field |
| Idempotency | If the quote creation writes data, require an idempotency key |
| Tracing | Trace span per dependency; log elapsed ms and status per call |

---

