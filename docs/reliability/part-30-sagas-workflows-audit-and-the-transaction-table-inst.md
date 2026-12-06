# Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)

> **Related deep dives:** [Part 37 – Saga Deep Dive: Implementation, Isolation, Compensation and Testing](part-37-saga-deep-dive-implementation-isolation-compensation.md#part-37--saga-deep-dive-implementation-isolation-compensation-and-testing), [Part 35 – Data Modeling in Depth: From Business Rules to Bytes](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md#part-35--data-modeling-in-depth-from-business-rules-to-bytes), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability)

## Architecture sketch

```arch
{
 "title": "Payment saga with an append-only ledger",
 "nodes": [
  {
   "id": "c",
   "label": "Mobile app",
   "type": "client",
   "col": 0,
   "row": 1
  },
  {
   "id": "api",
   "label": "Payments API\n(idempotency key)",
   "type": "gateway",
   "col": 1,
   "row": 1
  },
  {
   "id": "o",
   "label": "Saga orchestrator",
   "type": "service",
   "col": 2,
   "row": 1
  },
  {
   "id": "l",
   "label": "Ledger DB\n(append-only)",
   "type": "db",
   "col": 2,
   "row": 0
  },
  {
   "id": "k",
   "label": "Kafka\npayment.events",
   "type": "kafka",
   "col": 3,
   "row": 1
  },
  {
   "id": "b",
   "label": "Bank / PSP",
   "type": "external",
   "col": 4,
   "row": 0
  },
  {
   "id": "n",
   "label": "Notifier",
   "type": "worker",
   "col": 4,
   "row": 2
  },
  {
   "id": "au",
   "label": "Audit archive\n(S3)",
   "type": "s3",
   "col": 3,
   "row": 2.3
  }
 ],
 "edges": [
  [
   "c",
   "api",
   "pay 100"
  ],
  [
   "api",
   "o",
   "start saga"
  ],
  [
   "o",
   "l",
   "debit / compensate"
  ],
  [
   "o",
   "k",
   "step events"
  ],
  [
   "k",
   "b",
   "transfer"
  ],
  [
   "k",
   "n",
   "SMS / push"
  ],
  [
   "k",
   "au",
   "immutable log",
   {
    "dashed": true
   }
  ]
 ]
}
```




> **The mindset:** in any system that moves value or state across steps, there is a **main transaction table** that is the source of truth, a **state machine** that governs it, an **audit trail** that proves what happened, and **sagas/workflows** that coordinate steps across services when one database transaction can't. Getting these four right is what separates a toy payment flow from a system you can defend to a regulator.

> **Disclaimer:** "InstaPay-style" here is a **design exercise** based on how instant-payment systems generally work. It does not describe the internals of any real network. Numbers are illustrative arithmetic.

**Terms you must own:** saga, orchestration vs. choreography, compensating transaction, workflow engine, durable execution, state machine, idempotency key, ledger, double-entry bookkeeping, journal entry, balance vs. available balance, hold/reservation, reconciliation, settlement, clearing, audit log, immutability, event sourcing, hot account, exactly-once effect.

---

## 30.1 Why Sagas? The Problem of Multi-Step Operations

A transfer touches several systems: debit sender account → call the interbank switch → credit receiver (other bank) → notify. **No single database transaction spans them.** Two-phase commit across organizations is impractical (blocking, availability, ownership).

```mermaid
flowchart LR
    S1[1 Debit sender<br/>local DB tx] --> S2[2 Send to switch/bank] --> S3[3 Receiver bank credits] --> S4[4 Confirm + notify]
    S2 -- fails or unknown --> C1[Compensate: reverse the debit<br/>or query status first]
```
**Saga** = a sequence of **local transactions**, each with a **compensating action** (undo), coordinated so that the overall operation either completes or is compensated. It gives **eventual consistency** with defined intermediate states.

### Orchestration vs. Choreography

| | **Orchestration** | **Choreography** |
|---|-------------------|------------------|
| Control | A central **orchestrator** tells each participant what to do next | Participants react to **events** from each other |
| Visibility | Flow is explicit in one place; easy to audit | Flow is implicit across services; harder to trace |
| Coupling | Participants depend on orchestrator API | Participants depend on event contracts |
| Best for | Complex, long, regulated flows (payments) | Simple, short flows; highly decoupled domains |
| Risk | Orchestrator complexity/bottleneck | "Event spaghetti", cyclic dependencies |

```mermaid
sequenceDiagram
    participant C as Client
    participant O as Transfer orchestrator
    participant L as Ledger service
    participant SW as Interbank switch
    participant N as Notification
    C->>O: POST /transfers (Idempotency-Key)
    O->>L: Reserve funds (debit pending)
    L-->>O: reserved
    O->>SW: Send credit instruction (reference = transferId)
    alt switch confirms
        SW-->>O: accepted
        O->>L: Post (finalize debit)
        O->>N: Notify success
    else switch rejects
        SW-->>O: rejected
        O->>L: Release reservation (compensation)
        O->>N: Notify failure
    else timeout: outcome unknown
        O->>SW: Query status by reference (never blindly retry)
        Note over O,SW: decision depends on status,<br/>if still unknown → mark PENDING_INVESTIGATION + reconciliation
    end
```

### The Hard Case: Unknown Outcome
A timeout calling the switch does **not** mean failure. The correct design: **persist state before calling**, use the **same reference/idempotency key** on any retry, **query status** before deciding, and rely on **reconciliation** with the counterparty's records as the final arbiter.

---

## 30.2 State Machines: The Backbone of Every Transaction

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> RESERVED: funds held
    CREATED --> REJECTED: validation or limits failed
    RESERVED --> SENT: instruction sent to switch
    SENT --> COMPLETED: switch confirmed
    SENT --> FAILED: switch rejected
    SENT --> UNKNOWN: timeout
    UNKNOWN --> COMPLETED: status query / reconciliation says success
    UNKNOWN --> FAILED: status query / reconciliation says failure
    FAILED --> REVERSED: reservation released or debit reversed
    COMPLETED --> [*]
    REVERSED --> [*]
    REJECTED --> [*]
```
**Rules**
- **Only allowed transitions** are executed (enforced in the domain entity **and** protected by `WHERE status = @expected` updates).
- Every transition is **recorded** (status history/audit), has a **reason**, a **timestamp**, and an **actor** (user, system, operator).
- Transitions are **idempotent**: re-applying "COMPLETED" to a COMPLETED transfer is a no-op.
- **Terminal states** are final; corrections happen via **new compensating records**, never by editing history.

```sql
-- Guarded transition (race-safe, idempotent)
UPDATE transfers
SET status = 'COMPLETED', completed_at = now(), version = version + 1
WHERE id = @id AND status IN ('SENT','UNKNOWN');          -- 0 rows → already final or wrong state: read and decide
```

---

## 30.3 Workflow Engines and Durable Execution

| Approach | What it is | Use when | Watch out |
|----------|-----------|----------|-----------|
| **Hand-rolled saga (state table + events)** | Saga state in your DB, handlers advance it | Few steps, team wants control | You must build timeouts, retries, recovery, visibility |
| **MassTransit state machines / sagas** | .NET library: persisted state machine driven by messages | .NET + broker, moderate workflows | Requires understanding correlation, concurrency |
| **Temporal / Cadence (durable execution)** | Workflow code runs durably; engine persists history, retries, timers | Long-running, complex flows with many timeouts | New platform to operate; determinism rules |
| **Azure Durable Functions / AWS Step Functions** | Managed orchestration | Cloud-native teams | Vendor lock-in; cost model |
| **BPMN engines (Camunda)** | Visual process models with human tasks | Business-process heavy, human approvals | Heavier tooling |

**What a workflow engine gives you:** persisted state, **timers** ("if no confirmation in 30 s, query status"), **retries with backoff**, **compensation** hooks, visibility/audit of every step, and recovery after crashes.

```csharp
// Sketch: hand-rolled saga step with persistence, idempotency, and timeout handling
public async Task AdvanceAsync(Guid transferId, CancellationToken ct)
{
    var t = await _repo.GetAsync(transferId, ct);
    switch (t.Status)
    {
        case TransferStatus.Created:   await ReserveAsync(t, ct);  break;      // local tx + outbox(SendInstruction)
        case TransferStatus.Reserved:  await SendAsync(t, ct);     break;      // idempotent send with t.Reference
        case TransferStatus.Sent when t.SentAt < _clock.UtcNow - _opt.SwitchTimeout:
                                       await QueryStatusAsync(t, ct); break;   // timer-driven, no blind retry
        case TransferStatus.Failed:    await CompensateAsync(t, ct); break;    // release/reverse, idempotent
    }
}
// A "stuck saga reaper" job re-drives transfers whose state hasn't changed within SLA (Part 21.11).
```

---

## 30.4 Audit: Proving What Happened

### Requirements Auditors and Disputes Create
| Question | Requires |
|----------|----------|
| **Who** did it? | Actor identity (user, service, operator), authentication context |
| **What** changed? | Before/after values or the event itself |
| **When** exactly? | Trusted timestamps (UTC, monotonic ordering) |
| **Why**? | Reason code, correlation to request/ticket |
| **From where**? | IP/device/session/trace ID |
| **Can we trust the record**? | Immutability, tamper evidence, access controls |
| **Can we reconstruct state at time T**? | Append-only history or event log |

### Audit Design Options

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| **Status history table** | `transfer_status_history` rows per transition | Simple, queryable | Only covers status |
| **Generic audit log** | `(entity, id, field, old, new, actor, at)` | Broad coverage | Verbose; reconstructing state is awkward |
| **Append-only ledger/journal** | Immutable entries are the truth | Natural for money; reconstructable | Requires discipline |
| **Event sourcing** | State = fold of events; events are the source of truth | Perfect history, replay | Complexity, schema evolution, query models needed |
| **DB triggers / CDC** | Capture all changes at DB level | Can't bypass from app | Less business context (add reason/actor) |
| **Tamper evidence** | Hash chain (each record includes hash of previous) or periodic anchoring/WORM storage | Detects alteration | Operational complexity |

**Principles:** audit data is **append-only**, written **in the same transaction** as the change (or via outbox), **never updated or deleted** (except legal retention expiry), **access-controlled**, and **retained** per regulation. Keep it **separate** from operational tables (different retention, partitioning, access).

```sql
CREATE TABLE transfer_audit (
    id           bigint GENERATED ALWAYS AS IDENTITY,
    transfer_id  uuid        NOT NULL,
    event_type   text        NOT NULL,          -- 'STATUS_CHANGED','LIMIT_CHECK_FAILED','RECONCILED'
    from_status  text        NULL,
    to_status    text        NULL,
    reason       text        NULL,
    actor_type   text        NOT NULL,          -- 'USER','SYSTEM','OPERATOR'
    actor_id     text        NULL,
    trace_id     text        NULL,
    payload      jsonb       NULL,              -- sanitized snapshot (no secrets)
    occurred_at  timestamptz NOT NULL DEFAULT now(),
    prev_hash    bytea       NULL,              -- optional tamper-evidence chain
    row_hash     bytea       NULL,
    PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (occurred_at);
REVOKE UPDATE, DELETE ON transfer_audit FROM app_role;   -- append-only enforced at privilege level
```

---

## 30.5 Designing the Transaction Table (The Main Table)

> **Question to ask first:** what is the **unit of business truth**? In payments it is the **transfer (transaction)** plus the **ledger entries** that move money. Design these deliberately.

### Two Layers: Business Transaction vs. Ledger

```mermaid
erDiagram
    ACCOUNTS ||--o{ LEDGER_ENTRIES : "has entries"
    TRANSFERS ||--|{ LEDGER_ENTRIES : "produces"
    TRANSFERS ||--o{ TRANSFER_AUDIT : "audited by"
    TRANSFERS ||--o{ OUTBOX_MESSAGES : "emits"
    TRANSFERS {
        uuid id PK
        text idempotency_key UK
        text reference UK
        uuid from_account FK
        uuid to_account_or_external
        bigint amount_minor
        char3 currency
        text status
        int version
        timestamptz created_at
        timestamptz updated_at
    }
    LEDGER_ENTRIES {
        bigint id PK
        uuid transfer_id FK
        uuid account_id FK
        text direction
        bigint amount_minor
        char3 currency
        timestamptz posted_at
    }
    ACCOUNTS {
        uuid id PK
        text status
        bigint balance_minor
        bigint held_minor
        int version
    }
```

| Table | Role | Mutability |
|-------|------|-----------|
| **`transfers`** | The business transaction + its state machine, idempotency, external references | Status updates (guarded) |
| **`ledger_entries`** | **Immutable** debit/credit lines (double-entry: every transfer's entries sum to zero) | **Append-only** |
| **`accounts`** | Current balance snapshot (derived) + holds + version | Updated atomically with entries |
| **`transfer_audit`** | History of transitions/events | Append-only |
| **`outbox_messages`** | Events to publish (notifications, switch instructions, analytics) | Written in the same tx |

### Design Rules and the Reasons Behind Them

| Rule | Why |
|------|-----|
| **Amounts as integers in minor units** (`bigint` cents/piasters), plus **currency** | Floating point corrupts money; avoids rounding drift |
| **`idempotency_key` unique** (scoped per client/merchant) | Safe client retries; one effect per intent |
| **`reference` unique for external correlation** (sent to the switch/bank) | Retries and reconciliation refer to the same transaction |
| **`status` as text/enum + CHECK constraint** and **version/rowversion** | Valid states only; optimistic concurrency |
| **Double-entry ledger** (`debit` and `credit` lines summing to 0) | Integrity check: money isn't created or destroyed; provable audit |
| **Ledger entries immutable; corrections via reversing entries** | Auditability and reconstructable history |
| **Balance update + ledger insert in ONE local transaction** | Atomic correctness |
| **Guarded balance update**: `UPDATE accounts SET balance = balance - @a WHERE id=@id AND balance - held >= @a` | Prevents overdraft under concurrency without read-then-write races |
| **Holds/reservations** (`held_minor`) for pending debits | Two-phase flow without long locks |
| **Timestamps in UTC `timestamptz`**, created/updated/completed | Ordering and SLA tracking |
| **Narrow rows, few indexes on the hot table** | Write amplification control at high volume |
| **Partition by time** (and archive) | Index size, retention, maintenance (Part 4.2) |
| **Separate hot (recent) from cold (history)** | Fast OLTP; cheap history |

```sql
CREATE TABLE accounts (
    id          uuid PRIMARY KEY,
    status      text   NOT NULL CHECK (status IN ('ACTIVE','FROZEN','CLOSED')),
    balance_minor bigint NOT NULL DEFAULT 0,
    held_minor    bigint NOT NULL DEFAULT 0,
    version     int    NOT NULL DEFAULT 0,
    CONSTRAINT ck_nonneg CHECK (balance_minor >= 0 AND held_minor >= 0 AND held_minor <= balance_minor)
);

CREATE TABLE transfers (
    id               uuid        NOT NULL,
    idempotency_key  text        NOT NULL,
    reference        text        NOT NULL,                -- sent to switch; unique across time
    from_account     uuid        NOT NULL,
    to_account       uuid        NULL,
    to_external      text        NULL,                    -- external participant + account token
    amount_minor     bigint      NOT NULL CHECK (amount_minor > 0),
    currency         char(3)     NOT NULL,
    status           text        NOT NULL CHECK (status IN
        ('CREATED','RESERVED','SENT','UNKNOWN','COMPLETED','FAILED','REVERSED','REJECTED')),
    failure_code     text        NULL,
    version          int         NOT NULL DEFAULT 0,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (id, created_at),
    CONSTRAINT ck_dest CHECK (num_nonnulls(to_account, to_external) = 1)
) PARTITION BY RANGE (created_at);

-- uniqueness on partitioned tables must include the partition key, so enforce global uniqueness via a small side table:
CREATE TABLE transfer_keys (
    idempotency_key text PRIMARY KEY,
    transfer_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE transfer_references (reference text PRIMARY KEY, transfer_id uuid NOT NULL);

CREATE TABLE ledger_entries (
    id           bigint GENERATED ALWAYS AS IDENTITY,
    transfer_id  uuid        NOT NULL,
    account_id   uuid        NOT NULL,
    direction    char(1)     NOT NULL CHECK (direction IN ('D','C')),
    amount_minor bigint      NOT NULL CHECK (amount_minor > 0),
    currency     char(3)     NOT NULL,
    posted_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (id, posted_at)
) PARTITION BY RANGE (posted_at);
CREATE INDEX ix_ledger_account_time ON ledger_entries (account_id, posted_at DESC);   -- statement history by account
CREATE INDEX ix_ledger_transfer ON ledger_entries (transfer_id);
```

```csharp
// One local transaction: idempotent create + reserve + audit + outbox
await using var tx = await db.Database.BeginTransactionAsync(ct);

if (!await TryClaimKeyAsync(cmd.IdempotencyKey, transferId, ct))           // INSERT ... ON CONFLICT DO NOTHING
    return await LoadExistingResultAsync(cmd.IdempotencyKey, ct);          // replay same response

var reserved = await db.Database.ExecuteSqlInterpolatedAsync($@"
    UPDATE accounts SET held_minor = held_minor + {cmd.Amount}, version = version + 1
    WHERE id = {cmd.FromAccount} AND status = 'ACTIVE' AND balance_minor - held_minor >= {cmd.Amount}", ct);
if (reserved == 0) { /* insufficient funds or frozen → record REJECTED + audit, commit, return */ }

db.Transfers.Add(Transfer.Create(transferId, cmd, TransferStatus.Reserved));
db.Audit.Add(AuditRow.StatusChanged(transferId, null, "RESERVED", actor: cmd.Actor, traceId: Activity.Current?.TraceId.ToString()));
db.Outbox.Add(OutboxMessage.From(new SendToSwitch(transferId, cmd.Reference)));
await db.SaveChangesAsync(ct);
await tx.CommitAsync(ct);
```

### Hot Accounts (The Classic Scaling Trap)
A merchant/bank-settlement account receiving thousands of credits per second becomes a **hot row**: every credit updates the same `accounts` row → lock serialization.
Solutions:
1. **Do not update the balance row per transaction**; compute balance from **ledger entries** (sum) plus periodic **snapshots/rollups**.
2. **Sub-accounts / sharded balances** (N slots; sum for reading) for high-credit accounts (Part 19.4).
3. **Batch posting** (aggregate credits per second into one posting, with individual entries retained).
4. **Separate "available for debit" check** (needed for senders) from **credit-only receiving** accounts (credits can't overdraw, so they can be appended without a guarded check).

---

## 30.6 Design Exercise: An InstaPay-Style System with Billions of Transactions per Day

### 1. Clarify (Product Mindset)
- Actors: customers (mobile apps), banks/PSPs (participants), a central switch/clearing, regulators.
- Core promise: **money moves in seconds; never lost, never duplicated; every movement explainable.**
- Constraints: strict audit, limits/fraud checks, 24/7 availability, reconciliation with participants, data residency.

### 2. Estimate (Illustrative Arithmetic)
Suppose a hypothetical network handles **1 billion transactions per day**:
- Average = 1,000,000,000 ÷ 86,400 ≈ **11,574 TPS**.
- With a peak factor of 5× → ≈ **58,000 TPS** at peak (peak factor is an assumption; measure).
- Each transaction writes: 1 transfer row + ~2 ledger entries + audit rows + outbox rows ≈ **5+ row writes** → ≈ **290,000 row writes/s at peak**, before index and WAL amplification.
- Storage: 1B transfers/day × (say) 1 KB total across tables ≈ **1 TB/day** raw; with indexes/replication ×3 to ×4 → a few TB/day → **partitioning, tiering, and archiving are mandatory**, not optional.

> **Insight from the numbers:** one PostgreSQL primary will not take this. The design must **split ownership** (shard) and **keep the hot path minimal**.

### 3. Architecture

```mermaid
flowchart TD
    APP[Mobile apps] --> GW[API gateway<br/>auth, rate limit, idempotency pre-check]
    GW --> ROUTE[Shard router<br/>by account / customer id]
    subgraph sg1["Shard 1..N (each = primary + sync standby + replicas)"]
        TS[Transfer service]
        DB1[(Shard DB:<br/>accounts, transfers, ledger, audit, outbox)]
        TS --> DB1
    end
    ROUTE --> TS
    DB1 --> OB[Outbox publishers]
    OB --> K[[Kafka / durable broker<br/>keyed by transferId or account]]
    K --> SWC[Switch connector workers<br/>rate-limited, circuit-broken per participant]
    SWC <--> SW[Interbank switch / participant banks]
    SW -- callbacks/webhooks --> WH[Callback ingress<br/>verify, inbox, ack, enqueue]
    WH --> K
    K --> NOTI[Notification service]
    K --> FRAUD[Fraud / limits stream processing]
    K --> ANA[(Analytics store ClickHouse)]
    K --> REC[Reconciliation service]
    REC --> BANKFILES[(Participant statements / settlement files)]
    DB1 --> REP[(Read replicas / read models<br/>statements, history)]
```

### 4. Key Design Decisions and Their Reasons

| Decision | Reason |
|----------|--------|
| **Shard by sender account (or customer) id** with many logical shards | The debit/reservation (the invariant-critical step) is a **single-shard local transaction**; no distributed transaction for the sender side |
| **Receiver credit handled as a separate local transaction** on the receiver's shard (saga step) via events | Cross-shard atomicity avoided; idempotent credit by transfer reference |
| **Transfer + ledger + audit + outbox in one local transaction** | Atomic state and event emission; no dual-write problem |
| **Idempotency key + reference** unique, checked first | Client retries and network duplicates are free |
| **State machine with UNKNOWN state and status-query path** | Switch timeouts are normal at this scale |
| **Switch connector isolated (bulkhead + per-participant circuit breakers + rate limits)** | One slow bank must not stall everyone |
| **Kafka keyed by transfer/account** | Per-entity ordering; replay for recovery; many consumers (fraud, analytics, reconciliation) |
| **Balances read from `accounts` snapshot; history from read replicas/read model** | Keep primaries for writes |
| **Hot merchant accounts use ledger-sum + rollups/sub-accounts** | Avoid hot-row lock serialization |
| **Time-partitioned ledger/transfers/audit with tiered archiving** | Index size and retention at this volume |
| **Reconciliation as a first-class pipeline** (internal ledger vs. participant files, daily and intraday) | The ultimate safety net for lost/duplicate/mismatched events |
| **Synchronous replication (or quorum) for the money path; async for read replicas/analytics** | RPO≈0 where it matters, cheaper elsewhere |
| **Idempotent consumers (inbox) everywhere** | Duplicates are guaranteed over time |
| **Admission control / load shedding by priority** | Protect core transfers during spikes |

### 5. Optimizing Reads and Writes (Concrete Moves)

**Writes**
- Minimal indexes on hot tables (PK + the few lookups you truly need); **time-ordered IDs**.
- **Batch** non-critical writes (audit enrichment, analytics) asynchronously; keep the **critical path** to one short local transaction.
- **Group commit** and fast WAL storage; separate WAL volume.
- **Avoid hot rows** (33.5); **no cross-shard synchronous writes**.
- Partitioned tables with **pre-created partitions** and automated retention.

**Reads**
- **Balance check:** single-row primary-key lookup on the shard (fast).
- **Statements/history:** read model or replicas with **keyset pagination** by `(account_id, posted_at, id)`; cache recent statement pages briefly.
- **Status polling:** indexed by `id`/`reference`; push updates via SSE/WebSocket/push notification; cache terminal states.
- **Dashboards/analytics:** never on OLTP shards: event stream → columnar store.

### 6. Failure Scenarios (Walk Them)

| Failure | Handling |
|---------|----------|
| **Client retries the same request** | Idempotency key returns the original result |
| **Shard primary fails mid-transaction** | Local tx atomic: either all (transfer+ledger+outbox) or none; failover to sync standby |
| **Outbox publisher crashes** | Pending rows remain; republish (duplicates deduped downstream) |
| **Switch times out** | State `UNKNOWN`; status query with same reference; escalation to reconciliation |
| **Duplicate/out-of-order callback** | Inbox dedupe; state machine ignores stale transitions |
| **Credit leg fails on receiver shard** | Retry idempotently; if permanently failed → compensate (reverse debit) with new ledger entries |
| **Hot merchant spike** | Sub-account/rollup design; rate limits; queue smoothing |
| **Broker outage** | Outbox buffers; transfers continue to be accepted until outbox backlog limits; alert on age |
| **Reconciliation mismatch** | Exceptions workflow: investigate with audit trail; adjusting entries only via new, audited ledger entries |

### 7. Observability for This System
SLIs: transfer success rate, **end-to-end completion time** (p95/p99), `UNKNOWN` count and age, outbox oldest pending age, per-participant error/latency, reconciliation mismatches, shard saturation (CPU, WAL, lag), hot-account indicators. Business dashboards by participant and by reason code; traces keyed by `transferId`.

---

## 30.7 More Use Cases for Saga + Workflow + Audit

| Domain | Saga steps (with compensation) | Audit emphasis |
|--------|-------------------------------|----------------|
| **EV battery swap (familiar)** | Reserve battery → unlock → confirm swap → bill → notify. Compensation: release battery, void billing | Who unlocked what, when; physical action traceability |
| **E-commerce order** | Reserve stock → authorize payment → create shipment → capture payment. Compensation: release stock, void authorization | Price/promo applied at the time; refund trail |
| **Ride-sharing trip payment** | Hold fare → complete trip → capture → driver payout (batch). Compensation: release hold | Disputes: route, fare calculation inputs |
| **Bank loan disbursement** | Validate → create loan → disburse → schedule repayments. Compensation: cancel loan, reverse disbursement | Regulatory: approvals, who changed terms |
| **Travel booking** | Reserve flight → reserve hotel → charge. Compensation: cancel reservations (some non-refundable → business rule) | Cancellation fees, partial refunds |
| **Subscription billing** | Invoice → charge → provision/deprovision. Compensation: refund, revert entitlement | Proration calculations |

## 30.8 Checklist
- What is the **main transaction table**, its **state machine**, and its **unique keys** (idempotency, reference)?
- Are **amounts integers**, and is money moved only through **append-only, balanced ledger entries**?
- Is each step either a **local transaction** or a **saga step with a compensation**?
- How is **unknown outcome** handled (persist before call, same reference, status query, reconciliation)?
- Is **audit** append-only, in the same transaction (or outbox), with actor/reason/trace?
- Are **hot accounts/rows** handled? Are tables **partitioned and archived**?
- Do **stuck sagas** get detected and re-driven? Is **reconciliation** automated?

---

