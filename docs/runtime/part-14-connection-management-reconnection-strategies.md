# Part 14 – Connection Management & Reconnection Strategies

> **Related deep dives:** [Part 33 – TCP Connections, Connection Pools, Channels and Multiplexing](part-33-tcp-connections-connection-pools-channels-and-multip.md#part-33--tcp-connections-connection-pools-channels-and-multiplexing), [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 31 – Real-Time Delivery Lab: WebSocket vs. Server-Sent Events (and the Alternatives)](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#part-31--real-time-delivery-lab-websocket-vs-server-sent-events-and-the-alternatives)




> **The mindset:** a "connection" is a **stateful resource with a lifetime, a limit, and a failure mode.** Most production mysteries (slow after idle, errors after deploy, "works locally") are connection behaviors, not business logic.

---

## 14.1 How Connections Behave at Runtime

### 1. The Landscape

```mermaid
flowchart LR
    APP[ASP.NET Core app] -->|HTTP/1.1 or 2 pooled| EXT[External APIs]
    APP -->|HTTP/2 multiplexed channel| GRPC[gRPC services]
    APP -->|Npgsql pool| PG[(PostgreSQL)]
    APP -->|ConnectionMultiplexer| RD[(Redis)]
    APP -->|1 connection, many channels| MQ[[RabbitMQ]]
    BR[Browser] -->|long-lived HTTP| APP
    BR -->|WebSocket| APP
```

### 2. Per-Technology Facts

| Connection | Key behaviors | Common mistakes |
|-----------|---------------|-----------------|
| **TCP** | Handshake (and TLS) costs round trips; connections linger in `TIME_WAIT`; NAT/firewalls drop idle ones silently | Opening a new connection per request → latency + ephemeral port exhaustion |
| **HTTP/1.1** | One request at a time per connection; pool opens several per host; keep-alive reuses them | Too small pool → queuing; new `HttpClient` per call → socket exhaustion |
| **HTTP/2** | **Multiplexes** many requests on one connection; fewer connections | Load balancer pinned to one backend; head-of-line blocking at TCP level |
| **`HttpClient`** | Meant to be **long-lived**, with pooled handlers. DNS changes need handler recycling | `new HttpClient()` per request; static client that never refreshes DNS |
| **gRPC** | Long-lived HTTP/2 channel; reuse it; keepalive pings detect dead links | Channel per call; L4 balancing (see 12.2.2); no deadlines |
| **Database (Npgsql)** | **Pool** per connection string; opening is "renting" from the pool; return it by disposing | Holding connections across slow external calls; leaks (missing `await using`); pool × instances > DB max |
| **Redis (StackExchange.Redis)** | One multiplexed connection shared by the app; auto-reconnect | Creating a multiplexer per request; no timeouts; blocking calls |
| **RabbitMQ** | One TCP **connection** per process, many lightweight **channels**; heartbeats detect failure; channels aren't thread-safe | Channel per message; sharing a channel across threads; topology lost after reconnect |
| **SSE** | One long HTTP request per client; proxies may cut idle streams | No heartbeat; buffering proxies; no replay |
| **WebSocket** | Long-lived duplex socket; per-connection memory; half-open connections possible | No ping/pong; no resync after reconnect |

### 3. HttpClient Lifetime (the classic)

```csharp
// BAD: new client per request: socket exhaustion under load, TLS handshakes every time
using var client = new HttpClient();
var r = await client.GetAsync(url);

// GOOD: typed client via factory (pooled handlers, rotated for DNS, resilience hooks)
builder.Services.AddHttpClient<IPartnerClient, PartnerClient>(c => c.BaseAddress = new Uri(baseUrl))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
    {
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),      // refresh DNS / rebalance
        PooledConnectionIdleTimeout = TimeSpan.FromMinutes(2),
        ConnectTimeout = TimeSpan.FromSeconds(3),
        MaxConnectionsPerServer = 50,                             // ~ bulkhead for this host
        EnableMultipleHttp2Connections = true
    });
```

### 4. Database Connection Pooling

```csharp
// BAD: connection held while waiting on slow external I/O
await using var conn = await ds.OpenConnectionAsync(ct);
var data = await LoadAsync(conn, ct);
var enriched = await _externalApi.EnrichAsync(data, ct);    // 2 s with a DB connection idle but checked out
await SaveAsync(conn, enriched, ct);

// GOOD: short DB scopes; external call outside
var data = await _repo.LoadAsync(ct);                       // opens/closes quickly
var enriched = await _externalApi.EnrichAsync(data, ct);
await _repo.SaveAsync(enriched, ct);
```
**Capacity math:** `instances × max pool size ≤ database max_connections − reserved`. Use **PgBouncer** when instances multiply. Symptoms of exhaustion: requests waiting on `OpenConnection`, timeouts "pool exhausted", spikes in DB `idle in transaction`.

### 5. Connection Exhaustion, Idle Timeouts, Keep-Alive, Heartbeats, Proxy Timeouts

| Issue | What happens | Mitigation |
|-------|-------------|------------|
| **Exhaustion** (pool/sockets/file descriptors) | New work waits or fails while CPU is idle | Right-size pools, release early, bound concurrency, monitor pool usage |
| **Idle connection timeout** | Firewall/NAT/LB drops an idle TCP silently; next use fails (or hangs until timeout) | Keep-alive/heartbeats shorter than the shortest idle timeout on the path; connection max lifetime; validate on borrow |
| **TCP keep-alive** | OS-level probes detect dead peers (often minutes by default) | Tune for long-lived connections |
| **Application heartbeats** | App-level liveness (AMQP heartbeat, SSE comments, WebSocket ping) | Interval < proxy idle timeout; detect missed beats (2 to 3 intervals) |
| **Proxy/LB timeouts** | NGINX/ALB close idle or long requests (e.g., 60 s defaults) | Raise timeouts for streaming routes, disable buffering, heartbeat |
| **Half-open connection** | Peer is gone but you don't know | Heartbeats + read timeouts |

**Rule of thumb:** `heartbeat interval < shortest idle timeout on the path`. Find that timeout by listing every hop: client → CDN → LB → proxy → app.

---

## 14.2 Reconnect vs. Retry vs. Replay vs. Resume

> **These are four different problems. Don't solve one with the tool for another.**

| | Reconnecting | Retrying an operation | Replaying a message | Resuming a stream |
|---|-------------|-----------------------|---------------------|-------------------|
| What is restored | The **transport link** | A **failed request/operation** | A **message** delivered again | A **position** in an ongoing flow |
| Who does it | Client library/app | Resilience policy/caller | Broker (redelivery) or operator (DLQ replay) | Client sends cursor; server serves from it |
| Needs idempotency? | Not by itself | **Yes** | **Yes** (duplicates) | Yes (events near cursor may repeat) |
| State required | Topology/subscriptions re-established | Operation identity/idempotency key | Message ID/inbox | **Offset / `Last-Event-ID` / sequence** |
| Example | RabbitMQ connection dropped → reopen + redeclare | `POST /charge` timed out → retry with the same key | Consumer crashed before ack → message redelivered | SSE reconnects with `Last-Event-ID: 1041` |
| Failure if confused | Reconnect succeeded but no resubscribe → silent idle consumer | Blind retry → duplicate effect | Treat redelivery as new → double processing | Reconnect without cursor → gaps |

```mermaid
flowchart TD
    A[Connection lost] --> B[1 RECONNECT<br/>restore link + topology]
    B --> C[2 RESUME<br/>continue from last position]
    C --> D[3 REPLAY<br/>receive missed/redelivered items]
    D --> E[4 RETRY<br/>re-attempt failed operations safely]
    E --> F[Idempotent processing makes 3 and 4 safe]
```

---

## 14.3 Strategic Reconnection Playbook

### The Ten Questions (apply to every connection type)
1. What happens at disconnect? 2. Who detects it? 3. What triggers reconnect? 4. Immediate or with backoff? 5. What happens to in-flight work? 6. Can messages/events be lost? 7. Can duplicates occur? 8. How do I resume from the last successful position? 9. How do I prevent reconnection storms? 10. What do I monitor?

### Matrix

| | RabbitMQ consumer | Redis connection | gRPC client | SSE client | WebSocket client | External API integration |
|---|---|---|---|---|---|---|
| **1. On disconnect** | Channel/connection closes; unacked messages return to queue | Commands fail/time out; pub/sub subscriptions dropped | Calls fail `Unavailable`; streams end | Stream ends | Socket closes; state lost | Request fails/times out |
| **2. Detector** | Client library (AMQP heartbeat/socket error) | Multiplexer (heartbeat/socket) | gRPC channel (keepalive/HTTP/2) | `EventSource`/fetch error or client watchdog | Close event / ping timeout | Timeout/exception |
| **3. Trigger** | Automatic recovery event or your supervisor loop | Auto-reconnect (`AbortOnConnectFail=false`) | Channel reconnects with backoff on next call | Browser auto-retries (`retry:`) or your code | Your code (or SignalR `withAutomaticReconnect`) | Retry policy (per request) |
| **4. Delay** | **Backoff + jitter** | Built-in backoff; set `ReconnectRetryPolicy` | Built-in exponential backoff | `retry:` + jitter on server-provided hint | **Backoff + jitter** (cap ~30 s) | **Backoff + jitter** |
| **5. In-flight** | Unacked → redelivered (duplicates); acked → fine | Failed → retry or fail; no automatic replay | Failed → retry only if idempotent | Lost but replayable via IDs | Lost unless app-level acks | Unknown outcome if timeout |
| **6. Loss?** | No (durable queue); yes for non-durable/auto-ack | Yes for pub/sub; cache is rebuildable | Unary: no (it failed visibly); streams: gap | Only if replay buffer expired | **Yes**: no built-in replay | Possible if you never confirmed |
| **7. Duplicates?** | **Yes** (redelivery) | Rare (retry of non-idempotent commands) | Yes (retry) | Yes (events around cursor) | Yes (if client resends) | Yes (retry after timeout) |
| **8. Resume** | Queue is the position; Kafka: committed offset | Streams: last ID; Pub/Sub: none (resync) | Streaming: your cursor in the request | `Last-Event-ID` → replay | App-level cursor/sequence + snapshot | Idempotency key / status lookup |
| **9. Anti-storm** | Jitter; stagger; limit reconnect attempts per pod | Jitter; connection limits | Jitter; avoid synchronized restarts | Server `retry:` jitter; cap clients/instance | Jitter; rate-limit connects | Jitter + breaker |
| **10. Monitor** | Connection up/down count, recovery attempts, consumer count, queue depth/age | Connected flag, timeouts, reconnect count, latency | Channel state, `Unavailable` rate, deadline exceeded | Open connections, reconnect rate, replay depth, heartbeat gaps | Open sockets, reconnect rate, ping RTT | Error/timeout rate, retries, breaker state |

### RabbitMQ Consumer: Supervisor Loop with Topology Recovery

```csharp
protected override async Task ExecuteAsync(CancellationToken stop)
{
    var attempt = 0;
    while (!stop.IsCancellationRequested)
    {
        try
        {
            await using var conn = await _factory.CreateConnectionAsync(stop);      // factory: AutomaticRecoveryEnabled = true
            await using var ch   = await conn.CreateChannelAsync(cancellationToken: stop);
            await ch.BasicQosAsync(0, _opt.PrefetchCount, false, stop);
            await DeclareTopologyAsync(ch, stop);                                   // idempotent re-declare

            var consumer = new AsyncEventingBasicConsumer(ch);
            consumer.ReceivedAsync += (_, ea) => HandleAsync(ch, ea, stop);         // ack AFTER commit; nack/DLQ on failure
            await ch.BasicConsumeAsync(_opt.QueueName, autoAck: false, consumer, stop);

            attempt = 0;                                                            // healthy: reset backoff
            var closed = new TaskCompletionSource();
            conn.ConnectionShutdownAsync += (_, e) => { closed.TrySetResult(); return Task.CompletedTask; };
            using var reg = stop.Register(() => closed.TrySetResult());
            await closed.Task;                                                      // wait until the link dies or shutdown
        }
        catch (Exception ex) when (!stop.IsCancellationRequested)
        {
            var delay = Backoff.WithJitter(++attempt, baseDelay: TimeSpan.FromSeconds(1), max: TimeSpan.FromSeconds(30));
            _log.LogError(ex, "Consumer link failed (attempt {Attempt}); retry in {Delay}", attempt, delay);
            await Task.Delay(delay, stop);
        }
    }
}
// HandleAsync must be idempotent (inbox) because unacked messages are redelivered after reconnect.
```
**Trap:** library "automatic recovery" restores connections, channels and consumers but **not your in-flight business operations**; those messages get redelivered. Also verify the consumer is *actually consuming* after recovery (alert on "queue has messages but consumer count = 0 / no acks for N min").

### Redis Connection

```csharp
var opts = ConfigurationOptions.Parse(cs);
opts.AbortOnConnectFail = false;                  // keep trying instead of crashing at startup
opts.ConnectTimeout = 3000; opts.SyncTimeout = 500; opts.AsyncTimeout = 500;
opts.ReconnectRetryPolicy = new ExponentialRetry(deltaBackOffMilliseconds: 500, maxDeltaBackOffMilliseconds: 10_000);
opts.KeepAlive = 15;                              // seconds; below idle timeouts
services.AddSingleton<IConnectionMultiplexer>(ConnectionMultiplexer.Connect(opts));
```
- Cache usage: treat failures as a cache miss (with a breaker). **Pub/Sub:** after reconnect, **re-subscribe and resync from the DB/stream**, because messages during the gap are gone. **Streams:** resume from your last processed ID.

### gRPC Client Streaming Resume (server streaming)

```csharp
long lastVersion = await _store.LoadCursorAsync(ct);
while (!ct.IsCancellationRequested)
{
    try
    {
        using var call = _client.StreamUpdates(new TariffRequest { SinceVersion = lastVersion }, cancellationToken: ct);
        await foreach (var u in call.ResponseStream.ReadAllAsync(ct))
        {
            if (u.Version <= lastVersion) continue;      // duplicate suppression
            await ApplyAsync(u, ct); lastVersion = u.Version; await _store.SaveCursorAsync(lastVersion, ct);
        }
    }
    catch (RpcException ex) when (ex.StatusCode is StatusCode.Unavailable or StatusCode.DeadlineExceeded)
    {
        await Task.Delay(Backoff.WithJitter(++attempt), ct);   // reconnect; resume from lastVersion
    }
}
```

### Angular SSE/WebSocket Client (resume + backoff)

```typescript
connect(): void {
  const url = `/api/swaps/${this.id}/events`;
  this.es = new EventSource(url);                         // browser sends Last-Event-ID automatically on auto-reconnect
  this.es.onmessage = e => { this.lastId = e.lastEventId; this.handle(JSON.parse(e.data)); };
  this.es.onerror = () => {
    if (this.es.readyState === EventSource.CLOSED) {      // browser gave up → manual reconnect with jitter
      timer(Math.min(30000, 1000 * 2 ** this.attempt++) * (0.5 + Math.random() / 2))
        .subscribe(() => { this.resyncSnapshot().then(() => this.connect()); });   // snapshot + stream
    }
  };
}
```
(`EventSource` cannot set custom headers; use cookies/short-lived tokens in the URL or a fetch-based SSE client if you need `Authorization`.)

### Preventing Reconnection Storms
After a deploy or network blip, thousands of clients reconnect simultaneously. Defenses: **jitter**, **exponential backoff with cap**, **connection rate limits**, **rolling deploys**, **server-sent retry hints**, **autoscaling headroom**, **shed excess connects with `503 + Retry-After`**.

### Familiar vs. New

| Concept | Familiar | New | Same | Different |
|---------|----------|-----|------|-----------|
| Consumer reconnect | Billing consumer reconnects to RabbitMQ after broker restart | Order-fulfillment worker after a cloud network blip | Redelivery of unacked work | Fulfillment duplicates can ship two parcels → stricter idempotency |
| Stream resume | Angular swap progress via `Last-Event-ID` | Live sports score ticker / delivery tracking | Cursor-based resume | Ticker tolerates dropping stale events; billing events must not be dropped |
| WebSocket resync | Operator console | Collaborative document / trading UI | Re-auth + resubscribe + snapshot | Trading needs strict sequence checks |

### Failure Scenarios
Reconnect succeeds but subscriptions lost; reconnect loop with no backoff → CPU/log spam; split-brain consumers after a partial outage; **zombie connections** that look open but are dead (no heartbeat); proxy kills the stream every 60 s; credentials expired during long connection (re-auth on reconnect).

### Engineering Checklist
- Reuse long-lived clients (`HttpClient`, gRPC channel, Redis multiplexer, one AMQP connection)?
- Pool sizes × instances vs. server limits? Connection scopes short?
- Heartbeat < shortest idle timeout? Read timeouts set?
- Reconnect with backoff + jitter + cap? Topology/subscriptions re-established?
- Resume position stored (offset, last ID, cursor)? Handlers idempotent?
- Metrics: connected state, reconnect count, queue/consumer age, open connection count?

---

