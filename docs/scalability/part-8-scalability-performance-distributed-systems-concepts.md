# Part 8 – Scalability, Performance & Distributed Systems Concepts

> **Related deep dives:** [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 37 – Saga Deep Dive: Implementation, Isolation, Compensation and Testing](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#part-37--saga-deep-dive-implementation-isolation-compensation-and-testing), [Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix](part-39-scalability-levers-config-driven-design-and-the-tech.md#part-39--scalability-levers-config-driven-design-and-the-technique--benefit-matrix)




> **The mindset:** each concept exists because of a specific bottleneck or risk. Learn the **problem first**; the technique follows.

---

## 8.1 Scalability

| Concept | Problem it solves | Engineering decision it influences |
|---------|------------------|-----------------------------------|
| **Vertical scaling** (bigger machine) | Need more capacity quickly, with no code changes | First step for databases. Has a ceiling and is a single point of failure |
| **Horizontal scaling** (more machines) | Capacity and availability beyond one machine | Requires **stateless** services and a load balancer |
| **Stateless services** | Instances can't be added/removed if they hold per-user state | Store sessions/state in DB/Redis/token, not in process memory or local disk |
| **Load balancing** | Spread requests; remove dead instances | Health checks; sticky sessions undesirable; algorithm (round-robin, least-connections) |
| **Database bottlenecks** | App tier scales easily, DB doesn't | Index/query tuning, caching, replicas, partitioning, then sharding (Part 4) |
| **Queue-based load leveling** | Spikes overwhelm backend | Put a queue before slow/limited work (Part 6) |
| **Independent service scaling** | One component needs 20× the capacity of others | Separate deployables (API vs. consumers), separate queues |

```mermaid
flowchart LR
    U[Users] --> LB[Load balancer]
    LB --> A1[API instance 1<br/>stateless]
    LB --> A2[API instance 2]
    LB --> A3[API instance N]
    A1 & A2 & A3 --> R[(Redis: shared state/cache)]
    A1 & A2 & A3 --> P[(DB primary)]
    A1 & A2 & A3 --> Q[[Broker]]
    Q --> W[Workers: scaled independently]
    P --> RR[(Read replicas)]
```

**Statelessness checklist**
- No in-memory user session or "current operation" dictionaries.
- No local-disk files that other instances need.
- Background timers that must run **once** (not per instance) use leader election or a scheduler with locking.
- In-memory caches are per-instance: consistent only for data that can be slightly different per instance.

**Scale order of operations:** measure → fix queries/indexes → cache → scale app horizontally → replicas → partition → (last) shard.

---

## 8.2 Fault Tolerance

| Concept | Problem it solves | Decision |
|---------|------------------|----------|
| **Redundancy** | Single point of failure | ≥2 instances of everything critical, across failure domains (zones) |
| **Failover** | Primary node dies | Automatic promotion (DB replica, Redis Sentinel/Cluster, broker mirrors/quorum queues). Know RTO/RPO |
| **Replication** | Data loss and read scale | Sync vs. async replication trade-off: durability vs. latency |
| **Graceful degradation** | Optional part fails | Core path survives; optional features switch off |
| **Recovery** | Restoring after failure | Backups **tested by restoring**, replayable messages, idempotent jobs, runbooks |
| **Failure isolation** | One failure cascades | Bulkheads, timeouts, circuit breakers, separate queues/pools, blast-radius limits (cells/tenants) |

```mermaid
flowchart TD
    subgraph sg10["Zone A"]
        A1[API]
        DB1[(Primary)]
    end
    subgraph sg11["Zone B"]
        A2[API]
        DB2[(Standby replica)]
    end
    LB[Load balancer] --> A1 & A2
    DB1 -->|replication| DB2
    DB1 -.fails.-> DB2
```

**Key terms for decisions**
- **RTO** (Recovery Time Objective): how long can we be down?
- **RPO** (Recovery Point Objective): how much data can we lose?
- **Availability math:** two independent 99.9% components in a *chain* ≈ 99.8%; in *parallel* (redundant) ≈ 99.9999%. More hard dependencies on the request path means lower availability.

---

## 8.3 Performance

| Concept | What it means | Typical misunderstanding |
|---------|--------------|--------------------------|
| **Latency** | Time for one request | Optimizing average instead of p95/p99 |
| **Throughput** | Requests/sec the system completes | Higher throughput can *increase* latency (queueing) |
| **Concurrency** | Operations in progress at once (Little's Law: concurrency ≈ throughput × latency) | More concurrency isn't always faster; it can saturate shared resources |
| **Resource utilization** | How busy CPU/memory/IO/connections are | Running at 95% utilization means queueing delays explode |
| **Network overhead** | Round trips, payload size, TLS handshakes | Ignored until the cross-region call |
| **Memory allocation** | Large objects, LINQ in hot paths, string concatenation | Triggers GC pauses (latency spikes) |
| **CPU utilization** | Serialization, compression, crypto, regex | Async doesn't help CPU-bound work |
| **I/O bottlenecks** | Disk/network waits dominate | Adding CPU does nothing |

**Little's Law (practical):** if each request takes 200 ms and you want 500 req/s, you need ≈ 100 requests in flight concurrently, so ≈ 100 DB connections *if every request holds one for its whole duration.* This is why holding connections during slow external calls kills capacity.

```mermaid
flowchart TD
    A[System slow] --> B{Resource saturated?}
    B -->|CPU high| C[Profile code, optimize hot paths, scale out]
    B -->|Memory/GC high| D[Reduce allocations, stream instead of buffer]
    B -->|CPU low, latency high| E[Waiting on I/O: DB/network/locks]
    E --> F[Reduce round trips, add indexes,<br/>parallelize independent calls, cache]
```

**Async/await clarification:** `async` frees the *thread* while waiting for I/O (better scalability), it doesn't make the I/O itself faster. Never block on async code (`.Result`, `.Wait()`), which causes thread-pool starvation.

---

## 8.4 Distributed Systems

| Concept | Problem it solves / explains | Engineering decision it influences |
|---------|-----------------------------|-----------------------------------|
| **Strong consistency** | Everyone sees the latest write | Needed for money, inventory commits, uniqueness. Costs latency/availability |
| **Eventual consistency** | Replicas/derived data catch up over time | Fine for dashboards, feeds, search, counters. Design UX for "not yet visible" |
| **CAP theorem** | During a **network partition** you choose consistency or availability | Not "pick 2 of 3 always": it's the trade-off *when partitioned*. Banking-style data leans CP; feeds lean AP |
| **Race conditions** | Two actors modify the same thing at once | DB constraints, optimistic concurrency, `SELECT FOR UPDATE`, atomic updates, idempotency |
| **Distributed transactions** | Atomic change across multiple systems | 2PC is slow and fragile; prefer **sagas/outbox** |
| **Sagas** | Multi-step business process across services with compensations | Orchestration vs. choreography |
| **Event-driven architecture** | Decouple services via events | Great for integration; harder to trace and reason about |
| **Service boundaries** | Who owns what data/logic | Split along business capabilities, not technical layers; avoid chatty cross-service calls |

### Race Condition Example and Fix

```csharp
// BUG: read-modify-write race (two requests both read balance=100)
var wallet = await db.Wallets.FindAsync(id);
wallet.Balance -= 30;
await db.SaveChangesAsync();

// Fix 1: atomic update with guard
var rows = await db.Wallets.Where(w => w.Id == id && w.Balance >= 30)
    .ExecuteUpdateAsync(s => s.SetProperty(w => w.Balance, w => w.Balance - 30));
if (rows == 0) return Result.InsufficientFunds();

// Fix 2: optimistic concurrency (rowversion / xmin) → DbUpdateConcurrencyException → reload and retry
```

### Saga Example: Booking a Swap Slot + Payment

```mermaid
sequenceDiagram
    participant O as Orchestrator
    participant S as Station service
    participant P as Payment service
    participant N as Notification service
    O->>S: Reserve battery
    S-->>O: Reserved
    O->>P: Authorize payment
    P-->>O: Failed
    O->>S: Compensate: Release reservation
    S-->>O: Released
    O->>N: Notify user of failure
```
Each step has a **compensating action** instead of a global rollback. Sagas are **eventually consistent**; intermediate states are visible, so model them as statuses.

| Orchestration | Choreography |
|---------------|--------------|
| Central coordinator tells services what to do | Services react to each other's events |
| Easy to see the flow, single place to debug | Loose coupling, but flow is implicit and hard to follow |
| Coordinator can become complex | Good for simple 2 to 3 step flows |

### Service Boundary Heuristics
- A service owns its **data** (no shared tables across services).
- If two services must always change together or call each other in chains, they are probably **one service**.
- Avoid **distributed monoliths**: microservices that can't deploy or run independently.
- **[Context-dependent]** A modular monolith is often the right start; split when team size, scaling or deployment independence demand it.

### When NOT to Go Distributed
When one process and one database meet your needs. Every network boundary adds latency, failure modes, versioning, and operational cost. Don't split into microservices to "be scalable" before there's a scaling or team-ownership reason.

---

