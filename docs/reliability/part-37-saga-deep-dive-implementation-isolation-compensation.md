# Part 37 – Saga Deep Dive: Implementation, Isolation, Compensation and Testing

> **Related deep dives:** [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability)



> **The mindset:** a saga is a **business process implemented as local transactions plus undo actions**. You give up database *isolation* across steps, so you must design for the **intermediate states other users can see**. This part adds the details Part 30 only introduced: step types, isolation countermeasures, persistence, timeouts, compensation rules, and how to test them.

**Terms you must own:** compensable step, pivot step, retryable step, semantic lock, commutative update, saga log, correlation id, orchestrator, timeout/deadline, tombstone, human task, ACD (atomic, consistent, durable, no isolation).

---

## 37.1 What a Saga Gives Up

Single-DB transactions are **ACID**. Sagas are **ACD**: *atomic* (all or compensated), *consistent* (eventually), *durable*, but **not isolated**: other transactions can see and act on half-finished work.

| Isolation anomaly | Example | Countermeasure |
|-------------------|---------|----------------|
| **Lost update** | Another transaction overwrites a value before a compensation reverts it | Version checks, commutative operations |
| **Dirty read** | Someone reads a reservation that is later compensated | Mark state as **PENDING** so readers know it's tentative |
| **Fuzzy read** | Value changes between two reads in the saga | Re-read and verify before acting ("reread value") |

| Countermeasure | How |
|----------------|-----|
| **Semantic lock** | Set an application-level flag/state (`RESERVED`, `PENDING`) that blocks conflicting actions until the saga finishes |
| **Commutative updates** | Design operations whose order doesn't matter (increment/decrement, add/remove) |
| **Pessimistic view** | Reorder steps so risky steps come late, shrinking the exposure window |
| **Reread value** | Verify the earlier read is still valid before overwriting |
| **Version file** | Record operations and apply in correct order if they arrive out of order |
| **By value** | Choose the mechanism by business risk: low-value → optimistic; high-value → semantic lock/transactions |

---

## 37.2 Step Types and the Ordering Rule

```mermaid
flowchart LR
    subgraph sg1["Compensable steps: can be undone"]
        S1[1 Reserve funds] --> S2[2 Reserve battery]
    end
    S2 --> PV[3 PIVOT: point of no return<br/>send to switch / unlock battery]
    subgraph sg2["Retryable steps: must eventually succeed"]
        R1[4 Post ledger] --> R2[5 Notify] --> R3[6 Update analytics]
    end
    PV --> R1
    S1 -. fails .-> C1[compensate previous steps]
    S2 -. fails .-> C1
```
| Step type | Property | Rule |
|-----------|----------|------|
| **Compensable** | Has a defined undo | Put **before** the pivot |
| **Pivot** | The go/no-go step; after success the saga **must** complete; before it, it can abort | Exactly one; choose the least reversible action |
| **Retryable** | Idempotent, guaranteed to succeed eventually (retry forever) | Put **after** the pivot; never compensate; alert if stuck |
**Ordering rule:** *compensable first, then the pivot, then retryable.* This guarantees that once the irreversible thing happened, the rest of the saga only moves forward.

---

## 37.3 Orchestrator Design

### Persisted Saga State
```sql
CREATE TABLE saga_instances (
    saga_id        uuid PRIMARY KEY,
    saga_type      text        NOT NULL,                   -- 'TransferSaga', 'SwapSaga'
    correlation_id text        NOT NULL UNIQUE,            -- business key (transferId / swapId)
    state          text        NOT NULL,                   -- current step/state
    data           jsonb       NOT NULL,                   -- inputs and step results
    version        int         NOT NULL DEFAULT 0,         -- optimistic concurrency
    deadline_at    timestamptz NULL,                       -- when to act if no progress
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE saga_steps (
    saga_id uuid NOT NULL, seq int NOT NULL, step text NOT NULL, status text NOT NULL,   -- STARTED/DONE/FAILED/COMPENSATED
    request jsonb, response jsonb, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (saga_id, seq)
);
CREATE INDEX ix_saga_deadline ON saga_instances (deadline_at) WHERE state NOT IN ('COMPLETED','COMPENSATED');
```

### Orchestrator Rules
1. **Persist before acting:** record the intent/state, then send the command (via outbox) so a crash can resume.
2. **One writer per saga instance** (optimistic `version` or per-key serialization) so two replies don't corrupt state.
3. **Every command carries an idempotency key** (`sagaId + step`); every handler is idempotent.
4. **Replies are events**, correlated by `correlation_id`; the orchestrator moves the state machine.
5. **A reaper/timer** re-drives or times out stuck instances using `deadline_at`.
6. **Every transition is audited** (Part 30.4).

```csharp
public async Task OnReply(StepReply reply, CancellationToken ct)
{
    var saga = await _repo.GetByCorrelationAsync(reply.CorrelationId, ct);
    if (saga.AlreadyHandled(reply.MessageId)) return;                       // idempotent reply handling

    switch (saga.State, reply)
    {
        case (SagaState.FundsReserving, FundsReserved):
            saga.Transition(SagaState.BatteryReserving);
            _outbox.Add(new ReserveBattery(saga.Id, saga.Data.StationId)); break;
        case (SagaState.BatteryReserving, BatteryReserveFailed):
            saga.Transition(SagaState.Compensating);
            _outbox.Add(new ReleaseFunds(saga.Id)); break;                  // compensate earlier step
        case (SagaState.Compensating, FundsReleased):
            saga.Transition(SagaState.Compensated); break;
        // ... pivot, retryable steps ...
    }
    saga.Deadline = _clock.UtcNow + _opt.StepTimeout;
    await _repo.SaveAsync(saga, ct);                                         // state + outbox in one transaction
}
```
**MassTransit** offers persisted state machines (`Initially`, `During`, `When(Event).Then(...).TransitionTo(State).Publish(...)`) with correlation and optimistic concurrency, so you don't hand-roll this; verify the persistence/outbox configuration for your version.

### Choreography Instead
Each service reacts to events and publishes the next one; compensation is an event too (`PaymentFailed` → inventory releases). Simple for 2 to 3 steps; for longer flows, **no one place shows the process state**, so add a **process-tracking view** (a projection of events by correlation id) and clear event ownership.

---

## 37.4 Timeouts, Unknown Outcomes and Human Tasks

```mermaid
stateDiagram-v2
    [*] --> STEP_SENT
    STEP_SENT --> STEP_DONE: reply success
    STEP_SENT --> STEP_FAILED: reply failure
    STEP_SENT --> UNKNOWN: deadline passed, no reply
    UNKNOWN --> STEP_DONE: status query says success
    UNKNOWN --> STEP_FAILED: status query says failure
    UNKNOWN --> MANUAL_REVIEW: still unknown after N queries
    MANUAL_REVIEW --> STEP_DONE: operator confirms
    MANUAL_REVIEW --> STEP_FAILED: operator rejects
```
- **Deadlines per step** (SLA-based); on expiry: **query status** (never blind retry), then retry idempotently, then escalate.
- **Human task / manual review queue** for sagas that automation can't resolve: with context, audit and a safe action menu.
- **Metrics:** instances by state, **oldest age per state**, `UNKNOWN` count, manual-review backlog.

---

## 37.5 Compensation Design Rules

| Rule | Why |
|------|-----|
| **Compensation is a new business action, not a rollback** | Money was really debited; you *credit it back* with a ledger entry |
| **Idempotent and retryable forever** | A compensation must eventually succeed; duplicates must be harmless |
| **Not always exact** | Emails can't be unsent, a physical unlock can't be unrolled → define a **countermeasure** (send a correction, re-lock, charge-back, operator task) |
| **Tolerate late arrival of the original** | The "do" message may arrive *after* the compensation → write a **tombstone** (`CANCELLED`) so a late original is ignored |
| **Compensate in reverse order** | Undo the most recent first |
| **Record everything** | Audit trail of do/undo with reasons |
| **Compensation failure** | Retry with backoff; escalate to humans; never silently drop |

| Action | Compensation | Caveat |
|--------|--------------|--------|
| Reserve funds | Release hold | Idempotent by reservation id |
| Debit account | Credit back (reversing ledger entries) | Fees/timing; audit |
| Reserve stock | Release reservation | Reservation expiry as safety net |
| Unlock battery bay | Re-lock + operator alert | Physical state may differ → reconcile |
| Send notification | Send correction/cancel notice | Can't unsend |
| Create shipment | Cancel shipment (if not dispatched) | Time-window dependent |

---

## 37.6 Testing Sagas

| Test | Method |
|------|--------|
| **Failure at every step** | For each step, force failure and assert the correct compensations run in reverse order |
| **Crash points** | Kill the orchestrator before/after persisting state and before/after sending commands; assert resume without duplicates |
| **Duplicate and reordered messages** | Deliver each reply twice and out of order; assert state unchanged/guarded |
| **Late original after compensation** | Deliver the "do" after the "undo"; assert it is ignored (tombstone) |
| **Timeouts/unknown** | Drop replies; assert status query, retry, escalation |
| **Invariant checks** | After each scenario assert business invariants (no double charge, no leaked reservation, ledger balances to zero) |
| **Concurrency** | Two sagas for the same resource; assert semantic locks hold |
| **Reconciliation** | Delete a downstream record; assert detection/repair |

## 37.7 Use Cases
| Domain | Compensable | Pivot | Retryable |
|--------|-------------|-------|-----------|
| **EV swap (familiar)** | Reserve funds, reserve battery | Unlock/eject old battery at station | Bill, notify, analytics |
| **Instant transfer (new)** | Reserve funds | Send instruction to switch | Post ledger, notify |
| **E-commerce order (new)** | Reserve stock, authorize payment | Capture payment | Create shipment record, email, loyalty points |
| **Trip booking (new)** | Hold flight, hold hotel | Issue tickets | Send itinerary, calendar invite |

## 37.8 When NOT to Use a Saga
If all steps live in **one database** (a modular monolith), use **one local transaction**. Sagas add intermediate states, orchestration, and testing burden. Re-draw service/module boundaries to keep invariants inside a single transaction wherever possible.

## 37.9 Checklist
- Which steps are **compensable / pivot / retryable**, in the right order?
- What **intermediate states** can others see, and which countermeasure (semantic lock, pending state) applies?
- Is saga state **persisted before acting**, with idempotent commands and replies?
- Are **timeouts, unknown outcomes, and manual review** handled?
- Are compensations **idempotent, ordered, tombstoned, audited**?
- Have failure, crash, duplicate, reorder, and late-arrival tests been run?

---

