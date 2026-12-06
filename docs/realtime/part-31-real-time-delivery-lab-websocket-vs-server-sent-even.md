# Part 31 – Real-Time Delivery Lab: WebSocket vs. Server-Sent Events (and the Alternatives)

> **Related deep dives:** [Part 33 – TCP Connections, Connection Pools, Channels and Multiplexing](../runtime/part-33-tcp-connections-connection-pools-channels-and-multip.md#part-33--tcp-connections-connection-pools-channels-and-multiplexing), [Part 36 – Streaming Data from the Database to the Front End](part-36-streaming-data-from-the-database-to-the-front-end.md#part-36--streaming-data-from-the-database-to-the-front-end)

## Architecture sketch

```arch
{
 "title": "Real-time fan-out to browsers (SSE / WebSocket)",
 "nodes": [
  {
   "id": "b",
   "label": "Browsers",
   "type": "client",
   "col": 0,
   "row": 1
  },
  {
   "id": "g",
   "label": "Realtime gateway\n(SSE / WS)",
   "type": "gateway",
   "col": 1,
   "row": 1
  },
  {
   "id": "r",
   "label": "Redis Pub/Sub\nfan-out",
   "type": "cache",
   "col": 2,
   "row": 1
  },
  {
   "id": "k",
   "label": "Kafka\nevents",
   "type": "kafka",
   "col": 3,
   "row": 1
  },
  {
   "id": "s",
   "label": "Producers",
   "type": "service",
   "col": 4,
   "row": 1
  }
 ],
 "edges": [
  [
   "s",
   "k",
   "publish"
  ],
  [
   "k",
   "r",
   "bridge worker"
  ],
  [
   "r",
   "g",
   "channel per user"
  ],
  [
   "g",
   "b",
   "push (stream)"
  ],
  [
   "b",
   "g",
   "reconnect + Last-Event-ID",
   {
    "dashed": true
   }
  ]
 ]
}
```




> **The mindset:** "real-time to the browser/mobile app" is not one technology. It's a spectrum from **polling** to **long polling** to **SSE** to **WebSocket**, each trading simplicity, infrastructure compatibility, and capability. Part 12 compared them at the protocol level; this part gives the **decision rules, drawbacks, reconnection design, and scaling mechanics** you need to choose and operate them.

**Terms you must own:** polling, long polling, SSE (`EventSource`), WebSocket, full-duplex, heartbeat/ping-pong, half-open connection, reconnect with backoff + jitter, `Last-Event-ID`, cursor, snapshot + stream, backplane, sticky sessions, fan-out, backpressure, connection limit, proxy idle timeout.

---

## 31.1 The Spectrum

```mermaid
flowchart LR
    P[Short polling<br/>client asks every N s] --> LP[Long polling<br/>server holds request until data]
    LP --> SSE[SSE<br/>one long HTTP response, server pushes]
    SSE --> WS[WebSocket<br/>full-duplex persistent socket]
```
| | Polling | Long polling | **SSE** | **WebSocket** |
|---|---------|--------------|---------|---------------|
| Direction | Client→server pulls | Client pulls (held) | **Server→client** | **Both ways** |
| Connection | New request each time | Request held open, re-issued | One persistent HTTP response | One persistent upgraded socket |
| Latency | Up to polling interval | Low | Low | Lowest |
| Server cost | Many short requests | Many held requests | One open connection per client | One open connection per client + state |
| Auto reconnect | n/a | Manual | **Built into `EventSource`** | **You build it** (or SignalR) |
| Resume | Cursor param | Cursor param | **`Last-Event-ID` built in** | **You build it** |
| Binary data | Yes | Yes | **No (text only)** | Yes |
| Works through proxies | Always | Mostly | Usually (needs no-buffering, long timeouts) | Needs WebSocket-aware infra |
| Browser support | All | All | All modern | All modern |
| Complexity | Lowest | Low | **Low** | **Highest** |

---

## 31.2 When to Use SSE vs. WebSocket

```mermaid
flowchart TD
    A[Need live updates in the client] --> B{Is a few seconds of delay fine<br/>and updates infrequent?}
    B -- Yes --> POLL[Polling with ETag / If-None-Match]
    B -- No --> C{Does the client need to send a<br/>continuous stream to the server?}
    C -- Yes --> D{Binary or very high frequency<br/>both ways?}
    D -- Yes --> WS[WebSocket / SignalR]
    D -- No --> E{Can ordinary REST calls carry client to server?}
    E -- Yes --> SSE[SSE down + REST up]
    E -- No --> WS
    C -- No --> SSE
```

| Use **SSE** when | Use **WebSocket** when |
|------------------|------------------------|
| Server pushes progress/status/notifications | True two-way real-time (chat, multiplayer, collaborative editing, trading UI, live operator console) |
| Client actions are occasional and fit REST | High-frequency client→server messages |
| You want automatic reconnect + resume for free | Binary payloads (audio, game state) |
| Simpler infrastructure and debugging (plain HTTP, works with standard auth/cookies) | Low-latency both directions is core |
| Update frequency is moderate | You need custom sub-protocols |

**Default recommendation:** if data flows **mostly server → client**, **start with SSE**. Move to WebSocket only when you hit a real limitation.

---

## 31.3 Drawbacks and Pitfalls

### SSE Drawbacks
| Drawback | Detail | Mitigation |
|----------|--------|------------|
| **One-way only** | No client→server over the stream | Use REST/POST for commands |
| **Text only** | No binary frames | Base64 (costly) or choose WebSocket |
| **HTTP/1.1 connection limit** | Browsers limit ~6 connections per origin → several tabs can starve | Use **HTTP/2** (multiplexing), share one stream per tab, or SharedWorker |
| **`EventSource` can't set custom headers** | No `Authorization` header | Cookies, short-lived signed URL token, or a fetch-based SSE client |
| **Proxy/LB buffering and idle timeouts** | Stream stalls or is cut | Disable buffering, raise timeouts, **heartbeats** |
| **Replay is your job** | `Last-Event-ID` only works if you stored events | Redis Stream/DB buffer + snapshot fallback |
| **Per-connection server resources** | Memory/file descriptors per client | Capacity plan; limit connections per instance |

### WebSocket Drawbacks
| Drawback | Detail | Mitigation |
|----------|--------|------------|
| **No built-in reconnect/resume/guarantees** | Messages in flight are lost on disconnect | App-level IDs/acks, resync, or SignalR |
| **Stateful connections** | Hard to scale, affects deploys | Backplane (Redis/Service Bus), sticky routing only if needed, drain on deploy |
| **Infrastructure support** | Some proxies/corporate networks interfere | Fallback transports (SignalR), TLS (wss) |
| **Load balancing** | Long-lived connections unbalance over time | Least-connections, connection draining, periodic reconnection |
| **Authentication lifetime** | Token expires while connected | Re-auth messages, short sessions, reconnect with fresh token |
| **Security** | CSWSH (cross-site WebSocket hijacking), no CORS semantics | Validate `Origin`, tokens, rate limits |
| **Backpressure** | Slow client buffers grow | Bounded send queues, drop/close slow clients |
| **Battery/mobile** | Persistent sockets drain battery | Use push notifications (FCM/APNs) when app is backgrounded |

---

## 31.4 Reconnection Design (The Part Everyone Gets Wrong)

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server (any instance)
    participant St as Stream buffer (Redis Stream / DB)
    C->>S: connect (cursor = last seen id)
    S->>St: read after cursor (replay)
    St-->>S: missed events
    S-->>C: replay, then live events
    Note over C,S: connection drops (proxy timeout, deploy, network)
    C->>C: detect (heartbeat missed / onerror)
    C->>C: wait backoff + jitter (1s, 2s, 4s ... cap 30s)
    C->>S: reconnect with last cursor
    alt cursor still within retention
        S-->>C: replay gap, continue
    else cursor too old / unknown
        S-->>C: reset event
        C->>S: GET snapshot (REST), then subscribe from snapshot cursor
    end
```
**Rules**
1. **Every event has a monotonically increasing ID** (stream ID / sequence).
2. **Client stores the last processed ID** and presents it on reconnect.
3. **Server buffers a bounded recent window**; beyond it, send **reset → snapshot**.
4. **Heartbeats** (server → client, 15 to 30 s) so both sides detect dead links before proxies do.
5. **Backoff with jitter** to avoid reconnect storms after deploys.
6. **Idempotent client handling** by event ID/version (replay may overlap).
7. **After reconnect, trust state, not "I received everything"**: confirm with a snapshot/version if correctness matters.

### SSE Server Example (ASP.NET Core, minimal)
```csharp
app.MapGet("/swaps/{id:guid}/events", async (Guid id, HttpContext ctx, IConnectionMultiplexer mux, CancellationToken ct) =>
{
    ctx.Response.Headers.ContentType = "text/event-stream";
    ctx.Response.Headers.CacheControl = "no-cache";
    ctx.Response.Headers["X-Accel-Buffering"] = "no";                         // tell NGINX not to buffer

    var db = mux.GetDatabase();
    var key = $"swap:{id}:events";
    var last = ctx.Request.Headers["Last-Event-ID"].FirstOrDefault() ?? "0-0";

    var lastBeat = DateTime.UtcNow;
    while (!ct.IsCancellationRequested)
    {
        var entries = await db.StreamReadAsync(key, last, count: 100);
        foreach (var e in entries)
        {
            await ctx.Response.WriteAsync($"id: {e.Id}\nevent: {e["type"]}\ndata: {e["json"]}\n\n", ct);
            last = e.Id!;
        }
        if (entries.Length > 0) { await ctx.Response.Body.FlushAsync(ct); lastBeat = DateTime.UtcNow; }
        else if (DateTime.UtcNow - lastBeat > TimeSpan.FromSeconds(15))
        { await ctx.Response.WriteAsync(": ping\n\n", ct); await ctx.Response.Body.FlushAsync(ct); lastBeat = DateTime.UtcNow; }
        else await Task.Delay(250, ct);
    }
});
```

### WebSocket/SignalR Example
```csharp
public class SwapHub : Hub
{
    public override async Task OnConnectedAsync()
    {
        var swapId = Context.GetHttpContext()!.Request.Query["swapId"];
        await Groups.AddToGroupAsync(Context.ConnectionId, $"swap:{swapId}");     // group per entity
        await base.OnConnectedAsync();
    }
    public Task Ack(string eventId) => /* record client cursor if needed */ Task.CompletedTask;
}

builder.Services.AddSignalR().AddStackExchangeRedis(redisCs);                      // backplane: broadcast across instances
// Server push from a worker/handler:
await hub.Clients.Group($"swap:{id}").SendAsync("progress", new { eventId, step, percent }, ct);
```
```typescript
// Angular: SignalR client with automatic reconnect + resync
const conn = new HubConnectionBuilder().withUrl('/hubs/swap?swapId=' + id)
  .withAutomaticReconnect([0, 2000, 5000, 10000, 30000]).build();
conn.onreconnected(async () => { const snap = await http.get(`/api/swaps/${id}`).toPromise(); state = snap; });   // resync after gap
conn.on('progress', e => { if (e.eventId > lastId) { apply(e); lastId = e.eventId; } });
```
**SignalR note:** it provides reconnect, groups, transport fallback (WebSockets → SSE → long polling) and backplanes, but **does not guarantee delivery** across disconnects: you still need event IDs and snapshot resync for correctness.

---

## 31.5 Scaling Persistent Connections

```mermaid
flowchart LR
    C1[Clients] --> LB[Load balancer<br/>least connections, long timeouts]
    LB --> I1[Instance 1<br/>holds N connections]
    LB --> I2[Instance 2]
    LB --> I3[Instance 3]
    P[Producers / workers] --> BUS[(Redis Stream / Pub/Sub / broker)]
    BUS --> I1 & I2 & I3
```
| Concern | Approach |
|---------|----------|
| **Connection capacity per instance** | Memory per connection × count; file descriptor limits; test with a connection-heavy load generator |
| **Fan-out across instances** | Shared bus/backplane; each instance subscribes and forwards to its local connections |
| **Deploys** | Drain: stop accepting, send `retry`/reconnect hint, close gradually; clients reconnect with jitter |
| **Imbalance** | Least-connections LB; periodic client reconnect; cap per instance |
| **Per-user fan-out size** | Group/channel per entity; avoid broadcasting everything to everyone |
| **Backpressure** | Bounded per-connection send buffer; drop low-value updates (latest-wins) or disconnect slow clients |
| **Heartbeats/timeouts** | Interval < shortest idle timeout across the path (Part 14.1) |
| **Observability** | Open connections, connect/disconnect rate, reconnect rate, message lag, send queue depth |

**Latest-wins coalescing:** for progress/position updates, keep only the most recent value per entity per client, so a slow client doesn't accumulate a backlog.

---

## 31.6 Use Cases

| Use case | Choice | Reasoning |
|----------|--------|-----------|
| **Swap progress in the app (familiar)** | **SSE** + Redis Stream + snapshot API | One-way, resumable, simple |
| **Operator console sending station commands and receiving acks (familiar)** | **WebSocket/SignalR** | Bidirectional, low latency; commands also have REST fallback with idempotency |
| **Order tracking page (new)** | SSE or polling | Infrequent updates, tolerate delay; push notifications when app closed |
| **Ride-sharing live driver location to rider (new)** | SSE/WebSocket for rider; driver app uses WebSocket/HTTP for uploads | Frequent one-way down, frequent one-way up |
| **Live sports scores / stock tickers (new)** | SSE or WebSocket with snapshot + deltas | Fan-out at scale; latest-wins coalescing |
| **Collaborative document editing (new)** | WebSocket + operational transform/CRDT | Two-way with ordering/conflict resolution |
| **Chat (new)** | WebSocket + message IDs, acks, history API | Two-way, delivery receipts |
| **Dashboard widgets refresh (familiar/new)** | Polling every N seconds (or SSE) | Simple; freshness tolerance |
| **Mobile app in background (any)** | **Push notification (FCM/APNs)** | Persistent sockets are blocked/expensive in background |

## 31.7 Decision Summary
1. **Can polling meet the freshness need?** Then use it (simplest, cache-friendly).
2. **Mostly server → client?** **SSE**.
3. **Two-way, frequent, or binary?** **WebSocket (SignalR in .NET)**.
4. **Backgrounded mobile or app closed?** **Push notifications**.
5. In all push cases: **IDs + cursor + snapshot + heartbeats + backoff/jitter + bounded buffers**.

## 31.8 Checklist
- Is the data flow truly bidirectional? If not, is SSE enough?
- Does every event have an **ID**, and does the client resume from a **cursor**?
- What happens at **reconnect**: replay window, reset → snapshot?
- Are **heartbeats** shorter than every proxy's idle timeout? Are proxies configured (no buffering, long timeouts)?
- How does fan-out work across **multiple instances**? How do **deploys** drain connections?
- Is there **backpressure** per connection? Is capacity per instance **measured**?
- For mobile background updates, is **push notification** the channel?

---

