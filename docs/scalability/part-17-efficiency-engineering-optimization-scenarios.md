# Part 17 – Efficiency Engineering & Optimization Scenarios

> **Related deep dives:** [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity), [Part 26 – .NET Runtime Internals: Garbage Collector, Memory, Thread Pool and Throughput Tuning](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#part-26--net-runtime-internals-garbage-collector-memory-thread-pool-and-throughput-tuning), [Part 36 – Streaming Data from the Database to the Front End](../realtime/part-36-streaming-data-from-the-database-to-the-front-end.md#part-36--streaming-data-from-the-database-to-the-front-end)




> **How to read:** each scenario shows the smell, the better design, **why it is better**, the costs of the better design, and the checklist. Remember: **fix data volume and round trips first; micro-optimizations last.**

---

## Scenario A: Database Calls Inside a Loop

### Before
```csharp
public async Task ApplyPromotionAsync(List<Guid> swapIds, CancellationToken ct)
{
    foreach (var id in swapIds)                                   // 5,000 ids
    {
        var swap = await _db.Swaps.FindAsync(new object[] { id }, ct);   // round trip 1
        swap!.Discount = 0.1m;
        await _db.SaveChangesAsync(ct);                                  // round trip 2 + commit
    }
}
// ≈ 10,000 round trips and 5,000 commits
```

### After (set-based)
```csharp
public async Task ApplyPromotionAsync(List<Guid> swapIds, CancellationToken ct)
{
    foreach (var chunk in swapIds.Chunk(1_000))                               // bounded batch size
    {
        await _db.Swaps.Where(s => chunk.Contains(s.Id) && s.Status == SwapStatus.Pending)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Discount, 0.1m), ct);   // 1 statement per chunk
    }
}
```

| Aspect | Before | After |
|--------|--------|-------|
| Round trips | 2 × N | N / chunk size |
| Latency | Sum of all trips | A handful of trips |
| Transaction boundary | One commit per item (partial progress, many commits) | One statement per chunk (atomic per chunk) |
| Memory | Tracks entities in the change tracker (grows) | None loaded |
| Partial failure | Hard to know where it stopped (non-idempotent) | Chunk-level; idempotent predicate (`Status = Pending`) makes reruns safe |

**Costs:** bypasses entity-level domain rules/interceptors (verify that's acceptable), larger chunks hold locks longer.
- **Familiar:** mark thousands of `OperationRequests` expired. **New:** apply a price change to all `OrderItems` in a sale, or flag expired inventory reservations.
- **Checklist:** can the rule be expressed in SQL? is the predicate idempotent? batch size configurable? lock duration acceptable?

---

## Scenario B: Multiple Independent External APIs

Need: profile (A, ~200 ms), loyalty (B, ~500 ms), recommendations (C, ~900 ms, optional).

| Approach | Total latency | Notes |
|----------|---------------|-------|
| Sequential | ≈ A + B + C | Simple, but sums every latency and every failure risk |
| Parallel (`WhenAll`) | ≈ max(A, B, C) | Overlaps waits; needs timeouts and failure policy |
| Bounded concurrency | ≈ max within limit | For *many* calls (e.g., 200 items) so you don't flood a provider |

(Latencies above are illustrative inputs to the arithmetic, not measurements.)

```csharp
public async Task<HomeModel> LoadAsync(Guid userId, CancellationToken ct)
{
    using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
    cts.CancelAfter(TimeSpan.FromSeconds(2.5));                            // overall budget

    var profileT = _profile.GetAsync(userId, cts.Token);                    // required
    var loyaltyT = TryAsync(() => _loyalty.GetAsync(userId, cts.Token));    // optional with fallback
    var recsT    = TryAsync(() => _recs.GetAsync(userId, cts.Token));       // optional with fallback

    await Task.WhenAll(profileT, loyaltyT, recsT);

    return new HomeModel(
        profileT.Result,                                                    // required: its failure fails the call
        loyaltyT.Result ?? LoyaltyInfo.Unavailable,
        recsT.Result ?? Array.Empty<Recommendation>(),
        degraded: loyaltyT.Result is null || recsT.Result is null);
}

private async Task<T?> TryAsync<T>(Func<Task<T>> f) where T : class
{
    try { return await f(); }
    catch (Exception ex)      // optional dependency: log, count, and degrade instead of failing the request
    { _log.LogWarning(ex, "Optional dependency failed"); return null; }
}
```
- **Partial failures:** classify dependencies **required vs. optional**; return partial results with a `degraded` flag; never fabricate data for required parts.
- **Timeouts:** per-call timeouts (≤ overall budget); the slowest optional call must not hold the response hostage (cancel at budget).
- **Familiar:** swap start needs user, wallet, station availability. **New:** travel-booking page aggregating flights, hotels, weather.
- **Caveat:** parallel increases *peak* load on dependencies; with many concurrent users use bulkheads/limits.

---

## Scenario C: Large Payload

| Approach | Behavior | Cost |
|----------|----------|------|
| **Return everything** | Whole table/graph as JSON | Memory, CPU, bandwidth, slow first byte, client freezes |
| **Projection** | Only needed fields | Smaller payload, index-only scans possible |
| **Pagination (keyset)** | Fixed-size pages | More requests, constant per-page cost; no random jump |
| **Streaming** | `IAsyncEnumerable`/NDJSON, first bytes early | Constant memory; partial data on failure; client must handle incremental parse |
| **Compression** | Brotli/gzip for text | CPU for bytes; useless for already-compressed data |

```csharp
// Large export combining projection + streaming + compression
app.UseResponseCompression();
app.MapGet("/exports/transactions", (AppDbContext db, DateTime from, CancellationToken ct) =>
    Results.Stream(async stream =>
    {
        await using var writer = new StreamWriter(stream);
        await foreach (var t in db.Transactions.AsNoTracking()
            .Where(t => t.CreatedAt >= from).OrderBy(t => t.Id)
            .Select(t => new { t.Id, t.Amount, t.CreatedAt }).AsAsyncEnumerable().WithCancellation(ct))
        {
            await writer.WriteLineAsync(JsonSerializer.Serialize(t));            // NDJSON, one object per line
        }
    }, "application/x-ndjson"));
```
**Decision:** UI screens → projection + keyset pagination. File-like exports → streaming (or a background job producing a file with a download link). Mobile/slow links → add compression and delta updates.
- **Familiar:** Battery transaction history screen vs. monthly CSV export. **New:** video platform watch-history list vs. analytics export.
- **Failure:** mid-stream failure leaves truncated data: append a trailer/checksum or produce files via a job and verify completion.

---

## Scenario D: Slow Consumer

**Symptoms:** queue depth and oldest-message age rising, DB busy or an external API slow, retries increasing.

```mermaid
flowchart TD
    A[Queue depth growing] --> B{Where is time spent per message?}
    B -- DB writes --> C[Batch writes / fix indexes / reduce per-message queries]
    B -- External API --> D[Bounded concurrency + rate limit + breaker]
    B -- CPU --> E[Optimize / scale instances]
    C --> F[Re-measure]
    D --> F
    E --> F
    F --> G{Still behind?}
    G -- Yes --> H[Backpressure to producers,<br/>load shedding for low priority,<br/>separate queues by priority]
    G -- No --> I[Healthy]
```

| Lever | When | Caution |
|-------|------|---------|
| **Batch processing** | Each message does a small DB write | Bigger blast radius on failure; idempotent handlers |
| **Consumer concurrency** | Waiting on I/O | Bounded by pool/downstream limits; breaks ordering |
| **More instances / partitions** | CPU-bound or already bounded | Limited by partitions (Kafka) and DB capacity |
| **Backpressure** | Producers can slow | Producers must handle rejection/slowdown |
| **Load shedding / TTL** | Old messages worthless (OTP, location pings) | Never for financial events |
| **Priority queues** | Mixed criticality | More queues to operate |

```csharp
// Batch consume: one commit per N messages or per T milliseconds
await foreach (var batch in _reader.ReadBatchesAsync(maxItems: _opt.BatchSize, maxWait: TimeSpan.FromMilliseconds(_opt.BatchMaxWaitMs), ct))
{
    using var scope = _scopes.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await ApplyIdempotentlyAsync(db, batch, ct);          // inbox check + bulk upsert in one transaction
    await _reader.AckAsync(batch, ct);                     // ack only after commit
}
```
- **Familiar:** telemetry/notification consumers. **New:** order-fulfillment consumer behind a slow warehouse API.
- **Checklist:** per-message cost known? concurrency ≤ DB/API limits? oldest-age alert? shedding policy defined?

---

## Scenario E: Dashboard with Millions of Records

| Option | Freshness | Query speed | Complexity | Use when |
|--------|-----------|-------------|------------|----------|
| **Live aggregation** | Real-time | Slow at scale | Lowest | Small data/rare use |
| **Materialized view** | Refresh interval | Fast | Low | Few fixed aggregates; staleness fine |
| **Background aggregation (summary tables)** | Minutes (or near-real-time with incremental) | Fast | Medium | Known dimensions; incremental jobs |
| **Redis caching** | TTL | Fastest for repeats | Medium (invalidation, key design) | Same dashboard requested repeatedly |
| **Columnar DB** | Seconds to minutes (via stream/ETL) | Fast for ad-hoc | High | Ad-hoc slicing over 100M+ rows |

```mermaid
flowchart LR
    TX[(PostgreSQL OLTP)] -->|outbox/CDC| MQ[[Broker]]
    MQ --> AGG[Incremental aggregator<br/>idempotent upserts]
    AGG --> SUM[(Summary tables)]
    TX --> REP[(Read replica)]
    UI[Dashboard] --> API[Dashboard API]
    API --> RC[(Redis, short TTL<br/>single-flight rebuild)]
    RC -.miss.-> SUM
    API -.current hour.-> REP
```
**Combine:** historical hours from summary tables + the **current hour** from a narrow live query; cache both; display "as of". Escalate to a columnar store only when ad-hoc dimensional queries remain too slow.
- **Familiar:** station revenue/swap counts. **New:** high-volume analytics platform (clickstream) where users slice by dozens of dimensions → columnar is justified earlier.

---

## Scenario F: Long-Running Business Operation

Example: "Settle all swaps for a fleet customer for the month and email an invoice" (can take minutes).

| Approach | Behavior | Problems |
|----------|----------|----------|
| **Hold the HTTP request open** | Client waits | Proxy/browser timeouts (often 30 to 120 s), thread/connection held, lost on instance restart, no retry |
| **Background job (in-process)** | `202` + job in a hosted service | Lost on crash if only in memory; needs persistence |
| **Message broker + worker** | Durable command, retried, scalable | More moving parts |
| **Webhook callback** | Notify an external caller when finished | Caller must expose an endpoint; delivery retries needed |
| **SSE progress updates** | Browser sees live progress | Needs resume/replay; connection management |

### Combined, Reliable Architecture

```mermaid
sequenceDiagram
    participant UI as Angular
    participant API as REST API
    participant DB as PostgreSQL
    participant MQ as RabbitMQ
    participant W as Worker
    participant RS as Redis Stream
    participant SSE as SSE endpoint
    UI->>API: POST /settlements (Idempotency-Key)
    API->>DB: TX: Job(Pending) + Outbox(StartSettlement)
    API-->>UI: 202 Accepted {jobId, statusUrl}
    DB-->>MQ: Outbox publisher → StartSettlement (key=jobId)
    UI->>SSE: GET /jobs/{id}/events
    MQ->>W: StartSettlement
    loop per chunk (idempotent, resumable)
        W->>DB: process chunk, update job progress/checkpoint
        W->>RS: XADD progress
        RS-->>SSE: new event
        SSE-->>UI: progress (id: n)
    end
    W->>DB: Job=Completed (+ outbox: SettlementCompleted)
    W-->>UI: (final event) + email/webhook callback via outbox consumer
    UI->>API: GET /jobs/{id} (source of truth)
```

**Design rules**
1. **The job row in the DB is the source of truth**; SSE is only a convenience view.
2. Work is **chunked and checkpointed** (resumable after crash); chunks are **idempotent**.
3. **Idempotency key** on creation (no duplicate jobs); unique constraint on `(customer, period)`.
4. **Progress events** carry increasing IDs; clients **resync from `GET /jobs/{id}`** on reset.
5. **Completion notification** (email/webhook) goes through the **outbox**, with retries.
6. **Timeouts/stuck-job detection:** a recovery job re-enqueues jobs with no heartbeat for N minutes.
7. **Concurrency control:** bounded workers; per-customer ordering if needed.

- **Familiar:** finishing swap + settlement + notification chain. **New:** video upload → transcode → publish; bank statement generation; large report export.
- **Same:** `202 + job + progress + final state`. **Different:** video transcoding is CPU-heavy (dedicated worker pool), while settlement is I/O/DB-heavy (bounded DB concurrency).

---

