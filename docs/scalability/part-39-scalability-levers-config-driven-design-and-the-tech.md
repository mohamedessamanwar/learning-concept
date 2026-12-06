# Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix

> **Related deep dives:** [Part 20 – Advanced Scalability & Capacity Engineering](part-20-advanced-scalability-capacity-engineering.md#part-20--advanced-scalability--capacity-engineering), [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 40 – CI/CD with GitHub Actions: From Pull Request to Production](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md#part-40--cicd-with-github-actions-from-pull-request-to-production)



> **The mindset:** the systems that survive growth are the ones where **behavior can be changed without changing code**. When load spikes at 2 a.m., "change one environment variable and restart" or "flip a flag" beats "write, review and deploy a fix". Design every performance- and safety-relevant number as a **named, validated, bounded configuration**, and design every major capability so it can be **turned down, off, or rerouted**.

**Terms you must own:** twelve-factor config, environment variable, Options pattern, hot reload, feature flag, kill switch, brownout, dark launch, canary, progressive delivery, named policy/profile, registry pattern, shadow traffic.

---

## 39.1 Separate Code from Behavior

```mermaid
flowchart TD
    A[Defaults in code<br/>safe, conservative] --> B[appsettings.json<br/>per-environment file]
    B --> C[Environment variables<br/>per deployment, no rebuild]
    C --> D[Central config service / secrets<br/>AWS SSM, AppConfig, Consul, ConfigMap]
    D --> E[Feature flags and kill switches<br/>change at runtime, per tenant or percent]
    E --> F[Effective behavior]
```
Later layers override earlier ones. **Same image, different behavior per environment** is the foundation of safe deployment (Part 40).

| Mechanism | Changes without rebuild? | Without restart? | Use for |
|-----------|-------------------------|-------------------|---------|
| Constants in code | No | No | True invariants only |
| `appsettings.{Env}.json` | Yes (file) | Usually restart (or reload) | Environment profiles |
| **Environment variables** | **Yes** | Restart/redeploy of the container | Concurrency, pool sizes, endpoints, GC knobs |
| `IOptionsMonitor<T>` + reloadable provider | Yes | **Yes** | Rate limits, batch sizes, TTLs |
| Central config (AppConfig/SSM/Consul) | Yes | Yes (polling/push) | Fleet-wide tuning |
| **Feature flags** (OpenFeature, LaunchDarkly, Unleash, homegrown) | Yes | **Yes**, per user/tenant/percent | Risky features, gradual rollout, kill switches |

```csharp
public sealed class ConsumerOptions
{
    [Range(1, 256)]  public int Concurrency { get; init; } = 4;
    [Range(1, 5000)] public int PrefetchCount { get; init; } = 20;
    [Range(1, 10000)] public int BatchSize { get; init; } = 200;
    [Range(0, 10)]   public int RetryCount { get; init; } = 3;
    [Range(1, 300)]  public int OperationTimeoutSeconds { get; init; } = 30;
}
builder.Services.AddOptions<ConsumerOptions>().BindConfiguration("Consumers:SwapFinished")
    .ValidateDataAnnotations().ValidateOnStart();            // bad values fail fast at startup, with bounds
// Environment override (no code change):  Consumers__SwapFinished__Concurrency=16
```
**Safety rules for config:** validate with **bounds** at startup; **safe defaults**; log the **effective config** (without secrets) at start; change **one knob at a time**; audit who changed what; stage config rollouts like code (canary); expose current values on an admin/metrics endpoint.

---

## 39.2 "Use a Name, Not a Flag": Configuration by Key

Booleans multiply (`UseNewPricing`, `UseEuProvider`, `UseFastPath`) into untestable combinations. Prefer **named choices** resolved through a registry:

```json
{
  "Payments": { "ActiveProvider": "stripe-eu", "Providers": {
      "stripe-eu":  { "Endpoint": "https://...", "TimeoutSeconds": 5 },
      "adyen-eu":   { "Endpoint": "https://...", "TimeoutSeconds": 8 } } },
  "Resilience": { "Profile": "standard" },
  "Messaging": { "BatchProfile": "large" }
}
```
```csharp
public sealed class ProviderRegistry(IEnumerable<IPaymentProvider> providers, IOptionsMonitor<PaymentsOptions> opt)
{
    private readonly Dictionary<string, IPaymentProvider> _byName = providers.ToDictionary(p => p.Name);
    public IPaymentProvider Active => _byName[opt.CurrentValue.ActiveProvider];       // switch provider by changing a NAME
}
```
| Prefer | Instead of | Benefit |
|--------|------------|---------|
| `ActiveProvider = "adyen-eu"` | `if (UseAdyen) ... else ...` | New option = new class + config entry; no branching |
| Named **resilience profiles** (`standard`, `aggressive`, `conservative`) | Magic numbers scattered in code | One place to tune timeouts/retries/breakers |
| Named **queue/topic/consumer profiles** | Hard-coded names and sizes | Reroute/scale without code |
| Named **limit profiles** (`tenant.free`, `tenant.enterprise`) | `if (plan == ...)` | Per-tenant tuning |
| Named **read-consistency policy** (`strong`, `read-your-writes`, `eventual`) per endpoint | Ad-hoc replica use | Central, auditable routing |

---

## 39.3 What to Make Tunable (By Layer)

### Query / Data Access Level
| Knob | Why tunable | Typical protection |
|------|-------------|--------------------|
| **Page size caps, max rows, max export window** | Stop one request overloading DB | Hard server-side max |
| **Batch size / chunk size** for bulk and backfills | Tune memory/lock time/throughput | Bounds + defaults |
| **Command and statement timeouts**, lock timeout | Fail fast during incidents | Per role/endpoint |
| **Read target** (primary / replica) and lag threshold | Shed load to replicas | Lag-aware fallback |
| **Cache TTLs and enable/disable per cache** | Reduce DB load instantly; disable a buggy cache | Kill switch |
| **Fetch/stream size, keyset batch size** | Large reads | Bounds |
| **Query implementation switch** (old vs. new) | Roll out an optimized query gradually, **shadow-compare** results | Flag + metrics comparison |
| **Statistics/`work_mem` per role** | Heavy reporting role gets more memory than OLTP | DB role settings |

### Code Design / Runtime Level
| Knob | Notes |
|------|-------|
| **Concurrency, prefetch, batch size, pool sizes** | Consumers and `HttpClient` limits (Parts 6.10, 33) |
| **Retry count/delay/jitter, timeouts, breaker thresholds** | Resilience profiles (Part 13) |
| **Rate limits and quotas** (global, per tenant) | Overload control |
| **Feature flags for expensive features** (exports, recommendations) | **Brownout** under load |
| **Log level and trace sampling rate (dynamic)** | Debug in production without redeploy |
| **GC and runtime settings** (`DOTNET_gcServer`, `DOTNET_GCHeapHardLimitPercent`, `DOTNET_ThreadPool_MinThreads` style settings) | Part 38; environment variables |
| **Kill switches** | Instantly disable a misbehaving consumer, integration, or endpoint |
| **Maintenance mode / read-only mode** | Safe operation during migrations and incidents |

### High-Level Architecture Level
| Knob | Notes |
|------|-------|
| **Replica count / autoscaling min, max, signals** | Cap by downstream capacity (Part 20.3) |
| **Shard map / tenant → shard directory** | Move a hot tenant without code changes |
| **Traffic weights** (canary %, blue/green switch, region failover) | Progressive delivery, DR |
| **Broker topology via config** (queue names, exchanges, topic names, consumer group ids) | Environment parity and rerouting |
| **Provider endpoints and fallbacks** | Switch dependency providers |
| **Degradation levels** (`normal`, `degraded-1`, `degraded-2`) | Predefined load-shedding modes with business sign-off |
| **Partition counts, retention periods** | **Plan carefully**: some are hard to change later (Kafka partitions) |

> **Not everything should be a knob.** Each knob is a risk surface (misconfiguration) and a testing burden. Expose what operators genuinely need **during incidents and growth**, with bounds and documentation.

---

## 39.4 Deployment Tricks That Create Scalability and Safety

| Trick | What it buys |
|-------|--------------|
| **Stateless services + immutable images + injected config** | Scale by adding copies; reproducible deploys |
| **Readiness/liveness/startup probes** | Traffic only to ready instances |
| **Graceful shutdown + connection draining** | No dropped requests/messages during deploys |
| **Rolling, blue/green, canary releases** | Limit blast radius; instant rollback |
| **Backward-compatible APIs, events, and schemas (expand/contract)** | Old and new versions coexist; safe rollbacks |
| **Feature flags + dark launches** | Deploy code without enabling behavior; enable gradually |
| **Shadow traffic / dual-run comparison** | Validate a new query/service with real traffic, no user impact |
| **Pre-warming and gradual traffic ramp** | Avoid cold-start and connection storms |
| **Autoscaling on the right signals** | Capacity follows demand |
| **Runbooks that say "change X"** | Incident response = flipping known knobs |

---

## 39.5 Technique → Benefit Matrix (What Each Technique Gives You)

**Legend:** **Sc-R** scales reads · **Sc-W** scales writes · **SPOF** helps remove a single point of failure · **Lat** improves latency · **Res** improves resilience to failure/overload · **Cost/Complexity** and **Main risk** are the price.

### Data Tier
| Technique | Sc-R | Sc-W | SPOF | Lat | Res | Cost / complexity | Main risk | Part |
|-----------|:----:|:----:|:----:|:---:|:---:|-------------------|-----------|------|
| Right indexes / query tuning | ✔ | ✘ (hurts) | ✘ | ✔ | ◐ | Low | Write amplification | 4.1, 39 |
| Narrow rows / data modeling | ✔ | ✔ | ✘ | ✔ | ◐ | Low–med | Less self-describing data | 40 |
| Connection pooler (PgBouncer) | ✔ | ✔ | ✘ | ◐ | ✔ | Low | Session-state limits | 20.3, 37 |
| Read replicas | ✔ | ✘ | ✔ (failover target) | ◐ | ✔ | Medium | Lag, stale reads | 4.3, 29.6 |
| Synchronous standby | ✘ | ✘ | ✔ | ✘ (commit slower) | ✔ | Medium | Commit latency | 32.5 |
| Partitioning | ✔ | ◐ | ✘ | ✔ | ◐ | Medium | Key constraints, lifecycle ops | 4.2, 29.7 |
| Sharding | ✔ | ✔ | ◐ | ◐ | ◐ | **High** | Cross-shard queries/transactions | 20.5, 29.8 |
| Batching / COPY / set-based SQL | ✘ | ✔ | ✘ | ✔ (throughput) | ◐ | Low | Big-transaction blast radius | 3.2 |
| Sharded counters / avoid hot rows | ✘ | ✔ | ✘ | ✔ | ✔ | Low–med | Read = sum | 20.4 |
| Summary tables / materialized views | ✔ | ✘ | ✘ | ✔ | ◐ | Low–med | Staleness | 4.4 |
| Columnar analytics store | ✔ (analytics) | ✔ (append) | ✘ | ✔ | ◐ | High | Another system | 4.4, 29.9 |
| Archiving / retention | ✔ | ✔ | ✘ | ✔ | ◐ | Low | Restore paths | 4.2 |

### Caching and Edge
| Technique | Sc-R | Sc-W | SPOF | Lat | Res | Cost / complexity | Main risk | Part |
|-----------|:----:|:----:|:----:|:---:|:---:|-------------------|-----------|------|
| CDN / HTTP cache | ✔ | ✘ | ✔ (edge) | ✔ | ✔ | Low | Stale/personal data leaks | 21, 20.3 |
| Redis cache (cache-aside) | ✔ | ✘ | ✘ (adds a dependency) | ✔ | ◐ | Medium | Stampede, invalidation | 5, 23 |
| In-process cache | ✔ | ✘ | ✘ | ✔ | ✔ (no network) | Low | Instance divergence | 5 |
| Single-flight / TTL jitter | ✔ | ✘ | ✘ | ✔ | ✔ | Low | Code complexity | 5, 25 |

### Compute and Application
| Technique | Sc-R | Sc-W | SPOF | Lat | Res | Cost / complexity | Main risk | Part |
|-----------|:----:|:----:|:----:|:---:|:---:|-------------------|-----------|------|
| Stateless instances + load balancer | ✔ | ✔ | ✔ | ◐ | ✔ | Low | State hidden in memory | 8.1, 21 |
| Autoscaling on queue age/latency | ✔ | ✔ | ◐ | ✔ | ✔ | Medium | Scaling into a bottleneck | 21.3 |
| Async/await end to end | ✔ | ✔ | ✘ | ✔ | ✔ | Low | Mixed sync-over-async | 15, 28 |
| Bounded parallelism | ✔ | ✔ | ✘ | ✔ | ✔ | Low | Wrong limit | 16 |
| Object pooling / allocation cuts | ✔ | ✔ | ✘ | ✔ (p99) | ✔ | Low–med | Pool bugs | 28, 43 |
| Streaming instead of buffering | ✔ | ✘ | ✘ | ✔ | ✔ | Medium | Mid-stream errors | 41 |

### Messaging and Workflow
| Technique | Sc-R | Sc-W | SPOF | Lat | Res | Cost / complexity | Main risk | Part |
|-----------|:----:|:----:|:----:|:---:|:---:|-------------------|-----------|------|
| Queue-based load leveling | ✘ | ✔ | ✘ | ✔ (API) | ✔ | Medium | Eventual results, backlog | 6, 24 |
| Competing consumers / partitions | ✘ | ✔ | ✔ (consumer HA) | ✔ | ✔ | Medium | Ordering, DB limits | 6.2, 38 |
| Outbox / inbox / idempotency | ✘ | ✘ | ✘ | ✘ | ✔✔ | Medium | Extra tables, relay ops | 6.4, 34 |
| Retry + backoff + DLQ | ✘ | ✘ | ✘ | ✘ | ✔ | Low–med | Retry storms | 13, 24 |
| Saga / compensation | ✘ | ✔ | ✘ | ✘ | ✔ | High | Intermediate states | 33, 42 |
| Event-driven fan-out (pub/sub) | ✔ | ✔ | ✔ (decoupling) | ✔ | ✔ | Medium | Debuggability | 45 |

### Resilience and Operations
| Technique | Sc-R | Sc-W | SPOF | Lat | Res | Cost / complexity | Main risk | Part |
|-----------|:----:|:----:|:----:|:---:|:---:|-------------------|-----------|------|
| Timeouts + cancellation | ✘ | ✘ | ✘ | ✔ | ✔✔ | Low | Hierarchy mistakes | 13.3 |
| Circuit breaker / bulkhead | ✘ | ✘ | ✘ | ✔ | ✔✔ | Low–med | Tuning | 13 |
| Redundant instances across zones | ✔ | ✔ | ✔✔ | ✘ | ✔✔ | Medium | Cost, untested failover | 32 |
| Automatic failover + fencing | ✘ | ✘ | ✔✔ | ✘ | ✔ | Medium–high | Split brain | 32.5 |
| Feature flags / kill switches / config knobs | ✘ | ✘ | ✘ | ✘ | ✔✔ | Low | Config sprawl | 44 |
| Canary / blue-green / rolling deploys | ✘ | ✘ | ✔ (deploy SPOF) | ✘ | ✔✔ | Medium | Pipeline complexity | 46 |
| Observability + SLO alerts | ✘ | ✘ | ✘ | ✘ | ✔✔ | Medium | Cost, alert fatigue | 22 |
| Reconciliation jobs | ✘ | ✘ | ✘ | ✘ | ✔ | Medium | Needs ownership | 33 |

### Delivery to Users
| Technique | Benefit | Cost | Part |
|-----------|---------|------|------|
| SSE + cursor + snapshot | Live updates with simple resume | Replay buffer | 35 |
| WebSocket / SignalR + backplane | Two-way real time | Stateful scaling | 35, 37 |
| Push notifications for background | Battery-friendly reach | Provider dependency | 35.6 |
| Pagination / virtual scroll | Bounded payload and DOM | UX design | 41 |

## 39.6 Problem → Technique Quick Map
| Problem | First technique | Then |
|---------|-----------------|------|
| Slow reads | Index/query/projection | Cache → replica → read model |
| DB write ceiling | Batch, trim indexes, remove hot rows | Queue-buffer → partition → shard |
| Single point of failure | Redundancy + health checks | Failover drills, multi-AZ |
| Spiky load | Queue leveling, rate limit | Autoscale (capped), shed |
| Slow dependency | Timeout + breaker + bulkhead | Fallback, queue |
| Duplicate/lost messages | Idempotency + outbox/inbox | Reconciliation |
| Risky release | Flag + canary | Kill switch, rollback |
| Memory/GC pain | Cut allocations, stream | Tune GC/limits |
| Incident with no code change possible | **Config knob / flag** | Runbook step |

## 39.7 Checklist
- Which numbers (concurrency, batch, timeouts, limits, TTLs) are **config with bounds and defaults**?
- Can I switch a **provider/strategy by name**? Can I **turn off** each expensive feature and integration?
- Can I change behavior in an incident **without a deploy**? Is it in a **runbook**?
- Does each technique I added name the **bottleneck it removes** and the **risk it adds**?

---

