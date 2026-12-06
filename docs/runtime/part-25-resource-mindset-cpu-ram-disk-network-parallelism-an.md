# Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity

> **Related deep dives:** [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth), [Part 34 – The Query Optimizer and RAM Inside the Database](../foundations/part-34-the-query-optimizer-and-ram-inside-the-database.md#part-34--the-query-optimizer-and-ram-inside-the-database), [Part 33 – TCP Connections, Connection Pools, Channels and Multiplexing](part-33-tcp-connections-connection-pools-channels-and-multip.md#part-33--tcp-connections-connection-pools-channels-and-multiplexing)



> **The mindset:** software runs on **finite physical resources**. Every optimization question eventually becomes: *"which resource is the limit, and is the work I'm asking it to do necessary?"* First **remove unnecessary work** (better queries, caching, batching). Only when the work is already minimal do you **add resources**. This part teaches you to read the hardware's story.

**Terms you must own:** utilization, saturation, throughput, latency, IOPS, queue depth, working set, page cache, swap, context switch, run queue, CPU throttling, steal time, parallelism vs. concurrency, speedup, Amdahl's law, vertical vs. horizontal scaling, headroom.

---

## 25.1 The Four Resources and the Bottleneck Rule

```mermaid
flowchart LR
    R[Request] --> CPU[CPU<br/>compute, serialization, crypto]
    R --> MEM[Memory<br/>objects, caches, buffers, connections]
    R --> DSK[Disk I/O<br/>reads, writes, WAL, logs]
    R --> NET[Network I/O<br/>RPC, DB, queues, clients]
    CPU & MEM & DSK & NET --> B[Throughput is set by the first resource to saturate]
```

> **Bottleneck rule:** system throughput = capacity of its **most saturated** resource. Doubling a resource that isn't the bottleneck changes nothing. Always identify the limit **before** spending money or time.

---

## 25.2 The Speed Hierarchy (Why Where Data Lives Matters)

Approximate **orders of magnitude** (commonly cited; real values depend on hardware, so measure yours):

| Storage / hop | Typical access time (order of magnitude) | Relative to RAM |
|---------------|------------------------------------------|-----------------|
| CPU L1/L2 cache | ~1 to 10 nanoseconds | much faster |
| **RAM** | ~100 nanoseconds | 1× |
| **NVMe/SSD** random read | ~tens to hundreds of microseconds | ~hundreds to thousands × slower |
| **Spinning disk (HDD)** random read | ~milliseconds | ~tens of thousands × slower |
| Network round trip, same data center | ~hundreds of microseconds to ~1 ms | ~thousands × slower |
| Network round trip, cross-region | ~tens to 100+ milliseconds | ~millions × slower |

```mermaid
flowchart LR
    A[CPU cache<br/>ns] --> B[RAM<br/>about 100 ns] --> C[SSD<br/>about 100 µs] --> D[Network in DC<br/>about 0.5 ms] --> E[HDD seek<br/>about 5-10 ms] --> F[Cross-region<br/>about 50-150 ms]
```

**Consequences you can reason with**
- Serving from **RAM** (cache, buffer pool) is **orders of magnitude** cheaper than hitting disk. This is why "working set fits in RAM" is the biggest database performance factor.
- **Sequential** disk access is far faster than **random** access (especially on HDD, still true on SSD). Logs (WAL, Kafka) append sequentially for this reason.
- **Network hops dominate** when you make many small calls (Part 3.1).
- A cross-region call costs more than thousands of in-memory operations: keep chatty paths local.

---

## 25.3 Reading the Dashboards: What Each Signal Means

### CPU
| Signal | Meaning | Action |
|--------|---------|--------|
| High **user** CPU | App code is computing (JSON, LINQ, crypto, regex) | Profile; optimize hot paths; scale out |
| High **system** CPU | Kernel work: syscalls, networking, context switching | Reduce syscalls/threads; tune I/O |
| High **iowait** | CPUs idle waiting on disk | Disk is the bottleneck, not CPU |
| High **steal** (VMs) | Hypervisor gave your CPU to others | Noisy neighbor; move/resize instance |
| **Run queue / load average** > cores | More runnable threads than cores: **saturation** | Reduce concurrency or add cores |
| Container **CPU throttling** | cgroup quota exceeded: process paused even if host is idle | Raise CPU limit; reduce burstiness |
| Single core at 100%, others idle | Single-threaded bottleneck (lock, one hot thread, Redis main thread) | Remove serialization; shard |

### Memory
| Signal | Meaning | Action |
|--------|---------|--------|
| RSS growing steadily | Leak or unbounded cache/queue | Heap analysis, bounds |
| Page cache large | **Good**: OS using free RAM to cache disk | Don't "reclaim" it; it speeds up reads |
| **Swap in use / swap activity** | Not enough RAM: severe latency | Add RAM, reduce memory use |
| **OOM kill** (container/host) | Memory limit exceeded | Raise limit or reduce usage; check GC settings |
| High GC time | Allocation pressure | Part 26 |

### Disk
| Signal | Meaning | Action |
|--------|---------|--------|
| High **utilization / await (latency)** | Disk saturated: queued I/O | Faster disk, more IOPS, reduce I/O (indexes, caching, batching) |
| Many **small random** reads | Working set doesn't fit RAM or poor index use | Add RAM, covering indexes |
| High write throughput, WAL pressure | Write-heavy | Batch, group commit, faster storage for WAL |
| Disk space near full | Hard stop risk | Retention, partition drop, expand |

### Network
| Signal | Meaning | Action |
|--------|---------|--------|
| Bandwidth near NIC/link limit | Payload too big or too many clients | Compress, trim payloads, scale out |
| Retransmits / packet loss | Network problems | Investigate path, MTU, congestion |
| Many `TIME_WAIT` / port exhaustion | Connection churn | Reuse connections, pooling, keep-alive |
| High connection count | Long-lived sockets (SSE/WS) | Capacity per instance, file descriptor limits |

**Everyday tools:** `top/htop`, `vmstat 1`, `iostat -x 1`, `free -m`, `sar`, `ss -s`, `docker stats`, `kubectl top`, `dotnet-counters`, `pg_stat_activity`, `EXPLAIN (ANALYZE, BUFFERS)`.

---

## 25.4 Utilization vs. Saturation: The Hockey-Stick Curve

- **Utilization** = how busy a resource is. **Saturation** = work **waiting** because it's busy (queues). Latency is hurt by *saturation*, and queues grow **non-linearly** as utilization approaches 100%.

For a simple single-server queue model: `response time ≈ service time ÷ (1 − utilization)`.

| Utilization | Response time for a 10 ms service time (model arithmetic) |
|-------------|-----------------------------------------------------------|
| 50% | 20 ms |
| 70% | ≈ 33 ms |
| 80% | 50 ms |
| 90% | 100 ms |
| 95% | 200 ms |

```mermaid
xychart-beta
    title "Response time vs utilization (model, service time 10 ms)"
    x-axis "Utilization %" [10, 30, 50, 70, 80, 90, 95]
    y-axis "Response time (ms)" 0 --> 220
    line [11, 14, 20, 33, 50, 100, 200]
```

> **Takeaway:** running a resource at 90%+ is **not efficient**, it is **fragile**: small bursts cause huge latency. Plan **headroom** (commonly 50% to 70% steady-state utilization for latency-sensitive tiers, adjusted from measurement) and N+1 capacity.

---

## 25.5 "How Much Can This Server Handle?"

### Per-resource estimation

| Resource | Estimate | Example approach |
|----------|----------|------------------|
| **CPU** | `max req/s ≈ cores × (1 ÷ CPU-seconds per request) × target utilization` | Measure CPU time per request from a load test or profiler (not wall time) |
| **Memory** | `base + (memory per in-flight request × concurrency) + caches + connection buffers + OS page cache` | Don't forget per-connection memory (PostgreSQL backends, SSE streams) |
| **Disk** | IOPS and throughput needed (reads + writes + WAL) vs. volume limits | Count I/O per transaction from DB stats |
| **Network** | `req/s × bytes per request × 8` vs. NIC/instance limit | Include replication and backup traffic |
| **Concurrency** | `in-flight = rate × latency` (Little's Law) | Check pool sizes, thread limits, file descriptors |

**Illustrative CPU example (arithmetic only):** an endpoint uses 4 ms CPU per request; 8 cores; target 60% utilization.
`req/s ≈ 8 × (1 ÷ 0.004) × 0.6 = 1,200 req/s` before other limits (DB, network). If measured CPU per request doubles after a code change, capacity halves.

### The method
1. **Measure unit cost** (CPU ms, DB time, bytes, memory) per request/message.
2. Multiply by **peak load**.
3. Compare to **each** resource's limit with headroom.
4. The tightest one is your capacity; confirm with a **load test** (Part 20.6).

---

## 25.6 Query Optimization vs. Adding Resources

### Decision flow

```mermaid
flowchart TD
    A[Query or endpoint is slow] --> B{Is it doing unnecessary work?<br/>rows scanned >> rows returned,<br/>missing index, N+1, SELECT *}
    B -- Yes --> C[Optimize the work first<br/>index, rewrite, project, batch, cache]
    B -- No --> D{Does the working set fit in RAM?<br/>cache hit ratio low, many disk reads}
    D -- No --> E[Add RAM, or shrink working set<br/>covering indexes, partitioning, archive]
    D -- Yes --> F{Is disk I/O saturated?<br/>high await, queue depth}
    F -- Yes --> G[Faster or more IOPS storage,<br/>separate WAL, reduce writes]
    F -- No --> H{CPU saturated with optimal plans?}
    H -- Yes --> I[Scale up or out: replicas, more cores, split workload]
    H -- No --> J[Look for locks, connection waits,<br/>network, serialization, app-side]
```

### What to inspect when optimizing a query (PostgreSQL)

| Inspect | Tool | What it tells you |
|---------|------|-------------------|
| **Rows scanned vs. returned** | `EXPLAIN (ANALYZE, BUFFERS)` | Ratio shows wasted work (filtering late) |
| **Buffers: shared hit vs. read** | same | `hit` = from RAM; `read` = from disk/OS cache |
| **Sort/hash spill** | same (`Sort Method: external merge`, `Disk:`) | `work_mem` too small or too much data |
| **Temp files written** | `pg_stat_database.temp_files`, plan output | Memory spills to disk |
| **Loops × time per loop** | same | Nested loops repeating work |
| **Planner estimate vs. actual rows** | same | Bad statistics → bad plans (`ANALYZE`) |
| **Wait events** | `pg_stat_activity` | CPU vs. I/O vs. lock vs. WAL waits |
| **Total time across all calls** | `pg_stat_statements` | Which statements actually cost the most |
| **Cache hit ratio** | `pg_stat_database` / `pg_statio_*` | Is the working set in memory? |

> **Order of attack:** (1) reduce rows touched, (2) reduce columns/bytes, (3) reduce round trips, (4) improve cache residency, (5) only then add hardware.

### When resources are the right answer
- You've optimized plans, indexes, and access patterns, yet **cache hit ratio is low** because the hot data exceeds RAM → **add RAM**.
- Disk **latency/IOPS** saturated by legitimate load → **faster storage / provisioned IOPS**, or offload reads to replicas.
- CPU saturated by legitimate work across all cores → **bigger instance or more instances/replicas**.
- Disk **space** or retention growth → expand, archive, partition.

---

## 25.7 PostgreSQL Resource Knobs (Starting Points to Measure, Not Rules)

| Setting | What it controls | Common starting guidance | Danger |
|---------|-----------------|--------------------------|--------|
| `shared_buffers` | PostgreSQL's own page cache | Often ~25% of RAM as a starting point | Too large starves OS cache |
| `effective_cache_size` | Planner's *estimate* of total cache (PG + OS) | Often 50% to 75% of RAM | Only a hint; allocates nothing |
| `work_mem` | Memory **per sort/hash operation per query** | Small default; raise carefully | **Multiplied** by concurrent operations × connections → OOM risk |
| `maintenance_work_mem` | Vacuum/index build memory | Larger than `work_mem` | Many concurrent maintenance jobs |
| `max_connections` | Backend process limit | Keep modest; use a pooler | Each connection is a **process** with memory |
| `max_wal_size`, `checkpoint_timeout` | Checkpoint frequency | Larger reduces checkpoint I/O spikes | Longer crash recovery |
| `random_page_cost` | Planner's random-read cost | Lower (e.g., ~1.1) on SSD | Wrong value → seq scan vs. index mistakes |
| `effective_io_concurrency` | Parallel prefetch for bitmap scans | Higher on SSD/NVMe | Hardware dependent |
| `max_parallel_workers_per_gather`, `max_worker_processes` | Parallel query | Moderate | CPU contention |
| `synchronous_commit` | Durability vs. latency | `on` for critical | `off` can lose last commits |

**Memory multiplication trap:** `work_mem = 64MB`, a query with 3 sort/hash nodes, 100 concurrent such queries → up to ~19 GB. Size by the **worst-case product**, not the single query.

---

## 25.8 Disk in Depth

| Concept | Meaning | Why you care |
|---------|---------|--------------|
| **IOPS** | I/O operations per second | Random small reads/writes limit (OLTP) |
| **Throughput (MB/s)** | Bytes per second | Sequential scans, backups, bulk loads |
| **Latency** | Time per I/O | Commit latency (WAL fsync), cache-miss cost |
| **Queue depth** | Outstanding I/Os | High = saturation |
| **Sequential vs. random** | Access pattern | Sequential is far cheaper; design for appends (logs, partitions) |
| **Write amplification** | Physical writes > logical writes (indexes, WAL, SSD internals) | Fewer indexes = fewer physical writes |
| **fsync / durability** | Forcing data to stable storage | Commit speed vs. safety |
| **Cloud volumes** | Provisioned IOPS/throughput caps; burst credits | A disk can be "full speed" until burst credits end |

**When to add/upgrade disk:** space nearing limits (retention), IOPS or latency saturated after query optimization, WAL on same volume as data causing contention (separate WAL volume), backup/restore time unacceptable.

---

## 25.9 Memory and CPU in Depth

**Memory**
- **Working set** = data touched repeatedly. If it fits RAM, reads are cheap; if not, performance cliff.
- **Page cache** (Linux) caches disk files in free RAM. "Free memory is low" is normal on a healthy DB host.
- **Swap** activity on a latency-sensitive server is a red flag.
- **Containers:** memory limit applies to the whole cgroup (heap + native + page cache accounting); exceeding it = **OOM kill**. Leave headroom above steady usage.

**CPU**
- More **threads than cores** → context switching overhead; more work isn't done faster.
- **Hyper-threads** are not full cores.
- **Container CPU limits** use quotas: bursty apps can be throttled even with low average usage.
- **NUMA** (large servers): memory access cost varies by socket; matters at high scale.

---

## 25.10 Vertical vs. Horizontal Scaling

| | Vertical (bigger machine) | Horizontal (more machines) |
|---|---------------------------|----------------------------|
| Good for | Databases (primary), quick relief, simplicity | Stateless apps, consumers, read replicas |
| Limits | Hardware ceiling, cost curve, single point of failure | Requires statelessness/partitioning; coordination overhead |
| Failure impact | Big blast radius | Smaller per-node blast radius |
| Operational | Simple | More moving parts |

**Rule:** scale **stateless tiers horizontally**, scale **stateful primaries vertically first** (then replicas/partitioning/sharding). Always keep **headroom** and **N+1**.

---

## 25.11 Parallelism: How to Think and Optimize It

### 1. Definitions
- **Concurrency** = dealing with many things at once (interleaving), e.g., one thread awaiting 100 I/O operations.
- **Parallelism** = doing many things **simultaneously** on multiple cores/machines.
- A system can be concurrent without being parallel (single core), and parallel without much concurrency (one big computation split across cores).

### 2. Types of Parallelism

| Type | Idea | Example |
|------|------|---------|
| **Data parallelism** | Same operation on different chunks of data | Process 8 partitions of a table with 8 workers; PLINQ over a large array |
| **Task parallelism** | Different operations at the same time | Call pricing, tax, inventory APIs simultaneously |
| **Pipeline parallelism** | Stages run at once on different items | Read → parse → write with bounded channels between stages |
| **Distributed parallelism** | Across machines | Kafka partitions + consumer group; partitioned jobs on several machines |

```mermaid
flowchart LR
    subgraph sg1["Data parallelism"]
        D[Big dataset] --> C1[Chunk 1 worker]
        D --> C2[Chunk 2 worker]
        D --> C3[Chunk 3 worker]
        C1 & C2 & C3 --> M[Merge results]
    end
    subgraph sg2["Pipeline parallelism"]
        R[Read] --> P[Parse] --> W[Write]
    end
```

### 3. Amdahl's Law and Efficiency
If a fraction `s` of the work is serial, **maximum speedup = 1 ÷ s**, regardless of cores. With 10% serial work, you can never exceed 10× speedup. **Efficiency** = speedup ÷ number of workers; falling efficiency means overhead/contention is eating gains.

### 4. Parallelism Is Worth It Only When…
- Work is **divisible** into independent chunks.
- Chunks are **large enough** that coordination cost is small (granularity).
- The resource isn't already saturated (more parallel I/O on a saturated disk does nothing).
- **Merging results** isn't the bottleneck (serial part).

### 5. Where Parallelism Hides in Your Stack

| Layer | Mechanism | Tuning notes |
|-------|----------|--------------|
| **PostgreSQL** | Parallel query (workers scan/aggregate/join), parallel index build, partition-wise joins | `max_parallel_workers_per_gather`; used for large scans, not small OLTP lookups; competes for CPU |
| **.NET compute** | `Parallel.For/ForEach`, PLINQ | Bound by cores; avoid for tiny work; avoid on web request threads for heavy loads |
| **.NET I/O** | `Task.WhenAll`, `Parallel.ForEachAsync`, `Channel<T>` | Bound by dependency capacity/pool |
| **Messaging** | Partitions + consumers, competing consumers | Bounded by partitions, DB, downstream |
| **Batch/analytics** | ClickHouse parallel scans, partitioned batch jobs by key | Data layout and skew decide speed |
| **Web tier** | Multiple instances behind LB | Statelessness |

### 6. Parallelism Optimization Checklist
- Is the work **I/O-bound** (use async concurrency) or **CPU-bound** (use true parallelism, ≤ cores)?
- What is the **serial fraction**? Where do results merge?
- Is **granularity** right (not millions of tiny tasks, not a few giant ones)?
- Is there **skew** (one chunk takes 10× longer: "straggler")? → smaller/dynamic chunks.
- Is **contention** (locks, shared counters) serializing the workers?
- Did I **measure** speedup, or did adding workers slow things down?
- Does parallelism **change ordering** or **overload a dependency**?

---

## 25.12 "Am I at the Limit?" Triage

| Observation | Probable limit | Next step |
|-------------|----------------|-----------|
| CPU ≥ 80 to 90% sustained on all cores, plans optimal | **CPU** | Optimize hot code, scale out, bigger instance |
| iowait high, disk latency high | **Disk** | Reduce I/O (indexes/cache), faster volume, add RAM |
| Cache hit ratio low, many reads | **RAM (working set)** | More RAM, narrower indexes, partition/archive |
| Swap/OOM | **RAM** | More RAM, fix leaks, tune limits |
| NIC saturated | **Network** | Compress, trim payloads, scale out |
| CPU/disk idle but requests wait | **Software limit** (pool, lock, semaphore, thread pool) | Part 15.2 |
| One core pegged | **Single-threaded bottleneck** | Remove serialization; shard |
| Latency fine at low load, collapses at high load | **Saturation (hockey stick)** | Headroom, admission control |

### Docker/Compose resource limits (to experiment safely)
```yaml
services:
  api:
    image: swaps-api
    deploy:
      resources:
        limits: { cpus: "2.0", memory: 1g }       # cgroup limits: observe throttling and OOM behavior
    mem_swappiness: 0
  postgres:
    image: postgres:16
    command: ["postgres","-c","shared_buffers=512MB","-c","work_mem=16MB","-c","max_connections=100"]
    deploy: { resources: { limits: { cpus: "2.0", memory: 2g } } }
```
Run a load test against a constrained container and watch `docker stats`: it is the cheapest way to **feel** what CPU throttling and memory limits do.

---

## 25.13 Cases

| Case | Symptoms | Reasoning | Action |
|------|----------|-----------|--------|
| **Monthly report query 40 s** | One query dominates CPU/IO; plan shows seq scan + sort spill | Unnecessary work + `work_mem` spill | Index/partition prune, summary table; maybe larger `work_mem` for that role |
| **API p95 rises with traffic, CPU 40%** | Thread pool queue length grows | Software limit, not hardware | Remove blocking calls (Part 15) |
| **DB slow after data growth** | Cache hit ratio drops, disk reads up | Working set > RAM | Add RAM / covering indexes / archive |
| **Consumer can't keep up** | DB write latency high, disk await high | Disk-bound writes | Batch/COPY, fewer indexes, faster WAL storage |
| **Container restarts randomly** | OOM kill logs | Limit < peak usage (heap + native) | Raise limit, reduce cache, tune GC (Part 26) |
| **Nightly batch takes hours** | One core busy, others idle | Serial fraction / skew | Partition work, parallelize by key, bounded workers |

## 25.14 Checklist
- Which resource is saturated (not merely busy)? Evidence from metrics?
- Have I removed unnecessary work before adding hardware?
- Does the working set fit RAM? What's the cache hit ratio?
- Do I have headroom (≤ ~70% steady) and N+1 capacity?
- Is parallelism bounded, measured, and applied to divisible work?
- Are container/cgroup limits sized above real peak usage?

---

