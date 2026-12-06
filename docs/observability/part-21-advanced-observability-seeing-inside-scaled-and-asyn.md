# Part 21 – Advanced Observability: Seeing Inside Scaled and Asynchronous Systems

> **Related deep dives:** [Part 26 – .NET Runtime Internals: Garbage Collector, Memory, Thread Pool and Throughput Tuning](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#part-26--net-runtime-internals-garbage-collector-memory-thread-pool-and-throughput-tuning), [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 40 – CI/CD with GitHub Actions: From Pull Request to Production](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md#part-40--cicd-with-github-actions-from-pull-request-to-production)




> **The mindset:** at scale you cannot debug by reading code or attaching a debugger. You debug by **asking questions of telemetry**. Observability means your system can answer questions **you did not think of in advance**. Part 7.2 introduced logs, metrics, traces and alerts. This part shows how to design them for **high-volume, multi-service, asynchronous** systems, and how to use them to find bottlenecks.

---

## 21.1 Design Telemetry Before You Need It

### The Questions Telemetry Must Answer

| Question | Needs |
|----------|-------|
| Is the system healthy **for users** right now? | SLIs and SLOs (22.2) |
| Where did the time go for this slow request? | Distributed traces |
| What is the **trend** (getting slower, queue growing)? | Metrics with history |
| Why did **this** swap/order fail? | Logs keyed by business ID + trace ID |
| Is **async work keeping up**? | Queue depth/age, consumer lag, outbox lag |
| Which dependency is the bottleneck? | Per-dependency latency/error/saturation |
| Did the last deploy cause this? | Deploy markers on dashboards |

```mermaid
flowchart LR
    S[Services emit<br/>logs + metrics + traces<br/>via OpenTelemetry] --> C[OTel Collector<br/>batch, sample, redact, route]
    C --> M[(Metrics store)]
    C --> T[(Trace store)]
    C --> L[(Log store)]
    M --> D[Dashboards]
    M --> A[Alerts]
    T --> D
    L --> D
    A --> O[On-call + runbooks]
```
**Use a collector** between apps and backends: it centralizes batching, tail sampling, PII redaction, and lets you switch vendors without changing code.

---

## 21.2 SLIs, SLOs, and Error Budgets

### 1. Problem
"CPU is 80%" is not user pain. Without a definition of "good", every alert is opinion.

### 2. Definitions
- **SLI (indicator):** a measurable ratio, e.g., *good requests / total requests*.
- **SLO (objective):** target for the SLI over a window, e.g., 99.9% over 30 days.
- **Error budget:** `1 − SLO`; the amount of unreliability you may "spend" on releases and incidents.

### 3. Choose SLIs per Flow (not just per service)

| Flow | Availability SLI | Latency SLI | Freshness/completeness SLI |
|------|------------------|-------------|---------------------------|
| `POST /swaps/finish` (sync part) | Non-5xx / total | p95 under X ms | n/a |
| Swap finish end-to-end (async) | Swaps reaching `Completed` / swaps started | Time from `FinishRequested` to `Completed` | Stuck-in-progress count |
| Notification delivery | Delivered / sent | Enqueue → provider accepted | **Oldest queued message age** |
| Dashboard | Successful loads | p95 load time | **Data staleness** ("as of" age) |
| Outbox publisher | Published / created | Created → published | **Oldest pending outbox row age** |
| Telemetry ingestion | Accepted / received | Ingest → queryable | Lag per partition |

> Choose targets **with the business**, from what users actually need. Don't copy another company's numbers.

### 4. Alert on Burn Rate, Not Thresholds
A burn rate of 1 means you'd consume the whole error budget exactly at the end of the window. Fast burn = urgent.

| Alert | Windows (common pattern) | Meaning |
|-------|--------------------------|---------|
| **Page** (fast burn) | Short *and* long window both high (e.g., 5 min and 1 h) | Budget burning very fast: act now |
| **Ticket** (slow burn) | Longer windows (e.g., 6 h and 3 days) | Slow leak: fix during working hours |

Using two windows reduces noise: the long window proves it's real, the short window proves it's still happening.

```yaml
# Prometheus-style rule (illustrative metric names; adapt to your telemetry)
groups:
- name: swap-slo
  rules:
  - alert: SwapFinishFastBurn
    expr: |
      (sum(rate(http_server_requests_total{route="/swaps/finish",status=~"5.."}[5m]))
        / sum(rate(http_server_requests_total{route="/swaps/finish"}[5m])) > (14.4 * 0.001))
      and
      (sum(rate(http_server_requests_total{route="/swaps/finish",status=~"5.."}[1h]))
        / sum(rate(http_server_requests_total{route="/swaps/finish"}[1h])) > (14.4 * 0.001))
    for: 2m
    labels: { severity: page }
    annotations: { runbook: "https://runbooks/swaps-finish", summary: "Fast error-budget burn on swap finish" }
```
(`0.001` = a 99.9% SLO's allowed error ratio; `14.4` is a commonly used fast-burn multiplier for a 30-day window with 1-hour detection. Tune to your SLO policy.)

---

## 21.3 Distributed Tracing Across Async Boundaries

### 1. Problem
A request goes API → DB → outbox → broker → consumer → external API. HTTP auto-instrumentation stops at the broker, so traces **break** exactly where latency hides.

### 2. Mental Model
A trace is a tree of **spans**. Across a queue, the producer's span context must travel **inside the message headers**, and the consumer starts a new span as a **child** (single message) or **linked** span (batches).

```mermaid
sequenceDiagram
    participant API
    participant DB
    participant B as Broker
    participant W as Consumer
    participant X as External API
    Note over API,X: trace_id = 4bf9...
    API->>DB: span: db.insert (child of http span)
    API->>B: span: publish (inject traceparent into headers)
    B-->>W: message carries traceparent
    W->>X: span: process (child of publish span) → http.client span
```

### 3. Setup in .NET (OpenTelemetry)

```csharp
builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("swap-service", serviceVersion: typeof(Program).Assembly.GetName().Version?.ToString()))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation()
        .AddNpgsql()
        .AddRedisInstrumentation()
        .AddSource("Swaps.Messaging", "Swaps.Domain")           // your custom ActivitySources
        .SetSampler(new ParentBasedSampler(new TraceIdRatioBasedSampler(0.05)))   // head sampling example
        .AddOtlpExporter())
    .WithMetrics(m => m
        .AddAspNetCoreInstrumentation().AddHttpClientInstrumentation().AddRuntimeInstrumentation()
        .AddMeter("Swaps.Business", "Swaps.Messaging")
        .AddOtlpExporter());
builder.Logging.AddOpenTelemetry(o => { o.IncludeScopes = true; o.AddOtlpExporter(); });   // logs carry trace_id/span_id automatically
```

### 4. Propagating Context Through RabbitMQ

```csharp
static readonly ActivitySource Source = new("Swaps.Messaging");
static readonly TextMapPropagator Propagator = Propagators.DefaultTextMapPropagator;

// PRODUCER
using var activity = Source.StartActivity("swap.finished publish", ActivityKind.Producer);
var props = new BasicProperties { MessageId = msg.Id.ToString(), Headers = new Dictionary<string, object?>() };
Propagator.Inject(new PropagationContext(activity?.Context ?? default, Baggage.Current), props.Headers,
    (headers, key, value) => headers[key] = value);                       // adds traceparent / tracestate
activity?.SetTag("messaging.system", "rabbitmq");
activity?.SetTag("messaging.destination", exchange);
activity?.SetTag("swap.id", msg.SwapId);                                  // business ID on the span
await channel.BasicPublishAsync(exchange, routingKey, mandatory: true, props, body, ct);

// CONSUMER
var parent = Propagator.Extract(default, ea.BasicProperties.Headers, (headers, key) =>
    headers != null && headers.TryGetValue(key, out var v) && v is byte[] b
        ? new[] { Encoding.UTF8.GetString(b) } : Array.Empty<string>());
Baggage.Current = parent.Baggage;
using var span = Source.StartActivity("swap.finished process", ActivityKind.Consumer, parent.ActivityContext);
span?.SetTag("messaging.message.id", ea.BasicProperties.MessageId);
span?.SetTag("messaging.rabbitmq.redelivered", ea.Redelivered);
```
For **Kafka**, do the same with message headers (`Headers.Add("traceparent", ...)`). For **batch consumers**, create one processing span and add **span links** to each message's context instead of making all messages parents.

### 5. Sampling

| Strategy | How | Pros | Cons |
|----------|-----|------|------|
| **Head sampling** | Decide at trace start (e.g., 5%) | Cheap | May miss rare failures/slow traces |
| **Tail sampling** (in the Collector) | Decide after the trace completes: keep errors, slow traces, and a % of the rest | Keeps what matters | Collector needs memory, all spans of a trace must reach the same collector |
| **Always keep** | Errors, high-value flows (payments) | Debuggability | Cost |

### 6. Exemplars and Correlation
Attach **trace IDs to metric samples (exemplars)** so a spike on a latency histogram links directly to a slow trace. Log lines should contain `trace_id` and `span_id` (automatic with OTel logging) plus **business IDs** (`SwapId`, `OrderId`).

---

## 21.4 Metrics Design

### 1. Types and When to Use Them

| Type | Use for | Example |
|------|---------|---------|
| **Counter** | Things that only increase | `swaps_finished_total`, `messages_failed_total` |
| **Gauge** | Current value up/down | `queue_depth`, `db_pool_in_use`, `open_sse_connections` |
| **Histogram** | Latency/size distributions (percentiles) | `swap_finish_duration_seconds` |

### 2. Rules That Prevent Pain
- **Label cardinality:** labels (`route`, `status`, `dependency`) must have **bounded** values. **Never** label with `user_id`, `swap_id`, raw URLs, or error message text: cardinality explosion kills the metrics store. Put IDs in logs/traces.
- **Histograms over averages**; choose buckets around your SLO threshold.
- **Name consistently** with units (`_seconds`, `_bytes`, `_total`).
- **Measure at the boundaries:** every inbound request, every outbound dependency call, every message publish/consume.
- **Business metrics** next to technical ones (swaps/min, failed payments, notifications delivered).

```csharp
static readonly Meter Meter = new("Swaps.Business");
static readonly Counter<long> Finished = Meter.CreateCounter<long>("swaps_finished_total");
static readonly Histogram<double> E2E = Meter.CreateHistogram<double>("swap_finish_end_to_end_seconds", unit: "s");
static readonly ObservableGauge<long> OutboxPending =
    Meter.CreateObservableGauge("outbox_pending_messages", () => _outboxStats.PendingCount);

Finished.Add(1, new KeyValuePair<string, object?>("result", "success"));
E2E.Record((DateTimeOffset.UtcNow - msg.OccurredAt).TotalSeconds);      // event time → processed time (freshness!)
```

### 3. What to Measure per Component

| Component | Must-have signals |
|-----------|-------------------|
| **API / handlers** | Rate, errors, p50/p95/p99 duration per route; in-flight requests; request size; rate-limit rejections |
| **.NET runtime** | `% time in GC`, gen2 count, heap size, **thread pool queue length and thread count**, exceptions/s, lock contention |
| **HTTP clients** | Per-dependency duration, errors, retries, timeouts, breaker state, open connections |
| **DB (app side)** | Pool in-use/idle/wait time, command duration, timeouts, retries |
| **Workers/consumers** | Messages/s, processing duration, failures, retries, DLQ count, in-flight, **end-to-end latency (publish → processed)** |
| **Outbox** | Pending count, **oldest pending age**, publish failures |

---

## 21.5 Logs at Scale

| Practice | Why |
|----------|-----|
| **One structured event per significant step**, JSON, stable field names | Queryable and aggregatable |
| **Always include** `trace_id`, `span_id`, service, version, environment, and business IDs | Joins logs to traces and entities |
| **Levels mean something:** ERROR = needs a human; WARN = degraded but handled; INFO = business milestones; DEBUG = off in prod by default (or sampled) | Controls cost and noise |
| **Sample or aggregate** high-frequency logs (one summary per batch, not per row) | Volume and cost |
| **Redact PII/secrets** at the source and in the Collector | Compliance and security |
| **Log decisions** ("fallback used", "retry 2/3", "message deduplicated") | These explain behavior that metrics only count |
| **Don't use logs as metrics** for high-rate counts | Expensive and slow |

```csharp
_log.LogInformation("Swap finish completed {SwapId} {StationId} {CostTotal} {ElapsedMs} {Retries}",
    swap.Id, swap.StationId, swap.CostTotal, sw.ElapsedMilliseconds, attempts);
```

---

## 21.6 Database Observability (PostgreSQL)

### 1. What to Watch

| Area | Signal | Where |
|------|--------|-------|
| **Slow/expensive queries** | Total time, mean time, calls, rows | `pg_stat_statements` |
| **What is running now / waiting on what** | State, wait events, query text, duration | `pg_stat_activity` |
| **Locks and blocking** | Blocked vs. blocking sessions | `pg_locks` + `pg_stat_activity` |
| **Cache efficiency** | Buffer cache hit ratio, disk reads | `pg_statio_*`, `pg_stat_database` |
| **Replication** | Lag by replica | `pg_stat_replication`, replica replay timestamp |
| **Bloat/vacuum** | Dead tuples, last autovacuum | `pg_stat_user_tables` |
| **Connections** | Count by state/app | `pg_stat_activity` |
| **Index usage** | Unused or missing indexes | `pg_stat_user_indexes` |
| **Plans** | Plan regressions, slow plans | `auto_explain`, `EXPLAIN (ANALYZE, BUFFERS)` |

```sql
-- Top queries by total time (enable the pg_stat_statements extension)
SELECT queryid, calls, round(total_exec_time::numeric,1) AS total_ms,
       round(mean_exec_time::numeric,2) AS mean_ms, rows,
       left(query, 120) AS query
FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20;

-- What is waiting, and on what?
SELECT pid, state, wait_event_type, wait_event, now() - xact_start AS xact_age, left(query, 100)
FROM pg_stat_activity WHERE state <> 'idle' ORDER BY xact_age DESC NULLS LAST;

-- Who blocks whom
SELECT blocked.pid AS blocked_pid, blocking.pid AS blocking_pid,
       left(blocked.query, 80) AS blocked_query, left(blocking.query, 80) AS blocking_query
FROM pg_stat_activity blocked
JOIN pg_stat_activity blocking ON blocking.pid = ANY(pg_blocking_pids(blocked.pid));

-- Replication lag (run on the primary)
SELECT application_name, state, write_lag, flush_lag, replay_lag FROM pg_stat_replication;

-- Tables with many dead tuples (vacuum pressure)
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum FROM pg_stat_user_tables ORDER BY n_dead_tup DESC LIMIT 20;

-- Sessions stuck "idle in transaction" (holding locks / blocking vacuum)
SELECT pid, now() - state_change AS idle_for, left(query, 80) FROM pg_stat_activity WHERE state = 'idle in transaction';
```
**Link DB to app:** set `ApplicationName` per service in the connection string so `pg_stat_activity` shows who is connected; use `SET statement_timeout`/`lock_timeout` for web workloads; use sqlcommenter-style trace tags if supported.

---

## 21.7 Observing Redis, RabbitMQ and Kafka

### Redis

| Signal | Meaning | Why it matters |
|--------|---------|----------------|
| `used_memory` vs `maxmemory`, `evicted_keys` | Memory pressure, early evictions | Cache churn, misses spike |
| Keyspace hit ratio (`keyspace_hits/(hits+misses)`) | Cache effectiveness | Low ratio = cache not helping |
| Command latency / `SLOWLOG` / latency monitor | Slow commands (`KEYS`, big hash ops) | Single-threaded command execution: one slow command stalls all |
| `connected_clients`, `blocked_clients`, `rejected_connections` | Connection health | Exhaustion |
| `instantaneous_ops_per_sec`, network bytes | Load | Capacity |
| Replication offset/lag, failovers, `rdb_last_bgsave_status`, AOF status | Durability/HA | Data loss window |
| `mem_fragmentation_ratio`, big keys (`--bigkeys`/`MEMORY USAGE`) | Memory efficiency, hot spots | Large keys cause latency spikes |
| **Client-side:** timeouts, reconnect count, multiplexer state | App-observed health | Redis can look fine while clients time out |

### RabbitMQ

| Signal | Meaning | Action |
|--------|---------|--------|
| **Messages ready** vs. **unacked** | Backlog vs. in-flight | Ready growing = consumers too slow/too few; unacked high = prefetch too large or slow handlers |
| **Oldest message age** (via app timestamp or plugin/metrics) | Real delay seen by users | Better alert than depth alone |
| Publish rate vs. ack/deliver rate | Balance | Persistent gap = growing backlog |
| Consumer count, **consumer utilisation** | Are consumers actually busy/able to take messages | 0 consumers = outage |
| Redeliveries, nack/reject rate | Failures/poison messages | Investigate and DLQ |
| DLQ depth | Permanent failures | **Alert when > 0** |
| Memory/disk alarms, flow control | Broker protecting itself (publishers get blocked) | Capacity, retention, queue limits |
| Connections/channels count & churn | Leaks (channel per message) | Fix client usage |
| Quorum queue leader/followers health, partitions | Cluster health | Network partitions |

### Kafka

| Signal | Meaning | Action |
|--------|---------|--------|
| **Consumer lag per partition** (and lag growth rate) | How far behind each group is | Scale consumers (≤ partitions), speed handler, check hot partitions |
| Lag in **time** (record age), not just offsets | User-visible delay | Alert on age |
| Under-replicated partitions, ISR shrink/expand, offline partitions | Replication health | Broker/disk/network problem |
| Produce/fetch request latency, error rates | Broker performance | Capacity, disk, network |
| Rebalances count/duration, consumer group state | Instability: processing pauses during rebalance | Tune session/heartbeat/poll settings, static membership |
| Partition skew (bytes/messages per partition) | Hot keys | Better keys/partitioning |
| Disk usage, retention vs. log size | Capacity | Retention policy/storage |
| Producer: retries, batch size, buffer exhaustion, delivery errors | Client health | Tune `linger.ms`, batch, acks |

---

## 21.8 Dashboards That Help During an Incident

```mermaid
flowchart TD
    L1[Level 1: Service health<br/>SLO burn, request rate, errors, p95, saturation] --> L2
    L2[Level 2: Dependencies<br/>per-dependency latency, errors, breaker state, queue age] --> L3
    L3[Level 3: Resources<br/>CPU, memory, GC, threads, pools, DB waits, Redis, broker] --> L4
    L4[Level 4: Business flows<br/>swaps started/completed/stuck, notifications by status]
```

**Design rules**
- **Top row = the SLO view** (what users feel). Details below.
- **Same time range and shared variables** (service, environment, version) across panels.
- **Deploy and config-change markers** on every time series.
- **Compare to the same time last week** for periodic traffic.
- One dashboard per **flow** (swap lifecycle, notification pipeline, outbox/consumers) in addition to per service.
- Show **rates, errors, duration** and **queue depth AND age** side by side.

---

## 21.9 Alert Design

| Principle | Practice |
|-----------|----------|
| **Alert on symptoms** | Error-budget burn, p95 above SLO, oldest message age, DLQ > 0, outbox age |
| **Use cause alerts sparingly** | CPU, disk, connection pool: as warnings/tickets unless they predict an outage |
| **Every page has a runbook** | First checks, dashboards, common causes, mitigations, escalation |
| **Severity levels** | Page (user impact now) / ticket (needs fixing soon) / info |
| **Avoid flapping** | `for:` durations, multi-window rules, hysteresis |
| **Alert on absence** | "No messages consumed for N min", "no heartbeat from scheduler" |
| **Own it** | Routing to the owning team; review noisy alerts monthly |

| Useful alerts for this document's systems | Type |
|-------------------------------------------|------|
| Error-budget fast burn on key endpoints | Page |
| Oldest outbox pending age above threshold | Page/ticket |
| DLQ depth > 0 for N minutes | Ticket (page for critical queues) |
| Queue oldest-message age above SLO | Page |
| Kafka consumer lag growing for N minutes | Ticket/page |
| Consumer count = 0 while queue non-empty | Page |
| Replica lag above threshold | Ticket/page |
| DB pool wait time rising / near exhaustion | Ticket |
| Redis evictions or memory near limit | Ticket |
| Circuit breaker open for N minutes | Ticket/page |
| Autoscaler at max replicas for N minutes | Ticket |

---

## 21.10 Finding the Bottleneck: Signature Table

| Telemetry signature | Likely cause | Confirm with | Typical fix |
|---------------------|--------------|--------------|-------------|
| Latency ↑, app CPU low, DB active sessions high | DB saturated or slow queries | `pg_stat_statements`, plans | Indexes/queries, caching, replicas |
| Latency ↑, app CPU low, DB idle, thread pool queue ↑ | Thread-pool starvation (blocking calls) | `dotnet-counters`, stacks | Remove sync-over-async |
| Latency ↑ only for requests touching dependency X | Slow dependency | Trace spans for X | Timeout, breaker, bulkhead, cache |
| Pool wait time ↑, DB CPU normal | Connections held too long or too few | Pool metrics, `idle in transaction` | Shorter scopes, pool sizing, PgBouncer |
| Errors ↑ right after deploy | Bad release/config | Deploy markers, version label | Roll back, canary |
| Queue depth ↑, consumer CPU low, DB busy | Consumer limited by DB | DB waits, batch size | Batch, index, reduce concurrency |
| Queue depth ↑, consumers idle | Messages not delivered to consumers (prefetch/ordering/`single active consumer`) or consumer stuck | Consumer utilisation, unacked | Fix stuck handler, tune prefetch |
| Kafka lag only on one partition | Hot key or slow message | Partition skew, handler traces | Key redesign, isolate poison message |
| Cache hit ratio ↓ + DB load ↑ | Eviction/expiry wave/stampede | Redis evictions, key TTL distribution | Jitter, single-flight, memory |
| Periodic spikes at the same minute | Cron job, TTL alignment, batch | Timeline correlation | Stagger, jitter |
| Memory ↑ steadily, GC time ↑ | Leak or unbounded buffer | `dotnet-gcdump`, heap | Fix retention, bounded queues, streaming |
| Retries ↑ then everything slows | Retry storm | Retry metrics | Backoff, breaker, budgets |

### The Investigation Loop

```mermaid
flowchart TD
    A[Alert or user report] --> B[Scope: which flow, which users,<br/>since when, what changed?]
    B --> C[Metrics: rate / errors / duration<br/>which tier, which dependency?]
    C --> D[Traces: pick slow or failed examples<br/>find the slow span]
    D --> E[Logs: by trace_id / business ID<br/>read the explanation]
    E --> F[Hypothesis → verify with a second signal]
    F --> G[Mitigate first: roll back, shed load, disable feature, scale]
    G --> H[Root cause + prevention + new alert if missed]
```
**Mitigate before you fully understand** when users are hurting. Then investigate calmly with the preserved telemetry.

---

## 21.11 Observing Asynchronous Flows End to End

Async hides failure: an HTTP `202` looks successful while the real work is stuck. Track the **lifecycle**, not only the request.

| Technique | What it tells you |
|-----------|------------------|
| **End-to-end latency** = `processed_at − event.occurred_at` recorded at the consumer | True user-visible delay including queueing |
| **Oldest message age** per queue/partition | Backlog impact |
| **Outbox lag** (oldest pending) | Is publishing healthy? |
| **Stuck-entity query** (`status='in_progress' AND updated_at < now() - interval ...`) as a metric | Business flows that silently stalled |
| **Saga/flow state table** with step timestamps | Where each business operation is right now |
| **Trace links** across batches/retries | Connect producer and consumer even when not parent/child |
| **Retry and DLQ counters per message type** | Failure concentration |
| **Synthetic transactions** (canary swap/order every minute) | Detects breakage before users do |

```sql
-- Stuck swaps as a gauge exported to metrics
SELECT count(*) FROM swaps WHERE status = 'in_progress' AND updated_at < now() - interval '10 minutes';
```

---

## 21.12 Cost, Cardinality, Retention, and Privacy

| Concern | Guidance |
|---------|----------|
| **Metric cardinality** | Bounded labels only; review new labels in PRs |
| **Trace volume** | Tail-sample: keep errors/slow, sample the rest |
| **Log volume** | Levels, sampling, no per-row logging; shorter retention for DEBUG |
| **Retention tiers** | Hot (days) for debugging, cold (months) for compliance/trends |
| **PII/secrets** | Redact in code and in the Collector; never log tokens, full card numbers, raw personal data |
| **Telemetry overhead** | Measure it; instrumentation must not become the bottleneck |
| **Failure of telemetry** | Exporters must be non-blocking with bounded buffers; app must keep working if the backend is down |

## 21.13 Checklist
- Do I have SLIs/SLOs for each important **flow**, including async freshness?
- Does the trace survive **every** boundary (HTTP, broker, background job)?
- Are labels bounded and business IDs only in logs/traces?
- Can I see per-dependency latency, pool usage, queue **age**, lag, outbox age, and stuck entities?
- Do alerts map to user pain, with runbooks and burn-rate rules?
- Are deploys and config changes visible on graphs?
- Is telemetry redacted, sampled, and non-blocking?

---

