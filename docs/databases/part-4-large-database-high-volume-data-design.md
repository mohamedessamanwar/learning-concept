# Part 4 – Large Database & High-Volume Data Design

> **Related deep dives:** [Part 27 – Database Internals: How Things Work Inside](part-27-database-internals-how-things-work-inside.md#part-27--database-internals-how-things-work-inside), [Part 34 – The Query Optimizer and RAM Inside the Database](part-34-the-query-optimizer-and-ram-inside-the-database.md#part-34--the-query-optimizer-and-ram-inside-the-database), [Part 35 – Data Modeling in Depth: From Business Rules to Bytes](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md#part-35--data-modeling-in-depth-from-business-rules-to-bytes), [Part 41 – RAG and Vector Databases: Concepts, Internals and a Hands-On Lab](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#part-41--rag-and-vector-databases-concepts-internals-and-a-hands-on-lab)




> **Assumption for this Part:** you have a table with 50 million rows or more (e.g., `swap`, `battery_transaction`, `user_notification`, `telemetry`). Things that were free at 100k rows now matter.

**First, a reality check.** PostgreSQL handles 50 million rows comfortably **if** queries use good indexes and return small result sets. Size alone is not the problem. The problems are: **scanning, sorting, and aggregating large portions of the table** and **writing to many indexes**.

```mermaid
flowchart TD
    A[Slow query on a big table] --> B{Reads a small slice by key?}
    B -- Yes --> C[Fix: index / query shape]
    B -- No: scans or aggregates a large range --> D{Can it be pre-computed?}
    D -- Yes --> E[Summary table / materialized view]
    D -- No --> F{Analytical, ad hoc, wide scans?}
    F -- Yes --> G[Columnar/OLAP engine]
    F -- No --> H[Partition + better indexes + replicas]
```

---

## 4.1 Query Optimization

### 1. The Problem

A query that took 5 ms in development now takes 8 seconds in production. CPU on the database is 90%. Everything else queues behind it.

### 2. The Mental Model

> **The database wants to read as few pages as possible.** An index is a sorted shortcut that lets it jump to the relevant rows instead of reading the whole table. Your job is to (a) provide the right shortcuts and (b) write queries that can use them.

### 3. How to Investigate: Read the Execution Plan

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, cost FROM swap
WHERE station_id = '...' AND started_at >= now() - interval '7 days'
ORDER BY started_at DESC LIMIT 50;
```

What to look for:

| In the plan | Meaning | Action |
|-------------|---------|--------|
| `Seq Scan` on a big table with a selective filter | No usable index | Add/adjust index |
| `Index Scan` / `Index Only Scan` | Good | Check rows & time |
| `Bitmap Heap Scan` | Medium selectivity, multiple matches | Usually fine |
| `Sort` with `Sort Method: external merge Disk` | Sorting spilled to disk | Index that matches ORDER BY, or increase `work_mem` carefully |
| **Estimated rows vs actual rows differ hugely** | Stale/misleading statistics | `ANALYZE`, extended statistics |
| `Rows Removed by Filter: 40,000,000` | Reads many rows to discard them | Better index (selective columns first) |
| `Nested Loop` with huge outer rows | Expensive joins | Check indexes on join keys, join order |
| `Buffers: shared read=...` large | Cache misses (disk I/O) | Smaller working set, better index |

> **Seq Scan is not always bad.** For small tables, or when a query needs a large fraction of rows, a sequential scan is the fastest plan.

### 4. Index Types and When to Use Them

#### Basic and Composite Indexes

A composite index `(a, b, c)` works like a phone book sorted by last name, then first name. It efficiently supports:

- `WHERE a = ?`
- `WHERE a = ? AND b = ?`
- `WHERE a = ? AND b = ? AND c = ?`
- `WHERE a = ? ORDER BY b`

It does **not** efficiently support `WHERE b = ?` alone.

**Column order rule of thumb:**
1. **Equality** columns first (`station_id = ?`)
2. Then **range/sort** column (`started_at >= ? ORDER BY started_at`)
3. Put the most selective equality first only if all equality columns are always present, otherwise put the column that is **always** filtered first.

```sql
-- Query: latest swaps for a station
CREATE INDEX ix_swap_station_started ON swap (station_id, started_at DESC);
```

#### Covering Indexes (`INCLUDE`)

Let the query be answered entirely from the index (an **index-only scan**), without visiting the table.

```sql
CREATE INDEX ix_swap_station_started_cov
ON swap (station_id, started_at DESC) INCLUDE (cost, status);
```

Trade-off: bigger index, slower writes. Only for hot read paths. Index-only scans also depend on the visibility map (vacuum must keep up).

#### Partial / Filtered Indexes

Index only the rows you care about.

```sql
CREATE INDEX ix_op_pending ON operation_request (created_at) WHERE status = 'Pending';
CREATE UNIQUE INDEX ux_user_email ON "user"(email) WHERE deleted_at IS NULL;
```

Huge win when a small subset is queried constantly (pending jobs, active records).

#### Index Selectivity

> **Selectivity = how many rows a value narrows you down to.** An index on a column with 2 values (`is_active`) is rarely useful alone; one on `user_id` is.

| Column | Distinct values | Index alone useful? |
|--------|-----------------|---------------------|
| `is_deleted` | 2 | Rarely (use a partial index instead) |
| `status` | 5 | Only if you query a **rare** status |
| `station_id` | 500 | Yes |
| `user_id` | 2,000,000 | Yes |

#### Index Scans vs. Sequential Scans

The planner picks based on estimated cost. If the query returns a large fraction of the table, reading sequentially is cheaper than jumping around via index. This is why **"I added an index and it's not used"** often means the query isn't selective, or statistics are stale.

#### Index Costs (Never Forget)

Every index:
- slows `INSERT`, `UPDATE`, `DELETE` (must update each index),
- takes disk and memory,
- increases vacuum work.

**A table with 15 indexes is a write bottleneck.** Remove unused indexes (`pg_stat_user_indexes.idx_scan = 0` over a long period).

### 5. N+1 Queries

```csharp
// N+1: 1 query for swaps + N queries for stations
var swaps = await _db.Swaps.Take(100).ToListAsync(ct);
foreach (var s in swaps)
    s.StationName = (await _db.Stations.FindAsync(s.StationId)).Name;
```

```mermaid
sequenceDiagram
    participant App
    participant DB
    App->>DB: SELECT swaps LIMIT 100
    loop 100 times
      App->>DB: SELECT station WHERE id = ?
    end
```

Fixes: `Include`, projection with JOIN, or a single `WHERE id = ANY(@ids)` query then a dictionary lookup.

> **EF Core trap:** lazy loading proxies make N+1 invisible. Avoid lazy loading in server code, or log SQL in development and look for repeated statements.

### 6. Keyset vs. OFFSET Pagination

```sql
-- OFFSET: database reads and throws away 1,000,000 rows to return 20
SELECT * FROM swap ORDER BY started_at DESC, id DESC OFFSET 1000000 LIMIT 20;

-- Keyset: jumps directly using the index
SELECT id, started_at, cost FROM swap
WHERE (started_at, id) < (@lastStartedAt, @lastId)
ORDER BY started_at DESC, id DESC
LIMIT 20;
```

| | OFFSET | Keyset |
|-|--------|--------|
| Cost at deep pages | Grows linearly | Constant |
| Stable under inserts | No (rows shift) | Yes |
| Jump to page N | Yes | No |
| Needs matching index | Helps | **Required** |

Index required: `(started_at DESC, id DESC)`.

### 7. Other Query Rules

| Rule | Why |
|------|-----|
| **Avoid `SELECT *`** | Reads/transfers unused columns; prevents index-only scans; breaks when columns are added |
| **Avoid unnecessary `ORDER BY`** | Sorting large sets is expensive. Sort only when needed, ideally via an index |
| **Avoid functions on indexed columns in `WHERE`** (`WHERE date(started_at) = ...`, `WHERE lower(email) = ...`) | Index can't be used. Use range predicates or an expression index |
| **Filter before you join/aggregate** | Reduce rows early. The planner often does it, but verify, especially with CTEs/subqueries |
| **Avoid leading wildcard `LIKE '%abc'`** | No B-tree usage. Use trigram (`pg_trgm`) or full-text search |
| **Avoid `COUNT(*)` on huge tables in hot paths** | Full scan/index scan. Use cached/estimated counts |
| **Avoid implicit type casts** | A cast on the column side can disable the index |
| **Use `LIMIT`** whenever you only need top-N | Allows early termination |

```sql
-- Bad: index on started_at not usable
WHERE date_trunc('day', started_at) = '2026-11-10'
-- Good: range predicate
WHERE started_at >= '2026-11-10' AND started_at < '2026-11-11'
```

### 8. Failure Scenarios

- A new query pattern ships without an index → table scan at 50M rows → DB CPU saturation → every endpoint slows.
- `CREATE INDEX` (not concurrently) on a hot table blocks writes.
- Stale statistics after a bulk load → bad plan. Run `ANALYZE`.
- Parameter sniffing-like issues: a generic plan chosen for rare values.

### 9. Tricks & Tips

- Enable `pg_stat_statements` to find the **most expensive queries by total time**, not just the slowest single query. A 5 ms query called 10,000 times a second is worse than one 2 s query a day.
- Log slow queries (`log_min_duration_statement`).
- In EF Core, log generated SQL in development and **read it**.
- Test with **production-sized data**. Plans differ at 100k vs 50M rows.
- Drop unused and duplicate indexes. `(a)` is redundant if `(a, b)` exists (usually).

### 10. When NOT to Add an Index

- Table is small.
- Column has low selectivity and the query returns most rows.
- Write-heavy table where the query is rare and tolerable.
- You haven't looked at the plan.

---

## 4.2 Large Tables and Partitioning

### 1. The Problem

`swap_event` grows 5M rows/day. Deleting old rows with `DELETE` takes hours, bloats the table, and hammers vacuum. Queries mostly care about the last 30 days, but the planner sees the whole thing.

### 2. The Mental Model

> **Partitioning splits one logical table into many physical tables (partitions) by a key.** The database can **skip** partitions that can't contain matching rows (**partition pruning**) and you can **drop** a whole partition instantly instead of deleting rows.

```mermaid
flowchart TB
    Q["Query: WHERE occurred_at >= '2026-11-01'"] --> P[Partitioned table swap_event]
    P --> P1["2026_09 (pruned)"]
    P --> P2["2026_10 (pruned)"]
    P --> P3["2026_11 (scanned)"]
    P --> P4["2026_12 (scanned or empty)"]
```

### 3. Partitioning Types

| Type | Splits by | Good for | Example |
|------|-----------|----------|---------|
| **Range** | Ranges of a value (usually time) | Time-series, logs, events, retention | `occurred_at` monthly/daily |
| **List** | Explicit values | Region/tenant-based separation | `region IN ('EG','SA')` |
| **Hash** | Hash of a key into N buckets | Even distribution when there is no natural range | `hash(user_id) % 16` |

```sql
CREATE TABLE swap_event (
    id bigint GENERATED ALWAYS AS IDENTITY,
    swap_id uuid NOT NULL,
    type text NOT NULL,
    payload jsonb,
    occurred_at timestamptz NOT NULL,
    PRIMARY KEY (id, occurred_at)          -- partition key must be part of PK/unique constraints
) PARTITION BY RANGE (occurred_at);

CREATE TABLE swap_event_2026_11 PARTITION OF swap_event
    FOR VALUES FROM ('2026-11-01') TO ('2026-12-01');
```

### 4. Partition Pruning

Pruning only works when the query **filters on the partition key** in a way the planner can evaluate. A query without the time filter scans **all** partitions (potentially slower than a single table).

```sql
EXPLAIN SELECT * FROM swap_event WHERE occurred_at >= '2026-11-01';
-- Plan should show only relevant partitions
```

### 5. Handling Historical Data and Archiving

```mermaid
flowchart LR
    A[Hot: last 30 days
    fast storage] --> B[Warm: 30-365 days
    still queryable]
    B --> C[Cold: archive
    object storage / warehouse]
    C --> D[Delete after retention]
```

- **Drop** or **detach** old partitions: instant, no bloat.
- `DETACH PARTITION` → export to object storage (Parquet/CSV) → drop.
- Automate partition creation (e.g., `pg_partman` or a scheduled job). **A missing future partition causes insert failures.** Create partitions ahead and alert if missing.

### 6. When Partitioning Is Useful vs. Unnecessary

| Useful | Unnecessary |
|--------|-------------|
| Tables in the hundreds of millions+ rows, or hundreds of GB | A table with 50M rows queried by indexed key |
| Time-based retention (drop old data) | No retention need |
| Queries nearly always filter on the partition key | Queries rarely include the partition key |
| Need to vacuum/maintain a manageable chunk | Table is mostly updated randomly across keys |

> **Common misconception:** "Partitioning makes queries faster." It makes queries faster **only if they prune**. Otherwise it adds planning overhead. Good indexes are usually the first answer; partitioning is mainly about **maintenance and retention** at large scale.

### 7. Partitioning vs. Sharding

| | Partitioning | Sharding |
|-|--------------|----------|
| Where data lives | **One** database server (tables split inside it) | **Multiple** database servers |
| Solves | Maintenance, pruning, retention | Write/storage/CPU capacity beyond one server |
| Application awareness | Mostly transparent | Application (or router) must know where data lives |
| Cross-partition query | Normal SQL | Cross-shard: hard |
| Complexity | Moderate | High |

### 8. Failure Scenarios

- No partition exists for incoming data → insert errors. Use a default partition or pre-create.
- Unique constraints must include the partition key → you can't enforce global uniqueness on `id` alone across partitions without it.
- Too many partitions (thousands) → planner overhead, memory.
- Queries without the partition key → scan everything.

### 9. Tricks & Tips

- Partition by **time** for append-only data. It aligns with retention.
- Keep partitions at a manageable size (tens of GB at most is a common guideline; tune for your case).
- Test pruning with `EXPLAIN`, not assumption.
- Foreign keys **to** partitioned tables and between them have limitations. Check your PostgreSQL version.

### 10. When NOT to Partition

- To "speed up" a table with good indexes at 50M rows without evidence.
- When most queries span all time ranges.
- When your team can't operate partition lifecycle automation reliably.

---

## 4.3 Replication and Sharding

### 1. The Problem

One database server is both your write path and your read path. Reports and dashboards slow down transactions. A hardware failure means downtime. The write volume or data size eventually exceeds one machine.

### 2. Replication

> **Replication = copies of the same data on other servers.** It buys you **read capacity** and **availability**, **not** write capacity.

```mermaid
flowchart LR
    App -->|writes| P[(Primary)]
    P -->|WAL stream| R1[(Replica 1)]
    P -->|WAL stream| R2[(Replica 2)]
    App -->|reads that tolerate lag| R1
    Reports[Reports / Dashboards] --> R2
```

| Concept | Meaning |
|---------|---------|
| **Primary / replica** | One server accepts writes; replicas follow |
| **Read replica** | A replica used to serve read queries |
| **Read/write separation** | App sends writes to primary, tolerant reads to replicas |
| **Replication lag** | Delay between a write on primary and its visibility on replica (milliseconds to seconds or more under load) |
| **Eventual consistency** | Replicas will catch up, but a read may be stale |
| **Synchronous vs asynchronous** | Sync: primary waits for replica ack (safer, slower). Async: faster, possible data loss on failover |

**The read-your-writes problem:**

```mermaid
sequenceDiagram
    participant U as User
    participant App
    participant P as Primary
    participant R as Replica
    U->>App: Finish swap
    App->>P: UPDATE swap SET status='Finished'
    P-->>App: OK
    App-->>U: 200 OK
    U->>App: GET /swaps/123
    App->>R: SELECT (replica lag!)
    R-->>App: status = InProgress (stale)
    App-->>U: shows InProgress (bug!)
```

**Mitigations:** read from primary right after a write (for that user/session); sticky reads for a short window; route only **lag-tolerant** reads (reports, lists, dashboards) to replicas; check replication lag before routing.

### 3. When a Read Replica Is Useful

| Useful | Not useful |
|--------|------------|
| Heavy analytical/reporting queries hurting OLTP | Your bottleneck is **writes** |
| Read-heavy workload (90%+ reads) with staleness tolerance | Reads need absolutely fresh data |
| Isolating dashboards from transactions | The slow query is slow because it's missing an index (fix the query) |
| Failover candidate | You just want to "make it faster" without evidence |

> **A replica does not fix a bad query.** It runs the same bad query on another machine. It protects the primary from it.

### 4. EF Core Read/Write Split (Concept)

```csharp
// Two contexts: one for writes, one read-only pointed at a replica
services.AddDbContext<AppDbContext>(o => o.UseNpgsql(primaryCs));
services.AddDbContext<ReadOnlyDbContext>(o => o.UseNpgsql(replicaCs)
    .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking));
```

Use the read-only context only in **query handlers** that tolerate staleness.

### 5. Replication Failure Scenarios

- Replica lag grows during heavy writes → stale dashboards. Monitor lag, alert.
- Long-running queries on a replica can conflict with replay (query cancelled). Tune `max_standby_streaming_delay` carefully, or use separate analytics replicas.
- Failover promotes a replica that was behind → possible data loss with async replication. Understand your RPO.
- Split brain (two primaries) if failover is poorly managed. Use proven tooling (Patroni, managed services).

---

### 6. Sharding

> **Sharding = splitting the data across multiple independent database servers, each holding a subset.** It buys **write capacity and storage capacity** beyond one machine, at a very high complexity price.

```mermaid
flowchart LR
    App --> Router{Shard router
    shard = hash user_id mod 4}
    Router --> S0[(Shard 0)]
    Router --> S1[(Shard 1)]
    Router --> S2[(Shard 2)]
    Router --> S3[(Shard 3)]
```

| Topic | What to think about |
|-------|---------------------|
| **What problem it solves** | One server can't handle write throughput or data size, even after indexing, partitioning, caching, and read replicas |
| **Shard key choice** | Should be present in **most** queries, have high cardinality, distribute evenly, and keep related data together. E.g., `tenant_id`, `user_id`, `station_id` (depends on access patterns) |
| **Bad shard keys** | Timestamps (hot shard: all new writes hit one shard), low-cardinality keys (few big shards), keys not present in common queries |
| **Data distribution** | Hash-based (even), range-based (hot spots possible), directory-based (flexible, needs lookup) |
| **Cross-shard queries** | Joins and aggregations across shards are slow/complex (scatter-gather) |
| **Cross-shard transactions** | Need distributed transactions or sagas. Avoid by keeping aggregate data within one shard |
| **Rebalancing** | Adding shards means moving data. Plan for it (consistent hashing, many small logical shards mapped to few servers) |
| **Operational complexity** | Backups, migrations, monitoring, schema changes across N databases |

**Choosing a shard key: example.** For battery swapping with 5M drivers and 10k stations:

| Candidate | Locality | Distribution | Verdict |
|-----------|----------|--------------|---------|
| `driver_id` | Driver's history in one shard | Even | Good for driver-centric queries; station dashboards become scatter-gather |
| `station_id` | Station data together | Possibly uneven (busy stations) | Good for station operations; driver history cross-shard |
| `swap_id` | None | Very even | Poor: nearly every query would hit all shards |

**Decision depends on the dominant access pattern.** There is no universal answer.

### 7. When NOT to Shard (Most of the Time)

Try these **first**, in order:

```mermaid
flowchart TD
    A[DB is struggling] --> B[1. Fix queries & indexes]
    B --> C[2. Cache hot reads]
    C --> D[3. Bigger machine: vertical scale]
    D --> E[4. Read replicas for reads]
    E --> F[5. Partition big tables, archive old data]
    F --> G[6. Move analytics to OLAP store]
    G --> H[7. Split services/databases by domain]
    H --> I[8. Sharding]
```

Sharding is justified when **writes or total data size** exceed what one well-tuned (large) server can handle, **and** your data has a natural partition key present in most queries.

**Alternatives to build-it-yourself sharding:** managed distributed SQL (e.g., CockroachDB, YugabyteDB, Citus for PostgreSQL). They reduce but do not eliminate the complexity.

### 8. Replication vs. Sharding Summary

| | Replication | Sharding |
|-|-------------|----------|
| Scales reads | Yes | Yes |
| Scales writes | **No** | Yes |
| Scales storage | No (each copy is full) | Yes |
| Improves availability | Yes | Partially (per shard) |
| Complexity | Moderate | High |
| App changes | Small (routing reads) | Large |

### 9. Tricks & Tips

- Say "what is the actual bottleneck?" before proposing any of these.
- Replicas are a **read-scaling and availability** tool. Sharding is a **write-scaling** tool.
- Design IDs and aggregates so they could be sharded later (e.g., keep an aggregate's data together), even if you don't shard yet.
- Avoid cross-aggregate transactions in the schema if you might shard.

---

## 4.4 Dashboard and Analytics Design

### 1. The Problem

A dashboard needs: swaps per station per day, revenue per region, average swap duration, with filters and date ranges, on **50 million+ rows**, loading in under a second, with near-real-time data. Running `GROUP BY` over 50M rows on every page load will not work.

### 2. The Mental Model

> **Dashboards read huge amounts of data but show tiny results.** The trick is to **do the aggregation ahead of time** (or in a system built for it), not on every request.

**OLTP vs. OLAP:**

| | OLTP (transactions) | OLAP (analytics) |
|-|---------------------|------------------|
| Typical query | Read/write a few rows by key | Scan millions of rows, aggregate |
| Storage layout | Row-oriented | Column-oriented (often) |
| Optimized for | Many small concurrent operations, consistency | Few heavy queries, throughput |
| Example | PostgreSQL | ClickHouse, BigQuery, Snowflake, Redshift |

### 3. Options Compared

| Option | What it is | Use when | Freshness | Cost / catch |
|--------|-----------|----------|-----------|--------------|
| **Query normalized tables directly** | Live `GROUP BY` | Small data, rare use | Real-time | Slow at scale, hurts OLTP |
| **Regular view** | Saved query (no stored data) | Convenience/abstraction, security | Real-time | **No performance benefit**; runs the full query every time |
| **Materialized view** | Stored query result, refreshed manually/scheduled | Expensive aggregations, tolerant of staleness | As fresh as last refresh | `REFRESH MATERIALIZED VIEW` can be heavy (use `CONCURRENTLY` with a unique index); no native incremental refresh in plain PostgreSQL |
| **Summary / rollup tables** | Hand-maintained aggregates (e.g., per station per day) | Known dashboards, incremental updates | Minutes or seconds | You own the update logic; must handle late/corrected data |
| **Pre-aggregated streaming** | Counters updated as events arrive | Near-real-time counters | Seconds | Complexity; correctness under retries (idempotency!) |
| **Read replica** | Offload heavy queries | Reports slowing OLTP | Seconds of lag | Same slow query, different machine |
| **Cache (Redis / output cache)** | Store dashboard responses | Many users view same data | TTL-bound | Staleness; cache keys per filter combination |
| **Columnar DB (ClickHouse)** | Purpose-built analytics engine | Billions of rows, ad hoc filters/aggregations, sub-second needed | Seconds (with streaming ingestion) | New system to operate; data duplication; eventual consistency with source |
| **Data warehouse** | Central analytics platform | Company-wide BI, joins across many sources | Minutes–hours (batch) | Cost, ETL pipelines, latency |

### 4. Decision Flow

```mermaid
flowchart TD
    A[Dashboard needs aggregated data] --> B{Data volume and query freq?}
    B -- Small --> C[Query directly with good indexes]
    B -- Large --> D{Are the questions known in advance?}
    D -- Yes, fixed metrics --> E{Freshness requirement}
    E -- Minutes OK --> F[Materialized view or scheduled summary table]
    E -- Seconds --> G[Incremental summary table / streaming aggregation]
    D -- No, ad hoc slicing and dicing --> H{Volume: hundreds of millions to billions?}
    H -- No --> I[PostgreSQL + good indexes + read replica + summary tables]
    H -- Yes --> J[Columnar DB e.g. ClickHouse]
    F --> K[Cache the API response]
    G --> K
    I --> K
    J --> K
```

### 5. Architecture for a High-Volume Dashboard

```mermaid
flowchart LR
    subgraph OLTP
      API[Operational API] --> PG[(PostgreSQL primary)]
    end
    PG -->|CDC / outbox events| BR{{Broker: Kafka / RabbitMQ}}
    BR --> AGG[Aggregation worker
    incremental, idempotent]
    AGG --> SUM[(Summary tables
    per station per hour/day)]
    BR --> CH[(ClickHouse
    raw events, columnar)]
    PG -->|streaming replication| RR[(Read replica)]

    subgraph Dashboard
      DAPI[Dashboard API] --> RED[(Redis cache)]
      DAPI --> SUM
      DAPI --> CH
      DAPI --> RR
    end
    UI[Dashboard UI] --> DAPI
```

**How to read it:**
- Operational writes stay in PostgreSQL.
- Events flow out (via outbox/CDC) to aggregators and optionally to a columnar store.
- The dashboard API reads **pre-aggregated** summary tables for common views, and ClickHouse for ad hoc drill-downs.
- Redis caches the final JSON for popular filter combinations with a short TTL.

### 6. Incremental Aggregation Example (Summary Table)

```sql
CREATE TABLE station_hourly_stats (
    station_id uuid NOT NULL,
    hour       timestamptz NOT NULL,
    swap_count int NOT NULL DEFAULT 0,
    revenue    numeric(14,2) NOT NULL DEFAULT 0,
    PRIMARY KEY (station_id, hour)
);

-- Idempotent increment from a processed-event tracking table (see Inbox, Part 6.12)
INSERT INTO station_hourly_stats (station_id, hour, swap_count, revenue)
VALUES (@station, date_trunc('hour', @finishedAt), 1, @cost)
ON CONFLICT (station_id, hour)
DO UPDATE SET swap_count = station_hourly_stats.swap_count + 1,
              revenue    = station_hourly_stats.revenue + EXCLUDED.revenue;
```

**Important:** if the same event is processed twice, the counter is wrong. Pair with an **inbox/dedup** table or recompute the hour from raw data periodically (**reconciliation**).

**Alternative (simpler, self-healing):** a scheduled job that **recomputes the last N hours** from raw data (`DELETE + INSERT` or `UPSERT ... SELECT GROUP BY`), idempotently. Slightly less real-time, much harder to corrupt.

### 7. PostgreSQL vs. ClickHouse

| | PostgreSQL | ClickHouse |
|-|------------|------------|
| Primary strength | Transactions, point lookups, relational integrity | Scans and aggregations over huge datasets |
| Storage | Row-oriented | Column-oriented, highly compressed |
| Updates/deletes | Normal, cheap | Expensive/async (designed for append-mostly) |
| Joins | Strong | Possible but not its sweet spot |
| Consistency | ACID | Eventual, batch-oriented inserts |
| Best use | System of record | Analytics, event/log data |
| Don't use for | Heavy ad hoc scans on billions of rows | Source of truth for transactions |

**Is ClickHouse justified?** Only when: data is large (hundreds of millions – billions of rows), queries are wide scans with many filter combinations, PostgreSQL with summary tables + indexes + replica can't meet latency, and you can operate another system. For 50M rows, **PostgreSQL with summary tables and indexes is often enough.** Evaluate before adding a system.

### 8. Data Freshness vs. Query Speed

```mermaid
quadrantChart
    title Freshness vs speed (illustrative)
    x-axis "Stale" --> "Real-time"
    y-axis "Slow" --> "Fast"
    "Live GROUP BY on OLTP": [0.9, 0.1]
    "Materialized view (hourly)": [0.2, 0.9]
    "Incremental summary": [0.75, 0.85]
    "Cache with 30s TTL": [0.6, 0.95]
    "ClickHouse streaming": [0.8, 0.8]
```

Ask the business: **"How stale is acceptable?"** If 1 minute is fine, you've avoided a lot of complexity. "Real-time" often means "within a few seconds" and sometimes "refreshed when I reload the page."

### 9. Failure Scenarios

| Scenario | Effect | Mitigation |
|----------|--------|------------|
| Materialized view refresh blocks reads | Dashboard stalls | `REFRESH ... CONCURRENTLY` (needs unique index) |
| Aggregator crashes mid-batch | Partial counters | Idempotent processing + reconciliation job |
| Late/out-of-order events | Aggregates off for past hours | Recompute window; handle corrections |
| Cache stampede on popular dashboard | DB spike | Single-flight / lock / stale-while-revalidate (Part 5) |
| ClickHouse lags behind source | Dashboard slightly behind | Show "data as of" timestamp |
| Dashboard query hits primary | OLTP slowed | Route to replica / OLAP store, add timeouts |

### 10. Tricks & Tips

- **Show "last updated" on dashboards.** It sets expectations and hides small staleness.
- **Always enforce date-range limits** (max 90 days per query, etc.).
- Pre-aggregate at the **finest grain you'll need** (hour), then roll up (day/week) from it. You can't un-aggregate.
- Store **raw events** somewhere so you can recompute aggregates when requirements change.
- Cache keys must include **all filters** (`dashboard:station:123:from:..:to:..`) or you serve wrong data.

### 11. When NOT to Build This Machinery

- The dashboard is used by 3 internal people, runs a 400 ms query. Ship it.
- Requirements change weekly: pre-aggregations for metrics that don't exist yet are wasted effort.
- You can't yet name which query is slow.

---

