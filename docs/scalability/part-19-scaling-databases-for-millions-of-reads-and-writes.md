# Part 19 – Scaling Databases for Millions of Reads and Writes

> **Related deep dives:** [Part 27 – Database Internals: How Things Work Inside](../foundations/part-27-database-internals-how-things-work-inside.md#part-27--database-internals-how-things-work-inside), [Part 34 – The Query Optimizer and RAM Inside the Database](../foundations/part-34-the-query-optimizer-and-ram-inside-the-database.md#part-34--the-query-optimizer-and-ram-inside-the-database), [Part 35 – Data Modeling in Depth: From Business Rules to Bytes](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md#part-35--data-modeling-in-depth-from-business-rules-to-bytes), [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity)

## Architecture sketch

```arch
{
 "title": "Sharding: route by key, scale writes horizontally",
 "nodes": [
  {
   "id": "c",
   "label": "Clients",
   "type": "client",
   "col": 0,
   "row": 1
  },
  {
   "id": "a",
   "label": "API",
   "type": "service",
   "col": 1,
   "row": 1
  },
  {
   "id": "rt",
   "label": "Shard router\nhash(user_id)",
   "type": "gateway",
   "col": 2,
   "row": 1
  },
  {
   "id": "s1",
   "label": "Shard 1",
   "type": "db",
   "col": 3,
   "row": 0
  },
  {
   "id": "s2",
   "label": "Shard 2",
   "type": "db",
   "col": 3,
   "row": 1
  },
  {
   "id": "s3",
   "label": "Shard 3",
   "type": "db",
   "col": 3,
   "row": 2
  }
 ],
 "edges": [
  [
   "c",
   "a"
  ],
  [
   "a",
   "rt"
  ],
  [
   "rt",
   "s1",
   "user_id % 3 = 0"
  ],
  [
   "rt",
   "s2",
   "= 1"
  ],
  [
   "rt",
   "s3",
   "= 2"
  ]
 ]
}
```





> **The mindset:** "millions" is not a technology, it is **arithmetic**. Convert the requirement into requests per second, bytes per second, and concurrent connections, find which resource saturates first, then climb the cheapest rung of the ladder that fixes *that* resource. **Never jump to sharding because the number sounds big.**

> **About numbers:** this part uses *illustrative inputs* to show how to calculate. They are not benchmarks. Always replace them with your measured traffic and your hardware's measured limits.

---

## 19.1 Turn the Requirement into Numbers

### 1. Problem
"We need to handle millions of reads and writes" can mean 50 requests/second or 500,000 requests/second. The design differs by orders of magnitude.

### 2. Mental Model: The Five Numbers

| Number | How to get it | Why it matters |
|--------|---------------|----------------|
| **Average rate** | events per day ÷ 86,400 | Baseline load |
| **Peak rate** | average × peak factor (measure it; 3× to 10× is common, but yours may differ) | Capacity must cover peak, not average |
| **Read : write ratio** | From metrics (`pg_stat_statements`, API logs) | Decides replicas/caching vs. write scaling |
| **Row size and write amplification** | Row bytes + index entries + WAL | Real I/O per logical write |
| **Concurrency** | Little's Law: `in-flight = rate × average latency` | Connection pool, thread, and DB session sizing |

**Worked example (illustrative arithmetic only):** 20 million swap-related events per day.
- Average = 20,000,000 ÷ 86,400 ≈ 231 events/s.
- If peak is 8× average → ≈ 1,850 events/s.
- If each event runs a 5 ms transaction → in-flight ≈ 1,850 × 0.005 ≈ 9 concurrent transactions. That is a **small** number; one tuned PostgreSQL node handles it comfortably *if* queries are indexed and connections are pooled.
- Now suppose each event does 6 indexed writes (table + 5 indexes): the logical rate of 1,850 becomes ≈ 11,000 index/heap changes per second, plus WAL. **Write amplification** is why index count matters.

```mermaid
flowchart LR
    A[Business volume<br/>per day] --> B[Average rate/s]
    B --> C[Peak rate/s<br/>x peak factor]
    C --> D[In-flight = rate x latency<br/>Little's Law]
    D --> E[Connection pool +<br/>CPU cores needed]
    C --> F[Write amplification<br/>rows x indexes x WAL]
    F --> G[Disk IOPS / throughput<br/>replication bandwidth]
```

### 3. What Actually Limits a Database

| Limit | Symptom | First fixes |
|-------|---------|-------------|
| **CPU** | Query CPU near max, slow plans | Better indexes/queries, caching, read replicas |
| **Disk I/O (reads)** | Buffer cache misses, `read` waits | More RAM (working set in memory), covering indexes, partitioning |
| **Disk I/O (writes) / WAL** | `WALWrite`, `fsync` waits, replication lag | Batch writes, fewer indexes, faster storage, group commit |
| **Connections** | `too many clients`, pool timeouts | Pooling (PgBouncer), shorter scopes, bound concurrency |
| **Locks / hot rows** | `Lock` wait events, serialized updates | Redesign contention (sharded counters, queues, optimistic concurrency) |
| **Replication** | Replica lag growing | Reduce write volume, tune replicas, avoid long replica queries |
| **Storage size** | Vacuum/index maintenance too slow | Partitioning, archiving, retention |
| **Single-node ceiling** | All of the above tuned, still saturated | Functional split, then sharding |

---

## 19.2 The Scaling Ladder

```mermaid
flowchart TD
    subgraph sg1["READS: climb only when the rung below is exhausted"]
        R1[1 Fix queries + indexes + projections] --> R2[2 Cache hot reads: HTTP, Redis, in-memory]
        R2 --> R3[3 Read replicas with lag-aware routing]
        R3 --> R4[4 Read models: summary tables, materialized views, search index]
        R4 --> R5[5 Partition + archive cold data]
        R5 --> R6[6 Shard or move analytics to columnar store]
    end
    subgraph sg2["WRITES: climb only when the rung below is exhausted"]
        W1[1 Fewer round trips: batching, COPY, set-based SQL] --> W2[2 Fewer index/WAL costs: drop unused indexes, narrow rows]
        W2 --> W3[3 Remove hot rows: sharded counters, append-only + aggregate]
        W3 --> W4[4 Smooth spikes: queue-buffered writes, batch consumers]
        W4 --> W5[5 Partition by time/key to shrink indexes]
        W5 --> W6[6 Vertical scale, then functional split, then shard]
    end
```

**Rule:** reads scale out relatively easily (copies). **Writes do not** because every write must reach the single authoritative owner of the data. That is why write scaling is mostly about **doing fewer, larger, more spread-out writes**, and only finally about splitting ownership (sharding).

---

## 19.3 Scaling Reads to Millions

### 1. Layered Read Path

```mermaid
flowchart LR
    U[Client] --> CDN[CDN / HTTP cache<br/>ETag, max-age]
    CDN --> API[API instances<br/>in-memory cache for tiny static data]
    API --> RC[(Redis<br/>hot entities, computed responses)]
    RC -. miss .-> RR[(Read replicas)]
    RC -. miss/consistency needed .-> P[(Primary)]
    API --> RM[(Read models:<br/>summary tables / search)]
```

| Layer | Best for | Staleness | Watch out |
|-------|----------|-----------|-----------|
| **CDN / HTTP cache** | Public, identical-for-everyone data (station catalog, static config) | `max-age` | Never cache personalized data on shared caches |
| **In-process memory cache** | Tiny reference data, per-instance | Seconds to minutes | Instances disagree; memory per instance |
| **Redis** | Hot entities and precomputed responses | TTL / invalidation | Stampede, invalidation races, Redis outage |
| **Read replica** | Heavy or varied reads tolerant of lag | Replica lag | Read-your-writes; long queries conflicting with replication |
| **Read model (summary/MV/search index)** | Dashboards, lists, search | Refresh interval | Rebuild/backfill pipeline |
| **Primary** | Reads needing strong consistency | None | Protect it |

### 2. Replica Routing That Respects Consistency

```csharp
public enum ReadConsistency { Eventual, ReadYourWrites, Strong }

public class DbRouter
{
    private readonly IDbContextFactory<PrimaryDbContext> _primary;
    private readonly IDbContextFactory<ReplicaDbContext> _replica;
    private readonly IReplicaLagMonitor _lag;      // exposes current lag (e.g., from pg_stat_replication / pg_last_xact_replay_timestamp)
    private readonly IRecentWriteTracker _recent;  // remembers "user X wrote at time T" (Redis, short TTL)

    public async Task<DbContext> GetForReadAsync(ReadConsistency level, string userKey, CancellationToken ct)
    {
        if (level == ReadConsistency.Strong) return await _primary.CreateDbContextAsync(ct);

        if (level == ReadConsistency.ReadYourWrites && await _recent.WroteRecentlyAsync(userKey, ct))
            return await _primary.CreateDbContextAsync(ct);          // user just wrote: avoid showing old data

        if (_lag.CurrentLag > TimeSpan.FromSeconds(5))               // replica too far behind: protect correctness
            return await _primary.CreateDbContextAsync(ct);

        return await _replica.CreateDbContextAsync(ct);
    }
}
```
- **Which reads can use replicas?** Lists, search, dashboards, history screens. **Which cannot?** "Check balance before charging", "is this swap in progress", uniqueness checks, anything inside a write transaction.
- **Replica query conflicts:** very long queries on a hot standby can be cancelled or can delay replay (`hot_standby_feedback`, `max_standby_streaming_delay` trade-offs). Keep replica queries short, or give heavy analytics its own replica.
- **Multiple replicas:** balance by connection (PgBouncer/HAProxy/driver multi-host) and remove lagging replicas from rotation.

### 3. Connection Pooling at Scale (PgBouncer)

| Mode | How it works | Good for | Caveats |
|------|-------------|----------|---------|
| **Session pooling** | Client keeps a server connection for its whole session | Apps needing session features | Little multiplexing benefit |
| **Transaction pooling** | Server connection assigned per transaction | **Many app instances, short transactions** (the usual scale choice) | No session state across transactions: session `SET`, advisory locks, `LISTEN/NOTIFY`, temp tables; prepared statements need care |
| **Statement pooling** | Per statement | Rare | No multi-statement transactions |

```
# Npgsql through PgBouncer in transaction mode
Host=pgbouncer;Database=app;Maximum Pool Size=50;No Reset On Close=true;Max Auto Prepare=0
```
**Math:** `app instances × app pool size` can be thousands of client connections, but PgBouncer multiplexes them over a **small number of real server connections** (often far less than the sum). More server connections is not faster: beyond a point, CPU context switching and lock contention make PostgreSQL slower.

### 4. Pre-Computed Read Models (CQRS-lite)
Instead of joining five tables per request, maintain a **per-screen table** updated by events:

```sql
CREATE TABLE user_home_view (
    user_id            uuid PRIMARY KEY,
    wallet_balance     numeric(12,2) NOT NULL,
    active_swap_id     uuid NULL,
    last_swap_summary  jsonb NULL,
    updated_at         timestamptz NOT NULL
);
-- Read path: one primary-key lookup. Write path: an event handler upserts this row (idempotent, version-guarded).
```
**Trade-offs:** reads become trivial; you take on a projection pipeline, eventual consistency, and rebuild tooling. Use when a screen's join cost dominates and its freshness tolerance allows it.

### 5. Efficiency Checklist for Reads
- Do hot queries hit an **index-only scan** or a primary-key lookup?
- Is the **working set** (hot data + indexes) smaller than RAM? (Check cache hit ratio.)
- Are lists **keyset-paginated** with a capped page size?
- Is every cache entry **bounded, versioned, and TTL'd**, with single-flight rebuild?
- Do replicas have **lag monitoring and automatic removal**?

---

## 19.4 Scaling Writes to Millions

### 1. Why Writes Are Hard
Each committed write must be **durable** (WAL flushed), **indexed** (every index updated), **replicated**, and possibly **locked**. The primary is the single serialization point.

```mermaid
flowchart LR
    A[App write] --> B[Parse / plan]
    B --> C[Lock rows]
    C --> D[Heap + every index updated]
    D --> E[WAL record]
    E --> F[fsync on commit]
    F --> G[Replicate to standbys]
    G --> H[Vacuum later cleans old row versions]
```

### 2. Techniques (in rough order of cost-effectiveness)

| # | Technique | Problem solved | Trade-off |
|---|-----------|---------------|-----------|
| 1 | **Batch inserts / multi-row `INSERT` / `COPY`** | Per-statement overhead and per-commit fsync | Larger transactions; partial-failure handling |
| 2 | **Group work per transaction** (commit N rows, not 1) | One fsync amortized over many rows | Bigger rollback blast radius |
| 3 | **Drop unused indexes, narrow rows** | Write amplification | Slower reads that relied on them |
| 4 | **Append-only writes + aggregate later** | Update contention and bloat | Need aggregation jobs |
| 5 | **Avoid hot rows** (sharded counters, per-entity rows) | Lock serialization on one row | More rows to sum |
| 6 | **HOT updates** (`fillfactor` < 100, don't update indexed columns) | Index churn on updates | Slightly more disk |
| 7 | **Queue-buffered writes** (broker → batch consumer) | Spikes exceeding DB write capacity | Delay; need idempotency and ordering design |
| 8 | **Partitioning** | Huge indexes/vacuum on one table | Partition-key constraints, lifecycle management |
| 9 | **`synchronous_commit = off` for loss-tolerant tables** | fsync latency per commit | **Can lose the last moments of commits on crash**: never for money |
| 10 | **Time-ordered keys (UUIDv7/ULID/bigserial) instead of random UUIDv4 on hot insert tables** | Random inserts scatter across the whole index → cache misses, page splits | Less opaque IDs; timestamp leakage consideration |
| 11 | **Functional split** (move high-write telemetry to its own database/store) | One workload starving another | Cross-database consistency by events |
| 12 | **Sharding** | Single-node write ceiling | Big operational and query complexity |

### 3. Hot Row Problem and Sharded Counters

```sql
-- BAD under high concurrency: every swap finish updates the same row → updates serialize on its lock
UPDATE station_stats SET swap_count = swap_count + 1 WHERE station_id = @s;

-- BETTER: spread increments across N slots, sum on read (or aggregate periodically)
CREATE TABLE station_swap_counter (
    station_id uuid NOT NULL,
    slot       smallint NOT NULL,           -- 0..15
    delta      bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (station_id, slot)
);
INSERT INTO station_swap_counter (station_id, slot, delta)
VALUES (@s, (random()*15)::int, 1)
ON CONFLICT (station_id, slot) DO UPDATE SET delta = station_swap_counter.delta + 1;

SELECT sum(delta) FROM station_swap_counter WHERE station_id = @s;   -- cheap: 16 rows
```
Alternative: **append-only events** + periodic rollup into a stats table; or counters in Redis flushed in batches (accept that Redis counters must be reconcilable).

### 4. Queue-Buffered Write Path

```mermaid
sequenceDiagram
    participant D as Devices / API
    participant B as Broker
    participant C as Batch consumers
    participant DB as PostgreSQL
    D->>B: publish telemetry (fast ack)
    loop every N messages or T ms
        C->>B: read batch
        C->>DB: COPY / multi-row upsert (one transaction)
        C->>B: ack after commit
    end
    Note over B,DB: Spike of writes becomes a steady, bounded DB write rate
```

```csharp
// Idempotent, version-guarded batch upsert for latest-state telemetry
const string sql = @"
INSERT INTO battery_latest (battery_id, soc, temperature, recorded_at)
SELECT * FROM unnest(@ids, @soc, @temp, @at)
ON CONFLICT (battery_id) DO UPDATE
SET soc = EXCLUDED.soc, temperature = EXCLUDED.temperature, recorded_at = EXCLUDED.recorded_at
WHERE battery_latest.recorded_at < EXCLUDED.recorded_at;      -- stale/out-of-order rows ignored";
await using var cmd = new NpgsqlCommand(sql, conn);
cmd.Parameters.AddWithValue("ids", batch.Select(x => x.BatteryId).ToArray());
cmd.Parameters.AddWithValue("soc", batch.Select(x => x.Soc).ToArray());
cmd.Parameters.AddWithValue("temp", batch.Select(x => x.Temp).ToArray());
cmd.Parameters.AddWithValue("at",   batch.Select(x => x.At).ToArray());
await cmd.ExecuteNonQueryAsync(ct);                           // one round trip for the whole batch
```
**Batch sizing:** measure; the right size balances throughput against latency, lock time, and memory. Make it configurable.

### 5. Two Separate Write Paths: Raw History vs. Latest State
High-volume device data usually has two needs:
- **History** (append-only, partitioned by time, rarely updated): fast `COPY`, narrow indexes, retention by dropping partitions.
- **Latest state** (one row per device, updated frequently): small table, version-guarded upserts, can also be cached.

Keep them in **separate tables** (even separate databases) so history growth doesn't slow the hot "latest" lookups.

### 6. Key Choice for Insert-Heavy Tables

| Key | Index behavior | Notes |
|-----|---------------|-------|
| `bigint` identity/sequence | Appends at the right edge; friendly | Sequence is a single point in sharded setups |
| **UUIDv4 (random)** | Inserts scatter across the index; larger working set; page splits | Fine for lower volumes; costly at very high insert rates |
| **UUIDv7 / ULID (time-ordered)** | Mostly appends; good locality | Reveals approximate creation time |
| Composite `(device_id, ts)` | Clusters per device; great for per-device queries | Wide keys; choose order by query pattern |

---

## 19.5 Sharding in Practice (When You Truly Need It)

### 1. Triggers (all should be true)
- Write throughput, storage, or index maintenance exceeds what a **well-tuned single primary plus partitioning plus batching** can deliver.
- You have already removed hot rows and wasteful indexes.
- A shard key exists that appears in **almost every query**.

### 2. Architecture

```mermaid
flowchart TD
    APP[Application] --> R[Shard router<br/>key to logical shard]
    R --> MAP[(Shard map / directory)]
    R --> S1[(Physical node A<br/>logical shards 0-63)]
    R --> S2[(Physical node B<br/>logical shards 64-127)]
    R --> S3[(Physical node C<br/>logical shards 128-191)]
    S1 & S2 & S3 --> CDC[CDC / outbox events]
    CDC --> OLAP[(Analytics store<br/>cross-shard reporting)]
```

| Decision | Guidance |
|----------|----------|
| **Shard key** | High cardinality, evenly distributed, present in nearly every query, stable. `tenant_id`, `user_id`, `device_id` typical |
| **Logical vs. physical shards** | Create many **logical** shards (e.g., 128) mapped to few **physical** nodes. Rebalancing = moving logical shards, not re-hashing everything |
| **Routing** | Directory (lookup table) for flexibility, or hash for simplicity. Cache the map |
| **Cross-shard queries** | Avoid on hot paths. Do reporting from an **analytics store** fed by events |
| **Global IDs** | UUIDv7/snowflake-style IDs; avoid shared sequences |
| **Transactions** | Keep each business transaction inside one shard; otherwise sagas |
| **Hot tenants** | Detect and isolate large tenants onto dedicated shards |
| **Resharding** | Dual-write or CDC copy → verify → cut over → clean up |
| **Operations** | Migrations, backups, monitoring × number of shards. Automate or don't shard |

**Alternatives that provide sharding with less custom work:** distributed PostgreSQL extensions/services (e.g., Citus), or purpose-built distributed SQL/NoSQL stores (CockroachDB, YugabyteDB, Cassandra/Scylla, DynamoDB-style) when the access pattern fits. **They trade features and operational familiarity for scale: evaluate against your queries and consistency needs, not by popularity.**

### 3. Familiar vs. New
- **Familiar:** telemetry from many batteries → shard/partition by `battery_id` (or time), keep per-battery ordering, aggregate for dashboards elsewhere.
- **New (ride-sharing):** driver location history by `driver_id` + time; trip data by `trip_id`; the nearby-driver query is served from **Redis Geo/in-memory index**, not from the sharded OLTP store.
- **New (e-commerce):** shard orders by `customer_id` (or tenant for marketplaces); inventory hot SKUs handled by atomic updates/reservations, not by sharding.

---

## 19.6 Reference Architecture: Millions of Reads and Writes

```mermaid
flowchart LR
    subgraph sg1["Write path"]
        D[Devices + Apps] --> GW[API / Ingest gateway<br/>validate, auth, rate limit]
        GW --> K[[Kafka or RabbitMQ<br/>partitioned by entity]]
        K --> BC[Batch consumers<br/>idempotent, bounded]
        BC --> PG[(PostgreSQL primary<br/>partitioned history + latest state)]
        PG --> OB[(Outbox)]
        OB --> K2[[Events topic]]
    end
    subgraph sg2["Read path"]
        U[Users] --> CDN[CDN]
        CDN --> RAPI[Read API instances]
        RAPI --> RC[(Redis)]
        RC -. miss .-> REP[(Read replicas)]
        RAPI --> RM[(Read models)]
        K2 --> PROJ[Projection workers] --> RM
        K2 --> CH[(Columnar analytics)]
    end
    PG --> REP
```

**Why this shape works**
- The **write path is asynchronous and batched**, so spikes don't reach the database directly.
- The **read path avoids the primary** for most traffic.
- **Events** feed read models and analytics, so reporting never competes with OLTP.
- Each box has a **named bottleneck it removes**; if you can't name one, remove the box.

---

## 19.7 Case Studies

### Case 1: Telemetry Ingestion (Battery / IoT)
| | |
|---|---|
| **Access pattern** | Very high-rate small appends; reads: latest per device + time-range per device |
| **Bottleneck** | Per-row round trips, index churn, one hot "latest" table |
| **Design** | Devices → broker (key = device) → batch consumers → `COPY` into time-partitioned history; version-guarded upsert into `device_latest`; cache `device_latest` in Redis; retention by dropping partitions |
| **Drop policy** | Telemetry may tolerate dropping stale samples under overload (bounded channel `DropOldest`); billing events never |
| **Failure** | Out-of-order readings → version guard; consumer crash → idempotent batch (unique `(device_id, ts)`) |

### Case 2: Flash Sale / Inventory (E-commerce)
| | |
|---|---|
| **Access pattern** | Massive reads of product pages; contended writes to the same few SKUs |
| **Bottleneck** | Hot rows (stock counters), cache stampede on product pages |
| **Design** | Pages: CDN + Redis + single-flight. Stock: atomic guarded update `UPDATE stock SET qty = qty - @n WHERE sku=@s AND qty >= @n` or **reservation rows with TTL**; queue orders to smooth spikes; sharded counters for display-only stock |
| **Failure** | Oversell if reads are cached and used for decisions (decisions must hit the authoritative store); abandoned reservations → expiry job |

### Case 3: Notification Delivery Tracking
| | |
|---|---|
| **Access pattern** | Millions of append-heavy `UserNotification` rows; status updates; "my notifications" reads |
| **Bottleneck** | Insert volume, status update churn, deep pagination |
| **Design** | Monthly partitions; narrow rows; batched inserts by fan-out workers; status updates batched; **keyset pagination** per user; archive old partitions; unique `(notification_id, user_id, channel)` for idempotency |
| **Failure** | Delivery receipts arriving out of order → status rank guard |

### Case 4: Ride-Sharing Driver Locations
| | |
|---|---|
| **Access pattern** | Extremely frequent location writes; "nearby drivers" reads |
| **Bottleneck** | Write volume if every point goes to OLTP |
| **Design** | Latest location in **Redis** (Geo or per-cell sets) with TTL; periodic sampled history to a time-series/columnar store; trip events (low volume, high value) in PostgreSQL |
| **Failure** | Stale locations (TTL handles); Redis loss tolerated (drivers re-send) |

### Case 5: Ledger / Payments (Do Not Cut Corners)
| | |
|---|---|
| **Access pattern** | Lower volume, strict correctness |
| **Design** | Append-only ledger entries, unique idempotency keys, double-entry constraints, `SELECT FOR UPDATE`/version on account rows, synchronous commit, replication with sync standby if RPO = 0 |
| **Scaling** | Shard by account only when necessary; never relax durability for throughput |
| **Contrast** | Opposite of Case 1: here **correctness beats throughput**. The same ladder applies but the "loss-tolerant" rungs are forbidden |

---

## 19.8 Failure Scenarios

| Scenario | What happens | Mitigation |
|----------|-------------|-----------|
| Replica lag spike | Users see stale data, "my update disappeared" | Lag-aware routing, read-your-writes via primary, alert on lag |
| WAL/replication saturation | Primary slows, standbys fall behind | Reduce write volume, batch, tune checkpoints, bigger network/disk |
| Connection storm after deploy | Pool exhaustion, DB CPU spike | PgBouncer, connection limits, staggered startup, bounded concurrency |
| Autovacuum can't keep up | Table/index bloat, slowing queries | Tune per-table autovacuum, partition, avoid long transactions |
| Long-running transaction | Holds back vacuum, blocks DDL, bloats | Statement/transaction timeouts, monitor `idle in transaction` |
| Hot partition/key | One shard/partition saturated | Better key, salting, isolate hot tenants |
| Failover with async replication | Lost last commits | Know RPO; sync replication for critical data; idempotent reprocessing |
| Cache outage | Reads flood DB | Breaker + load shedding + replicas sized for degraded mode |

## 19.9 Checklist
- Did I calculate average/peak rate, in-flight concurrency, and write amplification?
- Which resource saturates first, and which rung fixes **that** resource?
- Are reads routed with explicit consistency requirements?
- Are there hot rows? Are indexes all justified?
- Are writes batched, idempotent, and spike-buffered where loss-tolerant?
- Is sharding really required, and is the shard key present in nearly every query?
- Do I have lag, pool, WAL, lock, and bloat metrics with alerts?

## 19.10 When NOT to Do This
Single-digit-thousand requests per second with proper indexes rarely needs replicas, brokers, or shards. **Every rung adds operations and failure modes.** Stop climbing when the measured bottleneck is gone and headroom exists.

---

