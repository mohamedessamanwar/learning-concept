# Part 15 – Runtime Performance, CPU, Memory & Resource Starvation

> **Related deep dives:** [Part 26 – .NET Runtime Internals: Garbage Collector, Memory, Thread Pool and Throughput Tuning](part-26-net-runtime-internals-garbage-collector-memory-threa.md#part-26--net-runtime-internals-garbage-collector-memory-thread-pool-and-throughput-tuning), [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth), [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity)




> **The mindset:** a running service has a **finite set of resources**: threads, connections, memory, CPU, sockets, semaphore slots. Slowness is usually one of them running out while the others sit idle. Learn to ask: **"Which resource is saturated, and what is everything else waiting on?"**
>
> **No benchmark numbers are invented in this part.** Where timing differences matter, it tells you *how to measure* (BenchmarkDotNet, `dotnet-counters`, load tests) rather than quoting figures.

---

## 15.1 CPU-Bound vs. I/O-Bound Operations

### 1. Problem
Teams "make it faster" by adding `Task.Run`, `Parallel`, or more threads, and it gets **slower** or collapses under load, because they treated an I/O-bound problem as a CPU problem (or vice versa).

### 2. Mental Model

| | I/O-bound | CPU-bound |
|---|-----------|-----------|
| Time is spent | **Waiting** (network, disk, DB) | **Computing** (JSON parsing of huge docs, compression, crypto, image processing, big loops) |
| CPU usage while slow | Low | High |
| Right tool | `async/await` (frees the thread while waiting) | More cores/instances, better algorithms, offload to workers |
| Wrong tool | Extra threads (they just wait too) | `async` alone (no waiting to overlap) |

```mermaid
flowchart TD
    A[Slow operation] --> B{CPU usage high?}
    B -- No --> C[Likely I/O-bound or waiting on locks/pools]
    C --> D[Reduce round trips, batch, parallelize independent I/O, check pool/lock waits]
    B -- Yes --> E[CPU-bound]
    E --> F[Optimize algorithm / allocations / serialization<br/>or scale out / offload to worker]
```

### 3. Three Different Things That Look Alike

```csharp
// (1) AWAIT async I/O: the thread is RELEASED while the DB/network works.
var user = await _db.Users.FirstAsync(u => u.Id == id, ct);

// (2) BLOCKING a thread while waiting: thread is HELD, doing nothing.
var user = _db.Users.FirstAsync(u => u.Id == id).Result;          // sync-over-async: starvation risk

// (3) CPU-heavy work on a thread-pool thread: thread is HELD, but usefully busy.
var hash = ComputeExpensiveHash(bigPayload);                      // consumes a core for its whole duration
```

```mermaid
sequenceDiagram
    participant T as Thread-pool thread
    participant IO as Database / network
    Note over T,IO: (1) await
    T->>IO: send query
    T-->>T: returns to pool, serves other requests
    IO-->>T: result → continuation runs on any free thread
    Note over T,IO: (2) blocking
    T->>IO: send query
    Note over T: thread sits idle, unusable by others
    IO-->>T: result
```

### 4. `async/await` Is Not Parallelism
- `async` = **"don't block while waiting"**. One request can be awaiting while the same thread serves others.
- **Parallel** = **"multiple things running at the same time"** (multiple cores or concurrent in-flight I/O).
- `await a; await b;` is **sequential** even though async. `await Task.WhenAll(a, b)` overlaps the *waiting* (concurrent), not necessarily CPU work.

### 4b. Why `Task.Run()` Is Not a Universal Fix

| Where | Effect |
|-------|--------|
| In an ASP.NET Core controller wrapping async I/O: `await Task.Run(() => db.QueryAsync())` | Adds a thread hop for nothing; no benefit |
| Wrapping sync-blocking code: `Task.Run(() => httpClient.Send(...))` | Moves blocking to another pool thread: **still blocks a thread**, just hides it |
| For CPU-heavy work in a **UI app** | Appropriate (keeps UI responsive) |
| For CPU-heavy work in a **web server** | Steals pool threads from request handling; often better to offload to a worker/queue or limit concurrency |
| "Fire and forget" `Task.Run(() => SendEmail())` in a request | Lost on app recycle, no retries, swallowed exceptions → use outbox/queue/`BackgroundService` |

### 5. Thread Pool Starvation (how it happens)
The pool injects new threads **slowly** (it adds them gradually when all are busy). If many threads *block* on I/O or locks, the pool runs out of free threads; incoming requests and **async continuations** can't run; latency explodes even though CPU is near idle.

```csharp
// STARVATION RECIPE: sync-over-async inside request handling
app.MapGet("/orders/{id}", (Guid id, AppDbContext db) =>
{
    var order = db.Orders.FirstOrDefaultAsync(o => o.Id == id).Result;   // blocks a pool thread per request
    return Results.Ok(order);
});
// With enough concurrent requests: all threads blocked, continuations queue behind them, requests time out.
```
Fix: `await` end-to-end (`async` handlers, async DB/HTTP APIs). In libraries, avoid `.Result`/`.Wait()`/`GetAwaiter().GetResult()` on request paths.

### 6. Context Switching, Synchronization, Parallel Execution
- **More threads than cores** → the OS time-slices them (context switches cost CPU and cache). More threads ≠ more throughput for CPU-bound work beyond core count.
- **Locks** (`lock`, `SemaphoreSlim`) serialize access; heavy contention turns parallel code into a queue.
- **`Parallel.ForEach` for I/O** blocks threads; prefer `Parallel.ForEachAsync` or bounded async patterns.
- **Shared mutable state** requires synchronization or immutability; prefer partitioning work so threads don't share.

```csharp
// CPU-bound parallel work: use Parallel.For / PLINQ, bounded to cores; ideally NOT on the request path
Parallel.ForEach(chunks, new ParallelOptions { MaxDegreeOfParallelism = Environment.ProcessorCount }, Process);

// I/O-bound concurrent work: async, bounded
await Parallel.ForEachAsync(ids, new ParallelOptions { MaxDegreeOfParallelism = 8, CancellationToken = ct },
    async (id, token) => await _client.FetchAsync(id, token));
```

- **Familiar:** parsing large station telemetry batches (CPU) vs. calling the station API (I/O). Different tools for each.
- **New:** video platform: transcoding (CPU, offload to workers) vs. fetching metadata from storage (I/O, async).
- **Same:** classify first, then choose. **Different:** transcoding must never run on the web tier.

### 7. Checklist
- Any `.Result` / `.Wait()` / `GetAwaiter().GetResult()` on a request path? Any `Task.Run` wrapping async I/O? CPU-heavy work on the web tier? Is parallelism bounded? Is `lock` held across `await` (not allowed) or around slow work?

---

## 15.2 Starvation and Resource Exhaustion

### The Pattern
Every starvation incident has the same shape: **a bounded resource + unbounded demand + something holding the resource too long.**

```mermaid
flowchart LR
    D[Unbounded demand] --> R{Bounded resource<br/>threads / pool / semaphore / memory}
    H[Slow holder:<br/>external call, big query, lock] --> R
    R --> Q[Queue builds]
    Q --> L[Latency ↑ → timeouts ↑ → retries ↑ → even more demand]
```

### Catalogue with Code, Symptoms, Diagnosis

#### 1. Global `SemaphoreSlim(1)` serializing all requests
```csharp
public class StationGateway
{
    private static readonly SemaphoreSlim _gate = new(1, 1);        // "to be safe" → only ONE request at a time, app-wide
    public async Task<Station> GetAsync(Guid id, CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try { return await _http.GetFromJsonAsync<Station>($"/stations/{id}", ct); }   // 300 ms → max ≈ 3 req/s for the entire app
        finally { _gate.Release(); }
    }
}
```
- **Symptom:** CPU/DB idle, latency grows linearly with load, thread count normal. **Diagnose:** traces show long spans *before* the outbound call; "wait time" in lock metrics.
- **Fix:** remove the lock (HTTP client is thread-safe) or bound at a **meaningful limit** (per dependency), with a wait timeout.

#### 2. Synchronous DB calls inside async handlers
```csharp
public async Task<IActionResult> Get(Guid id)
{
    var order = _db.Orders.Find(id);                  // synchronous: blocks the thread for the whole DB wait
    var items = _db.Items.Where(i => i.OrderId == id).ToList();
    return Ok(new { order, items });
}
```
- **Symptom:** thread-pool queue length grows; throughput plateaus well below CPU capacity. **Diagnose:** `dotnet-counters` → `ThreadPool Queue Length`, `ThreadPool Thread Count`; `dotnet-stack`/dump shows many threads blocked in socket reads. **Fix:** `await FindAsync/ToListAsync`.

#### 3. Too many concurrent HTTP requests
```csharp
await Task.WhenAll(urls.Select(u => _http.GetStringAsync(u)));     // 5,000 simultaneous requests
```
- **Symptom:** socket exhaustion, `429`s, timeouts, memory growth. **Diagnose:** `netstat` socket counts, HTTP client metrics (`http.client.open_connections`), provider rate-limit responses. **Fix:** bounded concurrency + per-host limits + retries with jitter.

#### 4. Consumer faster than the database can handle
```csharp
consumer.ReceivedAsync += async (_, ea) =>            // no concurrency limit, prefetch = unlimited
{
    await using var db = await factory.CreateDbContextAsync();
    await db.SaveChangesAsync();                       // 2,000 concurrent handlers → 2,000 connection demands
};
```
- **Symptom:** DB CPU/locks spike, pool exhausted (`Timeout while getting a connection`), message retries grow, queue *and* error rate climb. **Diagnose:** `pg_stat_activity` (active vs. idle in transaction), pool wait metrics, consumer concurrency vs. pool size, DB slow-query log. **Fix:** prefetch + concurrency limits aligned to pool/DB capacity; batch writes; scale **DB-friendly**, not consumer count.

#### 5. Large in-memory collection holding millions of records
```csharp
var all = await _db.Transactions.ToListAsync(ct);       // 5M rows → GBs of objects, LOH allocations, long GC pauses
var totals = all.GroupBy(t => t.StationId).Select(...);
```
- **Symptom:** memory climbs, frequent Gen2 GCs, latency spikes, OOM kills (containers). **Diagnose:** `dotnet-counters` (`gc-heap-size`, `gen-2-gc-count`, `% time in GC`), `dotnet-gcdump`/`dotnet-dump`, container memory metrics. **Fix:** aggregate in SQL, stream, keyset-chunk.

#### 6. Connection pool exhaustion from leaked or long-held connections
```csharp
var conn = await ds.OpenConnectionAsync();      // never disposed on exception paths
```
- **Symptom:** after some time everything times out acquiring a connection; restart "fixes" it. **Diagnose:** pool metrics, `pg_stat_activity` sessions in `idle` held by the app. **Fix:** `await using`; shorter scopes; don't hold connections across external calls.

#### 7. Lock contention
```csharp
lock (_cache) { _cache[key] = ExpensiveLoad(key); }     // slow work inside the lock; all threads queue
```
- **Symptom:** low CPU per core with high thread counts waiting; **Diagnose:** `dotnet-trace` contention events, `monitor-lock-contention-count`. **Fix:** compute outside the lock, use `ConcurrentDictionary`+`Lazy`, reduce shared state.

#### 8. Queue buildup (anywhere)
- Message queues, `Channel<T>`, in-memory queues, DB job tables. **Signal:** rising depth/age, rising latency. **Fix:** bound it, add backpressure, scale the real bottleneck, shed load.

#### 9. GC overhead and CPU saturation
- High `% time in GC` (allocation-heavy code), or CPU near 100% (compute-bound). **Fix:** reduce allocations, stream, pool buffers; scale out; move heavy work off the request path.

### Diagnosis Toolkit

| Question | Tool / signal |
|----------|---------------|
| Are threads starved? | `dotnet-counters`: `ThreadPool Queue Length`, `ThreadPool Thread Count`, `Monitor Lock Contention Count` |
| Where are threads blocked? | `dotnet-dump analyze` → `clrstack`, `dotnet-stack report` |
| Memory/GC trouble? | `dotnet-counters`: `GC Heap Size`, `Gen 0/1/2 GC Count`, `% Time in GC`, `LOH size`; `dotnet-gcdump` |
| CPU hot spots? | `dotnet-trace`, `dotnet-counters` CPU, profiler (PerfView, dotTrace) |
| Connection pool? | Npgsql metrics (`db.client.connections.*` via OpenTelemetry), `pg_stat_activity`, `pg_stat_database` |
| HTTP concurrency? | `System.Net.Http` metrics (open connections, request queue duration) |
| Which dependency is slow? | Distributed traces (span durations), per-dependency histograms |
| Is it queuing? | Queue depth/age, `Channel` count, semaphore `CurrentCount` gauge |
| What changed? | Deploy markers, config diffs, traffic mix |

**Rule:** correlate **resource saturation metrics** with **latency**. If latency rises while CPU is low, you are waiting on something (pool, lock, I/O, downstream).

### Failure Scenarios
Starvation → timeouts → client retries → more load (retry feedback loop); health checks that also need a pool slot fail → orchestrator restarts instances → loss of capacity → worse.

### Checklist
- What are the **bounded resources** on this path, and what limits demand for each?
- Is anything held across slow I/O (connection, lock, semaphore)?
- Are `await` and cancellation used all the way down?
- Which metric would tell me this resource is saturated?

---

## 15.3 CPU and Memory Optimization

### When Is It Worth It?
> **Measure first.** Optimize allocations/CPU only when profiling or metrics show they matter (high GC time, CPU-bound hot path, memory growth). Before that, fix round trips, queries and data volume, which usually dominate.

```mermaid
flowchart LR
    A[Suspect slow/memory-heavy code] --> B[Measure: metrics + profiler + BenchmarkDotNet]
    B --> C{Hot path or growth<br/>confirmed?}
    C -- No --> D[Leave it, simple code wins]
    C -- Yes --> E[Fix biggest cost first:<br/>algorithm / data volume / allocations]
    E --> F[Re-measure]
```

### Techniques

| Topic | What it is | Practical guidance |
|-------|-----------|--------------------|
| **Allocations** | Each `new` object adds GC work (gen0 is cheap; surviving objects are costly) | Avoid per-item allocations in hot loops (LINQ chains, string concatenations, boxing); use `Span<T>`, `StringBuilder`, struct enumerators where measured |
| **Large Object Heap (LOH)** | Objects ≥ ~85 KB allocated on the LOH, collected only in Gen2 | Avoid repeatedly allocating large arrays/strings/`List` growth; **reuse buffers** (`ArrayPool<T>`); presize collections |
| **Garbage collection** | Pauses and CPU cost scale with allocation rate and survivor volume | Server GC for multi-core services, Workstation for small; watch `% time in GC`; avoid long-lived huge object graphs |
| **Object pooling** | Reuse expensive/large objects | `ArrayPool<byte>.Shared`, `ObjectPool<T>` (Microsoft.Extensions.ObjectPool); **only** where measured, and always reset state |
| **Streaming vs. buffering** | Process as data arrives vs. load everything first | Stream large DB results, files, HTTP bodies; return `IAsyncEnumerable<T>`; use `StreamReader`/`Utf8JsonReader` |
| **Avoid needless materialization** | `.ToList()`/`.ToArray()` before filtering/iterating once | Keep `IQueryable`/`IEnumerable` lazy until the edge; beware multiple enumeration |
| **Chunked file processing** | Don't read 2 GB into memory | Read in fixed-size chunks with pooled buffers, process, discard |
| **Bounded channels** | In-process queue with capacity | `Channel.CreateBounded<T>` gives **backpressure** between producer and consumer |
| **Producer/consumer** | Separate reading from processing | Pipeline stages joined by bounded channels; tune consumer counts per stage |

```csharp
// Streaming a big export: constant memory, starts sending immediately
[HttpGet("exports/transactions")]
public async IAsyncEnumerable<TransactionDto> Export([EnumeratorCancellation] CancellationToken ct)
{
    await foreach (var t in _db.Transactions.AsNoTracking()
        .Where(t => t.CreatedAt >= from)
        .Select(t => new TransactionDto(t.Id, t.Amount, t.CreatedAt))
        .AsAsyncEnumerable().WithCancellation(ct))
        yield return t;                                         // ASP.NET Core streams JSON array elements
}
```
```csharp
// Bounded channel: producer reads from a source, consumers process; capacity gives backpressure
var channel = Channel.CreateBounded<Batch>(new BoundedChannelOptions(capacity: 8)
{
    FullMode = BoundedChannelFullMode.Wait,                     // producer awaits when consumers are behind
    SingleWriter = true
});

var producer = Task.Run(async () =>
{
    await foreach (var batch in ReadBatchesAsync(ct)) await channel.Writer.WriteAsync(batch, ct);   // blocks (async) when full
    channel.Writer.Complete();
}, ct);

var consumers = Enumerable.Range(0, 4).Select(_ => Task.Run(async () =>
{
    await foreach (var batch in channel.Reader.ReadAllAsync(ct)) await ProcessAsync(batch, ct);
}, ct)).ToArray();

await Task.WhenAll(consumers.Append(producer));
```
```csharp
// Chunked file processing with a pooled buffer
var buffer = ArrayPool<byte>.Shared.Rent(81_920);
try
{
    await using var fs = File.OpenRead(path);
    int read;
    while ((read = await fs.ReadAsync(buffer.AsMemory(0, buffer.Length), ct)) > 0)
        ProcessChunk(buffer.AsSpan(0, read));
}
finally { ArrayPool<byte>.Shared.Return(buffer); }
```

- **Familiar:** exporting large Battery Transaction history as a stream instead of a 5M-row `List`.
- **New:** IoT telemetry ingestion: bounded channel between the network reader and DB batch writer; analytics platform processing Parquet files in chunks.
- **Same:** bounded memory, backpressure. **Different:** telemetry ingestion must decide what to drop when the channel is full (`DropOldest`), while exports should wait.

### Failure Scenarios
Pooled buffers returned twice or used after return (corruption); unbounded channels hiding overload until memory dies; premature micro-optimization making code hard to read with no measurable gain; streaming responses can't change the status code after the first byte is sent: validate before streaming.

### Checklist
- Is memory proportional to the **batch size**, not the **dataset size**? Any `ToList()` on large sets? Any repeated large allocations (LOH)? Are channels bounded? Did I measure before and after?

---

