# Part 28 – Data Processing: Batch vs. Stream, and Disk vs. RAM

> **Related deep dives:** [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability), [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth)



> **The mindset:** "processing data" is two decisions: **when** you compute (in bulk after the fact, or continuously as data arrives) and **where** the data lives while you compute (RAM or disk). Those two choices decide cost, speed, freshness and complexity. Most teams need far less "real-time" than they think, but when they do, the design is different from the ground up.

**Terms you must own:** batch processing, stream processing, micro-batch, bounded vs. unbounded data, event time vs. processing time, window (tumbling/sliding/session), watermark, late data, stateful processing, checkpoint, incremental aggregation, page cache, sequential vs. random I/O, working set, in-memory vs. on-disk systems.

---

## 28.1 Batch vs. Stream: The Core Difference

```mermaid
flowchart LR
    subgraph sg1["Batch processing"]
        D1[(Bounded dataset<br/>yesterday's transactions)] --> J1[Job runs<br/>minutes to hours] --> O1[(Results table / report)]
    end
    subgraph sg2["Stream processing"]
        E[Unbounded events<br/>as they arrive] --> J2[Continuously running consumer<br/>keeps state] --> O2[(Updated results<br/>seconds or less)]
    end
```

| | **Batch** | **Stream** |
|---|-----------|------------|
| Input | **Bounded**: a finite dataset ("all swaps of March") | **Unbounded**: events keep coming |
| Execution | Runs, finishes, exits (scheduled) | Runs continuously |
| Latency to result | Minutes to hours | Milliseconds to seconds |
| Efficiency per record | Very high (big sequential reads, set-based SQL, bulk writes) | Lower per record, but always up to date |
| Complexity | Lower | Higher: state, ordering, late data, failure recovery |
| Correctness model | Recompute from scratch is easy | Must handle out-of-order, duplicates, replays |
| Typical uses | Daily reports, billing runs, reconciliation, backfills, archiving | Fraud checks, live dashboards, alerting, status fan-out |
| Failure recovery | Re-run the job (make it idempotent) | Resume from offset/checkpoint, dedupe |

**Micro-batch** = stream processing done as tiny frequent batches (every few seconds). Often the sweet spot: near-real-time freshness with batch-like simplicity (for example, a worker that every 5 seconds upserts incremental aggregates into a summary table).

> **Rule of thumb:** *use batch unless the business value of fresher data justifies the complexity of streaming.* Ask: **"what decision changes if this data is 5 seconds old instead of 1 hour old?"** If none, batch it.

---

## 28.2 When Is Real-Time Actually Needed?

| Need | Real-time? | Approach |
|------|-----------|----------|
| Fraud/limit check **before** approving a payment | **Yes** (inside the request path) | Low-latency check against precomputed features in cache/DB |
| Alert when a battery overheats | **Yes** (safety) | Stream consumer + thresholds |
| Live ops dashboard | Near-real-time (seconds to a minute) | Incremental aggregation + short cache |
| Monthly invoices | **No** | Batch |
| Daily revenue report | **No** | Batch / materialized view |
| User-facing status ("my swap is at step 3") | Near-real-time | Events + SSE/WebSocket (Part 31) |
| Reconciliation with bank files | **No** | Batch |

```mermaid
flowchart TD
    A[Need to process data] --> B{Does a decision or action in the next<br/>few seconds depend on it?}
    B -- Yes --> C{Inside the user request path?}
    C -- Yes --> D[Synchronous check using<br/>precomputed data in cache or DB]
    C -- No --> E[Stream consumers on a broker]
    B -- No --> F{Is freshness of minutes acceptable?}
    F -- Yes --> G[Micro-batch or frequent incremental job]
    F -- No --> H[Scheduled batch]
```

---

## 28.3 Disk vs. RAM: How Reading Really Works

### 1. The Read Path
```mermaid
flowchart TD
    Q[Read request] --> A{In application cache RAM?<br/>Redis or in-process}
    A -- Yes --> RA[Fastest: no I/O]
    A -- No --> B{In database buffer pool RAM?}
    B -- Yes --> RB[Fast: memory access]
    B -- No --> C{In OS page cache RAM?}
    C -- Yes --> RC[Fast: memory copy]
    C -- No --> D[Disk read<br/>SSD: tens to hundreds of microseconds<br/>HDD: milliseconds]
    D --> E[Data placed in cache for next time]
```
Part 25.2 gave the orders of magnitude: RAM is hundreds to thousands of times faster per access than SSD, and far more than HDD. So **the biggest performance lever is how often the data you need is already in RAM.**

### 2. Principles
| Principle | Why it matters | Where you see it |
|-----------|----------------|------------------|
| **Working set in RAM** | Cache hits are cheap, misses are expensive | PostgreSQL shared buffers + OS cache; Redis |
| **Sequential ≫ random I/O** | Disks (and SSDs) are much faster at streaming than at scattered reads | WAL, Kafka segments, LSM trees, table scans |
| **Page cache** | The OS keeps recently read file pages in free RAM | "Disk" reads often hit RAM; low free memory is normal |
| **Batching** | One big read/write amortizes seek, syscall, and network costs | Bulk inserts, Kafka batches, `COPY` |
| **Compression** | Less data to move, more data fits in RAM | Columnar stores, Kafka batches |
| **Locality** | Keep related data physically together | Clustered/partitioned data, composite keys |

### 3. In-Memory vs. On-Disk Systems
| System | Where data lives | Consequence |
|--------|------------------|-------------|
| **Redis** | RAM (optional persistence to disk) | Very fast; dataset must fit memory; persistence is a durability layer, not the read path |
| **PostgreSQL** | Disk, with RAM caching (buffers + OS cache) | Capacity far above RAM; speed depends on cache residency |
| **Kafka** | Disk log, served mostly from page cache | Throughput from sequential I/O + page cache + zero-copy (Part 6.7) |
| **ClickHouse** | Disk columns, compressed, scanned in bulk | Fast scans because only needed columns are read |
| **Application heap** | RAM (managed by GC) | Fast but bounded by container memory; GC cost grows with live data (Part 26, 38) |

### 4. Design Implications
- **Decide what must be hot** (RAM), what can be warm (SSD), and what can be cold (object storage/archive). Cost per GB differs by large factors.
- **Estimate the working set** (hot data + indexes). If it exceeds RAM, performance falls off a cliff because misses become disk reads (Part 34.11).
- **Don't load a dataset into app memory to "make it fast"**: it adds GC pressure and duplicates what the database cache already does. Stream or cache **hot subsets** only.
- **Warm-up matters:** after restart, caches are cold; expect slower first requests (pre-warm, ramp traffic).

---

## 28.4 Stream Processing Concepts

### Event Time vs. Processing Time
- **Event time:** when it actually happened (timestamp inside the event).
- **Processing time:** when your system saw it.
Networks delay and reorder, so aggregating by arrival time gives **wrong** results. Correct streaming uses **event time** plus a **watermark** (an assumption about how late events can be).

```mermaid
flowchart LR
    E1[Event t=10:00:05<br/>arrives 10:00:06] --> P[Consumer with window state]
    E2[Event t=10:00:03<br/>arrives 10:00:09 late] --> P
    P --> W[Window 10:00:00 to 10:00:10<br/>stays open until watermark passes<br/>then emits the result]
```

| Concept | Meaning |
|---------|---------|
| **Tumbling window** | Fixed, non-overlapping intervals (every 1 minute) |
| **Sliding window** | Overlapping intervals (last 5 min, updated every minute) |
| **Session window** | Activity gaps define windows (a user session) |
| **Watermark** | "No more events older than T are expected": lets windows close |
| **Late data** | Arrives after the watermark: drop, side-output, or correct the result |
| **State** | Counters/sets/joins held across events; must survive crashes (checkpoint or rebuild from the log) |
| **Idempotent sink** | Writing results with upserts so replays don't double-count |

### The Simple, Solid Pattern: Consumer + Incremental Aggregate
Many "real-time dashboard" needs are met by an ordinary consumer writing **incremental aggregates** into the database:

```csharp
// Idempotent incremental aggregation: safe to re-run, tolerant of duplicates and replays
const string sql = @"
INSERT INTO station_minute_stats (station_id, minute, swaps, revenue_minor)
SELECT station_id, date_trunc('minute', finished_at), count(*), sum(cost_minor)
FROM swaps
WHERE finished_at >= @from AND finished_at < @to AND status = 'completed'
GROUP BY 1, 2
ON CONFLICT (station_id, minute) DO UPDATE
SET swaps = EXCLUDED.swaps, revenue_minor = EXCLUDED.revenue_minor;";
// Run every few seconds over a trailing window (for example the last 5 minutes) to absorb late events.
```

---

## 28.5 Use Cases

| Use case | Mode | Design sketch |
|----------|------|---------------|
| **Daily settlement and reconciliation (payments)** | Batch | Nightly job compares ledger vs. bank files; mismatches go to an exceptions table |
| **Fraud/limit checks on transactions** | Synchronous check + stream updates | Events update per-account rolling counters in Redis/DB; the request path reads them in milliseconds |
| **Battery overheating alerts** | Stream | Consumer evaluates thresholds per device, raises alerts |
| **Live fleet dashboard** | Micro-batch | Consumer updates summary tables every few seconds; API caches briefly |
| **Notification campaign analytics** | Batch/micro-batch | Delivery events aggregated by hour |
| **Clickstream/telemetry history** | Stream into columnar store + batch backfills | Broker → batch writer into ClickHouse; replay to fix logic |
| **Archiving old data** | Batch | Detach old partitions, export, drop |

## 28.6 Failure Scenarios
- **Late/out-of-order events** corrupt aggregates → event-time windows, trailing recompute, idempotent upserts.
- **Duplicate events** double-count → dedupe keys, idempotent writes.
- **State loss on crash** → rebuild from the durable log (offsets) or checkpoint.
- **Backpressure** when the sink is slow → bounded buffers, batch writes, shed low-value data.
- **Reprocessing changes history** → versioned outputs, side-by-side validation.

## 28.7 Checklist
- Is the question answerable with **batch**? What decision needs fresher data and by how much?
- Is the data **bounded** or **unbounded**? Do I need **event-time** correctness?
- Does the **working set** fit in RAM? What happens on a cold start?
- How are **late data, duplicates, and failures** handled? Can I **replay** from a durable log?
- Is the simplest tool (consumer + SQL, or scheduled SQL) enough?

---

