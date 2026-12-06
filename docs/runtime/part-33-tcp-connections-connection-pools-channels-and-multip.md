# Part 33 – TCP Connections, Connection Pools, Channels and Multiplexing

> **Related deep dives:** [Part 14 – Connection Management & Reconnection Strategies](part-14-connection-management-reconnection-strategies.md#part-14--connection-management--reconnection-strategies), [Part 31 – Real-Time Delivery Lab: WebSocket vs. Server-Sent Events (and the Alternatives)](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#part-31--real-time-delivery-lab-websocket-vs-server-sent-events-and-the-alternatives)



> **The mindset:** behind every "call" there is a **TCP connection** with a lifecycle, a cost to open, a limit on how many can exist, and rules for what travels inside it. Most mysterious slowness ("fast locally, slow in production", "works until traffic grows", "errors after idle") is a **connection behavior**. You must be able to say, for any technology: **how many TCP connections does it open, and what is multiplexed inside each one?**

**Terms you must own:** TCP connection (4-tuple), handshake, TLS handshake, RTT, slow start, keep-alive, `TIME_WAIT`, ephemeral port, file descriptor, half-open connection, connection pool, multiplexing, stream (HTTP/2), channel (AMQP), pipelining, head-of-line blocking, backlog, SNAT port exhaustion, heartbeat.

---

## 33.1 What a TCP Connection Is and What It Costs

### 1. Identity
A TCP connection is identified by a **4-tuple**: `(client IP, client port, server IP, server port)`. A client picks an **ephemeral source port** for each outgoing connection (on Linux the default range is roughly 28,000 ports). So **one client IP can hold at most about 28,000 simultaneous connections to the *same* server IP and port**; beyond that you run out of source ports (a real production limit behind NAT gateways).

### 2. Opening Cost

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: SYN
    S-->>C: SYN-ACK
    C->>S: ACK  (TCP established: 1 round trip)
    C->>S: TLS ClientHello
    S-->>C: ServerHello + certificate + finished
    C->>S: Finished  (TLS 1.3: 1 more round trip)
    C->>S: first request bytes
    S-->>C: first response bytes
    Note over C,S: New HTTPS connection = about 2 RTT before the first request can even be sent (TLS 1.2 needs about 3)
```
| Phase | Round trips | Notes |
|-------|-------------|-------|
| TCP handshake | 1 RTT | SYN, SYN-ACK, ACK |
| TLS 1.3 handshake | 1 RTT (TLS 1.2: 2 RTT) | Session resumption/0-RTT can reduce |
| **Slow start** | Gradual | A new connection starts with a small congestion window and ramps up: **young connections are slower for big transfers** |
| **Total before first byte** | ≈ 2 RTT (TLS 1.3) | At 1 ms RTT that's ~2 ms; cross-region at 100 ms RTT that's ~200 ms *per new connection* |

> **Why reuse matters:** a reused (pooled, kept-alive) connection pays none of this and already has a grown congestion window. That is the whole reason connection pools and keep-alive exist.

### 3. Closing and `TIME_WAIT`
When a connection closes (FIN/ACK exchange), the side that closes first keeps the 4-tuple in **`TIME_WAIT`** for a while (to absorb stray packets). A client that opens and closes thousands of short connections per second accumulates `TIME_WAIT` entries and **runs out of ephemeral ports**. Cure: **reuse connections** (keep-alive, pooling, HTTP/2), not kernel tweaking.

### 4. Server-Side Resources per Connection
| Resource | Limit/Effect |
|----------|--------------|
| **File descriptor** | Every connection uses one; `ulimit -n` / container limits cap it |
| **Kernel socket buffers** | Memory per connection (send + receive buffers) |
| **Application state** | Per-connection objects, buffers, session state (WebSocket/SSE) |
| **`accept` backlog** | Queue of connections awaiting `accept()`; overflow drops new connections during bursts |
| **CPU** | TLS handshakes are CPU-heavy: a connection storm can saturate CPU |
Capacity formula: `memory ≈ connections × (kernel buffers + app state per connection)`; **measure** the per-connection figure in your app.

---

## 33.2 One TCP Connection, Many Logical Streams

> **Key idea: multiplexing.** Instead of opening a new TCP connection per request or per conversation, protocols open **one TCP connection** and carry **many independent logical streams/channels inside it**, tagging each frame with a stream/channel ID.

```mermaid
flowchart TD
    subgraph sg1["HTTP/1.1: one request at a time per connection"]
        A1[TCP conn 1] --> R1[request 1 then response 1]
        A2[TCP conn 2] --> R2[request 2 then response 2]
        A3[TCP conn 3] --> R3[request 3 then response 3]
    end
    subgraph sg2["HTTP/2: many streams in ONE TCP connection"]
        B[TCP conn] --> S1[stream 1]
        B --> S3[stream 3]
        B --> S5[stream 5]
    end
    subgraph sg3["AMQP: ONE TCP connection, many channels"]
        C[TCP conn] --> CH1[channel 1: publisher]
        C --> CH2[channel 2: consumer A]
        C --> CH3[channel 3: consumer B]
    end
```

### The Master Table: Connections and What's Inside

| Technology | TCP connections opened | What's multiplexed inside | Key facts |
|-----------|------------------------|--------------------------|-----------|
| **HTTP/1.1** | **Many** (browser ~6 per origin; `HttpClient` pool per endpoint) | Nothing: one request/response at a time per connection | Keep-alive reuses connections; parallelism = more connections |
| **HTTP/2** | **One** per origin (ideally) | Many **streams** (concurrent requests), each with an ID, interleaved as frames | HPACK header compression; but TCP-level **head-of-line blocking**: one lost packet stalls all streams |
| **HTTP/3 (QUIC)** | One QUIC connection over **UDP** | Many streams, independent loss recovery | No TCP head-of-line blocking; connection migration |
| **gRPC** | One HTTP/2 connection per channel/subchannel to a backend | Many concurrent RPCs as HTTP/2 streams | Reuse the `GrpcChannel`; L4 balancers see one long connection |
| **AMQP (RabbitMQ)** | **One per application process** (recommended) | Many **channels** (lightweight, integer-ID'd) | Channels are **not thread-safe**; use a channel per thread/consumer; connection per process, not per message |
| **Redis (StackExchange.Redis)** | **One multiplexed connection per server** (plus a subscription connection) | Many concurrent commands pipelined, responses matched by order | Single connection is shared by all threads; slow/huge commands block others (head-of-line at the server) |
| **Kafka clients** | **One connection per broker** the client talks to (leaders of its partitions + bootstrap) | Many requests pipelined with correlation IDs | Producer/consumer talk to many brokers → several connections; metadata refresh |
| **PostgreSQL** | **One connection = one backend OS process = one session** | One query/transaction at a time (pipeline mode can batch) | Not multiplexed: concurrency requires **more connections** → pooling (Npgsql, PgBouncer) |
| **SQL Server** | One connection = one session (MARS allows multiple active result sets) | Limited | Same pooling logic |
| **WebSocket** | **One** TCP connection per client | Frames (messages); you can multiplex logical channels yourself | Persistent, stateful |
| **SSE** | One HTTP response kept open per `EventSource` (**one stream per HTTP/2 connection** if HTTP/2) | Events in the single response | HTTP/1.1 per-origin limit of ~6 matters across tabs |

### Diagram: AMQP Connection with Channels
```mermaid
flowchart LR
    subgraph sg1["Your application process"]
        P[Publisher thread] --> CH1[Channel 1]
        C1[Consumer A thread] --> CH2[Channel 2]
        C2[Consumer B thread] --> CH3[Channel 3]
    end
    CH1 & CH2 & CH3 --> TCP[ONE TCP connection<br/>frames tagged with channel id]
    TCP --> BR[RabbitMQ node]
    BR --> Q1[(queue 1)]
    BR --> Q2[(queue 2)]
```
- **Why channels exist:** a TCP connection (and its TLS session, heartbeat, file descriptor) is **expensive**; a channel is a **cheap virtual connection** inside it. You open **one connection** and **many channels**.
- **Anti-patterns:** a connection per message (handshake storm, broker file-descriptor exhaustion), a **channel per message** without closing (channel leak), sharing one channel across threads (frame interleaving corruption).
- **Rule:** one long-lived connection per process, one channel per publishing thread (or a small channel pool) and one channel per consumer, with `prefetch` set per channel.

### Diagram: HTTP/2 Streams in One Connection
```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    Note over C,S: ONE TCP + TLS connection
    C->>S: HEADERS stream 1 (GET /a)
    C->>S: HEADERS stream 3 (GET /b)
    S-->>C: DATA stream 3 (response b, fast)
    S-->>C: DATA stream 1 (response a, chunk 1)
    S-->>C: DATA stream 1 (response a, chunk 2)
    Note over C,S: requests and responses interleave, no waiting for stream 1 to finish
```

---

## 33.3 How Connection Pools Work

### 1. Why Pool
Opening a connection is slow (handshakes, authentication, process creation for PostgreSQL). A **pool** keeps a set of open connections and **lends** them out.

```mermaid
sequenceDiagram
    participant A as Application code
    participant P as Pool
    participant DB as Database
    A->>P: OpenConnection (rent)
    alt idle connection available
        P-->>A: connection (no network cost)
    else below max size
        P->>DB: open new connection (handshake, auth)
        DB-->>P: ready
        P-->>A: connection
    else at max size
        P-->>A: WAIT in queue until one is returned or Timeout
    end
    A->>DB: queries
    A->>P: Dispose (return to pool, state reset)
```
The pool is **client-side and per process**, not shared across your app instances.

### 2. Npgsql Pool Parameters (Typical)
| Setting | Meaning | Guidance |
|---------|---------|----------|
| `Maximum Pool Size` (default 100) | Max connections this process keeps | **Instances × this ≤ database `max_connections`**; smaller is often better |
| `Minimum Pool Size` | Connections kept open | Warm start |
| `Timeout` | How long to wait for a free connection | Fail fast under starvation |
| `Connection Idle Lifetime` / `Pruning Interval` | Close idle connections | Shrinks pool after bursts |
| `Connection Lifetime` | Recycle connections periodically | Rebalance behind proxies/DNS |
| `Keepalive` | TCP keep-alive | Detect dead links |
| `No Reset On Close` | Skip session reset on return | Needed with some poolers |
| Pool identity | **One pool per distinct connection string** | Different `Application Name` or options = separate pools (more total connections) |

### 3. Sizing: What Pool Size Do I Need?
- Concurrent connection demand ≈ `requests per second × time each request holds a connection` (Little's Law). If 500 req/s each hold a connection for 20 ms: `500 × 0.02 = 10` connections in use on average. **Hold time is the lever**: shorter scopes shrink needed pool size.
- Total across the fleet: `instances × pool max` must stay below the server's limit (with room for admin, replicas, migrations, other services).
- **More server connections is not faster.** PostgreSQL handles a modest number of active backends well (often on the order of a small multiple of CPU cores for *active* queries); beyond that, context switching and lock contention hurt. Use **PgBouncer** to multiplex many client connections onto few server connections (Part 19.3).
- **Never hold a connection while doing slow non-DB work** (external API call, big in-memory processing).

### 4. HttpClient Pooling
`SocketsHttpHandler` keeps a **pool per endpoint (scheme, host, port)**:
| Setting | Effect |
|---------|--------|
| `PooledConnectionLifetime` | Recycle connections to pick up DNS changes |
| `PooledConnectionIdleTimeout` | Drop idle connections |
| `MaxConnectionsPerServer` | Cap concurrent HTTP/1.1 connections (a natural **bulkhead**) |
| `EnableMultipleHttp2Connections` | Open more HTTP/2 connections when stream limit is reached |
Use `IHttpClientFactory`; **never** `new HttpClient()` per request (socket exhaustion, no reuse).

### 5. The Four Pool Failure Modes
| Failure | Symptom | Cause |
|---------|---------|-------|
| **Starvation** | Requests wait then `Timeout` getting a connection; DB looks idle | Pool too small or connections held too long |
| **Leak** | Pool slowly fills with "in use" connections that never return | Missing `Dispose`/`await using`; exceptions skipping release |
| **Stale connection** | Errors on first use after idle | Idle timeout by firewall/NAT/LB killed it silently | 
| **Over-subscription** | DB `too many connections` after scale-out | Instances × pool max > server limit |

---

## 33.4 Keep-Alive, Heartbeats, and Dead Connections

```mermaid
flowchart LR
    C[Client] -- idle for 5 min --> M[NAT or load balancer<br/>idle timeout 4 min]
    M -. silently drops the mapping .-> X[Connection looks open to both ends]
    C -->|next request| M
    M -->|no mapping: RST or black hole| C
```
- **Half-open connection:** one side believes it's open, the other (or a middlebox) has forgotten it. The next send fails with reset or **hangs until a timeout**.
- **Defenses:** TCP keep-alive probes, **application heartbeats** (AMQP heartbeat, WebSocket ping/pong, SSE comment lines, gRPC keepalive pings), **connection max lifetime**, and **read timeouts**.
- **Rule:** `heartbeat interval < shortest idle timeout on the path` (client → CDN → LB → proxy → app). List every hop's idle timeout.

| Path element | Typical idle behavior to check |
|--------------|--------------------------------|
| NAT gateway / cloud LB | Idle timeouts (often minutes); closes silently |
| NGINX / reverse proxy | `proxy_read_timeout`, `keepalive_timeout`, buffering |
| Corporate proxies | Kill long-lived or odd traffic |
| Kubernetes / service mesh | Connection draining, max connection age |

### NAT Port Exhaustion (a Cloud Classic)
Many app instances behind one NAT gateway all connect to the same external API IP:port: they share **one public IP**, so **source ports** run out (a limit per destination) → random connection failures. Fix: **reuse connections** (pooling/HTTP/2), reduce churn, add NAT IPs, or use private endpoints.

---

## 33.5 WebSocket and SSE on the Wire

### WebSocket Handshake and Frames
```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: GET /ws HTTP/1.1, Upgrade: websocket, Connection: Upgrade, Sec-WebSocket-Key: abc...
    S-->>C: 101 Switching Protocols, Sec-WebSocket-Accept: hash(key + GUID)
    Note over C,S: Same TCP connection now speaks the WebSocket frame protocol, not HTTP
    C->>S: frame: opcode text, masked payload
    S-->>C: frame: opcode text, payload
    S-->>C: frame: opcode ping
    C->>S: frame: opcode pong
    C->>S: frame: opcode close, code 1000
    S-->>C: frame: opcode close
```
| Element | Detail |
|---------|--------|
| **Upgrade** | Starts as an HTTP/1.1 request, so it passes through HTTP infrastructure and auth cookies/headers on the handshake |
| **Frames** | Small header: FIN bit, opcode (text, binary, continuation, close, ping, pong), payload length, optional mask |
| **Masking** | Client → server frames are **masked** (protects intermediaries from cache-poisoning attacks); server → client are not |
| **Fragmentation** | Large messages can be split across frames |
| **Ping/pong** | Built-in liveness check; either side can ping |
| **Close handshake** | Close frame with a status code (1000 normal, 1001 going away, 1006 abnormal/no close frame, 1011 server error) |
| **Limits** | Max message size, per-message compression (permessage-deflate) is optional |
| **One TCP connection** | All messages share it; **no built-in channels or replay**: add your own message IDs/subscription multiplexing |

### SSE on the Wire
```
GET /swaps/42/events HTTP/1.1
Accept: text/event-stream
Last-Event-ID: 1041-0

HTTP/1.1 200 OK
Content-Type: text/event-stream
Cache-Control: no-cache

id: 1042-0
event: progress
data: {"step":"BatteryUnlocked"}

: heartbeat

```
- **One long-lived HTTP response**; with HTTP/2 it is **one stream inside the shared connection**; with HTTP/1.1 it **occupies one of ~6 connections** the browser allows per origin.
- Framing is plain text lines (`id:`, `event:`, `data:`, blank line = end of event, `:` = comment).

---

## 33.6 Connection Math Worksheet

| Question | Formula | Example (illustrative inputs) |
|----------|---------|-------------------------------|
| Pool size needed per instance | `req/s × hold time (s)` | 200 req/s × 0.015 s = 3 average; size for peak and bursts, e.g. 20 |
| Total DB connections | `instances × pool max` | 12 instances × 20 = 240; compare to `max_connections` and PgBouncer limits |
| Open SSE/WebSocket connections | `concurrent users × tabs/devices` | 50,000 users × 1.3 ≈ 65,000 across the fleet |
| Per-instance connections | `total ÷ instances` | 65,000 ÷ 8 ≈ 8,100; check fd limit and memory per connection |
| Ephemeral ports to one destination | `rate of new connections × connection lifetime incl. TIME_WAIT` | Short-lived connections at high rate exhaust ~28k ports |
| Handshake cost of no reuse | `new connections/s × 2 RTT` | At 1,000 new HTTPS connections/s and 1 ms RTT, 2,000 ms of handshake waiting per second of traffic across workers |

## 33.7 Cases

| Case | Symptom | Cause → fix |
|------|---------|-------------|
| **Latency spike right after every deploy** | Connections reset, handshake storm, DB pool churn | All instances reconnect at once → staggered rollout, jittered backoff, connection warm-up |
| **`Timeout while getting a connection from the pool` under moderate load** | DB idle, app waiting | Connections held across an external call → shorten scopes, bound concurrency |
| **Random `Connection reset` first call in the morning** | Stale connections killed by idle timeout | Keepalive/heartbeat < idle timeout, connection max lifetime |
| **RabbitMQ broker out of file descriptors** | Connections count huge | Connection (or channel) per message → one connection per process, pooled channels |
| **Intermittent errors calling a partner API at scale** | NAT SNAT exhaustion | Reuse connections, HTTP/2, more NAT IPs |
| **gRPC calls all hit one pod** | Uneven load | One long HTTP/2 connection behind L4 LB → L7/gRPC-aware balancing or client-side LB |
| **SSE works in dev, breaks with 7+ tabs** | HTTP/1.1 per-origin limit | HTTP/2, share one stream across tabs |

## 33.8 Checklist
- For each dependency: **how many TCP connections** do I open, and what is **multiplexed inside**?
- Are clients **long-lived and reused** (HttpClientFactory, one AMQP connection, one Redis multiplexer, one gRPC channel)?
- Do pool sizes × instances respect **server limits**? Are connection scopes **short**?
- Is `heartbeat/keepalive < shortest idle timeout`? Is there a **max connection lifetime**?
- Is there a plan for **connection storms** (deploys, failovers): backoff + jitter?
- Do I monitor **pool usage/wait time, open connections, fd usage, TIME_WAIT, reconnect rate**?

---

