# Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth

> **Related deep dives:** [Part 26 – .NET Runtime Internals: Garbage Collector, Memory, Thread Pool and Throughput Tuning](part-26-net-runtime-internals-garbage-collector-memory-threa.md#part-26--net-runtime-internals-garbage-collector-memory-thread-pool-and-throughput-tuning), [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity), [Part 27 – Database Internals: How Things Work Inside](../foundations/part-27-database-internals-how-things-work-inside.md#part-27--database-internals-how-things-work-inside)



> **The mindset:** RAM is a **budget shared by layers** (OS, runtime, caches, connections, per-request garbage). Most "memory problems" are really **budget accounting errors** or **GC behavior you didn't predict**. This part gives you a method to *account for* memory and a detailed mental model of the .NET GC (building on Parts 25 and 26).

**Terms you must own:** working set, committed vs. reserved memory, RSS, managed heap, allocation context, generation budget, mark/plan/relocate/compact, card table, background GC, regions, finalization queue, pinned object heap, `GCHeapHardLimit`, no-GC region.

---

## 38.1 The Memory Budget Stack

```mermaid
flowchart TD
    H[Host or VM RAM] --> OS[OS kernel + other processes]
    H --> PC[OS page cache<br/>file data]
    H --> C[Container memory limit]
    C --> P[.NET process]
    P --> MH[Managed heap<br/>Gen0 / Gen1 / Gen2 / LOH / POH]
    P --> NM[Native memory<br/>runtime, JIT, Kestrel buffers, TLS, libraries]
    P --> TS[Thread stacks<br/>about 1 MB reserved each by default on Linux x64]
    MH --> LD[Long-lived data<br/>caches, singletons]
    MH --> PR[Per-request garbage<br/>DTOs, strings, buffers]
```
**Container sizing method**
1. Measure **steady-state managed heap after full GC** (live data).
2. Add **headroom for GC** (the heap grows between collections, often to a multiple of live data depending on mode).
3. Add **native memory** (measure `working set − managed heap`), **thread stacks**, and **burst buffers** (large uploads/streams).
4. Set the **container limit above** that sum, and set `GCHeapHardLimit` (or percent) so the GC reacts *before* the OOM killer.
Exceeding the container limit = **OOM kill** (no exception, process vanishes).

---

## 38.2 What Data Costs in Managed Memory (Approximate)

| Item (64-bit .NET) | Approximate size |
|--------------------|-----------------|
| Object overhead | **16 bytes** (header + method table pointer); minimum object about 24 bytes |
| Reference field | 8 bytes |
| `int` / `long` / `double` | 4 / 8 / 8 bytes (+ padding) |
| Boxed `int` | ~24 bytes |
| `string` | ~ 22 + 2 × length bytes (UTF-16), rounded up |
| `T[]` array | 24 bytes overhead + elements |
| `List<T>` | Wrapper + backing array; capacity doubles → up to ~2× waste |
| `Dictionary<K,V>` | Buckets + entries array; per-entry overhead of roughly 24+ bytes beyond key/value |

**Illustrative estimate:** 1,000,000 DTO objects, each with 3 `string` fields averaging 20 chars and 2 `long` fields:
- Object: 16 + 3×8 + 2×8 = 56 → ~56 bytes
- Strings: 3 × (22 + 40) = ~186 bytes
- Reference from a `List<T>`: 8 bytes
≈ **250 bytes per DTO → ~250 MB** (before list doubling waste). **Those 250 MB are live Gen2 data the GC must scan on every full collection.** Using `struct`s, interning/deduplicating strings, IDs instead of strings, or **not materializing at all** (streaming) changes this by an order of magnitude. *Measure with `dotnet-gcdump` or a memory profiler; these figures are estimates.*

---

## 38.3 The GC in Detail

### 1. Allocation
Each thread gets an **allocation context** (a small private chunk of Gen0). Allocating is a **pointer bump**: extremely cheap and lock-free. When the context is exhausted, the thread gets another chunk; when Gen0's **budget** (sized related to CPU cache) is exhausted, a **GC is triggered**.

### 2. Phases of a Collection
```mermaid
sequenceDiagram
    participant T as App threads
    participant G as GC
    T->>G: Gen0 budget exceeded
    G->>T: suspend all managed threads at safe points
    G->>G: MARK: from roots (stacks, statics, GC handles, finalization queue)
    G->>G: use CARD TABLE to find old-to-young references without scanning all of old gen
    G->>G: PLAN: decide which regions survive and whether to compact
    G->>G: RELOCATE + COMPACT: move survivors together, fix references
    G->>T: resume threads
    Note over T,G: pause time depends on how many objects SURVIVE, not on how much garbage there was
```
- **Roots:** things definitely alive (local variables on stacks, static fields, handles).
- **Card table:** when an old object is modified to point to a young object, a "card" is marked; a Gen0 GC scans only marked cards, so it doesn't traverse the whole old heap.
- **Compaction** removes fragmentation and keeps allocation fast but costs copying; the GC may **sweep** (free in place) instead when compaction isn't worthwhile.
- **Promotion:** survivors of Gen0 → Gen1; survivors of Gen1 → Gen2.

### 3. Background (Concurrent) GC
Gen2 marking can run **concurrently** with application threads (short suspensions at start/end), while ephemeral (Gen0/Gen1) GCs can still run during it. This **reduces long pauses** but adds CPU overhead and can fall behind under extreme allocation pressure (then a blocking Gen2 happens).

### 4. Regions (.NET 7+)
The heap is divided into **regions** (instead of a few large segments): easier growth/shrink, better memory return to the OS, finer compaction. Settings like `GCRetainVM` control whether freed memory is kept for reuse or returned.

### 5. Large Object Heap and Pinned Object Heap
- Objects ≥ ~**85,000 bytes** go to the **LOH**, collected only with Gen2 and traditionally **not compacted** (fragmentation risk; compaction can be requested).
- **POH** (pinned object heap) holds objects intentionally pinned (I/O buffers) to avoid fragmenting normal generations.

### 6. Finalization
Objects with finalizers go on a **finalization queue**; when unreachable they are resurrected into the **f-reachable queue** for a finalizer thread, surviving **at least one extra GC** (promotion). Avoid finalizers; use `IDisposable`/`SafeHandle`.

### 7. Workstation vs. Server GC
| | Workstation | Server |
|---|-------------|--------|
| Heaps | One | **One per logical processor** (by default) with dedicated GC threads |
| Throughput | Lower | Higher on many cores |
| Memory | Lower | Higher |
| Pause behavior | GC runs on the allocating thread | Parallel GC across heaps |
| Use | Small/limited-CPU containers, desktop | Busy multi-core services |
Control the count with `GCHeapCount` and affinity with `GCHeapAffinitizeMask`, important when containers have fractional CPU limits.

### 8. Latency Tools (Use Sparingly)
`GCSettings.LatencyMode = SustainedLowLatency`; `GC.TryStartNoGCRegion(totalSize)` for short critical sections that must not be interrupted (you must pre-budget memory); `GC.GetGCMemoryInfo()` for pause durations/fragmentation; `GC.CollectionCount(n)`, `GC.GetTotalAllocatedBytes()` for measurement.

---

## 38.4 Symptom → Cause → Setting/Fix

| Symptom | Likely cause | What to change |
|---------|-------------|----------------|
| p99 spikes every N minutes | Blocking Gen2 (big live heap, LOH churn) | Reduce live data and LOH allocations, pool buffers, keep background GC on |
| High % time in GC | Allocation rate too high | Cut allocations (Part 26.3), stream instead of materialize |
| OOM-killed, managed heap looks fine | Native + buffers + stacks exceed limit | Raise limit, set `GCHeapHardLimit`, cap buffers/threads |
| Memory never shrinks | GC retains memory for reuse | `GCRetainVM=false`, `GCConserveMemory`, check fragmentation |
| Throughput flat on more cores | Server GC with CPU limit mismatch or contention | `GCHeapCount`, remove locks, profile |
| Slow startup | JIT | R2R/Native AOT/tiered settings, warm-up |
| LOH growing | Large arrays/strings repeatedly | `ArrayPool`, chunking, streaming |

```bash
# Container-friendly environment knobs (change by environment variable, no rebuild; see Part 39)
DOTNET_gcServer=0                    # workstation GC for 1-2 vCPU containers (measure!)
DOTNET_GCHeapHardLimitPercent=75     # cap heap at 75% of the container limit
DOTNET_GCConserveMemory=5            # trade CPU for less fragmentation (0-9)
DOTNET_TieredPGO=1
```

## 38.5 Measuring Memory
| Question | Tool/metric |
|----------|-------------|
| Live managed data | `dotnet-gcdump collect`; heap size after Gen2 |
| Allocations per request | BenchmarkDotNet `[MemoryDiagnoser]`, allocation profilers, `GC.GetAllocatedBytesForCurrentThread()` around a call |
| GC cost | `dotnet-counters`: `% time in GC`, Gen0/1/2 counts, pause time; runtime metrics via OpenTelemetry (names vary by .NET version) |
| Who holds memory | `dotnet-dump analyze` → `dumpheap -stat`, `gcroot` |
| Native vs managed | Process working set minus managed heap; container memory metrics |
| Fragmentation | `GC.GetGCMemoryInfo().FragmentedBytes` |

## 38.6 RAM Accounting in Other Components
| Component | Where RAM goes | Rule |
|-----------|----------------|------|
| **PostgreSQL** | `shared_buffers`, backends, `work_mem` multiplication, OS page cache | Part 34.8 worksheet |
| **Redis** | Dataset + per-key overhead + replication/AOF buffers; **fork copy-on-write** during snapshots can need extra headroom | Keep memory well below the host limit; set `maxmemory` and eviction |
| **Kafka** | Small JVM heap; the rest is **OS page cache** for hot segments | Don't give the heap everything; page cache is the performance engine |
| **RabbitMQ** | Queue contents, connection/channel state; memory watermark triggers flow control | Bound queues; monitor alarms |
| **ASP.NET Core app** | Heap + Kestrel buffers + connections (SSE/WebSocket state) | Budget per connection × count |
| **Browser (Angular)** | JS heap, DOM nodes | Virtual scroll, don't hold full datasets |

## 38.7 Cases
| Case | Reasoning | Action |
|------|-----------|--------|
| **Container OOM at 80% of heap graph** | Native/buffers/stacks not in graph | Add native headroom; hard limit percent |
| **Cache of 2M objects causes 300 ms pauses** | Large Gen2 live set scanned during full GC | Smaller cache, compact representation, off-heap/Redis for the rest |
| **Report endpoint uses 3 GB** | Materialized list + JSON string | Stream rows, `Utf8JsonWriter`, chunked file |
| **Memory climbs after each deploy and flattens** | Warm caches, JIT, pools filling | Normal; size limits for steady state, not startup |
| **Consumer slowly leaks** | Event handler/static dictionary retention | `gcroot` to find holder; unsubscribe/bound |

## 38.8 Checklist
- Can I list every **memory consumer** in the container and its bound?
- Is the **container limit** above (heap + native + stacks + bursts) with a GC hard limit set?
- Do I know **live heap size**, **allocation rate**, **% time in GC**, **Gen2 frequency**?
- Is GC mode (workstation/server, concurrent) justified by CPU limits and measurements?
- Are large buffers pooled, big sets streamed, caches bounded?

---

