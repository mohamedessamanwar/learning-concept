# Part 16 – Input/Output and Concurrency Engineering

> **Related deep dives:** [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity), [Part 28 – Data Processing: Batch vs. Stream, and Disk vs. RAM](part-28-data-processing-batch-vs-stream-and-disk-vs-ram.md#part-28--data-processing-batch-vs-stream-and-disk-vs-ram), [Part 36 – Streaming Data from the Database to the Front End](../realtime/part-36-streaming-data-from-the-database-to-the-front-end.md#part-36--streaming-data-from-the-database-to-the-front-end)




> **The mindset:** almost every backend operation is **I/O plus a little compute**. Latency, throughput, memory and CPU are determined by *how* you do the I/O: one at a time or overlapped, whole or streamed, per item or batched, bounded or unbounded.

---

## 16.1 The Kinds of I/O and Their Costs

| I/O | Latency profile | Memory | CPU | Typical optimization |
|-----|----------------|--------|-----|----------------------|
| **Network I/O** (HTTP, gRPC, Redis, broker) | RTT per round trip + remote processing | Buffers per in-flight request | TLS, serialization | Fewer calls, batching, concurrency (bounded), compression, connection reuse |
| **Database I/O** | RTT + execution + lock/IO waits | Result set size | Serialization/materialization | Indexes, projections, set-based ops, pagination, avoid N+1 |
| **Disk/File I/O** | Seek/throughput bound | Buffers (avoid whole-file loads) | Parsing/compression | Sequential reads, chunked streaming, async file APIs |
| **Serialization** | Not network, but adds CPU+latency | Allocations (strings, DOM) | **High for large JSON** | Smaller DTOs, `System.Text.Json` source generators, streaming (`Utf8JsonReader`, `IAsyncEnumerable`), consider Protobuf internally |
| **Deserialization** | Same | DOM trees can be large | High | Don't parse what you don't need; stream; limit request body size |
| **Buffering** | Smooths bursts, adds latency | Memory proportional to buffer | Low | Bounded buffers; flush strategy |
| **Streaming** | First byte early | Constant | Spread out | Large exports, progress, big downloads |
| **Batching** | Higher per-item latency, higher total throughput | Batch-sized | Amortized | Bulk DB writes, batched API calls |
| **Concurrent requests** | Overlap waiting | Per-request memory × concurrency | Context switching | **Bounded** concurrency |

---

## 16.2 Ten Design Questions (Ask Them for Every Operation)

| # | Question | If "yes" →action |
|---|----------|------------------|
| 1 | Am I waiting for network I/O? | Use async; consider overlapping independent waits |
| 2 | Am I blocking a thread unnecessarily? | Remove sync-over-async; use async APIs |
| 3 | Can independent operations run concurrently? | `Task.WhenAll` / bounded `Parallel.ForEachAsync`, with timeouts |
| 4 | Can I batch these operations? | Bulk SQL, batch endpoint, multi-row insert |
| 5 | Am I transferring too much data? | Project, paginate, compress, delta updates |
| 6 | Should I stream instead of buffer? | `IAsyncEnumerable`, `Stream`, keyset chunks |
| 7 | Can I introduce backpressure? | Bounded channel/queue, prefetch, rate limiter |
| 8 | CPU-bound or I/O-bound? | Match the tool (Part 15.1) |
| 9 | Can this exhaust a connection pool? | Short scopes, bounded concurrency, pool math |
| 10 | Is concurrency bounded? | If not, add a limit derived from the **scarcest** dependency |

### Worked Example: "Enrich 1,000 swaps with station data and send to partner"

```csharp
// V1: Naive: sequential
foreach (var s in swaps) { var st = await _stations.GetAsync(s.StationId, ct); await _partner.SendAsync(Map(s, st), ct); }
// round trips: 2 × 1,000, strictly serial; latency = sum of everything

// V2: Unbounded parallel: dangerous
await Task.WhenAll(swaps.Select(async s => { var st = await _stations.GetAsync(s.StationId, ct); await _partner.SendAsync(Map(s, st), ct); }));
// 1,000 concurrent calls to both systems: pool exhaustion / 429 / memory

// V3: Remove redundant work first: distinct stations, one batched lookup
var stationIds = swaps.Select(s => s.StationId).Distinct().ToArray();
var stations = await _stations.GetManyAsync(stationIds, ct);                // 1 call instead of 1,000

// V4: Bounded parallel for the partner calls that can't be batched
await Parallel.ForEachAsync(swaps, new ParallelOptions { MaxDegreeOfParallelism = 8, CancellationToken = ct },
    async (s, token) => await _partner.SendAsync(Map(s, stations[s.StationId]), token));

// V5: If the partner offers a batch endpoint: chunk it
foreach (var chunk in swaps.Chunk(100)) await _partner.SendBatchAsync(chunk.Select(s => Map(s, stations[s.StationId])), ct);
```
**Lesson:** first **eliminate** calls (distinct + batch), then **overlap** the remaining ones with a **limit**.

---

## 16.3 Sequential vs. Unbounded Parallel vs. Bounded Parallel vs. Bulk vs. Streaming

| Approach | How it works | Strengths | Weaknesses / dangers | Choose when |
|----------|-------------|-----------|---------------------|-------------|
| **1. Sequential** | One at a time | Simple, ordered, gentle on dependencies | Latency = sum; poor throughput for I/O-bound work | Small N, ordering, steps depend on each other |
| **2. Unbounded parallel** | Start everything at once | Fastest *in a lab with few items and idle systems* | Pool/socket exhaustion, rate-limit bans, memory spikes, unfair to other traffic | Almost never; only tiny, known N |
| **3. Bounded parallel** | N in flight at a time | Overlaps waiting while protecting dependencies | Needs tuning; ordering lost; error handling complexity | Many independent I/O calls to systems with known capacity |
| **4. Bulk operation** | One call handles many items | Pays fixed costs once; biggest win for DB/API round trips | Large batches → memory/locks; partial failure handling | Same destination accepts batches |
| **5. Streaming** | Process items as they flow | Constant memory; first result early | Can't easily retry the whole thing; response status fixed early | Large datasets, exports, pipelines |

```mermaid
flowchart LR
    subgraph sg1["Sequential"]
        direction LR
        a1[call 1] --> a2[call 2] --> a3[call 3] --> a4[call 4]
    end
    subgraph sg2["Bounded parallel (limit 2)"]
        direction LR
        b1[call 1] --- b3[call 3]
        b2[call 2] --- b4[call 4]
    end
    subgraph sg3["Bulk"]
        c1[one call carrying items 1-4]
    end
```

### Why the Fastest Approach Can Become Dangerous Under Load
- Unbounded parallelism looks great with **one user**. With **100 concurrent users** each doing it, you have **100 × N** in-flight calls: the pool and downstream collapse. **Concurrency must be budgeted globally, not per request.**
- Batch size 10,000 is fastest in isolation but holds locks and memory; at scale it blocks other work.
- A fast consumer that overwhelms the DB turns queue lag into DB outage.
- Parallel retries multiply pressure on a recovering dependency.

**Budget thinking:** `total in-flight = requests in flight × per-request concurrency`. Pick limits so that this stays within the scarcest resource (DB pool, partner rate limit, CPU cores).

### How to Measure Instead of Guess (no invented numbers)

| Goal | Method |
|------|--------|
| Compare code variants (CPU/allocations) | **BenchmarkDotNet** with realistic data; compare *relative* results on your hardware |
| Compare end-to-end behavior | **Load test** (k6, NBomber, JMeter) against a production-like environment; record p50/p95/p99 and error rate while increasing concurrency |
| Find the saturation point | Increase concurrency until throughput stops rising or latency/error rate jumps; operate comfortably below it |
| Verify DB impact | `pg_stat_statements`, `EXPLAIN (ANALYZE, BUFFERS)`, connection counts |
| Verify memory | GC counters, allocation profiler |

### Familiar vs. New

| | Familiar | New | Same / different |
|---|----------|-----|------------------|
| Bulk | Insert thousands of battery telemetry rows with `COPY` | Bulk-load order items / ledger entries | Same: one round trip. Ledger entries need transactional all-or-nothing |
| Bounded parallel | Calls to the station vendor API with a vendor-imposed rate limit | Calls to a card network / shipping-label provider | Same: limit from provider quota. Different: shipping labels are idempotent; card calls need idempotency keys |
| Streaming | Large transaction export | Video segments to a player; bank statements | Same: constant memory. Video prioritizes continuity; statements need completeness checks |

### Failure Scenarios
Pool exhaustion from too much concurrency; partial batch failures; streaming responses aborted mid-way (client can't tell whether the data is complete → add a trailer/checksum/count); head-of-line blocking when one slow item delays a whole batch.

### Checklist
- Is the concurrency limit explicit, configurable, and derived from the scarcest resource?
- Is the total concurrency budget global (not per request)?
- Are redundant calls eliminated before parallelizing?
- Is there a defined behavior for partial failure?
- Do I have measurements from a realistic environment?

---

