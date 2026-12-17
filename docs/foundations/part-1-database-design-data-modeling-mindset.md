# Part 1 – Database Design & Data Modeling Mindset

> **Related deep dives:** [Part 24 – Product Mindset: From Business Requirement to Architecture](../practice/part-24-product-mindset-from-business-requirement-to-archite.md#part-24--product-mindset-from-business-requirement-to-architecture), [Part 27 – Database Internals: How Things Work Inside](../databases/part-27-database-internals-how-things-work-inside.md#part-27--database-internals-how-things-work-inside), [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 35 – Data Modeling in Depth: From Business Rules to Bytes](part-35-data-modeling-in-depth-from-business-rules-to-bytes.md#part-35--data-modeling-in-depth-from-business-rules-to-bytes)




> **Why this comes first:** code can be refactored in a day. A bad schema with 50 million rows in production takes weeks of migration, downtime planning, and backfills. Data outlives code.

**The mindset:** a table is not "a place to put fields". A table represents **one kind of thing that has its own identity, lifecycle, and rules**. Before creating or changing a table, ask:

1. **What is the thing?** (one noun)
2. **Who owns it?** (which module/service writes it)
3. **How does it change over time?** (immutable, updated, appended)
4. **How will it be read?** (by id, by list, by aggregate)
5. **How big will it get?** (thousands, millions, billions)

---

## 1.1 Normalization vs. Denormalization

### 1. The Problem

You store the same fact in several places. Someone updates one copy and forgets the others. Now your data disagrees with itself.

Example: customer address copied into every order row. The customer moves, and you have 400 orders with the old address. Which one is "right"?

### 2. The Mental Model

> **Normalization = "each fact lives in exactly one place."**
> **Denormalization = "I deliberately copy a fact because reading it from the original is too expensive or because the copy has a different meaning."**

The second half matters: sometimes a copy is not duplication, it is a **snapshot** (a different fact). The shipping address *at the time of the order* is a different fact from the customer's *current* address.

### 3. The Design Decision

| Question | Lean normalized | Lean denormalized |
|----------|-----------------|-------------------|
| Does the value change and must change everywhere? | Yes | No |
| Is the copy a historical snapshot? | No | **Yes** (this is correct, not duplication) |
| Is the read path extremely hot and JOIN-heavy? | No | Yes |
| Is write volume high with many copies to update? | Yes (avoid copies) | No |
| Do you need strong consistency across copies? | Yes | Only if you can keep them in sync |

### 4. Business Use Cases

#### E-commerce: Orders, OrderItems, Products, Customers

```mermaid
erDiagram
    Customer ||--o{ Order : places
    Order ||--|{ OrderItem : contains
    Product ||--o{ OrderItem : "is sold as"

    Customer {
        uuid Id PK
        string Email
        string FullName
    }
    Product {
        uuid Id PK
        string Name
        decimal CurrentPrice
    }
    Order {
        uuid Id PK
        uuid CustomerId FK
        string ShippingAddressSnapshot
        decimal TotalAmount
        datetime CreatedAt
    }
    OrderItem {
        uuid Id PK
        uuid OrderId FK
        uuid ProductId FK
        string ProductNameSnapshot
        decimal UnitPriceSnapshot
        int Quantity
    }
```

**What is normalized (correctly):**
- `Customer` and `Product` are separate tables. One customer, many orders. One product, many order lines.

**What is denormalized (correctly, on purpose):**
- `OrderItem.UnitPriceSnapshot`: if the product price changes tomorrow, **last week's invoice must not change**. This is not a duplicate of `Product.CurrentPrice`; it is a different fact ("price charged at that moment").
- `Order.ShippingAddressSnapshot`: same reasoning.
- `Order.TotalAmount`: derivable from items, but you keep it to avoid summing items on every list view. **Trade-off:** you must guarantee it is written in the same transaction as the items.

**Bad design (do not do this):**

```text
Orders(Id, CustomerName, CustomerEmail, CustomerPhone, ProductName1, Price1, ProductName2, Price2, ...)
```

Problems: repeating columns (cannot add a 3rd product without schema change), no way to query "all orders containing product X" efficiently, customer data duplicated per order.

#### EV Battery Swapping: Swap, BatteryTransaction, OperationRequest, Station

```mermaid
erDiagram
    Station ||--o{ Swap : hosts
    Driver ||--o{ Swap : performs
    Swap ||--o{ BatteryTransaction : "involves"
    Battery ||--o{ BatteryTransaction : "is moved by"
    Swap ||--o{ OperationRequest : "triggers"
    Station ||--o{ OperationRequest : "receives"

    Swap {
        uuid Id PK
        uuid DriverId FK
        uuid StationId FK
        string Status
        decimal Cost
        datetime StartedAt
        datetime FinishedAt
    }
    BatteryTransaction {
        uuid Id PK
        uuid SwapId FK
        uuid BatteryId FK
        string Direction "OUT or IN"
        decimal SocAtEvent
        datetime OccurredAt
    }
    OperationRequest {
        uuid Id PK
        uuid SwapId FK
        uuid StationId FK
        string Type
        string Status
        string IdempotencyKey UK
        datetime CreatedAt
    }
    Battery {
        uuid Id PK
        string SerialNumber UK
        string CurrentState
    }
    Station {
        uuid Id PK
        string Name
        string Region
    }
    Driver {
        uuid Id PK
        string Name
    }
```

**Why this structure:**

| Table | Why it is separate |
|-------|--------------------|
| `Swap` | The business event the user cares about: one start, one finish, one cost. Has its own lifecycle. |
| `BatteryTransaction` | **Append-only ledger.** A swap moves two batteries (one out, one in). Each movement is a fact that never changes. Separate table = you can audit battery history without touching `Swap`. |
| `OperationRequest` | A command sent to a station/hardware ("open slot 3"). Has retries, timeouts, and its own status. Different lifecycle than `Swap`. |
| `Station` | Master data. Rarely changes. Referenced from everywhere. |

**Where denormalization fits here:**
- `Swap.Cost` is stored (snapshot of the calculated price at finish time). Do not recalculate later, because pricing rules change.
- `BatteryTransaction.SocAtEvent` is a snapshot (state of charge at that time), not a reference to `Battery.CurrentSoc`.

**Where it would be wrong:** putting `BatteryOutId`, `BatteryInId`, `BatteryOutSoc`, `BatteryInSoc` directly into `Swap` seems simpler, but then any later requirement ("some swaps involve 2 batteries in, 1 out", "damaged battery returned later") forces schema changes. The ledger table absorbs change.

#### Notification systems: Notification, NotificationTemplate, UserNotification

```mermaid
erDiagram
    NotificationTemplate ||--o{ Notification : "renders"
    Notification ||--o{ UserNotification : "fan-out to"
    User ||--o{ UserNotification : receives

    NotificationTemplate {
        uuid Id PK
        string Key UK
        string Channel
        string Locale
        string BodyTemplate
        int Version
    }
    Notification {
        uuid Id PK
        uuid TemplateId FK
        int TemplateVersion
        jsonb Payload
        datetime CreatedAt
    }
    UserNotification {
        uuid Id PK
        uuid NotificationId FK
        uuid UserId FK
        string Status
        datetime SentAt
        datetime ReadAt
    }
    User {
        uuid Id PK
    }
```

**Why:**
- **Template** changes rarely, is shared by millions of notifications → normalize (store once).
- **Notification** is the "what happened" (one record per business event).
- **UserNotification** is "delivery to a specific user" (one per recipient). This is the table that grows by **fan-out** (1 notification × 1M users = 1M rows). It is the high-volume table, so keep it **narrow** (few columns, small types) and index carefully.
- `TemplateVersion` is stored on `Notification`: a deliberate snapshot so old notifications can be re-rendered the way they were originally sent.

### 5. Normalization Affects JOINs

```mermaid
flowchart LR
    subgraph Normalized
      O1[Orders] -->|JOIN| C1[Customers]
      O1 -->|JOIN| I1[OrderItems]
      I1 -->|JOIN| P1[Products]
    end
    subgraph sg1["Denormalized read model"]
      O2["OrderSummary
      (customer name, item count,
      total, status)"]
    end
```

- **JOINs are not evil.** A JOIN on indexed foreign keys across a few tables is cheap in PostgreSQL.
- JOINs become a problem when: (a) joining huge tables without selective filters, (b) joining 6+ tables in a hot path, (c) joining on unindexed columns, (d) joining across services/databases (impossible or very expensive).

### 6. How to Avoid Unnecessary JOINs Without Creating Inconsistency

Ordered from safest to riskiest:

1. **Select only what you need and project into a DTO.** Often the JOIN is not the problem; `SELECT *` is.
2. **Add the right index** on the join column. Most "slow JOINs" are missing indexes.
3. **Snapshot immutable facts** (price at purchase, address at order). Safe because they never need to update.
4. **Store derived values written in the same transaction** (e.g., `Order.TotalAmount`). Safe if the write path is a single code path.
5. **Build a read model / summary table** updated by events or a background job. Eventually consistent; you must accept staleness.
6. **Database trigger / generated column** to maintain a copy. Safe, but hidden logic. Document it.
7. **Cache** the joined result. Consistency now depends on invalidation (see Part 5).

```csharp
// Instead of loading entire entities and joining in memory:
var orders = await db.Orders
    .Where(o => o.CustomerId == customerId)
    .OrderByDescending(o => o.CreatedAt)
    .Select(o => new OrderListItemDto
    {
        Id = o.Id,
        Total = o.TotalAmount,
        Status = o.Status,
        CustomerName = o.Customer.FullName   // single JOIN, only needed columns
    })
    .Take(20)
    .ToListAsync(ct);
```

### 7. Performance Impact

| Approach | Read cost | Write cost | Consistency risk |
|----------|-----------|------------|------------------|
| Fully normalized | More JOINs | Cheap (one place) | Low |
| Snapshot columns | Fewer JOINs | Slightly more bytes | None (they are different facts) |
| Derived/stored aggregates | Very cheap reads | Must maintain on every write | **Medium** (can drift) |
| Separate read model | Cheapest reads | Extra async pipeline | Medium (stale) |

### 8. Failure Scenarios

- **Derived column drifts:** `Order.TotalAmount` ≠ `SUM(items)` because one code path forgot to update it. *Mitigation:* single write path, a nightly reconciliation query, or a CHECK via trigger.
- **Snapshot confusion:** someone "fixes" `UnitPriceSnapshot` to reference the live product price. Invoices change retroactively. *Mitigation:* name columns `...Snapshot` or `...AtPurchase`.

### 9. Tricks & Tips

- **Default to normalized. Denormalize when you can name the specific query that hurts** and have measured it.
- If you copy data, ask: "Is this a *copy* (must stay in sync) or a *snapshot* (frozen on purpose)?" Name the column accordingly.
- Money, prices, tax rates, addresses, and product names at time of transaction are **almost always snapshots**.
- Make the denormalized value **derivable** so you can rebuild it if it drifts.

### 10. When NOT to Denormalize

- You have not measured a problem.
- The copy changes often and must always be correct everywhere.
- You have multiple code paths writing it (drift is guaranteed).
- The table is small; a JOIN is already microseconds.

---

## 1.2 Relationships and Table Design

### 1. The Problem

Wrong relationships cause: orphan rows, impossible-to-query data, accidental mass deletes, and schemas that need rewriting when a business rule shifts from "one" to "many".

### 2. The Mental Model

> **Relationships encode business rules.** "One-to-many" is not a technical choice, it is a statement like "an order has many items, but an item belongs to exactly one order."
> When a rule might change from "one" to "many" in the future, that is a signal to model it as "many" from the start (cost is small, change cost is large).

### 3. Deciding the Relationship Type

```mermaid
flowchart TD
    A[Entity A relates to Entity B] --> B{Can one A have many B?}
    B -- No --> C{Can one B have many A?}
    B -- Yes --> D{Can one B have many A?}
    C -- No --> E[One-to-One]
    C -- Yes --> F["One-to-Many: FK on A (the many side)"]
    D -- No --> G["One-to-Many: FK on B (the many side)"]
    D -- Yes --> H[Many-to-Many: junction table]
```

#### One-to-One

Use when two things are the same entity logically but you separate them **for a reason**:

| Reason to split | Example |
|-----------------|---------|
| **Different update frequency** | `Battery` (static: serial, model) vs `BatteryTelemetry` (updated every few seconds). Avoids rewriting wide rows and bloating indexes. |
| **Large/rare columns** | `User` vs `UserProfileImage` (blob). Keeps the hot table narrow. |
| **Different access control** | `User` vs `UserSecrets`. |
| **Optional extension** | `Customer` vs `BusinessCustomerDetails` (only some customers are businesses). |

**Do not** split into one-to-one "just to be clean". Every split adds a JOIN.

```sql
-- One-to-One: PK of the child is also the FK (enforces 1:1)
CREATE TABLE battery_telemetry (
    battery_id  uuid PRIMARY KEY REFERENCES battery(id),
    soc_percent numeric(5,2) NOT NULL,
    temperature numeric(5,2),
    updated_at  timestamptz NOT NULL
);
```

#### One-to-Many

The most common. **The FK lives on the "many" side.**

```sql
CREATE TABLE order_item (
    id         uuid PRIMARY KEY,
    order_id   uuid NOT NULL REFERENCES "order"(id),
    product_id uuid NOT NULL REFERENCES product(id),
    quantity   int  NOT NULL CHECK (quantity > 0)
);
CREATE INDEX ix_order_item_order_id ON order_item(order_id);  -- FK columns are NOT auto-indexed in PostgreSQL
```

> **[Red flag]** PostgreSQL does **not** automatically create an index on the foreign key column. Without it, deleting a parent or loading children scans the entire child table. Always index FK columns you query or delete by.

#### Many-to-Many and Junction Tables

Use a junction table whenever **both sides can have many**. And remember: **junction tables often become real entities.**

```mermaid
erDiagram
    Driver ||--o{ DriverStationAccess : has
    Station ||--o{ DriverStationAccess : grants
    DriverStationAccess {
        uuid DriverId PK,FK
        uuid StationId PK,FK
        datetime GrantedAt
        datetime ExpiresAt
        string GrantedBy
    }
```

If the relationship has its own attributes (granted at, role, expires at), it is not a plain link. It is an entity (`DriverStationAccess`, `Enrollment`, `Membership`). Give it a proper name and treat it as such.

**Avoid:** comma-separated IDs in a column (`StationIds = "1,2,3"`) or arrays for relationships you need to query/join/constrain. You lose referential integrity and indexing.

*Exception:* PostgreSQL arrays are fine for **small, non-relational tag-like data** you never join on (e.g., `tags text[]` with a GIN index).

### 4. When to Separate a Table (Independent Lifecycle)

**Separate when the thing:**
- is created at a different time than its parent,
- is updated at a different rate,
- can exist after the parent is gone (audit, history),
- is owned by a different module/team,
- has its own status machine, retries, or timestamps.

| Looks like a column | Should be its own table because |
|---------------------|---------------------------------|
| `Swap.PaymentStatus`, `Swap.PaymentRef`, `Swap.PaidAt`, `Swap.RefundedAt` | Payment has its own lifecycle (pending, captured, refunded, retried). Move to `Payment`. |
| `Order.ShippingStatus`, `TrackingNumber`, ... | Shipment can be partial, multiple, and returned. |
| `User.Phone1`, `Phone2`, `Phone3` | Phones are a collection → `UserPhone` table. |

### 5. Separating Frequently Updated Data from Static Data

PostgreSQL uses MVCC: **every UPDATE writes a new row version** (a "tuple") and leaves a dead one for VACUUM. Updating one tiny column on a wide row rewrites the whole row.

```mermaid
flowchart LR
    subgraph "Bad: wide row, hot column"
      A["Battery row (20 columns)
      + soc updated every 5s"]
    end
    subgraph "Better: split"
      B["Battery (static, 20 cols)"]
      C["BatteryTelemetry (4 cols, hot)"]
    end
```

**Impact:** less write amplification, less bloat, smaller hot table that fits in memory, fewer index updates. Also consider HOT updates (don't index the frequently updated column).

> **Even better for very high write rates:** don't update at all. Append telemetry points into a time-series table (or TimescaleDB / ClickHouse) and keep only the *latest* value in Redis or a small table.

### 6. Foreign Keys: When to Use Them

| Use FK | Skip FK |
|--------|---------|
| Normal OLTP tables in one database | Cross-database or cross-service references (impossible) |
| Data integrity matters (orders → customers) | Extremely high-volume append-only tables where FK check overhead is measured and unacceptable |
| You want the DB to prevent orphans | Bulk-loading staging tables |
| | Event/log tables referencing IDs that may be archived |

**[Best practice]** Default to FKs. They are cheap compared to the bugs they prevent. Remove them only with measured justification, and then add a reconciliation job to detect orphans.

### 7. Nullable Relationships

A nullable FK means "this relationship is optional **or** unknown **or** not yet set." These are three different meanings. Be explicit.

| Pattern | Use when |
|---------|----------|
| `NOT NULL FK` | The relationship is mandatory for the entity to be valid. |
| `NULL FK` | Truly optional (e.g., `Order.CouponId`). |
| Separate table | Many columns are null together for most rows (e.g., `Customer.CompanyName`, `VatNumber`, `CompanyAddress` are null for 95% of customers → `CustomerCompany` 1:1). |

> **[Red flag]** A table where many columns are "null unless Type = X" is hiding sub-types. Split by type, or use a typed JSON column with validation, or table-per-subtype.

### 8. Cascading Deletes

```mermaid
flowchart TD
    A[Delete Customer] --> B{ON DELETE ?}
    B -->|CASCADE| C[Orders deleted too. Invoices gone. Audit lost.]
    B -->|RESTRICT| D[Delete blocked while orders exist. Safe.]
    B -->|SET NULL| E[Orders remain, CustomerId becomes null. Maybe confusing.]
```

| Use CASCADE when | Avoid CASCADE when |
|------------------|--------------------|
| Child has **no meaning without parent** (`OrderItem` without `Order`; `ShoppingCartLine` without `Cart`) | Child is a **business record** (orders, payments, transactions, audit) |
| Child volume is small and bounded | Parent can have thousands/millions of children (one DELETE locks and logs a huge amount) |
| It is internal/ephemeral data | Legal/financial retention applies |

**Tricks:**
- Cascading a delete over millions of rows can lock tables and bloat the WAL. For big data, delete in **batches** or **drop partitions**.
- Prefer **soft delete** for business entities (see 1.4) and **hard delete + cascade** only for owned, ephemeral children.
- EF Core: be aware of its default cascade conventions; configure explicitly with `OnDelete(DeleteBehavior.Restrict)`.

```csharp
modelBuilder.Entity<Order>()
    .HasMany(o => o.Items)
    .WithOne(i => i.Order)
    .HasForeignKey(i => i.OrderId)
    .OnDelete(DeleteBehavior.Cascade);      // items belong to order

modelBuilder.Entity<Customer>()
    .HasMany(c => c.Orders)
    .WithOne(o => o.Customer)
    .HasForeignKey(o => o.CustomerId)
    .OnDelete(DeleteBehavior.Restrict);     // never lose orders because a customer row is removed
```

### 9. Good vs. Bad Design: Quick Gallery

| Bad | Why bad | Better |
|-----|---------|--------|
| `Swap(Id, BatteryId1, BatteryId2, BatteryId3)` | Repeating columns | `BatteryTransaction` rows |
| `User(Id, RoleNames "Admin,Editor")` | Packed list, no integrity | `UserRole` junction |
| `Order(Id, Status "pending")` free-text | Typos, no constraint | enum/lookup + CHECK |
| `Payment` columns inside `Order` | Different lifecycle | Separate `Payment` table |
| `ON DELETE CASCADE` from `Customer` → `Order` | Silent data loss | RESTRICT + soft delete |
| One giant `Settings` table with `Key/Value` for everything | No types/constraints, hard to query | Typed tables, or JSONB with schema validation |

### 10. When NOT to Over-Split

- Splitting into 1:1 tables without an actual different lifecycle or size reason.
- Creating a junction table for a relationship that will always be 1:1 or 1:many.
- Creating lookup tables for values that never change and have no attributes (a CHECK or enum is simpler).

---

## 1.3 Columns: Flags, Enums, Statuses, Lookup Tables, Separate Tables, JSONB

### 1. The Problem

A single `IsActive` boolean seems harmless. Six months later you need "suspended", "pending verification", "blocked by fraud", and "deactivated by user". Now you have `IsActive`, `IsSuspended`, `IsBlocked`, `IsPending`: **combinations that are physically possible but logically impossible** (`IsActive = true AND IsBlocked = true`).

### 2. The Mental Model

> **A column should represent either a *fact* or a *state*.**
> - **Fact**: something that happened or is true, usually immutable (`CreatedAt`, `PaidAt`, `CancelledAt`).
> - **State**: where the entity is *right now* in a lifecycle (`Pending → Processing → Completed`).
>
> Boolean flags are for simple on/off states that **will never** become a lifecycle. When a lifecycle appears, use a status.

### 3. The Decision Guide

```mermaid
flowchart TD
    A[I need to store X about an entity] --> B{Is it a single yes/no fact, permanent in meaning?}
    B -- Yes --> C{Will it ever need more than 2 states, or a reason, or a timestamp?}
    C -- No --> D[Boolean flag. Example: IsEmailVerified]
    C -- Yes --> E[Timestamp column or Status]
    B -- No --> F{Is it a lifecycle with defined transitions?}
    F -- Yes --> G{Do values change often, carry attributes, or need runtime admin editing?}
    G -- No --> H[Status as enum / text with CHECK]
    G -- Yes --> I[Lookup table]
    F -- No --> J{Is it a collection or has its own attributes/lifecycle?}
    J -- Yes --> K[Separate table]
    J -- No --> L{Is it flexible, sparse, vendor-specific, rarely queried?}
    L -- Yes --> M[JSONB column]
    L -- No --> N[Plain typed column]
```

### 4. Option-by-Option

#### Boolean Flags: `IsActive`, `IsDeleted`, `IsCompleted`

| Flag | Verdict |
|------|---------|
| `IsEmailVerified` | Fine. But consider `EmailVerifiedAt timestamptz NULL`: it gives you the boolean **and** when. |
| `IsDeleted` | Acceptable for soft delete, but consider `DeletedAt` (+ `DeletedBy`). Also remember partial indexes (`WHERE deleted_at IS NULL`). |
| `IsActive` | **Suspicious.** "Active" usually hides multiple states (suspended, banned, archived). Ask "what are the other reasons it is inactive?" |
| `IsCompleted` | **Usually a status in disguise.** Completed vs. what? Pending? Failed? Cancelled? Use a status. |

**Rule of thumb:** *If you can imagine the question "why is it false?", you need a status or a reason, not a boolean.*

**Trick: timestamp instead of boolean.** `CompletedAt IS NOT NULL` tells you both **that** and **when**. It costs 8 bytes instead of 1, but answers future questions for free (SLA, durations, reporting).

#### Status Columns

```sql
CREATE TABLE swap (
    id          uuid PRIMARY KEY,
    status      text NOT NULL CHECK (status IN ('Started','InProgress','Finished','Failed','Cancelled')),
    started_at  timestamptz NOT NULL,
    finished_at timestamptz NULL,
    CHECK ( (status = 'Finished') = (finished_at IS NOT NULL) )  -- state/data consistency rule in the DB
);
```

Use statuses when the entity moves through a lifecycle. Pair with:
- **A state machine in code** (who can transition where) so invalid transitions are rejected.
- **A status history table** if you need to know *when* and *why* it changed (see 1.4).
- **A CHECK constraint** tying status to required fields (above).

```mermaid
stateDiagram-v2
    [*] --> Started
    Started --> InProgress: battery removed
    InProgress --> Finished: new battery locked
    InProgress --> Failed: hardware error
    Started --> Cancelled: user cancels
    Finished --> [*]
    Failed --> [*]
    Cancelled --> [*]
```

**Enum storage options in PostgreSQL / EF Core:**

| Storage | Pros | Cons |
|---------|------|------|
| `int` (C# enum default) | Compact, fast | Unreadable in raw SQL and BI tools; reordering enums in code silently breaks data |
| `text` (stored as string) | Readable, safe against reordering | Slightly larger; typos unless CHECK |
| PostgreSQL native `ENUM` | Compact + readable | Painful to modify/remove values; migrations are awkward |
| Lookup table + FK | Admin-editable, has attributes | An extra JOIN or cache |

**[Context-dependent] recommendation:** For most services, store as `text` with a CHECK constraint, and map in EF Core with `.HasConversion<string>()`. It is readable by analysts and robust against enum reordering.

```csharp
modelBuilder.Entity<Swap>()
    .Property(s => s.Status)
    .HasConversion<string>()
    .HasMaxLength(32);
```

#### Lookup / Reference Tables

Use when values:
- have **attributes** (display name, color, sort order, `IsTerminal`, `RequiresApproval`),
- are **editable at runtime** by admins,
- are **referenced by many tables** and should be FK-enforced,
- need **localization**.

Do **not** use a lookup table for 3 fixed values like `Direction IN ('IN','OUT')`; a CHECK constraint is simpler.

#### Separate Relational Tables

Promote a column to a table when:
- it can have **multiple values** (phones, addresses, tags with attributes),
- it has its **own attributes** (the "address" has type, validity period),
- it has an **independent lifecycle** (see 1.2),
- you need to **query/join/aggregate** over it.

#### JSON / JSONB

```mermaid
flowchart LR
    A[Need flexible data] --> B{Do you filter, join, aggregate, or constrain on it?}
    B -- Often --> C[Use columns / tables]
    B -- Rarely --> D{Is the shape variable or vendor-specific?}
    D -- Yes --> E[JSONB is a good fit]
    D -- No --> C
```

**Good JSONB uses:**
- Raw third-party payloads (keep the original response for debugging).
- Per-tenant custom fields.
- Event payloads in an outbox/audit table.
- Sparse optional attributes.

**Bad JSONB uses:**
- Core business fields you filter on constantly (`payload->>'status'`).
- Relationships (`{"stationIds":[...]}`): no FKs.
- Anything needing strict types and constraints.

```sql
-- If you must query inside JSONB, index it deliberately
CREATE INDEX ix_notification_payload_gin ON notification USING gin (payload jsonb_path_ops);

-- Better: promote hot fields to real columns (generated columns)
ALTER TABLE operation_request
  ADD COLUMN station_code text GENERATED ALWAYS AS (payload->>'stationCode') STORED;
CREATE INDEX ix_op_req_station_code ON operation_request(station_code);
```

### 5. Consequences Matrix

| Choice | Future requirements | Query complexity | Indexing | Business logic | DB constraints | Reporting |
|--------|--------------------|------------------|----------|----------------|----------------|-----------|
| Boolean | Rigid; becomes multiple flags | Simple | Low selectivity (2 values); partial index helps | Easy at first, messy later | Simple | Poor: no "when/why" |
| Timestamp | Flexible: gives when | Simple (`IS NULL`) | Partial index on NULL/NOT NULL | Easy | Can CHECK against status | **Great** |
| Status (text/enum) | Add values easily | Simple (`= 'Pending'`) | Often a **partial index** per hot status | State machine in code | CHECK | Good |
| Lookup table | Admin-extensible | JOIN or cached | FK index | Data-driven rules | FK | Good, with attributes |
| Separate table | Very flexible | JOINs | Own indexes | Own rules | FKs | Great |
| JSONB | Very flexible | Harder | GIN or generated columns | Validation in app only | Weak | Weak unless promoted |

### 6. Practical Example: "Processing" Records and Indexing

You have 50M rows in `operation_request`. 99.9% are `Completed`. A worker needs only the `Pending` ones.

```sql
-- Tiny index covering only the rows the worker ever reads
CREATE INDEX ix_op_req_pending
ON operation_request (created_at)
WHERE status = 'Pending';
```

This is why **status + partial index** is powerful: the index stays small no matter how big the table gets.

### 7. Failure Scenarios

- **Impossible state combinations** (`IsActive=true AND IsDeleted=true`): use a single status or CHECK.
- **Enum value reorder** in C# silently changes meaning of stored ints.
- **Status updated without checking current status** → two workers overwrite each other. Use conditional updates:

```sql
UPDATE operation_request
SET status = 'Processing', locked_at = now()
WHERE id = @id AND status = 'Pending';   -- check rows affected = 1
```

### 8. Tricks & Tips

- Prefer **`...At` timestamps** over booleans for events: `CompletedAt`, `VerifiedAt`, `DeletedAt`.
- If you have 3+ related boolean flags, you almost certainly need one status.
- Statuses should name **business states**, not technical steps (`AwaitingPayment`, not `Step2`).
- Always define **which statuses are terminal**.
- Keep a **status history** when "when did it change and who changed it" matters.

### 9. When NOT to Use What

| Don't use | When |
|-----------|------|
| Boolean | A lifecycle or reason may ever be needed |
| Lookup table | Values are fixed and have no attributes |
| Native PG ENUM | Values change frequently |
| JSONB | You filter/join/aggregate on those fields in hot paths |
| Status | The thing is genuinely a fact that happened once (use a timestamp) |

---

## 1.4 Database Design for Future Requirements

### 1. The Problem

The system works at launch. Then the business asks:

- "What was the status of this order last Tuesday?"
- "Who changed this price, and what was it before?"
- "Delete this customer's data (GDPR) but keep the financial reports."
- "Show me all swaps for the last 2 years."
- "We need a new field on 40 million rows. No downtime."

Designs that can't answer these need painful retrofits.

### 2. The Mental Model

> **Current state tables answer "what is true now?" History tables answer "what was true then, and how did it change?"**
> Decide early which entities need history. Retrofitting history means you've **already lost** the data from before.

```mermaid
flowchart LR
    A[Business event happens] --> B[Update current state table]
    A --> C[Append to history / event table]
    B --> D[Fast queries: what is true now]
    C --> E[Audit, analytics, debugging, replay]
```

### 3. Data Ownership

**Question:** *Which module/service is allowed to write this table?*

- **One writer per table** (ideally). Others read via an API, event, or read model.
- Shared write access across services leads to hidden coupling, conflicting rules, and impossible schema changes.

```mermaid
flowchart LR
    subgraph sg2["Swap Service"]
      S[(swap DB)]
    end
    subgraph sg3["Billing Service"]
      B[(billing DB)]
    end
    subgraph sg4["Notification Service"]
      N[(notification DB)]
    end
    S -- "SwapFinished event" --> B
    S -- "SwapFinished event" --> N
```

**Practical rule:** if two modules both `UPDATE` the same table, you have no owner. Pick one, and let the other send a command/event.

Why it matters later: when you need to scale, extract a microservice, or change a schema, a single owner makes that possible.

### 4. Soft Delete vs. Hard Delete

| | Soft delete (`DeletedAt`) | Hard delete (`DELETE`) |
|-|---------------------------|------------------------|
| Recovery | Easy undo | Only from backup |
| Audit/legal | Keeps record | Gone |
| Query complexity | Every query must filter `DeletedAt IS NULL` (forget once → data leak) | Simple |
| Unique constraints | Tricky (deleted row still holds the unique value) | Simple |
| Table growth | Never shrinks | Shrinks |
| GDPR "right to erasure" | Conflicts (need anonymization) | Compatible |

**Practical guidance:**

- **Soft delete** for business entities with references and audit needs (customers, orders, stations).
- **Hard delete** for ephemeral/owned data (sessions, cart lines, temp tokens, old logs after retention).
- **Anonymize** for privacy deletion: overwrite PII, keep the row to preserve referential integrity and financial totals.

```sql
-- Unique constraint that ignores soft-deleted rows
CREATE UNIQUE INDEX ux_user_email_active
ON "user"(email) WHERE deleted_at IS NULL;
```

```csharp
// EF Core: global query filter so no one forgets
modelBuilder.Entity<Customer>().HasQueryFilter(c => c.DeletedAt == null);
// Use IgnoreQueryFilters() deliberately when you need deleted rows
```

> **[Red flag]** Soft delete on a table that is also high-volume and append-only (events, telemetry): you almost never want it. Use retention/partition drop instead.

### 5. Status History

```mermaid
erDiagram
    Swap ||--o{ SwapStatusHistory : "has"
    SwapStatusHistory {
        bigint Id PK
        uuid SwapId FK
        string FromStatus
        string ToStatus
        string Reason
        string ChangedBy
        datetime ChangedAt
    }
```

**What it helps with later:**
- "How long did swaps spend in `InProgress`?" (SLA, bottlenecks)
- "Why was this swap marked failed?" (support)
- "Did the user finish before or after the station timed out?" (disputes)
- Detecting invalid transitions or flapping states.

**How to write it safely:** in the **same transaction** as the status change.

```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);
var from = swap.Status;
swap.Status = SwapStatus.Finished;
swap.FinishedAt = clock.UtcNow;
db.SwapStatusHistory.Add(new SwapStatusHistory(swap.Id, from, swap.Status, "Station confirmed", actor));
await db.SaveChangesAsync(ct);
await tx.CommitAsync(ct);
```

### 6. Audit Tables

Audit = "who changed what, when, from what to what."

| Approach | Good for | Cost |
|----------|----------|------|
| `CreatedAt/CreatedBy/UpdatedAt/UpdatedBy` columns | Basic traceability | Almost free |
| Generic audit table (`EntityName, EntityId, OldValues jsonb, NewValues jsonb, ChangedBy, ChangedAt`) | Compliance, "who changed price?" | Write amplification |
| Temporal tables / triggers | Full row history | Storage + complexity |
| Event sourcing | Everything is derived from events | **High** complexity; rarely needed |

**Tip:** audit only entities where it matters (price lists, permissions, financial data). Don't audit everything.

### 7. Event History

Distinguish **audit** ("someone edited row") from **domain events** ("SwapFinished happened"). Domain events are business facts; they feed outbox, analytics, notifications, and integrations.

```sql
CREATE TABLE swap_event (
    id          bigserial PRIMARY KEY,
    swap_id     uuid NOT NULL,
    type        text NOT NULL,         -- 'SwapStarted', 'BatteryRemoved', 'SwapFinished'
    payload     jsonb NOT NULL,
    occurred_at timestamptz NOT NULL
);
CREATE INDEX ix_swap_event_swap_id ON swap_event (swap_id, occurred_at);
```

### 8. Versioning

Where versioning shows up:

| What | Why version it |
|------|----------------|
| Pricing rules / tariffs | Old swaps must be priced by the rule valid **at that time** |
| Notification templates | Re-render historical notifications accurately |
| API contracts | Don't break existing clients (`/v1`, `/v2`) |
| Message schemas | Consumers on old versions must keep working during rollouts |
| Rows (optimistic concurrency) | Prevent lost updates |

```csharp
// Optimistic concurrency with PostgreSQL xmin in EF Core (Npgsql)
modelBuilder.Entity<Swap>().UseXminAsConcurrencyToken();
// If two users update the same row, the second SaveChanges throws DbUpdateConcurrencyException
```

**Tariff example:** instead of a single `price` column, use validity ranges:

```sql
CREATE TABLE tariff (
    id          uuid PRIMARY KEY,
    station_id  uuid NOT NULL,
    price_per_swap numeric(10,2) NOT NULL,
    valid_from  timestamptz NOT NULL,
    valid_to    timestamptz NULL,
    EXCLUDE USING gist (station_id WITH =, tstzrange(valid_from, valid_to) WITH &&)  -- no overlapping ranges
);
```

### 9. Data Retention

Decide **at design time**:

| Data | Typical retention | Mechanism |
|------|-------------------|-----------|
| Raw telemetry | Days–weeks | Partition drop |
| Notifications delivered | 30–90 days hot, then archive | Partition + archive to cold storage |
| Financial transactions | Years (legal) | Archive, never delete casually |
| Outbox/Inbox | Days after processed | Scheduled cleanup |
| Logs | Per policy | Log platform |

Why this matters: retention drives partitioning choices (Part 4) and keeps tables from growing without bound.

### 10. Schema Evolution (Changing Tables Without Downtime)

**The expand → migrate → contract pattern:**

```mermaid
flowchart LR
    A["1. Expand:
    add new nullable column"] --> B["2. Dual write:
    app writes old + new"]
    B --> C["3. Backfill:
    batch update old rows"]
    C --> D["4. Switch reads
    to new column"]
    D --> E["5. Contract:
    drop old column"]
```

**Dangerous operations on big tables (PostgreSQL):**

| Operation | Risk | Safer approach |
|-----------|------|----------------|
| `ADD COLUMN ... DEFAULT <volatile>` | Table rewrite (older versions) | Add nullable, backfill in batches, then set default |
| `ALTER COLUMN TYPE` | Full rewrite + lock | New column + backfill + swap |
| `CREATE INDEX` | Blocks writes | `CREATE INDEX CONCURRENTLY` |
| `ADD FOREIGN KEY` | Validates all rows under lock | `ADD CONSTRAINT ... NOT VALID` then `VALIDATE CONSTRAINT` |
| `ADD NOT NULL` | Full scan | Add `CHECK ... NOT VALID`, validate, then set NOT NULL |

```sql
CREATE INDEX CONCURRENTLY ix_swap_station_id_started_at ON swap (station_id, started_at);
```

### 11. How to Spot a Design That Will Hurt Later

Ask these questions in design reviews:

1. "Will this table have **more than 10 million rows**?" → Think indexing, partitioning, retention now.
2. "Does anyone need to know **what it looked like before**?" → History.
3. "Is there a column called `Status`, `Type`, or `Data` that is **free text or JSON**?" → Constraints.
4. "Are there **two writers**?" → Ownership.
5. "Is there a **list stored in a column**?" → Junction table.
6. "Can we **delete** this? Legally? Practically?" → Soft delete/anonymization.
7. "How would I add a field to this table **with 100M rows**?" → Schema evolution plan.

### 12. When NOT to Over-Engineer

- History tables on tiny reference data.
- Event sourcing when CRUD plus an audit table is enough.
- Full temporal tables for entities nobody ever asks about historically.
- Designing for billions of rows when you will have thousands. **Design for 10×, not 10,000×.**

---

