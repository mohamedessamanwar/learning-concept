# Part 27 – Database Internals: How Things Work Inside

> **Related deep dives:** [Part 34 – The Query Optimizer and RAM Inside the Database](part-34-the-query-optimizer-and-ram-inside-the-database.md#part-34--the-query-optimizer-and-ram-inside-the-database), [Part 35 – Data Modeling in Depth: From Business Rules to Bytes](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md#part-35--data-modeling-in-depth-from-business-rules-to-bytes), [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth), [Part 41 – RAG and Vector Databases: Concepts, Internals and a Hands-On Lab](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#part-41--rag-and-vector-databases-concepts-internals-and-a-hands-on-lab)



> **The mindset:** when you understand *what the database actually does* to satisfy a query or a write (pages, buffers, logs, versions, locks), optimization stops being guesswork. This part uses **PostgreSQL** as the reference engine and compares with other storage engines where it helps.

**Terms you must own:** page/block, heap, tuple, MVCC, xmin/xmax, snapshot, vacuum, WAL, checkpoint, buffer pool, B-tree, index-only scan, planner statistics, join algorithms, lock modes, isolation levels, streaming replication, logical replication, partition pruning, shard routing, consistent hashing, LSM tree, columnar storage.

---

## 27.1 Storage Layout: Pages, Heap, and Tuples

```mermaid
flowchart TD
    T[Table = heap file split into 8 KB pages] --> P1[Page 1]
    T --> P2[Page 2]
    T --> PN[Page N]
    P1 --> H[Page header + line pointers]
    P1 --> TU[Tuples row versions<br/>each with xmin, xmax, data]
```
- Data lives in fixed-size **pages (8 KB)**. A table (**heap**) is a collection of pages; each page holds **tuples** (row versions).
- The database reads and writes **whole pages**, never single rows. Reading one row costs at least one page I/O (if not cached).
- **Wide rows** → fewer rows per page → more I/O for scans. **Narrow tables** scan faster.
- Large values (text/JSON/bytea) are moved out-of-line by **TOAST** (compressed side storage); selecting them costs extra I/O: another reason to avoid `SELECT *`.

## 27.2 Reading Data: Buffer Pool, Index Scan, Heap Fetch

```mermaid
sequenceDiagram
    participant C as Client
    participant B as Backend process
    participant BP as Shared buffers (RAM)
    participant OS as OS page cache
    participant D as Disk
    C->>B: SELECT ... WHERE id = 42
    B->>BP: look for the index page
    alt page in shared buffers
        BP-->>B: hit (fastest)
    else miss
        B->>OS: read page
        alt in OS cache
            OS-->>B: still RAM-speed
        else not cached
            OS->>D: disk read
            D-->>OS: page
        end
        B->>BP: place page in buffer pool
    end
    B->>BP: fetch heap page(s) pointed to by the index
    B-->>C: row
```
- **Index scan:** traverse the **B-tree** (a handful of page reads even for millions of rows) → get tuple pointer → fetch the heap page.
- **Index-only scan:** if the index contains all required columns **and** the page is marked all-visible (visibility map), skip the heap entirely.
- **Sequential scan:** read all pages in order; efficient for large fractions of the table.
- **Bitmap scan:** collect matching pages from the index, then read them in physical order (good for medium selectivity).
- The two-level cache (**shared_buffers + OS page cache**) is why "working set fits RAM" is decisive.

### B-tree Index Structure
```mermaid
flowchart TD
    R[Root page<br/>key ranges] --> I1[Internal page]
    R --> I2[Internal page]
    I1 --> L1[Leaf: keys → heap pointers]
    I1 --> L2[Leaf]
    I2 --> L3[Leaf]
    I2 --> L4[Leaf]
    L1 -.linked.-> L2 -.linked.-> L3 -.linked.-> L4
```
- Height is typically small (3 to 4 levels even for hundreds of millions of rows), so lookups are **logarithmic**.
- Leaves are **linked**, so range scans and `ORDER BY` follow leaf pointers.
- **Composite index** orders by first column, then second...: hence left-prefix rule (Part 4.1).
- **Random keys (UUIDv4)** insert into random leaves → cache misses, page splits; **time-ordered keys** append to the right edge.
- **Every index adds write cost** (each insert/update touches every index).

## 27.3 Writing Data: WAL, MVCC, Checkpoints

### Write path
```mermaid
sequenceDiagram
    participant C as Client
    participant B as Backend
    participant BP as Shared buffers
    participant W as WAL (log on disk)
    participant D as Data files
    C->>B: INSERT / UPDATE
    B->>BP: modify page in memory (dirty page)
    B->>W: append WAL record
    C->>B: COMMIT
    B->>W: fsync WAL (durability point)
    B-->>C: committed
    Note over BP,D: dirty pages are written to data files later by background writer / checkpointer
```
- **WAL (write-ahead log):** changes are first appended **sequentially** to a log and flushed at commit. Data pages are written lazily. After a crash, replay WAL to recover. **Commit latency ≈ WAL fsync latency.**
- **Group commit:** many concurrent commits share one fsync → batching writes raises throughput.
- **Checkpoint:** periodically flush all dirty pages so recovery only needs to replay WAL since the last checkpoint. Too-frequent checkpoints cause I/O spikes; too rare lengthen recovery.
- **WAL is also the replication stream** (29.6) and the basis for PITR (point-in-time recovery) and CDC (logical decoding).

### MVCC (Multi-Version Concurrency Control)
```mermaid
flowchart LR
    U[UPDATE row] --> OLD[Old tuple version<br/>xmax = updating txid]
    U --> NEW[New tuple version<br/>xmin = updating txid]
    R1[Reader started before commit] -->|snapshot sees| OLD
    R2[Reader started after commit] -->|snapshot sees| NEW
```
- An **UPDATE never overwrites in place**: it writes a **new tuple version** and marks the old one dead (`xmax`). Each transaction sees a **snapshot**: the versions visible as of its start.
- **Readers don't block writers and writers don't block readers** (for plain reads), because they see different versions.
- **Cost of MVCC:** dead tuples accumulate → **bloat**. **VACUUM** reclaims dead space and updates the visibility map. **Autovacuum** runs in the background; heavy-update tables need tuning.
- **HOT updates** (heap-only tuples): if the updated columns aren't indexed and the page has room (`fillfactor < 100`), the new version stays on the same page without touching indexes: huge win for frequently updated rows.
- **Long-running transactions** hold back vacuum (old versions still needed) → bloat; **idle in transaction** sessions are poisonous.

### Locks and isolation
| Concept | Meaning |
|---------|---------|
| **Row locks** | `UPDATE/DELETE/SELECT FOR UPDATE` lock rows; concurrent writers to the same row queue |
| **Table locks** | DDL takes strong locks; `ALTER TABLE` can block traffic (use `lock_timeout`, concurrent variants) |
| **Isolation: Read Committed (default)** | Each statement sees data committed before it began |
| **Repeatable Read** | Whole transaction sees one snapshot; write conflicts raise serialization errors |
| **Serializable (SSI)** | Detects dangerous patterns; may abort transactions → apps must retry |
| **Deadlock** | Circular lock wait; DB aborts one → retry; avoid by consistent lock ordering |
| **Advisory locks** | Application-level named locks (session/transaction scope) |

## 27.4 The Query Planner and Join Algorithms

```mermaid
flowchart LR
    SQL[SQL text] --> P[Parse] --> RW[Rewrite] --> PL[Planner<br/>enumerates plans, estimates cost<br/>using statistics] --> EX[Executor runs chosen plan]
    ST[(Table statistics:<br/>row counts, value histograms)] --> PL
```
- The planner picks the **cheapest estimated plan** from **statistics** (`ANALYZE`). Wrong estimates → wrong plans (seq scan instead of index, nested loop on a huge set).

| Join algorithm | How it works | Best when |
|---------------|--------------|-----------|
| **Nested loop** | For each outer row, probe the inner (ideally via index) | Small outer set + indexed inner |
| **Hash join** | Build hash table of one side, probe with the other | Large unsorted sets, equality joins; needs `work_mem` |
| **Merge join** | Sort both (or use sorted indexes), merge | Large sorted inputs, range-friendly |

**Reading `EXPLAIN ANALYZE`:** compare **estimated vs. actual rows**, find the node with the highest *actual time × loops*, look for `Seq Scan` on big tables, `Sort` spilling to disk, `Nested Loop` with huge loop counts, and `Buffers: read` (cold data).

## 27.5 Process Model and Connections
PostgreSQL uses **one OS process per connection** (backend). Each has memory overhead and competes for CPU/locks. Thousands of direct connections degrade performance → **connection pooling** (PgBouncer) multiplexes many clients over few server connections (Part 19.3). Other databases (e.g., SQL Server, MySQL) use threads; the principle (bounded concurrency) is the same.

---

## 27.6 Replication: How a Read Replica Actually Works

```mermaid
flowchart LR
    A[App writes] --> P[(Primary)]
    P --> WAL[WAL records]
    WAL -->|stream over network| WS[WAL sender]
    WS --> WR[WAL receiver on replica]
    WR --> RP[Startup/recovery process<br/>replays WAL]
    RP --> R[(Replica data files)]
    APP2[App reads] --> R
```
| Concept | Detail |
|---------|--------|
| **Physical (streaming) replication** | Replica applies the **same WAL** bytes: byte-for-byte copy of the primary; read-only; same major version |
| **Async vs. sync** | Async: primary doesn't wait → fast, possible loss on failover. Sync: wait for replica flush/replay → durable, higher commit latency |
| **Replication lag** | Network + replay delay; heavy writes or long replica queries increase it |
| **Hot standby query conflicts** | Replay may need to remove rows a long replica query still needs → cancel the query or delay replay (`max_standby_streaming_delay`, `hot_standby_feedback`) |
| **Logical replication** | Decodes WAL into row changes (per table); different versions/schemas allowed; basis for CDC, zero-downtime upgrades, selective replication |
| **Replication slots** | Primary retains WAL until the consumer confirms; a dead consumer causes **WAL to pile up and fill the disk** |
| **Failover** | Promote a replica to primary (manual or via Patroni/managed service); old primary must be fenced to prevent split-brain |

**What replicas improve:** read throughput, availability (hot standby), isolation of heavy reads, geo-locality. **What they don't:** write throughput or storage capacity (each replica stores everything).

## 27.7 Partitioning Internals

```mermaid
flowchart TD
    T[Parent table: transactions<br/>no data itself] --> P1[Partition 2026-01<br/>own heap + indexes]
    T --> P2[Partition 2026-02]
    T --> P3[Partition 2026-03]
    Q[Query with WHERE created_at in March] --> PR{Planner<br/>partition pruning<br/>uses partition bounds}
    PR --> P3
```
- Each partition is a **separate physical table** with **its own indexes** and statistics; the parent is a routing definition.
- **Pruning** uses the partition bounds to exclude partitions at plan time (or at execution time for parameters). No partition key in the `WHERE` → all partitions scanned.
- **What it improves:** smaller indexes (fit RAM better), faster vacuum per partition, instant retention (`DROP/DETACH`), partition-wise operations, parallelism across partitions.
- **What it doesn't:** it doesn't magically speed queries lacking the key; doesn't add capacity beyond one server; too many partitions slow planning.
- **Unique constraints must include the partition key** because each partition enforces uniqueness locally.

## 27.8 Sharding Internals

```mermaid
flowchart LR
    C[Client query with shard key] --> R[Router]
    R --> F[hash shard key to logical shard to physical node]
    F --> N1[(Node A)]
    F --> N2[(Node B)]
    F --> N3[(Node C)]
```
| Technique | How routing works | Pros | Cons |
|-----------|-------------------|------|------|
| **Hash sharding** | `hash(key) mod N` | Even distribution | Re-sharding moves most keys if N changes |
| **Consistent hashing** | Keys and nodes on a hash ring; key goes to next node clockwise | Adding/removing a node moves only ~1/N of keys | Needs virtual nodes for balance |
| **Range sharding** | Key ranges per shard | Range queries efficient | Hotspots (monotonic keys) |
| **Directory (lookup) sharding** | Mapping table key → shard | Flexible rebalancing | Lookup becomes critical dependency (cache it) |

- **Router** can be the app/driver, a proxy, or the database (Citus, Vitess, distributed SQL).
- **Cross-shard queries** require **scatter-gather**: send to all shards, merge results: slow and complex.
- **Rebalancing** = copy data to the new location, dual-write or log-tail to catch up, verify, flip routing, clean up.

## 27.9 Storage Engine Families

| Engine | Structure | Strength | Weakness | Examples |
|--------|-----------|----------|----------|----------|
| **B-tree (update-in-place pages)** | Balanced tree of pages | Fast point/range reads, balanced | Random write I/O, page splits | PostgreSQL, MySQL InnoDB, SQL Server |
| **LSM tree (Log-Structured Merge)** | Writes go to memory (memtable) + WAL, flushed as immutable sorted files (SSTables), **compacted** in background | Very high write throughput (sequential writes) | Read amplification (check several files), compaction I/O | RocksDB, Cassandra, ScyllaDB, HBase |
| **Columnar** | Data stored **by column**, compressed, scanned in vectors | Fast analytics (read few columns across many rows), high compression | Poor for single-row updates | ClickHouse, Parquet, warehouses |

```mermaid
flowchart LR
    W[Write] --> MT[Memtable RAM] --> SS0[SSTable level 0]
    W --> WAL2[WAL on disk]
    SS0 -- compaction --> SS1[SSTable level 1] -- compaction --> SS2[Level 2 ...]
    R[Read] --> MT
    R --> SS0
    R --> SS1
```
- **Why LSM writes are fast:** appends sequentially; no random page updates. **Why columnar is fast for analytics:** reads only needed columns, compresses similar values together, and processes in batches (vectorized), often with sparse indexes and sorted data (e.g., ClickHouse MergeTree parts merged in background).

## 27.10 "What Does Each Technique Actually Improve?"

| Technique | Improves | Does **not** improve | Mechanism (internal reason) |
|-----------|----------|----------------------|-----------------------------|
| **Index (B-tree)** | Selective reads, sorts, joins | Writes (hurts them) | Replaces scan with logarithmic page lookups; extra leaf updates on write |
| **Covering index** | Hot read paths | Write cost | Avoids heap fetches (index-only scans) |
| **Partitioning** | Maintenance, pruning, retention, index locality | Single-node capacity | Smaller physical tables; metadata drops |
| **Read replica** | Read throughput, availability, isolation | Writes, storage | Replays WAL on another machine |
| **Sharding** | Write throughput, storage, parallel reads | Cross-shard queries/transactions | Splits ownership across nodes |
| **Caching (Redis)** | Repeated reads latency, DB load | Correctness (adds staleness risk) | RAM lookups instead of DB work |
| **Connection pooler** | Many-client scalability | Query speed | Fewer backend processes |
| **Batching / COPY** | Write throughput | Per-item latency | Amortized round trips and fsyncs |
| **Materialized view / summary table** | Aggregate reads | Freshness | Precomputed results |
| **Columnar store** | Analytical scans | OLTP updates | Column pruning + compression + vectorization |
| **More RAM** | Cache hit ratio, sort/hash in memory | CPU-bound logic | Larger working set in buffers |
| **Faster disk** | Commit latency, cache-miss cost, scan speed | Bad queries | Lower I/O time |
| **VACUUM tuning** | Bloat, stable performance | Query logic | Reclaims dead tuples |

## 27.11 Cases

| Case | What internals explain |
|------|------------------------|
| **Table doubled in size after months of updates, same row count** | MVCC dead tuples + insufficient vacuum → bloat; fix autovacuum, HOT updates, fillfactor |
| **Commit latency spikes** | WAL fsync slow or checkpoint storm → faster WAL volume, tune checkpoints, group commit/batching |
| **Replica query cancelled "conflict with recovery"** | Hot-standby conflicts → shorter queries, `hot_standby_feedback`, dedicated analytics replica |
| **Disk fills although data is small** | Orphan replication slot retaining WAL → drop/monitor slots |
| **`UPDATE` of one row is slow only sometimes** | Lock waits/long transaction holding the row or vacuum blocked by idle transaction |
| **Index exists but seq scan chosen** | Low selectivity, stale stats, or type mismatch → analyze, fix predicate |
| **Insert rate drops as table grows** | Random UUID keys → index page splits/cache misses → time-ordered keys, partitioning, fewer indexes |

## 27.12 Checklist
- Can I explain, for this query, **which pages are read** and from **where** (buffers/OS/disk)?
- Is the **working set** in memory? Are **dead tuples/bloat** under control?
- What do **writes cost** (indexes touched, WAL volume, fsync)?
- Do replicas have lag/conflict monitoring and slot hygiene?
- Does partition/shard design match the **query predicates**?
- Do I know which technique fixes **which** bottleneck (and which doesn't)?

---

