# Part 20 – Advanced Scalability & Capacity Engineering

> **Related deep dives:** [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity), [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix](part-39-scalability-levers-config-driven-design-and-the-tech.md#part-39--scalability-levers-config-driven-design-and-the-technique--benefit-matrix), [Part 40 – CI/CD with GitHub Actions: From Pull Request to Production](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md#part-40--cicd-with-github-actions-from-pull-request-to-production)




> **The mindset:** scaling is a **loop**: measure → find the bottleneck → relieve it → find the next one. Adding instances helps only the bottleneck you actually have. This part adds the *methods* (capacity math, autoscaling signals, load testing, traffic control, multi-zone/region design) that sit above any single technology.

---

## 20.1 Why Adding Instances Stops Helping

### 1. Mental Model: Contention and Coherence
Throughput does not grow linearly with workers. Two effects flatten and even reverse it:
- **Contention (serialized portion):** locks, a single DB primary, a single-threaded dependency. This is **Amdahl's law**: if 10% of the work is serial, speedup can never exceed 10× no matter how many instances you add.
- **Coherence cost:** the cost of coordination between workers (cache invalidation traffic, distributed locks, shared connection limits). The **Universal Scalability Law** models this: beyond some point more workers make throughput **go down**.

```mermaid
flowchart LR
    A[Add app instances] --> B{Is the bottleneck<br/>in the app tier?}
    B -- Yes --> C[Throughput rises roughly linearly]
    B -- No --> D[Bottleneck is DB / lock / downstream]
    D --> E[More instances add load to the bottleneck<br/>latency and errors rise]
```

### 2. How to Spot It
| Observation | Meaning |
|-------------|---------|
| App CPU low, latency high, DB CPU/locks high | Bottleneck is the DB |
| Throughput flat while instances double | Serial component or shared limit |
| Errors/timeouts rise after scale-out | You amplified load on a saturated dependency |
| Latency rises only at certain concurrency | Queueing; find the pool/semaphore/lock |

---

## 20.2 Capacity Planning Method

1. **Define SLOs** (e.g., p95 latency, availability) so "enough capacity" is measurable.
2. **Model demand:** average, peak, growth (next 6 to 12 months), and special events (promotions, shift changes).
3. **Measure unit cost:** resources per request/message (CPU ms, DB time, memory, connections) from traces/metrics, not guesses.
4. **Find the first saturation point** with a load test (21.6).
5. **Add headroom:** run well below saturation. Queueing delay grows sharply as utilization approaches 100%.
6. **Plan for failure:** capacity must hold with one zone/instance/replica **down** (N+1 or N+2).
7. **Re-test after major changes** and track cost per unit of work.

**Little's Law in use:** `concurrency = throughput × latency`. If you target 2,000 requests/s and p95 latency is 100 ms, you need to support about 200 in-flight requests; check thread pool, DB pool, and downstream limits against that number.

---

## 20.3 Autoscaling: Choose the Right Signal

| Workload | Poor signal | Better signal | Why |
|----------|-------------|---------------|-----|
| Stateless API | CPU only | **Requests per instance, p95 latency, concurrency** (plus CPU) | CPU may be low while threads/pools wait |
| Queue consumers | CPU | **Queue depth / oldest message age / consumer lag per replica** | Work backlog is the real demand |
| Kafka consumers | CPU | **Lag**, capped by **partition count** | More consumers than partitions do nothing |
| Websocket/SSE servers | CPU | **Open connections per instance, memory** | Connection-bound |
| Batch/cron workers | n/a | Scheduled capacity or job queue length | Predictable |
| **Databases** | n/a | **Do not autoscale writes** | Primary can't scale horizontally on demand; plan capacity |

```yaml
# KEDA-style example: scale a RabbitMQ consumer deployment by queue length per replica (illustrative values)
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
spec:
  scaleTargetRef: { name: billing-consumer }
  minReplicaCount: 2            # availability floor
  maxReplicaCount: 20           # cap = what DB / downstream can bear, NOT infinity
  triggers:
    - type: rabbitmq
      metadata: { queueName: billing.swap-finished, mode: QueueLength, value: "500" }
```

**Autoscaling pitfalls**
- **Scale-up lag:** new instances need start-up, warm-up (JIT, connection pools, caches). Keep a floor and scale on early signals.
- **Flapping:** use stabilization windows/cooldowns.
- **Scaling into a bottleneck:** always set a **max** tied to downstream capacity (DB pool math, API quota).
- **Thundering herd on scale-out:** new pods all warming caches and opening pools at once. Stagger, warm gradually.
- **Cost:** autoscaling on a leaking resource just scales the leak.

---

## 20.4 Statelessness, Singletons, and Coordination

| Concern | Rule |
|---------|------|
| **Sessions/state** | Out of process (token, Redis, DB). Any instance can serve any request |
| **Scheduled jobs** | Must run **once** across instances: leader election, distributed lock with TTL, or a scheduler service. Make jobs **idempotent** so a double run is harmless |
| **In-memory caches** | Per-instance, so tolerate divergence or use a shared cache |
| **File uploads/temp files** | Object storage, not local disk |
| **Background consumers** | Competing consumers by design |
| **Startup/shutdown** | Readiness gates, connection draining, graceful stop |

```csharp
// Run-once job guarded by a lease (advisory lock in PostgreSQL; non-blocking)
await using var conn = await ds.OpenConnectionAsync(ct);
var locked = (bool)(await new NpgsqlCommand("SELECT pg_try_advisory_lock(42)", conn).ExecuteScalarAsync(ct))!;
if (!locked) return;                      // another instance is running it
try { await RunJobAsync(ct); }
finally { await new NpgsqlCommand("SELECT pg_advisory_unlock(42)", conn).ExecuteNonQueryAsync(ct); }
// Note: advisory locks are session-level, so they are incompatible with PgBouncer transaction pooling unless this job uses a direct connection.
```

---

## 20.5 Traffic Management and Overload Control

```mermaid
flowchart TD
    A[Incoming traffic] --> B[Edge: CDN, WAF, coarse rate limits]
    B --> C[Load balancer: health-aware, least-connections]
    C --> D[Admission control per instance<br/>max concurrent requests, queue limit]
    D --> E{Overloaded?}
    E -- No --> F[Handle]
    E -- Yes --> G[Shed by priority:<br/>reject low-value requests with 503 + Retry-After]
    F --> H[Per-dependency bulkheads + timeouts]
```

| Mechanism | Purpose | Note |
|-----------|---------|------|
| **Rate limiting** | Fairness and quotas per client/tenant | Return `429` + `Retry-After` |
| **Admission control** | Cap concurrent in-flight work so latency stays bounded | Better to reject fast than queue forever |
| **Priority classes** | Keep critical traffic alive (unlock, payment) during overload | Define priorities with the business |
| **Brownout / feature degradation** | Turn off expensive optional features (recommendations, exports) | Feature flags enable it instantly |
| **Retry guidance** | `Retry-After`, client backoff | Prevents retry storms |
| **Queue limits** | Bounded queues convert overload into explicit rejection | Unbounded queues hide overload until memory dies |

```csharp
// Per-instance concurrency limiter + queue limit (reject excess quickly)
builder.Services.AddRateLimiter(o => o.AddConcurrencyLimiter("heavy", c => { c.PermitLimit = 64; c.QueueLimit = 16; }));
app.MapGet("/exports/{id}", ...).RequireRateLimiting("heavy");
```

---

## 20.6 Load Testing and Capacity Validation

| Test | Question answered | Method |
|------|-------------------|--------|
| **Load test** | Does it meet SLOs at expected peak? | Ramp to expected peak, hold, record percentiles |
| **Stress test** | Where does it break, and how? | Ramp beyond peak until errors/latency jump; observe the failure mode |
| **Spike test** | Can it absorb sudden surges? | Instant jump (e.g., campaign push); watch queues, autoscaling lag |
| **Soak test** | Leaks, slow degradation, vacuum/GC behavior? | Hours at moderate load |
| **Failure test (chaos)** | Does degradation work? | Kill a replica/consumer/broker node, add latency, drop Redis |
| **Capacity test after change** | Did we regress? | Same scenario, compare percentiles and resource use |

**Rules for trustworthy tests**
- Production-like data volume and distribution (a 1,000-row table hides every index problem).
- Realistic traffic mix and **think time**, including hot keys.
- Measure **percentiles** and **error rate**, plus resource metrics on every tier (app, DB, broker, Redis).
- Watch for **coordinated omission** (a tool that waits for slow responses understates latency); use open-model (arrival-rate) load where possible.
- Record environment, version, and configuration so results are comparable. **Record real results; never reuse someone else's numbers as yours.**

---

## 20.7 Multi-Zone and Multi-Region

| Topology | Design | RPO / RTO | Trade-offs |
|----------|--------|-----------|-----------|
| **Single zone** | Everything in one zone | Zone failure = outage | Simplest, cheapest |
| **Multi-AZ (same region)** | Instances and replicas across zones; sync/async standby | Low RTO, RPO depends on sync | Standard baseline for production |
| **Active-passive multi-region** | Standby region with replicated data | Minutes-to-hours RTO; RPO = replication lag | Failover drills required |
| **Active-active multi-region** | Each region serves traffic | Low RTO | Hard: conflict resolution, data residency, consistency model |
| **Cell-based architecture** | Independent "cells" each serving a subset of tenants | Failures contained to a cell | More infrastructure; routing layer |

```mermaid
flowchart TD
    DNS[Global traffic routing] --> A[Cell A<br/>tenants 1-N]
    DNS --> B[Cell B<br/>tenants N+1-M]
    A --> A1[(DB + Redis + broker<br/>for cell A)]
    B --> B1[(DB + Redis + broker<br/>for cell B)]
```
**Choose by requirements, not ambition:** define the **RPO/RTO** and legal data residency first. Multi-region active-active is justified only when downtime or latency requirements demand it, because it forces you to accept eventual consistency and conflict handling.

---

## 20.8 Deployment and Scaling Safety

- **Rolling deploys + readiness probes + connection draining:** don't drop in-flight requests or consumer messages.
- **Warm-up:** pre-load caches/JIT/pools before accepting traffic; avoid all instances starting cold at once.
- **Deploy-time thundering herds:** cache invalidation on deploy plus simultaneous reconnects can overload dependencies. Use versioned cache keys (no mass flush), jittered reconnects, and staged rollouts (canary).
- **Backward-compatible changes:** expand/migrate/contract for schema and message contracts so old and new versions coexist.
- **Feature flags:** decouple deploy from release; kill switch for expensive features.

---

## 20.9 "What Do I Scale First?" Decision Tree

```mermaid
flowchart TD
    A[Latency/errors rising under load] --> B{Which tier is saturated?<br/>USE metrics per tier}
    B -- App CPU or threads --> C[Scale out app / fix blocking calls]
    B -- DB CPU/IO --> D{Reads or writes?}
    D -- Reads --> E[Index, cache, replicas, read models]
    D -- Writes --> F[Batch, trim indexes, remove hot rows, queue-buffer, partition]
    B -- DB connections --> G[Pool, PgBouncer, shorter scopes]
    B -- Downstream API --> H[Bulkhead, rate limit, cache, queue]
    B -- Broker/consumer lag --> I[Tune concurrency, batch, scale within partitions/DB limits]
    B -- Nothing saturated --> J[Look for locks, serial sections, retries, synchronization]
```

## 20.10 Checklist
- Do I know the SLO, peak load, headroom, and N+1 capacity?
- Which tier saturates first (with evidence from metrics)?
- Is autoscaling driven by the right signal and capped by downstream limits?
- Do scheduled jobs run exactly once and tolerate running twice?
- Have I run load, spike, soak, and failure tests with realistic data?
- What is shed first during overload, and who approved that priority?
- What are the RPO/RTO and have they been exercised in a drill?

---

