# Part 13 – Resilience Engineering & Resilient Patterns

> **Related deep dives:** [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability), [Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md#part-39--scalability-levers-config-driven-design-and-the-technique--benefit-matrix)




> **The mindset:** resilience is not a library you add at the end. For every dependency (DB, API, Redis, broker, connection) ask: **how does it fail, how will I notice, what does my code do next, and does my reaction make things worse?** Resilience patterns are *answers* to those questions, and each one has a price.

```mermaid
flowchart LR
    A[Call] --> B[Timeout<br/>bound the wait]
    B --> C[Retry<br/>transient only]
    C --> D[Circuit breaker<br/>stop hammering]
    D --> E[Bulkhead<br/>isolate the blast]
    E --> F[Fallback<br/>degrade safely]
    F --> G[Observe<br/>log / metric / alert]
```

**Ordering matters:** with Polly/`Microsoft.Extensions.Resilience`, strategies wrap outside-in. A common order is: **overall timeout → retry → circuit breaker → per-attempt timeout → (bulkhead/rate limiter)**.

---

## 13.1 Retry and Exponential Backoff

### 1. Problem
Many failures are **transient** (a dropped connection, a deadlock victim, a brief 503). A single immediate failure would be wasteful. But naive retries can turn a small blip into an outage.

### 2. Mental Model
> A retry is a **bet that the failure was temporary**, paid for with extra load and latency. Make the bet only when it is likely to win and when losing is cheap.

### 3. Options

| Strategy | Delay pattern | Use | Problem |
|----------|--------------|-----|---------|
| Immediate retry | 0 | Rare optimistic concurrency conflicts | Hammers a struggling dependency |
| **Fixed delay** | 2 s, 2 s, 2 s | Simple, small scale | All clients retry in lockstep |
| **Exponential backoff** | 1 s, 2 s, 4 s, 8 s | Default | Many clients still synchronize |
| **Exponential + jitter** | random(0 to 2^n) | **Default for anything distributed** | Slightly less predictable |

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Service
    C->>S: attempt 1
    S-->>C: 503
    Note over C: wait ≈1s ± jitter
    C->>S: attempt 2
    S-->>C: 503
    Note over C: wait ≈2s ± jitter
    C->>S: attempt 3
    S-->>C: 200 OK
```

### 4. Which Errors Are Retryable?

| Retry (transient) | Fail immediately (permanent) |
|-------------------|------------------------------|
| Network timeout, connection reset | `400` validation errors |
| `503`, `502`, `504` | `401/403` auth failures (unless token refresh) |
| `429` (respect `Retry-After`) | `404` for a genuinely missing resource |
| DB deadlock victim, serialization failure, transient connection errors | Constraint violation, business rule rejection |
| Broker temporarily unavailable | Poison/malformed message |

**Hard rule:** retry only if the operation is **idempotent** or protected by an **idempotency key** (Part 6.12).

### 5. Retry Budgets, Storms, and When Retries Make Things Worse
- **Retry amplification:** 3 layers × 3 attempts = 27 calls for one user action. Retry at **one** layer (usually closest to the dependency).
- **Retry storm:** a dependency recovers and every client retries together, knocking it over again → **jitter**, **caps**, **circuit breaker**, **retry budget** (e.g., retries may not exceed 10% of normal traffic).
- **Slow failure + retries** = long queues: if a call hangs for 30 s and you retry 3×, you hold resources for 90 s. Put a **timeout on each attempt** and on the whole operation.
- **Overload:** if a dependency is failing *because of load*, retries add load. Back off, shed load, open the breaker.

### 6. Implementation (.NET)

```csharp
builder.Services.AddResiliencePipeline("pricing-read", p => p
    .AddTimeout(TimeSpan.FromSeconds(8))                                // overall budget
    .AddRetry(new RetryStrategyOptions
    {
        MaxRetryAttempts = 3,
        BackoffType = DelayBackoffType.Exponential,
        Delay = TimeSpan.FromMilliseconds(300),
        MaxDelay = TimeSpan.FromSeconds(5),
        UseJitter = true,
        ShouldHandle = new PredicateBuilder()
            .Handle<HttpRequestException>()
            .Handle<TimeoutRejectedException>()
            .HandleResult<HttpResponseMessage>(r => (int)r.StatusCode is 429 or >= 500),
        OnRetry = args => { _log.LogWarning("Retry {Attempt} after {Delay}", args.AttemptNumber, args.RetryDelay); return default; }
    })
    .AddTimeout(TimeSpan.FromSeconds(2)));                              // per attempt
```
```csharp
// EF Core + PostgreSQL: transient-fault retry (safe because EF wraps in a retriable unit)
options.UseNpgsql(cs, o => o.EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: TimeSpan.FromSeconds(5), errorCodesToAdd: null));
// If you start your own transaction, wrap in db.Database.CreateExecutionStrategy().ExecuteAsync(...)
```

- **Familiar:** worker calling the station API to unlock a battery: retry only with the *same* operation idempotency key.
- **New:** payment authorization against a gateway: provider idempotency key; never retry after an *unknown* outcome without checking status first.
- **Same:** unknown outcome after a timeout. **Different:** a duplicate unlock is mostly harmless; a duplicate charge is financially and legally severe.

### 7. Failure Scenarios
Retry hides a real bug (always failing) → bounded attempts + alert on retry rate. Retry exhausts the overall timeout → user sees timeout anyway. Retrying a non-idempotent `POST` → duplicates.

### 8. Checklist
- Is the operation idempotent? Which errors are retried? Max attempts and total time bounded? Jitter on? Retries only in **one** layer? Are retries **logged and counted**?

---

## 13.2 Circuit Breaker

### 1. Problem
A dependency is down or very slow. Every request still tries it, waits for the timeout, consumes a thread/connection, and fails. The failure **cascades** upward.

### 2. Mental Model
An electrical breaker: when the fault rate is too high, **stop sending traffic for a while**, fail fast, and test recovery carefully.

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failure ratio ≥ threshold<br/>(over minimum throughput)
    Open --> HalfOpen: break duration elapsed
    HalfOpen --> Closed: probe calls succeed
    HalfOpen --> Open: probe call fails
    note right of Open: calls rejected immediately<br/>(BrokenCircuitException) → fallback
```

| State | Behavior | Why |
|-------|----------|-----|
| **Closed** | Normal calls; failures counted in a window | Healthy path |
| **Open** | Calls fail immediately without touching the dependency | Gives it room to recover; frees your resources |
| **Half-open** | Limited trial calls | Detect recovery without a stampede |

### 3. Tuning

| Parameter | Meaning | Trap |
|-----------|---------|------|
| Failure ratio / threshold | % failures that trips | Too low → flapping; too high → trips too late |
| Minimum throughput | Don't trip on 2 failures of 3 calls | Low-traffic services never trip or trip randomly |
| Sampling duration | Window length | Too short → noise |
| Break duration | How long to stay open | Too long → outage extended after recovery |
| What counts as failure | Timeouts and 5xx yes; 4xx business errors **no** | Counting 404s opens the breaker wrongly |

### 4. Implementation
```csharp
.AddCircuitBreaker(new CircuitBreakerStrategyOptions
{
    FailureRatio = 0.5, MinimumThroughput = 20,
    SamplingDuration = TimeSpan.FromSeconds(30),
    BreakDuration = TimeSpan.FromSeconds(20),
    ShouldHandle = new PredicateBuilder().Handle<HttpRequestException>().Handle<TimeoutRejectedException>(),
    OnOpened = a => { _log.LogError("Breaker OPEN for {Dep}", "pricing"); return default; }
})
```
**One breaker per dependency (and often per endpoint/tenant)**, never one global breaker, so one sick dependency doesn't block healthy ones.

- **Familiar:** station vendor API down → breaker opens → operation requests are **delayed/queued** instead of burning workers.
- **New:** checkout calling a tax API → breaker open → use cached/flat tax estimate or block checkout (business decision).
- **Failure scenarios:** breaker state is per-process, so instances may disagree; breaker open means you need a **fallback or a clear error**; a half-open stampede if too many probes.
- **Checklist:** per-dependency breaker? Alert on `OnOpened`? Defined behavior when open? Only counting real dependency failures?

---

## 13.3 Timeout and Cancellation

### 1. Problem
Without timeouts, a slow dependency holds a thread/connection/request forever. A hundred hung calls can freeze a service.

### 2. Kinds of Timeouts

| Timeout | Covers | Typical setting in .NET |
|---------|--------|------------------------|
| **Connection timeout** | TCP/TLS connect | `SocketsHttpHandler.ConnectTimeout` (a few seconds) |
| **Request timeout** | One HTTP request/response | `HttpClient.Timeout` or resilience timeout per attempt |
| **Operation timeout** | The whole business operation incl. retries | `CancellationTokenSource.CancelAfter` / outer timeout |
| **DB command timeout** | One SQL command | `CommandTimeout` (Npgsql `Command Timeout=`); also a `statement_timeout` server-side |
| **Lock/wait timeout** | Waiting for a lock/semaphore | `WaitAsync(timeout, ct)`, `lock_timeout` in PostgreSQL |
| **Idle/keepalive timeout** | Unused connections | Pool and proxy settings (Part 14) |

### 3. Timeout Hierarchy: The Rule
> **Each downstream timeout must be shorter than the upstream timeout that is waiting for it**, and retries must fit inside the upstream budget.

```mermaid
flowchart TD
    U[Browser: 30 s] --> G[Gateway: 25 s]
    G --> A[API operation budget: 10 s]
    A --> R[Retry loop: total ≤ 8 s]
    R --> C[Per-attempt HTTP: 2 s]
    C --> D[Downstream service: 1.5 s DB command]
```

**Incorrect configuration**
```
Gateway timeout 10 s  →  API operation 30 s  →  3 retries × 20 s per attempt
```
The gateway gives up at 10 s while the API keeps working (and retrying) for a minute for a caller who left: wasted resources, duplicate effects.

**Correct configuration**
```
Gateway 10 s ≥ API budget 8 s ≥ retries (3 × ≤2 s + backoff) ≥ per-call 2 s ≥ DB command 1.5 s
```

### 4. CancellationToken Propagation

```csharp
[HttpPost("quotes")]
public async Task<IActionResult> Create(QuoteRequest req, CancellationToken ct)   // bound to HttpContext.RequestAborted
{
    using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
    cts.CancelAfter(TimeSpan.FromSeconds(8));                                       // operation budget
    var result = await _service.BuildQuoteAsync(req, cts.Token);                    // pass EVERYWHERE
    return Ok(result);
}
// Inside: await _http.GetAsync(url, token); await db.Items.ToListAsync(token); await Task.Delay(d, token);
```
- If the client disconnects, work stops (saves DB/CPU).
- **Cancellation is cooperative:** code that ignores the token isn't stopped. Pass it to every async call.
- **Careful:** for operations that **must complete** once started (finalizing a payment, committing business state), don't let a client disconnect cancel them midway: use a separate token (`CancellationToken.None` with its own timeout) *after the point of no return*, or hand the work to a background process.
- In consumers, tie the token to **application shutdown** and your processing timeout.

- **Familiar:** swap finish → station API → DB: budgets so the whole flow fits the app's 10 s UX limit.
- **New:** bank transfer: timeout must produce an **"unknown outcome → check status"** path, not a blind retry.

### 5. Checklist
Every outbound call has a timeout? Is the hierarchy consistent end to end? Is `ct` passed through all layers? Which operations must not be cancelled midway? Are DB `statement_timeout`s set for web workloads?

---

## 13.4 Fallback and Graceful Degradation

### 1. Problem
A dependency fails. Do you fail the entire request, or serve something useful?

### 2. Options

| Fallback | Example | Safe when | Dangerous when |
|----------|---------|-----------|----------------|
| **Cached data** | Last known station list | Data changes slowly, staleness is visible | Prices, balances, stock for purchase |
| **Default response** | "No recommendations" | Optional feature | Defaults that look like real results (fake "0 balance") |
| **Alternative provider** | Backup SMS gateway | Same semantics and fees acceptable | Different regulation, idempotency, or consistency semantics |
| **Disable non-critical feature** | Hide promotions banner | Feature is optional | Core flow depends on it |
| **Partial results** | Dashboard loads 4 of 5 widgets with a warning | Widgets independent | Partial totals presented as complete |
| **Queue for later** | Accept request, process when the dependency returns | Delay acceptable | User needs immediate confirmation |

```mermaid
flowchart TD
    A[Dependency fails] --> B{Is the feature core<br/>to the business operation?}
    B -- Yes --> C{Is a stale/approximate answer<br/>acceptable to the business?}
    C -- Yes --> D[Fallback + mark degraded]
    C -- No --> E[Fail clearly or queue for later]
    B -- No --> F[Degrade: hide/skip feature]
```

```csharp
public async Task<FraudScore> GetFraudScoreAsync(Order o, CancellationToken ct)
{
    try { return await _fraudApi.ScoreAsync(o, ct); }
    catch (Exception ex) when (ex is BrokenCircuitException or TimeoutRejectedException or HttpRequestException)
    {
        _metrics.FraudFallback.Add(1);
        _log.LogWarning(ex, "Fraud API unavailable; using fallback for {OrderId}", o.Id);
        return FraudScore.UnknownRequiresReview;      // explicit "unknown", never a fake "safe"
    }
}
```
**Business-correctness test:** *"If this fallback value were wrong, what is the worst that can happen?"* Charging the wrong price or approving unauthorized access is unacceptable; showing slightly old station availability is fine.

- **Familiar:** Station availability counts from cache when Redis/DB replica is lagging; but **battery unlock authorization never falls back to a guess**.
- **New:** Streaming platform: if the recommendation service is down, show "trending now"; if the DRM/license service is down, **don't** play protected content.

**Checklist:** fallback explicitly labeled/measured? Business sign-off on staleness? No security/money decisions made from fallbacks?

---

## 13.5 Bulkhead Isolation

### 1. Problem
One slow dependency (e.g., a partner API taking 30 s) consumes all threads, connections, or semaphore slots, so **unrelated** endpoints starve.

```mermaid
flowchart LR
    subgraph No bulkhead
        R1[All requests] --> P1[Shared pool 100]
        P1 --> S1[Slow partner API<br/>holds all 100]
        P1 -. starved .-> H1[Healthy endpoints]
    end
    subgraph With bulkheads
        R2[Partner calls] --> P2[Pool/limit 10] --> S2[Slow partner API]
        R3[Core calls] --> P3[Pool 80] --> H2[DB / healthy deps]
    end
```

### 2. Mental Model
Ship compartments: a leak floods one compartment, not the whole ship. **Give each dependency its own capacity limit.**

### 3. Techniques

| Technique | How | Example |
|-----------|-----|---------|
| **Bounded concurrency per dependency** | `SemaphoreSlim`/Polly concurrency limiter | max 10 concurrent partner calls |
| **Separate connection pools** | Different connection strings/`ApplicationName`/pool sizes | Reporting queries on a replica pool, OLTP on primary pool |
| **Separate worker queues/consumers** | One queue per message class or priority | OTP queue isolated from marketing queue |
| **Dedicated hosts/processes** | Run consumers apart from the API | Worker service deployment |
| **Per-dependency `HttpClient`** | Own handler, timeout, limits | Typed clients per provider |
| **Per-tenant limits** | Quotas | One noisy customer can't exhaust capacity |

```csharp
builder.Services.AddResiliencePipeline("partner-api", p => p
    .AddConcurrencyLimiter(permitLimit: 10, queueLimit: 20)           // bulkhead: reject beyond this
    .AddTimeout(TimeSpan.FromSeconds(3)));

// Or a minimal gate
private static readonly SemaphoreSlim PartnerGate = new(10);
if (!await PartnerGate.WaitAsync(TimeSpan.FromMilliseconds(200), ct)) return Result.Busy();   // fail fast, don't queue forever
try { /* call partner */ } finally { PartnerGate.Release(); }
```
- **Familiar:** the vendor station API gets its own limit, so a slow vendor can't stop swap *reads* or notification sends.
- **New:** e-commerce checkout: payment-gateway calls isolated from catalog browsing.
- **Trade-off:** underutilization (reserved capacity sits idle), more configuration; limits must be tuned from metrics.
- **Failure:** the limit is too low → artificial throttling; queue too large → latency hidden; semaphores without timeout → silent deadlock-like waiting.

---

## 13.6 Other Resilience Techniques

| Technique | Problem | Apply when | Trade-offs |
|-----------|---------|------------|-----------|
| **Rate limiting** | Clients/tenants overloading you; protecting downstream quotas | Public APIs, shared downstream with a quota | Throttles legitimate bursts; needs a fair algorithm (token bucket); global limits need Redis |
| **Load shedding** | Overload where doing everything makes everything fail | Queue/latency exceeds a threshold: reject low-priority work early (`503` + `Retry-After`) | Dropped work; must define priorities |
| **Backpressure** | Producers faster than consumers | Bounded queues/channels, prefetch limits, slow producers by blocking or rejecting | Needs the producer to cope (retry/slow down) |
| **Queue-based load leveling** | Spiky arrivals vs. steady capacity | Absorb bursts into a broker (Part 6) | Added latency, extra infrastructure |
| **Health checks** | Routing traffic to broken instances | Always: liveness/readiness separated | Overly strict readiness causes flapping/restart loops |
| **Graceful shutdown** | Deploy/scale-down kills in-flight work | Always: stop intake, drain, ack, close | Needs shutdown timeout ≥ longest unit of work |
| **Failover** | Primary dies | DB replicas, Redis Sentinel, broker quorum | Data loss window (RPO), split-brain risk |
| **Redundancy** | Single points of failure | ≥2 instances across zones | Cost, consistency complexity |
| **Retry with dead-letter handling** | Poison messages, persistent failures | Message processing | DLQ needs monitoring and a replay path |

```csharp
// ASP.NET Core built-in rate limiter (per instance) - partition by user
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("per-user", ctx => RateLimitPartition.GetTokenBucketLimiter(
        ctx.User.Identity?.Name ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new TokenBucketRateLimiterOptions { TokenLimit = 20, TokensPerPeriod = 10, ReplenishmentPeriod = TimeSpan.FromSeconds(1), QueueLimit = 0 }));
});
```
```csharp
// Graceful shutdown for hosted consumers
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(45));
// In ExecuteAsync: stop fetching on token cancel, await in-flight tasks, then ack/nack and close the channel.
```

**Load shedding vs. rate limiting vs. backpressure**

| | Triggered by | Applies to | Result |
|---|--------------|-----------|--------|
| Rate limit | Caller identity/quota | Per client | `429` |
| Load shedding | System load | Whole service, by priority | `503`, drop low priority |
| Backpressure | Full downstream buffer | Producer → consumer chain | Slow/reject producer |

**Checklist:** which dependencies have timeouts, breakers, limits? What is dropped first under overload? Does shutdown drain safely? Is the DLQ monitored with a replay path?

---

