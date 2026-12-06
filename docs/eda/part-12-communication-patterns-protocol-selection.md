# Part 12 – Communication Patterns & Protocol Selection

> **Related deep dives:** [Part 31 – Real-Time Delivery Lab: WebSocket vs. Server-Sent Events (and the Alternatives)](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#part-31--real-time-delivery-lab-websocket-vs-server-sent-events-and-the-alternatives), [Part 33 – TCP Connections, Connection Pools, Channels and Multiplexing](../runtime/part-33-tcp-connections-connection-pools-channels-and-multip.md#part-33--tcp-connections-connection-pools-channels-and-multiplexing), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability)




> **The mindset:** a communication mechanism is a contract about **who starts the conversation, whether anyone waits, whether a connection stays open, and what happens when it breaks.** Pick by answering those four questions, not by fashion. **Start with the simplest suitable option (usually plain REST), and add complexity only for a named reason.**

> **Examples convention (Part 18):** each concept gets a **Familiar** example (EV swapping / your stack) and a **New** example (another domain), followed by what is the same and what differs.

---

## 12.1 How to Choose the Right Communication Pattern

### 1. Problem
Teams pick a protocol first ("let's use WebSockets") and discover later that connections drop behind proxies, scaling needs sticky routing, and missed messages can't be replayed. The protocol must follow the **interaction shape**.

### 2. Mental Model: Four Questions

```mermaid
flowchart TD
    A[Interaction] --> B{Who initiates?<br/>client / server / third party}
    B --> C{Does the initiator wait<br/>for the result?}
    C --> D{One message, a stream,<br/>or two-way conversation?}
    D --> E{What if the link breaks<br/>mid-way?<br/>lost / replayed / resumed}
```

### 3. The Options at a Glance (the ten questions)

| # | Question | REST | gRPC | Webhook | SSE | WebSocket | Message broker | Long polling | Background worker |
|---|----------|------|------|---------|-----|-----------|----------------|--------------|-------------------|
| 1 | Problem solved | Standard request/response over HTTP | Fast typed internal RPC + streaming | External system notifies you of events | Server pushes events to a browser/client | Two-way real-time messaging | Decouple, buffer, guarantee async work | Near-real-time push where nothing else is available | Run work outside the request or on a schedule |
| 2 | Who initiates | Client | Client (or either in streaming) | **Remote provider** | Client opens; **server** sends | Client opens; either sends | Producer → consumer pulls/gets pushed | Client | Scheduler/queue triggers it |
| 3 | Sync/async | Sync (can return 202 for async) | Sync (streams are ongoing) | Async (fire at your endpoint) | Async stream | Async stream | Async | Quasi-sync | Async |
| 4 | Direction | One request → one response | Unary, server/client/bidi streaming | One-way (provider → you) | One-way (server → client) | Bidirectional | One-way per queue (can be paired) | One-way (server → client) | n/a |
| 5 | Persistent connection? | No (short-lived, pooled) | Yes (long-lived HTTP/2 multiplexed) | No | **Yes** | **Yes** | Yes (AMQP/Kafka connection) | Repeated held requests | n/a |
| 6 | If interrupted | Client retries (idempotency!) | Call fails with status; reconnect automatically; retry per policy | Provider retries on its schedule | Client auto-reconnects with `Last-Event-ID`; **you** supply replay | You must reconnect and resync; **no built-in replay** | Unacked messages redelivered; durable | Client re-polls | Job retried or resumed per design |
| 7 | Latency | RTT per call | Low (binary, multiplexed) | Provider-dependent; seconds typical | Low (push) | Lowest (push both ways) | ms to seconds (queueing) | Medium | Not for latency-sensitive work |
| 8 | Scales via | Stateless horizontal | Horizontal; needs L7/client-side LB | Stateless endpoint + queue behind it | Connection count per instance; fan-out via Redis/broker | Same + sticky/state concerns | Consumers/partitions | Many held requests: costly | More workers |
| 9 | Infra needs | Any | HTTP/2 end-to-end, gRPC-aware proxies | Public HTTPS endpoint, secrets | Proxies must allow streaming/long timeouts | Proxies with WebSocket support | Broker cluster + ops | Web server tolerant of held requests | Host/scheduler |
| 10 | Avoid when | Need server push; very chatty internals | Browser clients without gRPC-Web; simple public APIs | You need to pull on your schedule or provider lacks webhooks | Need client→server streaming; binary-heavy | One-way push is enough; infra can't hold sockets | Need immediate response; simple low-volume sync is fine | You can use SSE/WebSocket | Result needed within the request |

### 4. Scenario Mapping

| Scenario | Familiar example | New example | Recommended start |
|----------|------------------|-------------|-------------------|
| Angular → ASP.NET Core | Station list, start swap | Product catalog + checkout | **REST** (JSON over HTTPS) |
| Microservice A → B | Swap service asks Billing for tariff | Order service asks Inventory for stock | **REST** first; **gRPC** if call volume/latency/typing justify it; **events** when A doesn't need an answer |
| External provider → my backend | Station vendor callback | Payment gateway "payment succeeded" | **Webhook** → verify → ack → queue |
| Backend → frontend notifications | Swap progress to app | Order tracking, ride ETA | **SSE** (one-way) or WebSocket (two-way) |
| Backend → background consumer | Outbox → RabbitMQ → billing worker | Video upload → transcoding workers | **Broker + worker** |
| Real-time device progress | Battery charge % on screen | Uber-like driver location, IoT telemetry | **SSE/WebSocket** to client; **broker/stream** from devices |
| Long-running operations | Finish swap + settlement | Video transcoding, bank statement export | **202 + job + progress via SSE/polling/webhook** |

---

## 12.2 REST vs. gRPC vs. Webhooks vs. SSE vs. WebSockets

### 12.2.1 REST (baseline)

- **Strengths:** universal tooling, cacheable (`GET`), human-readable, easy to debug, works through every proxy.
- **Weakness:** one response per request; no server push; JSON is bigger/slower than Protobuf; chatty clients multiply round trips.
- **Failure behavior:** timeouts leave the outcome **unknown** → idempotency keys for `POST`.
- **Rule:** the default for public and browser-facing APIs.

### 12.2.2 gRPC

**What it is:** RPC over **HTTP/2** with **Protobuf** (binary, schema-first).

| Feature | Meaning | Use |
|---------|---------|-----|
| **HTTP/2 multiplexing** | Many concurrent calls over one TCP connection | Fewer connections, lower overhead |
| **Protobuf** | Compact binary, generated typed clients, versionable by field numbers | Smaller payloads, strict contracts |
| **Unary** | One request → one response | Normal calls |
| **Server streaming** | One request → stream of responses | Progress feeds, large result sets in chunks |
| **Client streaming** | Stream of requests → one response | Uploads, telemetry batches |
| **Bidirectional streaming** | Both sides stream | Chat-like, live sync between services |
| **Deadlines** | Per-call time budget propagated downstream | Timeout hierarchy (Part 13.3) |

**Connection management and load balancing (the trap):** gRPC keeps **one long-lived HTTP/2 connection** and multiplexes calls on it. A classic **L4 load balancer** balances *connections*, not *calls*, so all traffic may stick to one backend pod.
- Fix with an **L7/gRPC-aware** balancer (Envoy, service mesh), or **client-side load balancing** (DNS/headless service with round-robin), and periodic connection recycling (`MaxConnectionAge`).
- Reuse the `GrpcChannel` (singleton); creating one per call destroys the benefit.

```protobuf
syntax = "proto3";
service Tariffs {
  rpc GetTariff (TariffRequest) returns (TariffReply);            // unary
  rpc StreamUpdates (TariffRequest) returns (stream TariffUpdate); // server streaming
}
message TariffRequest { string station_id = 1; }
message TariffReply   { string station_id = 1; double price_per_kwh = 2; }
message TariffUpdate  { string station_id = 1; double price_per_kwh = 2; int64 version = 3; }
```
```csharp
// Client: one channel, deadlines, built-in retry policy for idempotent calls only
builder.Services.AddGrpcClient<Tariffs.TariffsClient>(o => o.Address = new Uri("https://billing:5001"))
    .ConfigureChannel(o => o.ServiceConfig = new ServiceConfig
    {
        MethodConfigs = { new MethodConfig
        {
            Names = { MethodName.Default },
            RetryPolicy = new RetryPolicy
            {
                MaxAttempts = 3, InitialBackoff = TimeSpan.FromMilliseconds(200),
                MaxBackoff = TimeSpan.FromSeconds(2), BackoffMultiplier = 2,
                RetryableStatusCodes = { StatusCode.Unavailable }   // transient only
            }
        }}
    });

var reply = await client.GetTariffAsync(new TariffRequest { StationId = id },
    deadline: DateTime.UtcNow.AddSeconds(2), cancellationToken: ct);
```
- **Familiar:** Swap service → Billing for tariffs (high frequency, internal, typed contract).
- **New:** Ride-sharing: Matching service ↔ Pricing service doing thousands of fare quotes per second.
- **Same:** internal, latency-sensitive, strongly typed. **Different:** ride matching may use bidirectional streaming for live driver updates.
- **Avoid when:** browsers must call it directly (needs gRPC-Web), public APIs that need curl-friendliness, or call volume is low and REST is already fine.

### 12.2.3 Webhooks

**Problem:** an external system knows when something happened; polling it wastes calls and adds delay.

```mermaid
sequenceDiagram
    participant PG as Payment Provider
    participant API as My Webhook Endpoint
    participant DB as DB (inbox)
    participant MQ as RabbitMQ
    participant W as Worker
    PG->>API: POST /webhooks/payments (signature header, event id)
    API->>API: Verify signature + timestamp
    API->>DB: INSERT inbox(event_id) ON CONFLICT DO NOTHING
    API->>MQ: Enqueue (or outbox)
    API-->>PG: 200 OK  (fast: only "received")
    MQ->>W: PaymentEvent
    W->>DB: Apply business effect idempotently
```

| Topic | Practice |
|-------|---------|
| **Callback URL** | Stable HTTPS endpoint; version the path; separate per provider |
| **Authentication** | **HMAC signature** over the raw body with a shared secret + timestamp (reject old timestamps to stop replay); optionally IP allow-list/mTLS. Never trust payload fields without verification |
| **Acknowledgment** | Return `2xx` **only after the event is durably accepted** (stored/queued), then process asynchronously. A `200` means "received", **not** "business operation finished" |
| **Fast response** | Providers time out in seconds. Don't do heavy work inline |
| **Duplicate delivery** | Providers retry on timeouts/5xx → duplicates are normal → dedupe by **event ID** (inbox) |
| **Retry behavior** | Providers retry with their own schedule (minutes to days). Return `5xx` to request a retry, `2xx` to stop it; return `4xx` for permanently invalid |
| **Ordering** | **Not guaranteed**: handle out-of-order via version/state checks (Part 6.11) |
| **Idempotency** | Apply effects with unique constraints on provider event/transaction IDs |
| **Missing events** | Provider may fail permanently: schedule **reconciliation** (poll provider API) |

```csharp
[HttpPost("webhooks/payments")]
public async Task<IActionResult> Receive(CancellationToken ct)
{
    Request.EnableBuffering();
    using var ms = new MemoryStream();
    await Request.Body.CopyToAsync(ms, ct);
    var raw = ms.ToArray();                                   // verify the RAW bytes, not re-serialized JSON

    if (!_verifier.IsValid(raw, Request.Headers["X-Signature"], Request.Headers["X-Timestamp"]))
        return Unauthorized();

    var evt = JsonSerializer.Deserialize<PaymentWebhook>(raw)!;

    var accepted = await _inbox.TryRegisterAsync(evt.EventId, "payments-webhook", raw, ct);   // unique key
    if (accepted) await _outbox.EnqueueAsync(new ProcessPaymentEvent(evt.EventId), ct);         // durable handoff

    return Ok();                                              // already-seen duplicates also get 200
}
```
```csharp
// Signature verification: constant-time comparison
var expected = HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes($"{timestamp}.") .Concat(raw).ToArray());
var ok = CryptographicOperations.FixedTimeEquals(expected, Convert.FromHexString(signatureHex));
```
- **Familiar:** the station vendor calls back "unlock confirmed" → you update `OperationRequest`.
- **New:** a payment gateway sends `payment.succeeded` → you mark the order paid.
- **Same:** third party initiates, duplicates and reordering possible. **Different:** money amplifies the need for signature verification, reconciliation and unique constraints.
- **Avoid when:** you can't expose a public endpoint, the provider lacks reliable retries (add polling), or you need results synchronously.

### 12.2.4 Server-Sent Events (SSE)

**What it is:** a normal HTTP response that stays open; the server writes `text/event-stream` lines. Browser `EventSource` handles **automatic reconnect** and sends **`Last-Event-ID`**.

```
id: 1042
event: swap-progress
data: {"swapId":"b7c1","step":"BatteryUnlocked","percent":60}

: heartbeat comment
```

| Topic | Practice |
|-------|---------|
| **Direction** | Server → client only. Client actions go through normal REST calls |
| **Persistent connection** | One open HTTP connection per client (per tab!). Count them for capacity |
| **Heartbeats** | Send a comment line (`: ping`) every 15 to 30 s so proxies/load balancers don't close an "idle" connection and clients detect dead links |
| **Reconnection** | Browser reconnects automatically (`retry:` field controls delay). The **server must handle resumption** |
| **`Last-Event-ID`** | On reconnect, the browser sends the last `id` it saw. Server replays everything after it |
| **Event replay** | Requires **stored events**: keep a short per-stream buffer (Redis Stream) keyed by increasing IDs |
| **Multiple instances** | The client may reconnect to a **different** instance → state must not live in one process: use Redis Streams/Pub-Sub or a broker as the shared source |
| **Proxy/LB timeouts** | Disable response buffering, raise idle/read timeouts (e.g., NGINX `proxy_buffering off`, `proxy_read_timeout`), heartbeats keep it alive |

```mermaid
sequenceDiagram
    participant W as Background Worker
    participant R as Redis Stream (swap:b7c1:events)
    participant S as SSE Controller (instance 2)
    participant A as Angular Client
    W->>R: XADD (id 1042-0, step=BatteryUnlocked)
    A->>S: GET /swaps/b7c1/events (Last-Event-ID: 1041-0)
    S->>R: XRANGE from 1041-0 (replay missed)
    R-->>S: 1042-0
    S-->>A: id:1042-0 data:{...}
    loop live
        S->>R: XREAD BLOCK 15000 from last id
        R-->>S: new events or timeout
        S-->>A: events / heartbeat
    end
    Note over A,S: Connection drops → EventSource reconnects with Last-Event-ID → replay
```

```csharp
[HttpGet("swaps/{id}/events")]
public async Task Stream(Guid id, CancellationToken ct)
{
    Response.Headers.ContentType = "text/event-stream";
    Response.Headers.CacheControl = "no-cache";
    Response.Headers["X-Accel-Buffering"] = "no";                       // NGINX: don't buffer

    var lastId = Request.Headers["Last-Event-ID"].FirstOrDefault() ?? "0-0";
    var key = $"swap:{id}:events";

    while (!ct.IsCancellationRequested)
    {
        var entries = await _redis.StreamReadAsync(key, lastId, count: 50);   // use blocking read via XREAD BLOCK in prod
        if (entries.Length == 0)
        {
            await Response.WriteAsync(": ping\n\n", ct);                    // heartbeat
            await Response.Body.FlushAsync(ct);
            await Task.Delay(TimeSpan.FromSeconds(1), ct);
            continue;
        }
        foreach (var e in entries)
        {
            await Response.WriteAsync($"id: {e.Id}\nevent: {e["type"]}\ndata: {e["json"]}\n\n", ct);
            lastId = e.Id.ToString();
        }
        await Response.Body.FlushAsync(ct);
    }
}
```
- **Redis Streams as the buffer:** cap length (`XADD ... MAXLEN ~ 1000`) and set key expiry; replay is only as long as retention. Beyond that, the client must **refetch full state via REST** ("snapshot + stream" pattern).
- **Familiar:** Angular shows live swap progress from worker events.
- **New:** order-tracking page ("packed → shipped → out for delivery"), or a video platform's upload/transcode progress.
- **Same:** one-way progress feed to a browser, resumable. **Different:** the e-commerce feed can lag seconds; swap progress at a station may need tighter freshness and a fallback "refresh state" button.
- **Avoid when:** client must also stream data to server, you need binary framing, thousands of connections per instance without capacity planning, or infrastructure can't keep connections open.

### 12.2.5 WebSockets

**What it is:** after an HTTP upgrade, one persistent **full-duplex** TCP connection; either side sends frames anytime.

| Topic | Notes |
|-------|-------|
| **Connection state** | Server holds per-connection state (user, subscriptions) in memory → affects scaling |
| **Scaling** | Connections are pinned to an instance; to broadcast across instances use a **backplane** (Redis pub/sub, Azure SignalR, broker). Load balancer needs WebSocket support; sticky routing only if state is in-process |
| **Heartbeats** | Ping/pong frames or app-level pings; detect half-open connections |
| **Reconnection** | Client must reconnect with backoff + jitter, **re-authenticate, re-subscribe, and resync missed state** |
| **Delivery guarantees** | **None built in**: at-most-once. Add message IDs, acks, sequence numbers, replay if you need more |
| **In ASP.NET Core** | Prefer **SignalR** (reconnect, groups, fallbacks, backplanes) unless you need raw sockets |

- **Familiar:** operator console sending commands to a station and receiving live acknowledgments.
- **New:** ride-sharing driver app (location up, offers down), multiplayer collaboration, trading UI.
- **Same:** both sides talk continuously. **Different:** trading needs strict sequencing and snapshots after reconnect; a console can tolerate a refresh.
- **Avoid when:** one-way push is enough (use SSE), or you can't afford per-connection memory/ops.

### 12.2.6 Long Polling (fallback)
Client sends a request; the server holds it until data arrives or a timeout (~30 s), then the client immediately re-requests.
- **Use when:** legacy infra blocks SSE/WebSocket.
- **Cost:** each client always has a request in flight; extra overhead and possible missed events between polls (include a cursor/`since` ID).
- **Avoid when:** SSE or WebSocket is available.

### 12.2.7 Background Workers (not a protocol, but a pattern)
A worker is where the work happens **after** some other mechanism delivered the trigger (queue message, schedule, webhook). It is the executor, not the transport. See Part 6.

### 12.2.8 Combinations That Beat a Single Technology

| Combination | Flow | Why it works |
|-------------|------|-------------|
| **Webhook → ack → queue → worker → DB** | Provider POST → verify + store → `200` → RabbitMQ → worker → DB | Fast ack satisfies provider timeouts; durable queue absorbs bursts; workers apply idempotent effects |
| **Worker → Redis Stream → SSE → Angular** | Worker emits progress events → stream buffer → SSE controller (any instance) → browser | Decouples producer from connections; replay on reconnect; multi-instance safe |
| **REST 202 + job + SSE/polling** | `POST` returns `202 + jobId` → worker → progress via SSE, final state via `GET /jobs/{id}` | User isn't blocked; progress is visible; the final state is always fetchable |
| **Outbox → broker → gRPC/REST call to external** | Reliable event → consumer calls partner API with resilience | Retries and backpressure live in the consumer |
| **Snapshot + stream** | `GET /state` then subscribe to SSE with `id` | Resync after long disconnect when the buffer expired |
| **Webhook + reconciliation poll** | Webhook for speed, scheduled poll for completeness | Missing/late webhooks get repaired |

```mermaid
flowchart LR
    EXT[External provider] -- webhook --> WH[Webhook API]
    WH -- ack 200 --> EXT
    WH --> MQ[[RabbitMQ]]
    MQ --> W[Background worker]
    W --> DB[(PostgreSQL)]
    W --> RS[(Redis Stream)]
    RS --> SSE[SSE controller]
    SSE --> NG[Angular client]
    NG -- REST: actions, snapshot --> API[REST API]
```

### Efficiency Notes
- **Latency:** push mechanisms (SSE/WebSocket) remove polling delay, but each open connection costs memory and a file descriptor. Webhooks/queues add small delays but protect capacity.
- **Payload:** Protobuf < JSON in size; compression helps JSON; SSE/WebSocket messages should be small deltas, not whole objects.
- **Throughput:** gRPC multiplexing reduces connection overhead; brokers scale by consumers/partitions; WebSocket/SSE scale by connection count.

### Failure Scenarios (cross-cutting)
- **Connection drops silently** (NAT/proxy idle timeout) → heartbeats + client-side timeout detection.
- **Provider retries storm your webhook** → fast ack, queue, rate limit, dedupe.
- **Client reconnects to another instance** → shared stream/backplane, no in-process-only state.
- **Missed events during disconnect** → replay by ID **or** resync from snapshot.

### Engineering Checklist
- Who initiates? Who waits? What if the link breaks mid-message?
- Is `200 OK` being confused with "business done"?
- Where is replay coming from, and how long is it retained?
- Is each persistent connection counted, timed-out, and monitored?
- Are deadlines/timeouts set on every hop?

---

## 12.3 Communication Decision Trees

### Tree 1: Request/response or event notification?
```mermaid
flowchart TD
    A[Need to communicate] --> B{Caller needs an answer<br/>to continue its own work?}
    B -- Yes --> C[Request/response<br/>REST or gRPC]
    B -- No --> D{Several independent<br/>consumers care?}
    D -- Yes --> E[Publish an event<br/>broker topic/exchange]
    D -- No --> F{Work is slow or<br/>failure-prone?}
    F -- Yes --> G[Command via queue → worker]
    F -- No --> C
```

### Tree 2: Does the client need real-time updates?
```mermaid
flowchart TD
    A[Client wants fresh data] --> B{Is a few seconds of<br/>delay acceptable?}
    B -- Yes --> C[Plain polling with ETag/If-None-Match]
    B -- No --> D{Does the client also send<br/>a continuous stream to server?}
    D -- Yes --> E[WebSocket / SignalR]
    D -- No --> F{Can infra hold<br/>long-lived HTTP connections?}
    F -- Yes --> G[SSE + replay buffer]
    F -- No --> H[Long polling with cursor]
```

### Tree 3: Who initiates, and is the operation long-running?
```mermaid
flowchart TD
    A[Operation] --> B{External system initiates?}
    B -- Yes --> C[Webhook endpoint:<br/>verify → store → ack → queue]
    B -- No --> D{Finishes within ~1-2 s<br/>reliably?}
    D -- Yes --> E[Synchronous call]
    D -- No --> F[202 Accepted + job id]
    F --> G{Needs guaranteed<br/>asynchronous processing?}
    G -- Yes --> H[Outbox → broker → worker]
    G -- No --> I[In-process background job<br/>acceptable if loss tolerable]
    H --> J{User wants progress?}
    I --> J
    J -- Yes --> K[SSE progress or polling /jobs/id]
    J -- No --> L[Notify at completion:<br/>push, email or webhook callback]
```

### Tree 4: Bidirectional? Independent consumers?
```mermaid
flowchart TD
    A[Two-way interaction] --> B{Between servers or<br/>browser/device?}
    B -- Servers --> C{Streaming needed?}
    C -- Yes --> D[gRPC bidirectional streaming]
    C -- No --> E[REST or gRPC unary<br/>+ events for async parts]
    B -- Browser/device --> F{High-frequency both ways?}
    F -- Yes --> G[WebSocket]
    F -- No --> H[SSE down + REST up]
    I[Many consumers process independently] --> J[Topic/consumer groups<br/>Kafka or RabbitMQ fanout]
```

> These trees point toward **candidates**. Validate with infrastructure limits (proxies, load balancers), team skills, and operational cost.

### Do Not Confuse
- **Asynchronous ≠ parallel.** Async means "not blocking while waiting"; parallel means "running at the same time".
- **HTTP `200` ≠ business success.** It may only mean "request received".
- **Broker delivery ≠ business ordering.** Ordering is a design property you must build.

---

