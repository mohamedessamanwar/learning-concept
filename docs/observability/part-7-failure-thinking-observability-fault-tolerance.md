# Part 7 – Failure Thinking, Observability & Fault Tolerance

> **Related deep dives:** [Part 21 – Advanced Observability: Seeing Inside Scaled and Asynchronous Systems](part-21-advanced-observability-seeing-inside-scaled-and-asyn.md#part-21--advanced-observability-seeing-inside-scaled-and-asynchronous-systems), [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability)




> **The mindset:** before you ship any operation, ask **"What can fail here?"** at every line that crosses a boundary (network, disk, process, thread). Then decide what the code does in each case. Unhandled failure is a *decision you made by accident*.

---

## 7.1 The "What Can Fail Here?" Habit

### 1. Failure Map for One Operation

```mermaid
flowchart TD
    A[Client request] -->|network timeout, duplicate request| B[API]
    B -->|DB connection, pool exhausted, deadlock| C[(Database)]
    B -->|timeout, 5xx, rate limit| D[External API]
    B -->|down, slow, eviction| E[(Redis)]
    B -->|down, connection lost| F[[RabbitMQ / Kafka]]
    B -->|full, permission| G[File storage]
    B -->|bad payload, version mismatch| H[Serialization]
    B -->|process crash mid-operation| I[Partial transaction]
    B -->|two users, same resource| J[Concurrent requests]
```

| Failure point | Typical symptoms | Question to answer in code |
|---------------|------------------|----------------------------|
| Database connection | Timeouts, pool exhausted | Fail fast? Retry? Which errors are transient? |
| External API | Slow, 5xx, 429, partial data | Timeout? Retry (idempotent?) Fallback? Circuit breaker? |
| Redis | Timeout, eviction | Can I continue without it? |
| Broker | Publish fails | Outbox? Return error? |
| File storage | Upload fails mid-way | Is the DB record created before the file exists? |
| Serialization | Unknown field/enum, null | Tolerant reader? Version? |
| Network timeout | Unknown outcome: did it succeed? | **Idempotency**: safe to retry? |
| Partial transaction | Step 3 of 5 failed | Transaction? Compensation? |
| Concurrent requests | Race conditions, double spend | Locking, optimistic concurrency, unique constraint |
| Duplicate requests | Client retry, double click | Idempotency key |
| Process crash | State half-written | Atomic writes, outbox, resumable steps |

> **The hardest failure is the unknown outcome:** a timeout does *not* mean the operation failed. It may have succeeded. That is why safe retries require idempotency.

### 2. The Toolbox

| Tool | Problem it solves | Use when | Danger |
|------|-------------------|----------|--------|
| **Timeout** | Waiting forever; resources held | **Always** on every network call | Too short: false failures; too long: resource hogging |
| **CancellationToken** | Work continues after client left or shutdown began | Pass through every async call | Not honored by a buggy call = hanging |
| **Retry** | Transient errors (blip, 503, deadlock) | Idempotent ops, transient errors, with backoff + jitter + max attempts | Retry storms; duplicates; multiplies latency |
| **Circuit breaker** | Hammering a failing dependency | Dependency is down or slow repeatedly | Needs tuning; opens too eagerly/late |
| **Fallback** | Dependency failed but you can still serve something | Cached/default/partial data acceptable | Stale or wrong answers if misused |
| **Bulkhead** | One slow dependency exhausts all threads/connections | Isolate pools/concurrency per dependency | Extra config; underutilization |
| **Rate limiting** | Overload (own or downstream) | Protect your API and downstream limits | Legit users throttled |
| **Health checks** | Routing traffic to broken instances | Load balancers, orchestrators | Over-sensitive checks cause restart loops |
| **Graceful degradation** | Total outage when a non-core part fails | Core flow can work without optional features | Complexity of multiple modes |
| **Dead Letter Queue** | Poison messages blocking flow | Message processing | Becomes a graveyard if nobody watches it |

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failures exceed threshold
    Open --> HalfOpen: after break duration
    HalfOpen --> Closed: probe succeeds
    HalfOpen --> Open: probe fails
```
- **Closed:** calls flow normally. **Open:** calls fail immediately (no load on the sick dependency). **Half-open:** a few trial calls test recovery.

### 3. Implementation: A Resilient External Call

```csharp
builder.Services.AddHttpClient<IPricingClient, PricingClient>(c =>
{
    c.BaseAddress = new Uri(cfg["Pricing:BaseUrl"]!);
    c.Timeout = Timeout.InfiniteTimeSpan;                 // let the resilience pipeline own timeouts
})
.AddResilienceHandler("pricing", b =>
{
    b.AddTimeout(TimeSpan.FromSeconds(10));                                       // overall budget
    b.AddRetry(new HttpRetryStrategyOptions
    {
        MaxRetryAttempts = 3,
        BackoffType = DelayBackoffType.Exponential,
        UseJitter = true,
        ShouldHandle = args => ValueTask.FromResult(
            args.Outcome.Exception is HttpRequestException ||
            args.Outcome.Result?.StatusCode is >= HttpStatusCode.InternalServerError or HttpStatusCode.RequestTimeout)
    });
    b.AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
    {
        FailureRatio = 0.5, MinimumThroughput = 20,
        SamplingDuration = TimeSpan.FromSeconds(30), BreakDuration = TimeSpan.FromSeconds(15)
    });
    b.AddTimeout(TimeSpan.FromSeconds(3));                                        // per-attempt timeout
});
```

### 4. When Retries Are Dangerous

```mermaid
sequenceDiagram
    participant A as Our service
    participant P as Payment provider
    A->>P: Charge $50 (no idempotency key)
    P-->>A: ... timeout (but charge succeeded!)
    A->>P: RETRY: Charge $50
    P-->>A: 200 OK
    Note over A,P: Customer charged twice
```

| Retry safety | Examples | Rule |
|--------------|----------|------|
| **Safe** | `GET`, `PUT`, `DELETE` (idempotent), upserts, `SET status` | Retry freely on transient errors |
| **Safe with key** | Payments, order creation with idempotency key | Same key on every retry |
| **Unsafe** | `POST` that charges/sends/creates without a key | **Do not auto-retry**; surface failure or reconcile first |

- Retry only **transient** errors (timeouts, 503, 429 with `Retry-After`); never retry 400/401/404/validation.
- **Retry budgets/limits** matter: with 3 layers each retrying 3 times, one failure creates 27 calls (**retry amplification**). Retry at **one** layer.
- Make the **total** timeout smaller than the caller's timeout, so you don't retry for a caller that already gave up.

### 5. Graceful Degradation Example
Home screen needs: station list (core), promotions (optional), wallet balance (important).
- Promotions service down → hide promotions banner; **everything else works**.
- Wallet API slow → show cached balance with "last updated" marker.
- Station DB down → real error (this is core).

Decide **what is core** and **what is optional**, and code the optional parts to fail softly (fallback + timeout + short circuit).

### 6. Partial Failures in Multi-Step Operations

| Approach | How | When |
|----------|-----|------|
| **Single DB transaction** | All-or-nothing | All steps inside one database |
| **Reorder steps** | Do the irreversible/external step last | Reduce harm: validate and reserve first, charge last |
| **Saga (compensation)** | Each step has an "undo" (refund, release) | Multi-service workflows (Part 8) |
| **Outbox + idempotent steps** | Persist intent, process reliably, retry safe steps | Event-driven flows |
| **Reconciliation job** | Periodically compare systems and fix drift | Always worth having for payments |

### 7. Tricks & Tips
- **Write failure behavior in the PR description**: "If the pricing API times out → fallback to last known price for ≤ 10 min, else return 503."
- Make timeouts **explicit** everywhere: HTTP, DB command timeout, Redis, locks.
- Use `CancellationToken` from `HttpContext.RequestAborted` so abandoned requests stop consuming resources.
- Inject faults in tests (Polly chaos, toxiproxy) to check your assumptions.

### 8. When NOT to Add Resilience Machinery
Don't wrap everything in retry + breaker by default. Internal in-process calls, idempotency-unsafe operations, and calls where fast failure is better than delay don't need them. Each policy adds latency, configuration and surprising behavior.

---

## 7.2 Logging, Monitoring & Observability

### 1. The Problem
Production is slow or failing and all you have is "something is wrong." Without data you guess; with data you point at the bottleneck.

### 2. Logs vs. Metrics vs. Traces vs. Alerts

| Signal | Answers | Shape | Cost | Example |
|--------|---------|-------|------|---------|
| **Logs** | *What happened in this specific case?* | Discrete events with context | High volume, expensive to store | "Swap 123 failed: pricing API timeout after 10 s" |
| **Metrics** | *How is the system behaving overall?* | Aggregated numbers over time | Cheap, fast | p95 latency, error rate, queue depth |
| **Traces** | *Where did time go for this request across services?* | Tree of spans with timing | Medium (sampled) | API → DB 12 ms → Pricing API 1.4 s → Broker 3 ms |
| **Alerts** | *Who needs to act now?* | Condition on metrics/logs | Human attention | "p95 > 2 s for 5 min", "DLQ > 0" |

```mermaid
flowchart LR
    M[Metrics<br/>something is wrong] --> T[Traces<br/>where is it wrong]
    T --> L[Logs<br/>why exactly]
    M --> A[Alert fires first]
```
**Workflow:** alert (metric) → open traces for slow requests → find the slow span → read logs of that span.

### 3. Identifiers: Tie Everything Together

| ID | Scope | Purpose |
|----|-------|---------|
| **Trace ID / Correlation ID** | One request across all services | Join logs and spans of the same journey. Propagate via headers (`traceparent`) and **message headers** |
| **Span ID** | One operation within a trace | Timing breakdown |
| **Business operation ID** | A domain entity (SwapId, OrderId) | Search "everything that happened to swap X" |
| **Message ID** | One message | Dedupe and tracing through the broker |

```csharp
// Structured logging: properties, not string concatenation
using (_log.BeginScope(new Dictionary<string, object> { ["SwapId"] = swapId, ["UserId"] = userId }))
{
    _log.LogInformation("Finish swap started");
    // ...
    _log.LogInformation("Pricing response received in {ElapsedMs} ms with status {Status}", sw.ElapsedMilliseconds, status);
    _log.LogWarning("Retry {Attempt}/{Max} for {Dependency}", attempt, max, "pricing-api");
}
```
```json
{"ts":"2025-03-01T10:15:30Z","level":"Information","msg":"Pricing response received","SwapId":"b7c1...","TraceId":"4bf92f35...","ElapsedMs":412,"Status":200}
```
**Structured logs** can be filtered/aggregated by field (`SwapId`, `ElapsedMs`). String logs can only be grepped.

### 4. What to Log at Each Stage

| Stage | Log (INFO unless noted) | Include |
|-------|------------------------|---------|
| Operation started | "Finish swap started" | Business IDs, caller |
| External request sent | Target + operation (DEBUG for payload) | Dependency name, correlation ID |
| External response received | Status + duration | Elapsed ms, status |
| DB operation completed | Rows affected, duration (usually via metrics/tracing, not per-query logs) | Entity ID |
| Message published | Message ID, type, destination | Aggregate ID, outbox ID |
| Message consumed | Message ID, type, attempt | Queue, lag/age |
| Retry executed (WARN) | Attempt, delay, reason | Exception type |
| Operation failed (ERROR) | Exception + context, outcome | All IDs, what state was left |
| Operation completed | Outcome + total duration | Result summary |

**Don't log:** secrets, tokens, full card numbers, PII, giant payloads. **Don't log in tight loops** (one summary line per batch). Use log levels consistently so ERROR means someone should look.

### 5. Metrics That Matter (RED + USE)

| Method | Metrics | For |
|--------|---------|-----|
| **RED** (services) | **R**ate (req/s), **E**rrors (error rate), **D**uration (p50/p95/p99) | APIs, handlers, consumers |
| **USE** (resources) | **U**tilization, **S**aturation, **E**rrors | CPU, memory, DB connections, thread pool, disk |
| **Business** | swaps/min, failed payments, notifications delivered | The "is the product working" signal |

**Use percentiles, not averages.** An average of 200 ms can hide 5% of requests taking 6 seconds.

```csharp
// OpenTelemetry (traces + metrics): auto-instrument ASP.NET Core, HttpClient, EF Core, Npgsql
builder.Services.AddOpenTelemetry()
    .WithTracing(t => t.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation()
                       .AddNpgsql().AddSource("Swaps").AddOtlpExporter())
    .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddRuntimeInstrumentation()
                       .AddMeter("Swaps").AddOtlpExporter());

static readonly Meter Meter = new("Swaps");
static readonly Counter<long> Finished = Meter.CreateCounter<long>("swaps_finished_total");
static readonly Histogram<double> Duration = Meter.CreateHistogram<double>("swap_finish_duration_ms");
```

### 6. Finding a Bottleneck with Observability

**Scenario:** `POST /swaps/finish` p95 jumped from 300 ms to 3 s.

```mermaid
flowchart TD
    A[Alert: p95 latency high] --> B[Metrics: which endpoint?<br/>only /swaps/finish]
    B --> C[Metrics: resources<br/>CPU normal, DB connections near max]
    C --> D[Trace of slow request]
    D --> E[Spans: API 5ms → DB 40ms → Pricing API 2.7s]
    E --> F[Logs of Pricing span: timeouts + retries]
    F --> G[Root cause: pricing dependency degraded + 3 retries]
    G --> H[Fix: lower timeout, circuit breaker,<br/>fallback to cached price]
```
Without the trace you might have blamed the database. **Observability turns guessing into narrowing down.**

### 7. Alerting Principles
- **Alert on symptoms users feel** (error rate, latency, queue age), not every cause (CPU 80%).
- Every alert needs an **owner and a runbook**.
- Avoid alert fatigue: use thresholds with duration (`> 5 min`), severity levels.
- Examples worth having: error rate > X%, p95 > SLO, **DLQ not empty**, **outbox oldest pending > N min**, consumer lag growing, **no messages consumed for N min**, DB connection pool > 90%, disk > 85%, health check failing.

### 8. Health Checks

```csharp
builder.Services.AddHealthChecks()
    .AddNpgSql(cs, tags: new[] { "ready" })
    .AddRabbitMQ(tags: new[] { "ready" })
    .AddRedis(redisCs, tags: new[] { "ready" }, failureStatus: HealthStatus.Degraded);   // Redis is optional → Degraded
app.MapHealthChecks("/health/live", new() { Predicate = _ => false });                   // process is up
app.MapHealthChecks("/health/ready", new() { Predicate = r => r.Tags.Contains("ready") });
```
- **Liveness:** "restart me if false": keep it dumb.
- **Readiness:** "send me traffic if true": include critical dependencies.
- Don't fail readiness for **optional** dependencies, or a Redis blip takes down the whole fleet.

### 9. Tricks & Tips
- Propagate the **trace ID into message headers** and log it in consumers, so async flows remain traceable.
- Log **one summary** per request/message, plus warnings/errors. Debug logs are for temporary use.
- Add the **`SwapId` (business ID)** to every log in the flow. Support teams search by business ID.
- Sample traces (e.g., 5%) but keep 100% of errors/slow traces.
- Add **dashboards** for each flow *before* the incident.

### 10. When NOT to Over-Instrument
Don't log per-row inside big loops, don't create a metric per user ID (cardinality explosion), and don't alert on everything.

---

