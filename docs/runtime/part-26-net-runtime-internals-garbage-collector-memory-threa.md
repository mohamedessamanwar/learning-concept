# Part 26 – .NET Runtime Internals: Garbage Collector, Memory, Thread Pool and Throughput Tuning

> **Related deep dives:** [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth)



> **The mindset:** your C# code runs inside a **managed runtime** that allocates memory, pauses threads to clean it, schedules work onto a thread pool, and compiles code just-in-time. Most "mystery" latency spikes and memory growth come from the runtime, not your business logic. If you understand the runtime's *process*, you can predict it and tune it.

**Terms you must own:** managed heap, generations (Gen0/1/2), Large Object Heap (LOH), allocation rate, GC pause, workstation vs. server GC, concurrent/background GC, finalizer, `IDisposable`, pinning, fragmentation, thread pool, work stealing, hill-climbing, JIT, tiered compilation, ReadyToRun, Native AOT, `Span<T>`, pooling.

---

## 26.1 How the Garbage Collector Works (Step by Step)

### 1. The Problem GC Solves
Manual memory management causes leaks and crashes. GC automatically reclaims objects that are **no longer reachable**, at the cost of CPU time and **pauses**.

### 2. The Generational Model

```mermaid
flowchart LR
    N[new object] --> G0[Gen 0<br/>young, small, collected often]
    G0 -- survives --> G1[Gen 1<br/>buffer between young and old]
    G1 -- survives --> G2[Gen 2<br/>long-lived objects, collected rarely]
    BIG[Large object 85 KB or more] --> LOH[Large Object Heap<br/>collected with Gen 2]
```

**The core observation ("generational hypothesis"):** most objects die young (request DTOs, temporary strings). So the GC collects the **small young generation frequently and cheaply**, and the old generation **rarely**.

| Generation | Contents | Collection frequency | Cost |
|-----------|----------|---------------------|------|
| **Gen 0** | Newly allocated small objects | Very frequent | Cheap (mostly dead objects) |
| **Gen 1** | Survivors of Gen 0 | Sometimes | Moderate |
| **Gen 2** | Long-lived objects (caches, singletons, static data) | Rare ("full GC") | **Expensive** (scans the whole heap) |
| **LOH** | Objects ≥ ~85,000 bytes (big arrays, large strings, big `List<T>` backing arrays) | Only with Gen 2 | Expensive; fragmentation risk |

### 3. What Happens in a Collection

```mermaid
sequenceDiagram
    participant App as Application threads
    participant GC as Garbage Collector
    App->>App: allocate objects (bump pointer in Gen 0)
    App->>GC: Gen 0 budget exhausted
    GC->>App: suspend threads (pause)
    GC->>GC: mark: trace from roots (stacks, statics, handles)
    GC->>GC: sweep / compact: free dead, move survivors
    GC->>App: resume threads
    Note over App,GC: pause length grows with how much live data must be traced and moved
```
1. **Allocation** is fast: a pointer bump in the current allocation context.
2. When the generation's **budget** fills, a GC is triggered.
3. **Mark:** starting from **roots** (stack variables, static fields, GC handles), find all reachable objects.
4. **Plan/Sweep/Compact:** unreachable objects are freed; survivors may be **compacted** (moved) to remove holes; references are updated.
5. **Promotion:** survivors move to the next generation.
6. Threads are **suspended** during parts of this (the "pause"). Background/concurrent GC reduces Gen 2 pause time by doing much of the marking while the app runs.

> **Insight:** GC cost is driven by **live data**, not garbage. Lots of short-lived garbage is cheap; a big, long-lived object graph that survives into Gen 2 is expensive to scan. Also **allocation rate** drives *how often* GCs happen.

### 4. Why GC Pauses Hurt Latency
A request that happens to be running when a Gen 2 blocking GC occurs sees a pause on top of its normal latency, visible as **p99 spikes** with normal averages. Large heaps and frequent Gen 2 GCs produce periodic latency stalls.

---

## 26.2 GC Modes and Settings

| Mode / setting | What it does | When to choose |
|----------------|-------------|----------------|
| **Workstation GC** | One GC thread, optimized for responsiveness on small apps | Small services, desktop, low core counts |
| **Server GC** (`DOTNET_gcServer=1` or `<ServerGarbageCollector>true</ServerGarbageCollector>`) | Per-core heaps and dedicated GC threads; higher throughput, more memory | Multi-core server APIs/consumers (ASP.NET Core often defaults appropriately) |
| **Concurrent / background GC** (`System.GC.Concurrent`) | Gen 2 marking runs concurrently with app | Default on; reduces long pauses |
| `GCHeapCount` / `GCHeapAffinitizeMask` | Limit server GC heaps/threads | Containers with CPU limits; avoid oversubscription |
| `GCHeapHardLimit` / container awareness | Heap capped relative to the container memory limit | Containers: runtime reads cgroup limits; leave headroom for native memory |
| `GCConserveMemory` | Trade CPU for lower fragmentation/memory | Memory-constrained hosts |
| `GCLatencyMode` (`SustainedLowLatency`, `LowLatency`) | Restricts blocking Gen 2 collections temporarily | Narrow cases; use carefully |
| `TieredPGO`, `TieredCompilation` | JIT optimization tiers | Steady-state performance vs. startup (28.5) |

```xml
<!-- .csproj / runtimeconfig knobs (measure before and after) -->
<PropertyGroup>
  <ServerGarbageCollector>true</ServerGarbageCollector>
  <ConcurrentGarbageCollection>true</ConcurrentGarbageCollection>
  <TieredPGO>true</TieredPGO>
</PropertyGroup>
```
```json
// runtimeconfig.template.json
{ "configProperties": { "System.GC.Server": true, "System.GC.Concurrent": true, "System.GC.RetainVM": true } }
```
**Container note:** with a CPU limit of 1 to 2 cores, Server GC may create more heaps/threads than useful; compare Workstation vs. Server under realistic load.

---

## 26.3 Reducing GC Pressure (The Practical Playbook)

### Lower the allocation rate → fewer GCs
| Source of garbage | Better |
|-------------------|--------|
| String concatenation in loops | `StringBuilder`, `string.Create`, interpolated handlers, avoid repeated `Substring` (use `Span<char>`) |
| LINQ chains in hot paths (iterator + closure allocations) | Plain loops for hot code; avoid multiple enumeration |
| Boxing (value type → `object`) | Generics, avoid `object` params, avoid `params object[]` in hot paths |
| Creating `List<T>` without capacity | Presize (`new List<T>(n)`) |
| Many small DTO copies / mapping layers | Map once, stream, use records/structs judiciously |
| `async` state machines everywhere for sync work | Return `ValueTask` where results are often synchronous; avoid needless `async` wrappers |
| Re-serializing large JSON repeatedly | Stream (`Utf8JsonWriter`), source-generated serializers |
| `Regex` construction repeatedly | Static/compiled/source-generated `Regex` |

### Avoid big, long-lived or LOH allocations
```csharp
// BAD: allocates 1 MB each call → LOH churn → Gen2 collections
var buffer = new byte[1_000_000];

// BETTER: rent and return (reuse)
var buffer = ArrayPool<byte>.Shared.Rent(1_000_000);
try { await ProcessAsync(buffer.AsMemory(0, needed), ct); }
finally { ArrayPool<byte>.Shared.Return(buffer, clearArray: false); }
```
- **Don't hold huge collections** (e.g., `ToList()` of millions of rows): stream or chunk (Part 15.3).
- **Bound caches** (size limits, expiration). Unbounded dictionaries are a classic "leak".
- **Pool** expensive/large objects only when measured: `ObjectPool<T>`, `StringBuilder` pool, `RecyclableMemoryStream` for big streams.

### Use stack/ref types for hot paths
```csharp
// Span<T>: slice without allocation
static int CountCommas(ReadOnlySpan<char> s) { int n = 0; foreach (var c in s) if (c == ',') n++; return n; }
var line = "a,b,c,d".AsSpan();      // no new string allocated for slices
```
`stackalloc` for small temporary buffers (bounded size), `readonly struct` for tiny immutable values, `record struct` for small keys.

### Correct resource cleanup
- **Finalizers** (`~MyClass`) delay reclamation (object survives one extra GC) and run on a separate thread: implement `IDisposable` + `using`/`await using` for unmanaged/pooled resources instead.
- **Event handler/static references** keep objects alive ("managed leaks"): unsubscribe, avoid static caches of short-lived objects.
- **Closures capturing large objects** extend lifetime unexpectedly.

### Pinning and fragmentation
Pinned objects (during interop, I/O buffers) can't be moved, causing fragmentation. Use pinned object heap (`GC.AllocateArray(pinned: true)`) or pooled buffers for long-lived pins.

---

## 26.4 Diagnosing Memory and GC Problems

| Symptom | Likely cause | How to confirm | Fix |
|---------|-------------|----------------|-----|
| p99 spikes, normal average | Blocking Gen 2 GCs | `% time in GC`, Gen 2 count, GC pause metrics | Cut allocations, avoid LOH, background GC, smaller live heap |
| Memory grows without bound | Leak or unbounded cache/queue | `dotnet-gcdump`/`dotnet-dump`: what retains the objects | Fix retention, bound caches |
| High CPU in GC | Allocation rate too high | Allocation profiler, `allocation rate` counter | Reduce allocations, pooling |
| OOM kill in container | Memory limit < heap + native + buffers | Container metrics vs. `GC Heap Size` | Raise limit, set hard limit, reduce usage |
| LOH fragmentation | Large arrays repeatedly allocated | LOH size, Gen 2 frequency | Pool buffers, chunk data |
| Slow startup | JIT compile at startup | Startup trace | ReadyToRun/Native AOT/tiered settings (28.5) |

**Tools**
```bash
dotnet-counters monitor --process-id <pid> System.Runtime        # GC heap size, gen counts, % time in GC, allocation rate, thread pool queue length
dotnet-gcdump collect -p <pid>                                    # heap snapshot: who retains what
dotnet-trace collect -p <pid> --profile gc-verbose                # GC events
dotnet-dump collect -p <pid>; dotnet-dump analyze <file>          # clrstack, dumpheap -stat, gcroot
```
**Metrics to chart permanently:** GC heap size, Gen 0/1/2 collection counts, **% time in GC**, **allocation rate**, LOH size, pause durations, working set vs. container limit.

```csharp
// Expose GC/runtime metrics via OpenTelemetry (see Part 21)
builder.Services.AddOpenTelemetry().WithMetrics(m => m.AddRuntimeInstrumentation());
```

---

## 26.5 Increasing Runtime Throughput

### JIT, Tiered Compilation, ReadyToRun, Native AOT

```mermaid
flowchart LR
    IL[C# → IL bytecode] --> JIT[JIT compiles method on first call]
    JIT --> T0[Tier 0: fast, unoptimized code]
    T0 -- hot method: called many times --> T1[Tier 1: optimized code<br/>with profile data via PGO]
```

| Technology | Startup | Steady-state throughput | Memory | Trade-off |
|-----------|---------|------------------------|--------|-----------|
| **JIT + Tiered (default)** | Moderate | **Highest** after warm-up (PGO, inlining) | Moderate | Warm-up period; cold-start latency |
| **ReadyToRun (R2R)** | Faster (pre-compiled) | Slightly lower until re-JIT to Tier 1 | Larger image | Good for startup-sensitive services |
| **Native AOT** | Fastest, tiny footprint | Lower peak (no runtime JIT optimizations), reflection limits | Lowest | Constraints on reflection/dynamic code; good for serverless/CLI |
| **Tiered PGO** | n/a | Better inlining/branch decisions from runtime profile | n/a | Needs warm-up traffic |

**Warm-up matters at scale:** a fresh instance behind the load balancer runs slower for its first seconds (JIT, caches, pools). Use **readiness gating**, gradual traffic ramp, and optional warm-up requests (Part 20.8).

### Async and Thread Pool Behavior
```mermaid
flowchart TD
    REQ[Incoming requests and continuations] --> Q[Thread pool global queue +<br/>per-thread local queues]
    Q --> W1[Worker thread 1]
    Q --> W2[Worker thread 2]
    Q --> WN[Worker thread N]
    W1 & W2 & WN --> HC[Hill-climbing algorithm<br/>adds or removes threads based on throughput]
    BLK[Blocked threads<br/>sync-over-async, locks] -.starve.-> Q
```
- The pool starts with a minimum number of threads (≈ cores) and **injects more gradually** (hill-climbing) when work queues. Blocking threads makes it slow to react → **starvation** (Part 15.1).
- **Work stealing**: idle workers steal from busy threads' local queues, which is efficient for many short tasks.
- `ThreadPool.SetMinThreads` can mask starvation temporarily; the real fix is **non-blocking code**.
- **`ConfigureAwait(false)`** matters in library code (no sync context in ASP.NET Core, so low impact there).
- **Avoid `async void`, `Task.Run` over I/O, and `.Result`.**

### Other High-Impact Throughput Levers
| Lever | Effect |
|-------|--------|
| **HTTP/2, keep-alive, connection reuse** | Fewer handshakes (Part 14) |
| **Response compression only where it pays** | CPU vs. bandwidth |
| **`System.Text.Json` source generators** | Less reflection/allocation |
| **Output/response caching** | Avoid recomputation |
| **EF Core: `AsNoTracking`, compiled queries, projections, batching** | Lower CPU/memory per request |
| **Kestrel limits (max concurrent connections, request body limits)** | Protect from overload |
| **Right-size pools and concurrency** | Avoid starvation and over-subscription |
| **Server GC + enough memory** | Throughput on multi-core servers |
| **Native `dotnet-counters`-guided tuning** | Evidence-based changes |

### A Disciplined Tuning Loop
1. **Define the goal** (p95 latency, req/s per instance, memory per instance).
2. **Measure baseline** under realistic load (counters + traces).
3. **Find the limiting factor** (CPU? GC? thread pool? I/O?).
4. **Change one thing**, re-measure.
5. **Keep only changes that help**, document with ADR/notes.
6. **Re-test after upgrades** (runtime versions change GC/JIT behavior).

---

## 26.6 Cases

| Case | Symptoms | Cause → Fix |
|------|----------|-------------|
| **Latency spikes every few minutes** | p99 jumps, CPU normal, Gen 2 count rising | Large cache in Gen 2 + LOH churn → bound cache, pool buffers, check background GC |
| **Container OOM-killed at 80% "heap"** | Restarts, heap graph looks fine | Native memory + page cache + buffers beyond limit → raise limit/hard-limit heap, reduce buffers |
| **JSON export uses 4 GB** | Memory spike per export | Materialized list → stream with `IAsyncEnumerable`/Utf8JsonWriter |
| **Slow first requests after deploy** | Cold start latency | JIT warm-up → R2R/tiered PGO, warm-up, readiness gating |
| **Throughput flat despite more cores** | Server GC + few cores in container or contention | Tune heap count, remove locks, profile |
| **Consumer slows over hours** | Memory climbs, GC time grows | Event handler leak / static dictionary → fix retention |

## 26.7 Checklist
- Do I chart **allocation rate, GC counts, % time in GC, heap size, thread pool queue length**?
- Are hot paths free of needless allocations (LINQ/boxing/string churn)?
- Are large buffers pooled; are collections bounded or streamed?
- Is the GC mode appropriate for the CPU/memory limits of the container?
- Are `IDisposable`s disposed; are event handlers/statics unsubscribed?
- Is there a warm-up/readiness strategy for new instances?

---

