# Part 35 – Data Modeling in Depth: From Business Rules to Bytes

> **Related deep dives:** [Part 27 – Database Internals: How Things Work Inside](../databases/part-27-database-internals-how-things-work-inside.md#part-27--database-internals-how-things-work-inside), [Part 34 – The Query Optimizer and RAM Inside the Database](../databases/part-34-the-query-optimizer-and-ram-inside-the-database.md#part-34--the-query-optimizer-and-ram-inside-the-database), [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 41 – RAG and Vector Databases: Concepts, Internals and a Hands-On Lab](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#part-41--rag-and-vector-databases-concepts-internals-and-a-hands-on-lab)



> **The mindset:** a data model is a **set of decisions about what is stored once, what is stored together, and how big each row is**. It decides what queries are cheap, what constraints the database can enforce, how much fits in RAM, and how the system scales. Good modeling moves from **meaning** (business rules) to **access patterns** (queries and writes) to **physical shape** (types, sizes, indexes, partitions), and validates each step with numbers.

**Terms you must own:** entity, aggregate, invariant, cardinality, normalization, surrogate vs. natural key, access pattern, row width, alignment padding, TOAST, fillfactor, hot/cold split, multi-tenancy model, temporal modeling, exclusion constraint, append-only table, read model.

---

## 35.1 The Modeling Process

```mermaid
flowchart TD
    A[1 Business understanding<br/>actors, flows, rules, invariants] --> B[2 Conceptual model<br/>entities and relationships]
    B --> C[3 Access patterns<br/>queries, writes, frequency, latency, consistency]
    C --> D[4 Logical model<br/>tables, keys, normalization, constraints]
    D --> E[5 Physical model<br/>types, sizes, indexes, partitioning, fillfactor]
    E --> F[6 Validate with numbers<br/>row sizes, table sizes, working set, write amplification]
    F --> G[7 Evolve<br/>migrations, versioning, archiving]
    F -. adjust .-> C
```

---

## 35.2 Start from Access Patterns

A worksheet forces concrete thinking. Example for the swapping system:

| # | Access pattern | Type | Frequency | Latency target | Consistency | Shape |
|---|----------------|------|-----------|----------------|-------------|-------|
| 1 | Start swap for user at station | Write | Medium, bursts | < 300 ms | Strong (no double start) | Insert swap + guarded battery reservation |
| 2 | Get active swap for user | Read | High | < 50 ms | Strong (just wrote) | PK/unique partial index on `(user_id) WHERE status='in_progress'` |
| 3 | List my last 20 swaps | Read | High | < 100 ms | Eventual OK | `(user_id, started_at DESC)` keyset |
| 4 | Station availability map | Read | Very high | < 100 ms | Seconds-stale OK | Cached read model |
| 5 | Telemetry ingest | Write | Very high | Async | Loss-tolerant | Append-only partitioned table |
| 6 | Revenue per station per hour | Read | Dashboard | Seconds | Minutes-stale OK | Summary table |
| 7 | Audit: who changed swap X | Read | Rare | Seconds | Strong | Append-only history |

> **Model for the hot patterns first.** The rare ones can be slower or served from read models.

---

## 35.3 Entities, Aggregates, Keys, Time and Money

### Aggregates and Consistency Boundaries
An **aggregate** is a cluster of data that must stay consistent together and is changed in **one transaction** (an `Order` with its `OrderItems`). Rules *within* an aggregate can be enforced by constraints and a single transaction. Rules *across* aggregates use eventual consistency (events, sagas). Aggregate boundaries become **table groupings, transaction boundaries, and shard keys**.

### Keys
| Choice | Pros | Cons |
|--------|------|------|
| **`bigint` identity** | Small (8 bytes), ordered inserts, compact indexes | Guessable, hard to generate across shards/services |
| **UUIDv4** | Globally unique, generated anywhere | 16 bytes, **random** → index scatter/cache misses at high insert rates |
| **UUIDv7 / ULID** | Globally unique + **time-ordered** (good locality) | 16 bytes; reveals creation time |
| **Natural key** (email, IBAN) | Meaningful | Changes, privacy, size; use as **unique constraint**, not as the foreign-key target |
| **Composite key** (`order_id, line_no`) | Natural for child tables; clustering | Wider indexes/FKs |
Use a **surrogate primary key** for references and a **unique constraint** on natural identifiers.

### Time, Money, Units
| Topic | Rule |
|-------|------|
| **Time** | `timestamptz` (stored UTC); never store local time without zone; separate `occurred_at` (business time) from `created_at` (system time) |
| **Money** | Integer **minor units** (`bigint`) + currency code; or `numeric` with explicit scale; never floating point |
| **Quantities with units** | Store canonical unit (kWh, meters) + convert at the edge |
| **Status** | Text/enum with `CHECK`, plus history (Part 1.3, 30.2) |
| **Soft delete** | `deleted_at timestamptz` + partial unique indexes (Part 1.4) |

### Temporal Modeling (History)
| Need | Model |
|------|-------|
| "What is the current price?" | Current row + `valid_from/valid_to` rows for history |
| "What was the price on March 3?" | Range query on validity, with **`EXCLUDE` constraint** preventing overlaps |
| "What did we *believe* then vs. what's *true* now?" | Bitemporal (valid time + record time): only when audit/regulation demands |
| Immutable facts | Append-only tables (events, ledger entries) |

```sql
-- No two bookings of the same battery bay may overlap in time (invariant enforced by the DB)
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE bay_reservations (
    id        uuid PRIMARY KEY,
    bay_id    uuid NOT NULL,
    during    tstzrange NOT NULL,
    EXCLUDE USING gist (bay_id WITH =, during WITH &&)
);
```

---

## 35.4 Physical Modeling: Row Width, Alignment and RAM

### Why Bytes Matter
Rows are stored in **8 KB pages**. **Rows per page = page size ÷ row size.** Narrower rows → more rows per page → fewer pages read per scan → more rows cached in the same RAM → faster everything. Row width is a **RAM and I/O decision**.

```mermaid
flowchart LR
    subgraph sg1["Wide rows: 40 per page"]
        W1[row 1] --- W2[row 2] --- W3[row 3] --- W4[...]
    end
    subgraph sg2["Narrow rows: 200 per page"]
        N1[r1] --- N2[r2] --- N3[r3] --- N4[r4] --- N5[...]
    end
```

### PostgreSQL Storage Facts
| Fact | Detail |
|------|--------|
| **Tuple header** | About 23 bytes per row (padded) + 4-byte line pointer per row: overhead on every row |
| **Fixed-size types** | `boolean` 1, `smallint` 2, `integer` 4, `bigint` 8, `timestamptz` 8, `uuid` 16, `double precision` 8 |
| **Variable types** | `text/varchar/bytea/numeric/jsonb`: 1 or 4-byte length header + data |
| **Alignment padding** | Columns are aligned to their natural boundary (8-byte types at 8-byte offsets): **column order changes row size** |
| **TOAST** | Values larger than about 2 KB are compressed and/or moved to a side table: reading them costs extra I/O |
| **NULLs** | A null bitmap; null columns take no data space |
| **`fillfactor`** | Leave free space in pages for HOT updates (`< 100` for update-heavy tables) |

**Alignment example:** a row with `(boolean, bigint, boolean, bigint)` wastes padding (each boolean forces up to 7 bytes of padding before the next bigint). Reordering to `(bigint, bigint, boolean, boolean)` is smaller. **Rule of thumb: order columns from widest fixed-size to narrowest, variable-length last.**

### Estimating Table Size (Method with Illustrative Numbers)
`table bytes ≈ rows × (row data + ~24 header + 4 pointer) ÷ page fill`; `index bytes ≈ rows × (key size + ~8 to 16 overhead)` per index.

Compare two designs for 100,000,000 telemetry rows (illustrative):
| Design | Row data | Approx. per-row incl. overhead | Table size | Rows per 8 KB page |
|--------|----------|-------------------------------|-----------|---------------------|
| A: `uuid id` (16) + `uuid battery_id` (16) + `timestamptz` (8) + `numeric soc` (~8) + `numeric temp` (~8) + `text status` (~10) + `jsonb extra` (~100) | ~170 | ~200 | ~20 GB | ~40 |
| B: `bigint id` (8) + `int battery_id` (4) + `timestamptz` (8) + `smallint soc_x10` (2) + `smallint temp_x10` (2) + `smallint status_code` (2) | ~26 | ~54 | ~5.4 GB | ~150 |
Design B is **roughly 4× smaller**, so about 4× more rows fit in the same RAM, with proportionally smaller indexes. (Arithmetic from the stated assumptions; measure real sizes with `pg_total_relation_size`.) The trade-off: less self-describing data (codes need lookup), so apply this to **high-volume hot tables**, not everywhere.

### Hot/Cold Splitting
| Hot table (small, frequently read/updated) | Cold table (large, rarely read) |
|--------------------------------------------|---------------------------------|
| `swaps`: ids, status, timestamps, amounts | `swap_details`: raw payloads, notes, large text/JSON |
| `batteries_latest`: id, soc, ts | `battery_firmware_logs` |
Keeps the hot working set small and cacheable; avoids TOAST/wide-row costs on every scan.

---

## 35.5 Modeling Patterns Catalog

| Pattern | Use | Notes |
|---------|-----|-------|
| **Lookup/reference tables** | Small stable sets (countries, reason codes) with FK | Cache in app; tiny JOIN |
| **Junction table** | Many-to-many with attributes (`user_roles`) | Composite PK + reverse index |
| **Hierarchy: adjacency list** (`parent_id`) | Simple trees, shallow queries | Recursive CTE for subtree |
| **Hierarchy: materialized path / `ltree`** | Fast subtree reads | Updates move subtrees |
| **Hierarchy: closure table** | Frequent ancestor/descendant queries | Extra rows; maintenance |
| **Multi-tenancy: shared tables + `tenant_id`** | Many small tenants | **Lead every index with `tenant_id`**; row-level security; shard key ready |
| **Multi-tenancy: schema-per-tenant** | Moderate tenant count, isolation | Migrations × tenants; catalog bloat |
| **Multi-tenancy: database-per-tenant** | Few large tenants, strict isolation | Ops cost; easy move/shard |
| **Time-series: partition by time + BRIN/narrow index** | Telemetry, events | Retention by dropping partitions; rollups |
| **Append-only ledger/event table** | Money, audit, events | Never update; corrections append |
| **Outbox/inbox tables** | Reliable messaging (Part 6.12) | Small, purge regularly |
| **Counters: sharded rows or rollups** | Hot counters | Part 19.4 |
| **Read model / summary table** | Dashboards, screens | Event-driven projection |
| **JSONB hybrid** | Variable attributes | Real columns for filtered/hot fields; GIN only where needed |

### Anti-Patterns
| Anti-pattern | Why it hurts | Better |
|--------------|-------------|--------|
| **EAV** (entity-attribute-value rows) | No types/constraints, painful queries, huge joins | Columns, or JSONB for the truly variable part |
| **Polymorphic FK** (`owner_type` + `owner_id`) | No FK integrity | Separate FK columns with `CHECK`, or separate tables |
| **God table** (100 nullable columns) | Wide rows, unclear rules | Split by subtype/lifecycle |
| **Comma-separated lists in a column** | Can't index/join/constrain | Junction table |
| **Storing computed values with no sync plan** | Drift | Derive, or maintain atomically |
| **Random UUID PK on hot insert tables** | Index scatter | Time-ordered keys |
| **Float for money** | Rounding errors | Integer minor units |
| **Everything nullable** | No invariants | `NOT NULL` + defaults |
| **Over-indexing** | Write amplification, RAM waste | Index for measured queries |

---

## 35.6 Constraints: Let the Database Defend the Invariants

| Constraint | Enforces | Example |
|-----------|----------|---------|
| `PRIMARY KEY`, `UNIQUE` | Identity, no duplicates | `UNIQUE (idempotency_key)` |
| `FOREIGN KEY` | Referential integrity | `swap_id REFERENCES swaps(id)` |
| `NOT NULL` | Presence | Mandatory fields |
| `CHECK` | Value rules | `CHECK (amount_minor > 0)`, status set |
| `EXCLUDE` | Non-overlap/complex uniqueness | Booking intervals |
| **Partial unique index** | Conditional uniqueness | One active swap per user: `UNIQUE (user_id) WHERE status = 'in_progress'` |
| **Deferrable constraints** | Check at commit | Circular references within a transaction |
Constraints are **the last line of defense** against bugs, races, and duplicate messages. Business code can be wrong; the database must still refuse invalid state.

## 35.7 Modeling for the Optimizer and for Scale

| Concern | Modeling rule |
|---------|---------------|
| **Index/predicate fit** | Columns that appear in `WHERE`/`JOIN` have the **same type** on both sides; no casts |
| **Statistics quality** | Avoid storing multiple values in one column; keep selective columns separate and directly filterable |
| **Selectivity** | Low-selectivity flags alone aren't indexable; combine with other columns or use partial indexes |
| **Partition key** | The column in most predicates and retention (time); part of PK/unique |
| **Shard key in every table** | Put `tenant_id`/`account_id` in child tables too, so a shard-local join/transaction is possible |
| **Avoid cross-shard FKs** | Reference by ID + enforce by process, not by constraint |
| **Global IDs** | UUIDv7/snowflake, not per-shard sequences |
| **Archive path** | Time-based partitions and cold storage plan from day one |

## 35.8 Evolving the Model Safely
- **Expand → migrate → contract** (Part 1.4): add nullable column, dual-write, backfill in batches, switch reads, drop old.
- **Backfills in chunks** with throttling; never one giant `UPDATE`.
- **Versioned JSON and events**; additive changes; tolerant readers.
- **Feature flags/config switches** to flip reads between old and new structures without redeploying (Part 39).
- **Expensive operations** (`ALTER TYPE`, rewriting indexes) → plan windows, use `CONCURRENTLY`, test on production-sized copies.

## 35.9 Worked Model: EV Swapping Core (Condensed)

```mermaid
erDiagram
    USERS ||--o{ SWAPS : starts
    STATIONS ||--o{ SWAPS : hosts
    BATTERIES ||--o{ BATTERY_MOVEMENTS : moves
    SWAPS ||--|{ BATTERY_MOVEMENTS : has
    SWAPS ||--o{ SWAP_STATUS_HISTORY : records
    SWAPS ||--o{ OPERATION_REQUESTS : triggers
    BATTERIES ||--o| BATTERY_LATEST : current_state
    BATTERIES ||--o{ BATTERY_TELEMETRY : emits
    SWAPS {
        uuid id PK
        uuid user_id
        uuid station_id
        smallint status_code
        bigint cost_minor
        int price_per_kwh_snapshot_minor
        timestamptz started_at
        timestamptz finished_at
        int version
    }
    BATTERY_TELEMETRY {
        bigint id PK
        int battery_id
        timestamptz recorded_at
        smallint soc_x10
        smallint temp_x10
    }
    BATTERY_LATEST {
        int battery_id PK
        smallint soc_x10
        timestamptz recorded_at
    }
```
```sql
CREATE UNIQUE INDEX ux_one_active_swap_per_user ON swaps (user_id) WHERE status_code = 2;   -- 2 = in_progress
CREATE INDEX ix_swaps_user_time ON swaps (user_id, started_at DESC) INCLUDE (status_code, cost_minor);
CREATE TABLE battery_telemetry (
    id bigint GENERATED ALWAYS AS IDENTITY, battery_id int NOT NULL, recorded_at timestamptz NOT NULL,
    soc_x10 smallint NOT NULL, temp_x10 smallint NOT NULL, PRIMARY KEY (id, recorded_at)
) PARTITION BY RANGE (recorded_at);
CREATE INDEX ix_telemetry_battery_time ON battery_telemetry (battery_id, recorded_at DESC);
```
**Decisions and reasons:** snapshot of price on the swap (history stability); partial unique index (invariant: one active swap per user); narrow telemetry rows with scaled integers (RAM/I/O); hot `battery_latest` separate from history; time partitions (retention); keyset-friendly indexes; `version` for optimistic concurrency.

## 35.10 Checklist
- Which **access patterns** is each table shaped for? Are the hot ones indexed and narrow?
- What are the **invariants**, and which constraint enforces each?
- Are **keys, types, and column order** chosen with row width and RAM in mind? Did I **estimate table/index sizes**?
- Is **hot** data separate from **cold**? Is there a **retention/partition** plan?
- Does the model support the **shard key**, **multi-tenancy**, and **history/audit** needs?
- Can the model **evolve** without downtime (expand/contract, flags)?

---

