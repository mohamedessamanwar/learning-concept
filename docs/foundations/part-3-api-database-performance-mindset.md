# Part 3 – API & Database Performance Mindset

> **Related deep dives:** [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity), [Part 26 – .NET Runtime Internals: Garbage Collector, Memory, Thread Pool and Throughput Tuning](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#part-26--net-runtime-internals-garbage-collector-memory-thread-pool-and-throughput-tuning), [Part 27 – Database Internals: How Things Work Inside](../databases/part-27-database-internals-how-things-work-inside.md#part-27--database-internals-how-things-work-inside), [Part 36 – Streaming Data from the Database to the Front End](../realtime/part-36-streaming-data-from-the-database-to-the-front-end.md#part-36--streaming-data-from-the-database-to-the-front-end)




> **The central idea:** response time is mostly the **sum of waiting**. Waiting on the network, on the database, on other services. CPU time inside your C# code is usually the smallest slice. Optimize the number and size of the waits first.

---

## 3.1 Number of Calls and Latency

### 1. The Problem

An endpoint "works fine" in development (everything on localhost, ~0.1 ms per call). In production, the database is 1–2 ms away and the external API is 80 ms away. The same code now takes seconds.

### 2. The Mental Model

> **Total latency ≈ (number of sequential round trips × cost per round trip) + processing time + payload transfer time.**

Rough orders of magnitude (same region, healthy system):

| Operation | Typical cost |
|-----------|--------------|
| In-process method call | nanoseconds |
| Redis `GET` (same network) | ~0.2–1 ms |
| PostgreSQL simple indexed query (incl. round trip) | ~1–5 ms |
| Complex query on a large table | 10 ms – seconds |
| HTTP call to another internal service | 5–50 ms |
| HTTP call to a third-party API | 50–500+ ms |
| Cross-region call | 80–300 ms |

These are ballpark figures, not guarantees. **Measure your own system.**

The lesson: **a call you can remove is worth more than a function you can optimize.**

### 3. Where the Time Goes

| Component | What it adds | How to reduce |
|-----------|--------------|---------------|
| Number of API calls | N × (network + remote processing) | Combine, batch, cache, or parallelize |
| Number of DB calls | N × round trip | Single query, JOIN, batch, `IN (...)` |
| Network round trips | Latency × hops | Co-locate services, reduce hops |
| Serialization / deserialization | CPU + allocations, grows with payload | Smaller DTOs, `System.Text.Json` source generators, binary formats for internal traffic |
| Payload size | Transfer time + memory | Field selection, pagination, compression |
| DB execution time | Query plan quality | Indexes, query shape |
| Connection pooling | Waiting for a free connection when pool is exhausted | Right-size pool, shorter transactions, avoid holding connections during HTTP calls |
| Parallel vs sequential | Sum vs max of independent waits | `Task.WhenAll` for independent calls, within limits |

### 4. Three Scenarios Compared

**Scenario A: 20 sequential DB calls**

```csharp
public async Task<DashboardDto> GetAsync(Guid userId, CancellationToken ct)
{
    var user   = await _db.Users.FindAsync(userId);                          // 1
    var swaps  = await _db.Swaps.Where(s => s.UserId == userId).ToListAsync(ct); // 2
    foreach (var s in swaps)                                                 // N calls
    {
        s.Station = await _db.Stations.FindAsync(s.StationId);
        s.Batteries = await _db.BatteryTransactions.Where(b => b.SwapId == s.Id).ToListAsync(ct);
    }
    // ...
}
```

**Scenario B: One optimized query**

```csharp
var result = await _db.Swaps
    .Where(s => s.UserId == userId)
    .OrderByDescending(s => s.StartedAt)
    .Take(20)
    .Select(s => new SwapSummaryDto
    {
        Id = s.Id,
        StationName = s.Station.Name,
        Cost = s.Cost,
        BatteryCount = s.BatteryTransactions.Count()
    })
    .ToListAsync(ct);
```

**Scenario C: Independent calls in parallel**

```csharp
var userTask    = _users.GetAsync(userId, ct);         // external API, 80 ms
var walletTask  = _wallet.GetBalanceAsync(userId, ct); // external API, 100 ms
var promoTask   = _promos.GetActiveAsync(userId, ct);  // external API, 60 ms

await Task.WhenAll(userTask, walletTask, promoTask);   // total ≈ 100 ms, not 240 ms
```

```mermaid
gantt
    title Latency comparison (illustrative, same region)
    dateFormat  X
    axisFormat %L ms
    section A: 20 sequential DB calls
    query 1  :a1, 0, 3
    query 2  :a2, 3, 6
    query 3  :a3, 6, 9
    queries 4 to 20 :a4, 9, 60
    section B: one query
    single query :b1, 0, 8
    section C: 3 API calls in parallel
    API 1 :c1, 0, 80
    API 2 :c2, 0, 100
    API 3 :c3, 0, 60
```

| | A: sequential | B: one query | C: parallel |
|-|---------------|--------------|-------------|
| Latency | Sum of all calls | One round trip + query time | Max of calls |
| DB connections held | Long | Short | Several at once |
| Complexity | Low (but wrong) | Medium (query design) | Medium (error handling) |
| Best when | Never, for N unknown | Data lives in one DB | Calls are **independent** and to **different** systems |
| Danger | N+1, slow under load | Huge JOIN blowup, huge row count | Overloading a shared resource, partial failures |

### 5. When Each Approach Is Appropriate

```mermaid
flowchart TD
    A[I need data from multiple places] --> B{Same database?}
    B -- Yes --> C{Can it be expressed as one query or a few set-based queries?}
    C -- Yes --> D[One query / JOIN / projection]
    C -- No --> E[A few set-based queries, not per-row queries]
    B -- No --> F{Does call 2 need the result of call 1?}
    F -- Yes --> G[Sequential: unavoidable; consider caching the first result]
    F -- No --> H[Parallel with Task.WhenAll, with timeouts]
```

**Sequential is correct when:** step 2 needs step 1's output, or order matters for correctness.

**Parallel is wrong when:**
- Calls hit the **same database** through the **same DbContext** (EF Core `DbContext` is **not thread-safe**; never run two queries on the same instance concurrently).
- The downstream has a **rate limit** or low concurrency capacity.
- You launch unbounded parallelism for N items (see 3.2 and 6.2).
- One failing call should cancel the others, and you haven't handled it.

### 6. Why Round Trips Beat Micro-Optimizations

Spending a day shaving 0.2 ms off a LINQ expression is dwarfed by one avoided 2 ms round trip. If an endpoint does 15 round trips of 3 ms each (45 ms), reducing to 3 round trips (9 ms) cuts latency by 36 ms. Under load, it also frees connections, reduces DB CPU, and lowers tail latency.

**Under concurrency it gets worse:** if each request holds a pooled connection during 15 sequential queries, a pool of 100 connections supports far fewer concurrent requests than with 3 queries. This is how "it was fast in testing" becomes "the whole API is timing out."

### 7. Serialization & Payload

- JSON serialization of 10,000 objects costs CPU and allocates memory (and may trigger garbage collections that pause **all** requests).
- Returning an entity graph (with navigation properties) can create circular references and unexpectedly large payloads.
- Use **DTOs**, **source-generated** `System.Text.Json`, and **pagination**.

```csharp
[JsonSerializable(typeof(SwapSummaryDto))]
[JsonSerializable(typeof(List<SwapSummaryDto>))]
internal partial class AppJsonContext : JsonSerializerContext { }

builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.TypeInfoResolverChain.Insert(0, AppJsonContext.Default));
```

### 8. Connection Pooling

```mermaid
flowchart LR
    R1[Request 1] --> P{{Connection pool: max 100}}
    R2[Request 2] --> P
    R3[Request ...] --> P
    R101[Request 101] -. waits .-> P
    P --> DB[(PostgreSQL)]
```

- Pool exhaustion = requests **queue waiting for a connection** → timeouts, even if the DB is idle.
- **Never hold a connection while calling an external API.** Open the transaction late, close it early.
- Total connections = (app instances × pool size). PostgreSQL has a hard `max_connections`. 20 pods × 100 pool = 2,000 connections: too many. Use **PgBouncer** or a smaller pool.

```text
Host=db;Database=app;Maximum Pool Size=30;Minimum Pool Size=5;Timeout=15;Command Timeout=30
```

### 9. Failure Scenarios

| Scenario | What happens | Mitigation |
|----------|--------------|------------|
| One of 3 parallel calls hangs | `Task.WhenAll` waits forever | Per-call timeout + `CancellationToken` |
| One of 3 fails | `WhenAll` throws only the first exception when awaited | Inspect each task; decide partial vs total failure |
| 20 sequential calls under load | Pool exhaustion, cascading timeouts | Reduce calls, shorten transactions |
| Parallel calls overwhelm a downstream | Downstream throttles or crashes | Semaphore / bulkhead (Part 7) |

### 10. Tricks & Tips

- **Count the awaits.** In code review, count `await` on I/O inside a request path. Over ~5 deserves a question.
- **Suspect anything inside a loop that touches I/O.**
- **Log the duration of every outbound call**; you cannot optimize what you cannot see.
- Prefer **set-based** operations (`WHERE id = ANY(@ids)`) over per-item operations.
- Set **timeouts on everything**; defaults are often infinite or very long (`HttpClient.Timeout` default is 100 s).

### 11. When NOT to Optimize

- The endpoint is called 10 times a day and responds in 300 ms.
- You haven't measured. Profile first.
- Collapsing calls would force you to merge two services' data models into one query (coupling cost > latency cost).

---

## 3.2 Bulk Operations vs. Loops

### 1. The Problem

```csharp
foreach (var item in items)               // 10,000 items
{
    await repository.InsertAsync(item);   // 10,000 round trips + 10,000 commits
}
```

At 2 ms per round trip: **20 seconds**, 10,000 transactions, 10,000 WAL flushes, and a connection held the whole time.

### 2. The Mental Model

> **Each database call has a fixed overhead (network, parsing, transaction, commit/fsync) independent of how much work it does.** Batching shares that overhead across many rows.

```mermaid
flowchart LR
    subgraph Loop
      A1[row 1] --> N1[round trip + commit]
      A2[row 2] --> N2[round trip + commit]
      A3[row N] --> N3[round trip + commit]
    end
    subgraph Batch
      B1[rows 1..1000] --> M1[one round trip + one commit]
    end
```

### 3. Options (Ordered Roughly From Simple to Fast)

| Technique | Use for | EF Core / PostgreSQL notes |
|-----------|---------|----------------------------|
| `AddRange` + single `SaveChangesAsync` | Hundreds to a few thousand inserts | EF Core batches statements into fewer round trips automatically. Change tracking cost grows with entity count. |
| `ExecuteUpdateAsync` / `ExecuteDeleteAsync` (EF Core 7+) | Updating/deleting rows matching a condition **without loading them** | One SQL statement; no tracking. |
| Raw SQL with `unnest` / `ANY` | Batch update/insert by id list | Very efficient with PostgreSQL arrays. |
| `INSERT ... ON CONFLICT` | Upsert in bulk | Idempotent re-runs. |
| Npgsql **binary `COPY`** | Millions of rows, import/ETL | Fastest by far. Bypasses EF; little validation. |
| Third-party bulk libraries (e.g., EFCore.BulkExtensions) | Convenience for large inserts/updates | Evaluate licensing and behavior. |
| Batch API requests | External APIs that support batch endpoints | Fewer HTTP calls; check limits. |

### 4. Implementation Examples

**Batch insert with chunking (memory-safe):**

```csharp
const int BatchSize = 1000;
foreach (var chunk in items.Chunk(BatchSize))
{
    _db.AddRange(chunk);
    await _db.SaveChangesAsync(ct);
    _db.ChangeTracker.Clear();     // important: stops memory growth from tracked entities
}
```

**Update without loading:**

```csharp
// Mark all old pending requests as expired: one statement, zero entities loaded
var affected = await _db.OperationRequests
    .Where(r => r.Status == OperationStatus.Pending && r.CreatedAt < cutoff)
    .ExecuteUpdateAsync(s => s
        .SetProperty(r => r.Status, OperationStatus.Expired)
        .SetProperty(r => r.UpdatedAt, now), ct);
```

**Delete in batches (avoid huge transactions):**

```csharp
int deleted;
do
{
    deleted = await _db.Database.ExecuteSqlInterpolatedAsync($@"
        DELETE FROM notification
        WHERE id IN (
            SELECT id FROM notification
            WHERE created_at < {cutoff}
            ORDER BY id
            LIMIT 5000
        )", ct);
    await Task.Delay(100, ct);    // be nice to the DB / replication
} while (deleted > 0);
```

**PostgreSQL bulk update from a list using `unnest`:**

```sql
UPDATE battery AS b
SET soc_percent = v.soc
FROM unnest(@ids::uuid[], @socs::numeric[]) AS v(id, soc)
WHERE b.id = v.id;
```

**Binary COPY for very large imports:**

```csharp
await using var conn = new NpgsqlConnection(cs);
await conn.OpenAsync(ct);
await using var writer = await conn.BeginBinaryImportAsync(
    "COPY telemetry (battery_id, ts, soc, temp) FROM STDIN (FORMAT BINARY)", ct);
foreach (var t in readings)
{
    await writer.StartRowAsync(ct);
    await writer.WriteAsync(t.BatteryId, NpgsqlDbType.Uuid, ct);
    await writer.WriteAsync(t.Timestamp, NpgsqlDbType.TimestampTz, ct);
    await writer.WriteAsync(t.Soc, NpgsqlDbType.Numeric, ct);
    await writer.WriteAsync(t.Temp, NpgsqlDbType.Numeric, ct);
}
await writer.CompleteAsync(ct);
```

**Upsert (idempotent):**

```sql
INSERT INTO daily_swap_stats (station_id, day, swap_count)
VALUES (@station, @day, @count)
ON CONFLICT (station_id, day)
DO UPDATE SET swap_count = daily_swap_stats.swap_count + EXCLUDED.swap_count;
```

### 5. How Batch Size Affects Behavior

```mermaid
flowchart LR
    S[Small batches
    10-50 rows] -->|"many round trips,
    low memory"| X[Slow overall]
    M["Medium batches
    500-5000 rows"] -->|"good balance"| Y[Usually the sweet spot]
    L["Huge batches
    100k+ rows"] -->|"memory, long locks,
    big WAL, long rollback"| Z[Risky]
```

| Batch size | Pros | Cons |
|------------|------|------|
| Too small | Easy rollback | Round-trip overhead dominates |
| Medium (hundreds–low thousands) | Balanced | Needs tuning per workload |
| Too large | Fewest round trips | Memory pressure, long locks, PostgreSQL parameter limit (~65,535 bound params per statement), long transactions, replica lag |

> **Tip:** make batch size **configurable** and tune with real measurements. The best value differs by row width and hardware.

### 6. Partial Failures and Transaction Boundaries

Decide the **semantics** up front:

| Semantics | Meaning | Implementation |
|-----------|---------|----------------|
| **All-or-nothing** | Either every item succeeds or none | One transaction around the whole batch (bounded size!) |
| **Per-batch atomicity** | A chunk succeeds or fails together | Transaction per chunk; record which chunks succeeded |
| **Best effort** | Each item independent | Per-item try/catch, collect failures, report |

```csharp
var failures = new List<(Item Item, string Error)>();
foreach (var chunk in items.Chunk(500))
{
    try
    {
        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        _db.AddRange(chunk);
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }
    catch (DbUpdateException ex)
    {
        _db.ChangeTracker.Clear();
        // fall back: retry the chunk row by row to isolate the bad row(s)
        foreach (var item in chunk)
            await TryInsertSingleAsync(item, failures, ct);
    }
}
```

**Make bulk operations re-runnable (idempotent):** use `ON CONFLICT DO NOTHING/UPDATE` or natural keys, so retrying after a crash doesn't duplicate rows.

### 7. Avoid Loading Huge Datasets Into Memory

| Bad | Better |
|-----|--------|
| `var all = await db.Orders.ToListAsync();` then filter in C# | Filter in SQL (`Where`) |
| Load 5M rows to update one column | `ExecuteUpdateAsync` |
| Export 10M rows with `ToList()` | Stream: `AsAsyncEnumerable()`, `AsNoTracking()`, write as you read |
| Process everything in one pass | Keyset-paginated batches |

```csharp
await foreach (var row in _db.Swaps.AsNoTracking()
                   .Where(s => s.StartedAt >= from && s.StartedAt < to)
                   .AsAsyncEnumerable().WithCancellation(ct))
{
    await writer.WriteLineAsync(Format(row));   // constant memory
}
```

### 8. Performance Impact

| Metric | Loop of N | Batched |
|--------|-----------|---------|
| Round trips | N | N / batch size |
| Commits (fsync) | N | N / batch size |
| Connection hold time | Long | Short |
| Memory | Low per step | Higher per batch |
| Lock duration | Short, many | Longer, few (watch it) |

### 9. When Bulk Is Unsafe or Inappropriate

- **Per-item business validation is required** and each item can have different side effects (e.g., charging a card per item).
- **Per-item ordering** matters and bulk would reorder.
- **Triggers or domain events** per entity are required (bulk APIs often skip EF interceptors and entity events).
- **Locking**: a giant `UPDATE` can lock many rows and block other transactions. Batch + small delays.
- **Replication lag:** very large write bursts delay replicas.
- Bulk insert that bypasses constraints you rely on: confirm what is still enforced (database constraints are, application validation is not).

### 10. Tricks & Tips

- **Calling an API per item?** Check whether the provider offers a batch endpoint, then chunk by their documented limit.
- If you must call per item (no batch API), use **bounded parallelism**, not an unbounded `Task.WhenAll(items.Select(...))`.

```csharp
await Parallel.ForEachAsync(items,
    new ParallelOptions { MaxDegreeOfParallelism = 8, CancellationToken = ct },
    async (item, token) => await _client.SendAsync(item, token));
```

- Always `ChangeTracker.Clear()` or use `AsNoTracking()` in large loops.
- Measure with realistic data volumes: a bulk method that is fast on 1,000 rows may behave differently at 10 million.

### 11. When NOT to Use Bulk Operations

- Small, infrequent operations (a handful of rows). Simplicity wins.
- When you need EF Core's change tracking, concurrency tokens, or domain events per entity.
- When failure of one item must immediately stop dependent items.

---

## 3.3 API Design & Payload Optimization

### 1. The Problem

A mobile client downloads a 2 MB JSON response to display ten rows, on a 3G connection. The server serializes thousands of unused fields. The database fetched all columns, including a large blob.

### 2. The Mental Model

> **Every byte travels through four stages: read from DB → materialize in memory → serialize → travel over the network → deserialize on the client.** Waste at any stage multiplies.

```mermaid
flowchart LR
    DB[(DB: read columns)] --> M[Materialize objects]
    M --> S[Serialize JSON]
    S --> N[Network transfer]
    N --> C[Client parse]
```

### 3. Techniques

| Technique | Solves | Notes |
|-----------|--------|-------|
| **DTOs** | Over-exposing entities, circular refs, accidental leaks of internal fields | Map explicitly. Project in the query with `.Select(...)`. |
| **Avoid over-fetching** | Large unused columns | Select only needed columns. |
| **Avoid under-fetching** | Client has to make N follow-up calls | Provide a view-oriented endpoint (a "screen" DTO) or `?include=`. |
| **Pagination** | Unbounded result sizes | **Always** paginate list endpoints. Enforce a **max page size**. |
| **Filtering** | Returning irrelevant rows | Server-side filters. Validate allowed filters (and index them!). |
| **Sorting** | Client-side sort of big data | Allow only **whitelisted** sort fields that have indexes. |
| **Field selection** (`?fields=id,name`) | Different clients need different fields | Useful, but increases complexity and cache variants. |
| **Compression** (gzip/brotli) | Large text payloads | Cheap CPU for large JSON; useless for tiny payloads or already-compressed content. |
| **Request batching** | Many small calls | Batch endpoint: `POST /batch` or GraphQL-style queries. |
| **Response caching** | Repeated identical reads | HTTP cache headers, ETag, CDN, output cache. |

### 4. Pagination Choices

| Style | Good for | Weakness |
|-------|----------|----------|
| **Offset/limit** (`?page=5&size=20`) | Small tables, admin UIs with page numbers | Slow for deep pages (database scans and discards offset rows); inconsistent when data changes |
| **Keyset / cursor** (`?after=<cursor>`) | Large tables, feeds, infinite scroll | No "jump to page 500"; requires stable ordering on indexed column(s) |

```csharp
// Keyset pagination: stable and index-friendly
var rows = await _db.Swaps
    .Where(s => s.UserId == userId &&
               (s.StartedAt < cursor.StartedAt ||
               (s.StartedAt == cursor.StartedAt && s.Id < cursor.Id)))
    .OrderByDescending(s => s.StartedAt).ThenByDescending(s => s.Id)
    .Take(pageSize + 1)                        // fetch one extra to know if there is a next page
    .Select(s => new SwapListItemDto(s.Id, s.StartedAt, s.Cost))
    .ToListAsync(ct);
```

(See 4.1 for why OFFSET degrades on large tables.)

### 5. Example: Cost of Transferring Data

| Response | Rows | Size | Mobile 4G (~10 Mbit/s effective) |
|----------|------|------|----------------------------------|
| Full entities, no pagination | 5,000 | ~4 MB | ~3 seconds download, plus parsing |
| DTO, paginated | 20 | ~6 KB | ~5 ms |
| Same but gzip | 20 | ~2 KB | ~2 ms |

(Illustrative numbers. Your payload will differ.)

### 6. Compression & Caching in ASP.NET Core

```csharp
builder.Services.AddResponseCompression(o => { o.EnableForHttps = true; });
app.UseResponseCompression();

// Output caching for expensive, shareable, read-only data
builder.Services.AddOutputCache(o => o.AddPolicy("Stations", p => p.Expire(TimeSpan.FromSeconds(30)).Tag("stations")));
app.MapGet("/stations", GetStations).CacheOutput("Stations");
```

Notes:
- `EnableForHttps = true` has security considerations (compression side-channel attacks like BREACH). Avoid compressing responses that mix secrets with attacker-controlled input.
- Per-user data: use `Cache-Control: private`, or don't cache at shared layers.

### 7. Failure Scenarios

- Client requests `pageSize=1000000`: **enforce a maximum**.
- Client sorts by an unindexed column on a 50M-row table: **whitelist** sort fields.
- Cached response contains user-specific data, then is served to another user: **vary** correctly or don't cache.

### 8. Tricks & Tips

- Define a **hard cap** on page size and on batch request size.
- Return `nextCursor` rather than `totalCount` for big tables: `COUNT(*)` on 50M rows is expensive. If you need counts, use approximations or cached counts.
- Return **only what the screen needs**. Make "list" DTOs and "detail" DTOs different.
- Use **ETag / If-None-Match** to skip transferring unchanged payloads.
- Never return EF entities directly from controllers.

### 9. When NOT to Use These

- Field selection / GraphQL-style flexibility when you have one client and a stable contract: extra complexity with no gain.
- Compression for tiny responses (overhead > benefit).
- Response caching for rapidly changing or highly personalized data.

---

