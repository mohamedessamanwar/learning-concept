# Part 34 – The Query Optimizer and RAM Inside the Database

> **Related deep dives:** [Part 27 – Database Internals: How Things Work Inside](part-27-database-internals-how-things-work-inside.md#part-27--database-internals-how-things-work-inside), [Part 35 – Data Modeling in Depth: From Business Rules to Bytes](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md#part-35--data-modeling-in-depth-from-business-rules-to-bytes), [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth), [Part 41 – RAG and Vector Databases: Concepts, Internals and a Hands-On Lab](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#part-41--rag-and-vector-databases-concepts-internals-and-a-hands-on-lab)



> **The mindset:** the optimizer is a **cost estimator**. It never *runs* alternative plans; it **predicts** their cost from statistics and a cost model, then picks the cheapest prediction. Therefore: **bad plans are almost always bad predictions** (stale or missing statistics, correlated columns, wrong cost settings), and **RAM changes the predictions** (cached data is cheaper to read). Learn to read the prediction, compare it with reality, and fix the cause.

**Terms you must own:** parse tree, planner/optimizer, cost model, statistics, selectivity, cardinality estimation, histogram, most-common values (MCV), n_distinct, correlation, access path, join order, join method, interesting order, plan cache, custom vs. generic plan, `EXPLAIN (ANALYZE, BUFFERS)`, shared buffers, work_mem, working set.

---

## 34.1 The Pipeline: From SQL Text to Rows

```mermaid
flowchart LR
    SQL[SQL text] --> PA[Parser<br/>syntax to parse tree]
    PA --> AN[Analyzer<br/>names, types, permissions]
    AN --> RW[Rewriter<br/>views, rules, simplifications]
    RW --> OP[Planner / Optimizer<br/>chooses cheapest plan]
    ST[(Statistics<br/>pg_statistic, table sizes)] --> OP
    CM[Cost model<br/>cost parameters] --> OP
    OP --> PL[Plan tree]
    PL --> EX[Executor<br/>pulls rows node by node]
    EX --> RES[Result rows]
```
- The **executor** runs the plan as a tree of nodes; each node **pulls rows from its children** (the "iterator" model): `Limit ← Sort ← Hash Join ← (Seq Scan, Index Scan)`.
- The optimizer's job: among *many equivalent plans*, estimate the cost of each and choose the minimum.

---

## 34.2 Statistics: What the Optimizer Knows About Your Data

| Statistic (PostgreSQL) | Where | Used for |
|------------------------|-------|----------|
| **Row count and page count** | `pg_class.reltuples`, `relpages` | Cost of a full scan |
| **`n_distinct`** | `pg_stats` | Selectivity of equality predicates on rare values; group counts |
| **Most common values (MCV) + frequencies** | `pg_stats.most_common_vals/freqs` | Accurate selectivity for skewed values (e.g., `status='completed'` is 95%) |
| **Histogram bounds** | `pg_stats.histogram_bounds` | Selectivity of ranges (`created_at > ...`) |
| **Null fraction** | `pg_stats.null_frac` | `IS NULL` selectivity |
| **Correlation** | `pg_stats.correlation` | How well physical order matches column order → cost of index scans (high correlation = sequential-like heap access) |
| **Average width** | `pg_stats.avg_width` | Memory estimates for sorts/hashes |

```sql
-- What does the planner believe about this column?
SELECT attname, n_distinct, null_frac, most_common_vals, most_common_freqs, correlation
FROM pg_stats WHERE tablename = 'swaps' AND attname IN ('status','station_id','finished_at');
ANALYZE swaps;                                  -- recompute statistics (autovacuum does it, but not instantly after bulk loads)
```
**Statistics come from a sample** (`default_statistics_target`, default 100 → ~30,000 × 100/100... the sample size scales with the target). Raise the target for columns with complex distributions: `ALTER TABLE swaps ALTER COLUMN station_id SET STATISTICS 500;`.

### Selectivity and Cardinality (the Heart of Estimation)
- **Selectivity** = fraction of rows a predicate keeps. **Cardinality** = estimated row count = `table rows × selectivity`.
- Equality on a common value → MCV frequency. Equality on a rare value → roughly `1 / n_distinct`. Range → from the histogram.
- **Multiple predicates are combined assuming independence:** `sel(A AND B) = sel(A) × sel(B)`. **This is the classic error source.** If `city='Cairo'` and `country='Egypt'` are strongly correlated, the product **underestimates** the result (thinks far fewer rows), so the planner picks plans that explode at runtime (e.g., nested loops over thousands of rows).

```sql
-- Teach the planner about column dependencies (PostgreSQL extended statistics)
CREATE STATISTICS swaps_station_region (dependencies, ndistinct, mcv) ON station_id, region FROM swaps;
ANALYZE swaps;
```

---

## 34.3 The Cost Model

PostgreSQL expresses cost in **abstract units**, built from tunable parameters (documented defaults):

| Parameter | Default | Meaning |
|-----------|---------|---------|
| `seq_page_cost` | 1.0 | Cost to read one page sequentially (the unit) |
| `random_page_cost` | 4.0 | Cost to read one page non-sequentially (lower on SSD, often ~1.1) |
| `cpu_tuple_cost` | 0.01 | Cost to process one row |
| `cpu_index_tuple_cost` | 0.005 | Cost to process one index entry |
| `cpu_operator_cost` | 0.0025 | Cost to evaluate one operator/function |
| `effective_cache_size` | (setting) | Planner's assumption about how much data is cached (PG buffers + OS cache): higher = index access looks cheaper |

### Worked Example: Sequential Scan vs. Index Scan (illustrative arithmetic)
Table `swaps`: 10,000,000 rows in 200,000 pages. Query: `WHERE station_id = 7` matches an estimated 0.5% = 50,000 rows.

- **Seq scan cost** ≈ `pages × seq_page_cost + rows × cpu_tuple_cost + rows × cpu_operator_cost`
  = `200,000 × 1.0 + 10,000,000 × 0.01 + 10,000,000 × 0.0025` = `200,000 + 100,000 + 25,000` = **325,000**.
- **Index scan** (rows scattered): up to roughly one random page per matching row: `50,000 × random_page_cost (4.0) = 200,000` plus index traversal and CPU ≈ **~210,000**. Cheaper → planner chooses the **index** (more precisely a **bitmap scan**, which sorts page visits to cut random I/O).
- If the predicate matched **30%** (3,000,000 rows), random page reads would cost ≈ `3,000,000 × 4 = 12,000,000` ≫ 325,000 → **seq scan wins**, even though an index exists. **This is why "index exists but not used" is often correct.**

> Cost numbers are abstract (not milliseconds). What matters is the **relative** ranking and whether the **row estimates** are right.

**How RAM enters the model:** `effective_cache_size` large → the planner assumes index pages are likely cached → lowers the cost of repeated index access (nested loops with index lookups look cheaper). `random_page_cost` tuned for SSD → random access is closer to sequential. **Set them to match reality**, or the planner's choices drift from what's fastest on your hardware.

---

## 34.4 Plan Enumeration: What Alternatives Does It Consider?

### Access Paths (how to read one table)
| Path | When it wins |
|------|--------------|
| **Seq scan** | Large fraction of rows needed, tiny table |
| **Index scan** | Few rows, or ordered output (`ORDER BY` + `LIMIT`) |
| **Index-only scan** | All needed columns in the index + page all-visible |
| **Bitmap index/heap scan** | Medium selectivity; reads matching pages in physical order, can combine multiple indexes (AND/OR) |

### Join Methods
| Method | Best when | Memory |
|--------|-----------|--------|
| **Nested loop** | Small outer side, indexed inner lookup | Tiny |
| **Hash join** | Larger inputs, equality join | Hash table in `work_mem × hash_mem_multiplier`; spills to disk in batches if too big |
| **Merge join** | Both inputs already sorted (or cheap to sort) | Sort memory |

### Join Order
For `n` tables there are many possible orders. PostgreSQL uses **dynamic programming** (build the best plan for each subset of tables, extend step by step, keeping the cheapest path per **interesting ordering**). For queries with many tables (≥ `geqo_threshold`, default 12) it switches to a **genetic algorithm** (`GEQO`) that searches heuristically. `join_collapse_limit` / `from_collapse_limit` bound how freely it reorders explicit JOINs.

```mermaid
flowchart TD
    A[Query joins A, B, C] --> B1["Plan 1: (A join B) join C"]
    A --> B2["Plan 2: (A join C) join B"]
    A --> B3["Plan 3: (B join C) join A"]
    B1 --> E1[estimate rows after each step, cost each method]
    B2 --> E2[estimate rows after each step, cost each method]
    B3 --> E3[estimate rows after each step, cost each method]
    E1 & E2 & E3 --> PICK[Pick minimum total cost]
```
**Why join order matters:** a plan that filters/joins the **most selective** inputs first keeps intermediate results small. A wrong cardinality estimate at step one cascades: step two is planned for 100 rows and receives 1,000,000.

---

## 34.5 Reading `EXPLAIN (ANALYZE, BUFFERS)`

```text
Hash Join  (cost=1250.00..48210.55 rows=900 width=64) (actual time=12.4..410.8 rows=84210 loops=1)
  Hash Cond: (s.station_id = st.id)
  Buffers: shared hit=3200 read=41000, temp read=5200 written=5200
  ->  Seq Scan on swaps s  (cost=0.00..45000.00 rows=900 width=48) (actual time=0.1..300.2 rows=84210 loops=1)
        Filter: ((status = 'completed') AND (region = 'EG'))
        Rows Removed by Filter: 9915790
  ->  Hash  (cost=800.00..800.00 rows=36000 width=24) (actual time=8.0..8.0 rows=36000 loops=1)
```
(illustrative output)

| Read this | What it tells you |
|-----------|-------------------|
| **`rows=900` (estimate) vs. `rows=84210` (actual)** | **100× underestimate.** The optimizer picked its plan believing 900 rows; reality is 84k → investigate statistics/correlation |
| **`Rows Removed by Filter: 9,915,790`** | Scanned ~10M to keep 84k: wasted work → index/partial index on the predicate |
| **`Buffers: shared hit` vs `read`** | `hit` = from PostgreSQL buffers (RAM); `read` = fetched from OS/disk. High `read` = working set not cached |
| **`temp read/written`** | Spilled to disk (hash/sort exceeded `work_mem`) |
| **`loops`** | Node executed this many times; **total time = per-loop time × loops** |
| **`actual time=startup..total`** | First-row and last-row time per node |

### Misestimate Patterns and Fixes
| Pattern | Cause | Fix |
|---------|-------|-----|
| Underestimate after multiple predicates | Independence assumption on correlated columns | `CREATE STATISTICS` (dependencies/mcv), composite index, rewrite |
| Stale estimates after bulk load | Statistics not refreshed | `ANALYZE` after loads; tune autovacuum analyze thresholds |
| Skewed value estimated as average | Value not in MCV list | Raise statistics target on the column |
| Predicate on expression/function | No stats for the expression | Expression index (creates stats) or rewrite |
| Parameterized query uses a bad generic plan | Plan reused across very different parameters | See 34.6 |
| Wrong join method | Row estimate off | Fix the estimate; as a last resort `SET LOCAL` planner flags for diagnosis |

---

## 34.6 Plan Caching, Prepared Statements, Parameters

- **Prepared statements** save **parse/plan** work: planned once, executed many times (Npgsql auto-prepare, EF Core compiled queries).
- PostgreSQL uses **custom plans** (planned with the actual parameter values) for the first ~5 executions, then compares cost with a **generic plan** and may switch (`plan_cache_mode`: `auto`, `force_custom_plan`, `force_generic_plan`). A generic plan can be **poor for skewed parameters** (a tenant with 5 rows vs. a tenant with 5 million).
- **SQL Server** analog: *parameter sniffing* (plan built from the first parameter values, cached, reused).
- **PgBouncer in transaction mode** historically conflicted with server-side prepared statements (support exists in newer versions; check yours).

| Symptom | Likely cause | Action |
|---------|--------------|--------|
| Same query fast for some parameters, terrible for others | Cached plan fits one distribution | `plan_cache_mode = force_custom_plan` for that path, split queries by size class, better statistics |
| First call slow, later fast | Planning + cold cache | Warm-up, prepare |
| Plan flips after restart/deploy | Statistics/cache differences | Stabilize stats, monitor plan changes (`auto_explain`) |

---

## 34.7 Influencing the Optimizer Legitimately

| Lever | How it helps |
|-------|--------------|
| **Indexes matching predicates** | Cheaper access paths exist for the planner to choose |
| **Composite/covering/partial indexes** | Eliminates sorts, heap fetches, or restricts to hot rows |
| **Fresh/better statistics** (`ANALYZE`, `SET STATISTICS`, extended statistics) | More accurate cardinalities |
| **Sargable predicates** | `created_at >= x AND < y` instead of `date(created_at) = x` |
| **Right data types** | Avoids casts that disable indexes |
| **Rewrite shape** | `EXISTS` vs `IN` vs `JOIN`; `UNION ALL` instead of `OR`; keyset instead of `OFFSET`; `LATERAL` for per-row top-N |
| **CTE behavior** | Since PostgreSQL 12 non-recursive CTEs are inlined unless `MATERIALIZED`; materialize to force one evaluation, inline to allow predicate pushdown |
| **Partitioning** | Partition pruning shrinks the search space |
| **Cost parameters** | `random_page_cost`, `effective_cache_size`, `cpu_*` to match hardware |
| **Planner flags (diagnosis only)** | `SET enable_seqscan = off` etc. to test "what if" plans; **not** a production fix |
| **Hints (extension)** | `pg_hint_plan` exists but treat as last resort (hides the real problem) |
| **Reduce what's requested** | Fewer columns, smaller ranges, `LIMIT`, pre-aggregation |

```sql
-- Typical diagnostic workflow
EXPLAIN (ANALYZE, BUFFERS) SELECT ...;           -- 1. compare estimated vs actual rows, find the worst node
SELECT * FROM pg_stats WHERE tablename = '...';  -- 2. is the estimate failing because of statistics?
CREATE STATISTICS ...; ANALYZE ...;              -- 3. fix the knowledge
CREATE INDEX CONCURRENTLY ...;                   -- 4. fix the access path
-- 5. re-run EXPLAIN; confirm estimate ≈ actual and the node time dropped
```

### Other Engines (Same Ideas)
SQL Server: cost-based optimizer, plan cache, parameter sniffing, **Query Store** (plan history/regression forcing). MySQL/InnoDB: cost-based with histograms (8.0+), different join algorithms. Oracle: very mature CBO with hints/baselines. The workflow (statistics → cardinality → cost → plan → compare estimate vs. actual) is universal.

---

## 34.8 RAM Inside the Database: Where Memory Is Used

```mermaid
flowchart TD
    RAM[Server RAM] --> OS[OS and kernel]
    RAM --> PC[OS page cache<br/>file data cached by the kernel]
    RAM --> PG[PostgreSQL memory]
    PG --> SB[shared_buffers<br/>shared page cache, used by all backends]
    PG --> WB[WAL buffers]
    PG --> BK[Per-connection backends<br/>process overhead + catalog caches]
    BK --> WM[work_mem<br/>per sort or hash node per query]
    BK --> TB[temp_buffers]
    PG --> MM[maintenance_work_mem<br/>vacuum, index builds]
```
| Memory area | What it holds | Sizing logic |
|-------------|---------------|--------------|
| **`shared_buffers`** | Hot table/index pages shared by all sessions | Starting point often ~25% of RAM; the rest of RAM serves the **OS page cache** (PostgreSQL uses both: "double buffering") |
| **OS page cache** | Recently read file pages | Whatever RAM remains; **don't starve it** |
| **`work_mem`** | Memory **per sort/hash operation** (each node, each query, each parallel worker) | `worst case = work_mem × nodes per query × concurrent queries`. Hash joins may use up to `work_mem × hash_mem_multiplier` |
| **`maintenance_work_mem`** | Vacuum, `CREATE INDEX` | Bigger = faster maintenance; limit concurrent jobs |
| **Backend memory** | Per-connection process + caches | Hundreds of connections add up; pool them |
| **WAL buffers** | Unflushed WAL | Small, rarely a bottleneck |
| **`effective_cache_size`** | *Not allocated*: the planner's estimate of cache | Set to roughly (shared buffers + expected OS cache) |

### "Will It Fit?" Worksheet (Illustrative)
1. **Measure the working set:** sizes of hot tables and indexes.
   ```sql
   SELECT relname, pg_size_pretty(pg_total_relation_size(oid)) AS total
   FROM pg_class WHERE relkind = 'r' ORDER BY pg_total_relation_size(oid) DESC LIMIT 20;
   ```
2. **Estimate the hot fraction:** often only the recent partitions and active tenants are hot; check with `pg_stat_user_tables`/access patterns (and `pg_buffercache` to see what's actually cached).
3. **Compare to cache capacity:** `shared_buffers + available OS cache`.
4. **Check reality:** cache hit ratio and `Buffers: read` in plans.
   ```sql
   SELECT sum(blks_hit)::float / nullif(sum(blks_hit + blks_read), 0) AS hit_ratio FROM pg_stat_database;
   ```
5. **Decide:** hot set ≤ RAM → fine; hot set > RAM → add RAM, shrink the hot set (narrow rows, partition/archive, drop unused indexes), or accept disk-speed reads for cold paths.

**Example memory budget (illustrative arithmetic, 64 GB server):**
| Item | Allocation |
|------|-----------|
| OS + other processes | 4 GB |
| `shared_buffers` | 16 GB |
| Backends: 150 connections × ~10 MB baseline | ~1.5 GB |
| `work_mem` worst case: 16 MB × 3 nodes × 40 concurrent heavy queries | ~1.9 GB |
| `maintenance_work_mem` × 2 workers | ~2 GB |
| Remaining for **OS page cache** | ~38 GB |
If `work_mem` were set to 256 MB, the same worst case becomes `256 MB × 3 × 40 ≈ 30 GB`: an out-of-memory risk. **Size `work_mem` from the worst-case product, not from one query.**

### Warm-up and Cold Start
After a restart, caches are empty: queries that were fast become disk-bound. Use `pg_prewarm` (or replay typical traffic) and ramp traffic gradually after failover.

## 34.9 Cases
| Case | Reasoning | Fix |
|------|-----------|-----|
| **Query fast in dev, slow in prod with same index** | Dev table tiny → seq scan right; prod estimate off or cache cold | Realistic data volumes; `ANALYZE`; check `Buffers` |
| **Nested loop with 2M loops** | Underestimated outer rows (correlated predicates) | Extended statistics, composite index |
| **`Sort Method: external merge Disk`** | Not enough `work_mem` for that sort | Raise for that role/session, add index for order, reduce rows |
| **Latency doubles after table growth, same plan** | Working set exceeded RAM → disk reads | More RAM, narrower rows/indexes, partition/archive |
| **Plan changed overnight, query slow** | Stats refreshed → plan flip; generic plan | Monitor with `auto_explain`, pin custom plans, better stats |
| **After failover everything is slow** | Cold caches on the new primary | Prewarm, gradual traffic ramp |

## 34.10 Checklist
- Do estimated and actual rows match at every node? If not, why (statistics, correlation, parameters)?
- Is the **work** minimal (rows scanned vs. returned, columns, sort, loops)?
- Does the **working set** fit RAM? What do `Buffers hit/read` and the hit ratio say?
- Is `work_mem` safe under worst-case concurrency? Are temp files spilling?
- Are cost settings (`random_page_cost`, `effective_cache_size`) realistic for this hardware?
- After bulk loads or big changes, were statistics refreshed?

---

