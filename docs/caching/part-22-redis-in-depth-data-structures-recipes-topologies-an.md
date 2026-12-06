# Part 22 – Redis in Depth: Data Structures, Recipes, Topologies and Failure Behavior

> **Related deep dives:** [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability), [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth), [Part 41 – RAG and Vector Databases: Concepts, Internals and a Hands-On Lab](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#part-41--rag-and-vector-databases-concepts-internals-and-a-hands-on-lab)




> **The mindset:** Redis is **a server of data structures held in memory, executed one command at a time.** Most good Redis designs come from choosing the *right data structure* and understanding that **a command is atomic, but a slow command blocks everyone**. Part 5 covered *whether* to use Redis. This part covers *how* to use it well.

---

## 22.1 How Redis Behaves (the Facts That Drive Design)

| Fact | Consequence for design |
|------|------------------------|
| Data lives in **RAM** | Capacity = memory. Everything needs a size/TTL plan |
| Commands execute **one at a time** on the main thread (I/O may be threaded) | **Atomic per command**; but an O(N) command on a big key (`KEYS`, huge `SMEMBERS`, `HGETALL` on a giant hash) **stalls all clients** |
| Network round trip dominates latency | **Pipeline/batch** commands; avoid chatty loops |
| Rich data structures with atomic operations | Many "need a lock" problems become one atomic command or a Lua script |
| Persistence is optional and asynchronous by default | Data loss windows exist; know what you configured (23.6) |
| Replication is asynchronous by default | Replicas can be behind; failover can lose recent writes |
| Keys are global in a database | Naming conventions and TTLs are your responsibility |

```mermaid
flowchart LR
    C1[Client 1] --> Q[Command queue]
    C2[Client 2] --> Q
    C3[Client 3] --> Q
    Q --> E[Single execution thread<br/>one command at a time]
    E --> M[(In-memory data)]
    E -.slow O-N command.-> B[Everyone waits]
```

---

## 22.2 Choosing the Right Data Structure

| Structure | Core commands | Best for | Familiar example | New example | Watch out |
|-----------|--------------|----------|------------------|-------------|-----------|
| **String** | `GET/SET/INCR/SETNX/EXPIRE` | Cache blobs, counters, flags, locks, idempotency keys | Cache a station DTO as JSON; idempotency key | Cached product page; OTP code with TTL | Large values (MBs) hurt latency |
| **Hash** | `HSET/HGET/HINCRBY/HGETALL` | An object with fields; partial updates | Latest battery state `{soc,temp,ts}` | Shopping cart items; user session fields | Giant hashes; `HGETALL` is O(N) |
| **List** | `LPUSH/RPOP/BLPOP/LRANGE` | Simple queues, recent-N lists | Last 100 events per station (trimmed) | Recent search terms | Not durable-queue grade (no ack); use Streams for work queues |
| **Set** | `SADD/SISMEMBER/SINTER` | Membership, uniqueness, tags | Stations online; users who already got a notification | Unique visitors today (small), blocked IPs | Big sets with `SMEMBERS` |
| **Sorted set** | `ZADD/ZRANGE/ZRANGEBYSCORE/ZREMRANGEBYSCORE` | Rankings, time-ordered data, **sliding-window limiters, delayed jobs** | Top stations by swaps; rate limiter window | Leaderboards, scheduled tasks by timestamp | Memory per member; score precision |
| **Stream** | `XADD/XREADGROUP/XACK/XAUTOCLAIM` | Durable-ish event log, consumer groups, replay window | SSE progress buffer; light work queue | Order status feed, audit tail | Trim policy; pending-entries handling |
| **Bitmap** | `SETBIT/GETBIT/BITCOUNT` | Compact boolean per integer ID | Station X was online on day N | Daily active users by numeric ID | Sparse huge IDs waste memory |
| **HyperLogLog** | `PFADD/PFCOUNT` | **Approximate** distinct counts in tiny memory | Distinct devices seen today | Unique viewers of a video | ~1% error: not for billing |
| **Geo** (sorted-set based) | `GEOADD/GEOSEARCH` | Nearby search by radius/box | Nearest stations to a user | **Nearby drivers** in ride-sharing | Not a full spatial DB |
| **Pub/Sub** | `PUBLISH/SUBSCRIBE` | Ephemeral broadcast | Cache-invalidation notices; SignalR backplane | Live scoreboard fan-out | **No persistence/ack** (23.9) |
| **JSON / Search / Bloom modules** | module-specific | Document queries, secondary indexes, probabilistic filters | Station search; "does this key possibly exist" | Product search; cache-penetration guard | Module availability/ops cost |

```mermaid
flowchart TD
    A[What do I need to store/do?] --> B{Single value or counter?}
    B -- Yes --> S[String / INCR]
    B -- No --> C{Object with fields<br/>updated independently?}
    C -- Yes --> H[Hash]
    C -- No --> D{Ordered by score or time,<br/>ranking, window, schedule?}
    D -- Yes --> Z[Sorted set]
    D -- No --> E{Unique membership?}
    E -- Yes --> SS[Set / Bitmap / HLL if approximate ok]
    E -- No --> F{Durable log, acks, consumer groups?}
    F -- Yes --> ST[Stream]
    F -- No --> G{Ephemeral broadcast?}
    G -- Yes --> P[Pub/Sub]
```

---

## 22.3 Practical Recipes (C# with StackExchange.Redis)

### Setup (one multiplexer, short timeouts)
```csharp
builder.Services.AddSingleton<IConnectionMultiplexer>(_ =>
{
    var o = ConfigurationOptions.Parse(cfg["Redis:Connection"]!);
    o.AbortOnConnectFail = false; o.ConnectTimeout = 3000; o.AsyncTimeout = 500; o.SyncTimeout = 500; o.KeepAlive = 15;
    return ConnectionMultiplexer.Connect(o);
});
```

### Recipe 1: Latest Device State in a Hash (with TTL)
```csharp
var db = _mux.GetDatabase();
var key = $"batt:v1:{batteryId}";
await db.HashSetAsync(key, new HashEntry[] { new("soc", soc), new("temp", temp), new("ts", ts) });
await db.KeyExpireAsync(key, TimeSpan.FromMinutes(10));         // device silent for 10 min → entry disappears (offline signal)
var soc = (double)await db.HashGetAsync(key, "soc");            // read only the field you need
```
**Why a hash:** update fields independently, read partially, one key per device. **TTL as presence detection** is a Redis strength. **Reality check:** the database remains the source of truth for history.

### Recipe 2: Idempotency Keys for APIs/Webhooks
```csharp
// Claim the key atomically; whoever claims it executes the operation
var claimed = await db.StringSetAsync($"idem:{key}", "in_progress", TimeSpan.FromMinutes(10), When.NotExists);
if (!claimed)
{
    var existing = await db.StringGetAsync($"idem:{key}");
    return existing == "in_progress" ? Results.StatusCode(409) : Results.Content(existing!, "application/json");
}
// ... perform the operation, then store the response:
await db.StringSetAsync($"idem:{key}", responseJson, TimeSpan.FromHours(24));
```
**Limits:** if Redis is lost, duplicates become possible. **For money, the authoritative guard is a DB unique constraint** (Part 6.12); Redis makes the common case fast and cheap.

### Recipe 3: Sliding-Window Rate Limiter (Sorted Set + Lua = atomic)
```csharp
const string Lua = @"
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[3]) then
  redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return 1
end
return 0";
var allowed = (int)await db.ScriptEvaluateAsync(Lua,
    new RedisKey[] { $"rl:{userId}" },
    new RedisValue[] { nowMs, windowMs, limit, Guid.NewGuid().ToString() }) == 1;
```
**Why Lua:** the check-then-add must be atomic or two requests can both pass. **Choose fail-open or fail-closed** when Redis is down (login: closed; generic API: open with a local fallback).

### Recipe 4: Nearby Stations/Drivers with Geo
```csharp
await db.GeoAddAsync("geo:stations", lon, lat, stationId.ToString());
var near = await db.GeoSearchAsync("geo:stations", userLon, userLat, new GeoSearchCircle(3, GeoUnit.Kilometers),
                                   count: 20, order: Order.Ascending);
```
For moving drivers: update frequently, **expire stale members** with a companion sorted set of last-seen timestamps, or per-cell keys with TTL.

### Recipe 5: Scheduler / Delayed Jobs (Sorted Set by Time)
```csharp
await db.SortedSetAddAsync("jobs:delayed", jobId, DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeSeconds());
// Poller: fetch due jobs
var due = await db.SortedSetRangeByScoreAsync("jobs:delayed", 0, DateTimeOffset.UtcNow.ToUnixTimeSeconds(), take: 100);
// Claim each atomically (ZREM returns true for exactly one winner), then process
foreach (var j in due) if (await db.SortedSetRemoveAsync("jobs:delayed", j)) await RunAsync(j);
```
**Caveat:** if the worker crashes after `ZREM` and before finishing, the job is lost. For critical jobs use a durable store (DB outbox, RabbitMQ delayed retry, Hangfire).

### Recipe 6: Atomic Stock Gate for Flash Sales (Lua)
```csharp
const string Reserve = @"
local s = tonumber(redis.call('GET', KEYS[1]) or '0')
local n = tonumber(ARGV[1])
if s >= n then redis.call('DECRBY', KEYS[1], n) return 1 else return 0 end";
var ok = (int)await db.ScriptEvaluateAsync(Reserve, new RedisKey[] { $"stock:{sku}" }, new RedisValue[] { qty }) == 1;
```
**Role:** a fast **gate** that absorbs the stampede; the order still gets written to the DB with a guarded update, and **a reconciliation job** corrects Redis from the DB. Never let Redis be the only record of sold inventory.

### Recipe 7: Unique Counts with HyperLogLog
```csharp
await db.HyperLogLogAddAsync($"uniq:devices:{day:yyyyMMdd}", deviceId);
var approx = await db.HyperLogLogLengthAsync($"uniq:devices:{day:yyyyMMdd}");   // small memory, approximate
```

### Recipe 8: Counters Flushed to the Database
```csharp
await db.StringIncrementAsync($"views:{videoId}");                     // hot path: O(1), no DB hit
// Every N seconds: a worker reads and resets in a safe way (GETDEL / Lua) and upserts a batch into PostgreSQL
```
Counters must be **derivable or tolerant of small loss**. Not for balances.

---

## 22.4 Redis Streams and Pub/Sub (moved)

Redis Streams (consumer groups, PEL, `XAUTOCLAIM`, trimming) and Redis Pub/Sub are explained together with the other messaging tools in **Part 6.9**, so they are not repeated here.

## 22.6 Distributed Locks: Doing It Honestly

```csharp
// Lock with owner token + TTL; release only if still the owner (Lua compare-and-delete)
var token = Guid.NewGuid().ToString();
if (!await db.LockTakeAsync($"lock:swap:{id}", token, TimeSpan.FromSeconds(30))) return Result.Busy();
try { await WorkAsync(ct); }
finally { await db.LockReleaseAsync($"lock:swap:{id}", token); }
```
| Issue | Explanation |
|-------|-------------|
| **Expiry mid-work** | A GC pause/slow call can outlive the TTL → two holders |
| **Failover** | An async-replicated lock key may be lost on failover → two holders |
| **Fencing token** | Have the **protected resource** reject stale holders: `INCR` a counter on lock acquisition and pass it to the DB, `UPDATE ... WHERE last_fence < @fence` |
| **Redlock** | Multi-node algorithm; debated for correctness-critical use |
| **Rule** | **Redis locks for efficiency (avoid duplicate work); DB constraints/versions for correctness** |

---

## 22.7 Atomicity: Pipelines, Transactions, Lua

| Tool | What it gives | Use when |
|------|---------------|----------|
| **Pipelining / batching** | Many commands, one round trip | Throughput; **not atomic** |
| **`MULTI/EXEC`** | Commands executed together without interleaving | Simple multi-key updates (no branching logic) |
| **`WATCH` + `MULTI`** | Optimistic check-and-set | Rare; retry loops |
| **Lua scripts / Functions** | **Atomic read-decide-write** server-side | Rate limits, stock gates, compare-and-delete, token buckets |
| **Cluster note** | All keys in a script/transaction must hash to the **same slot** | Use hash tags `{user42}` |

```csharp
var batch = db.CreateBatch();                                   // one round trip for many commands
var t1 = batch.StringGetAsync("a"); var t2 = batch.HashGetAllAsync("b"); var t3 = batch.SortedSetRangeByRankAsync("c", 0, 9);
batch.Execute();
await Task.WhenAll(t1, t2, t3);
```
**Keep Lua short and O(1)/O(log N)**: a long script blocks the whole server.

---

## 22.8 Deployment Topologies

| Topology | What it gives | Limits | Choose when |
|----------|---------------|--------|-------------|
| **Standalone** | Simplest | Single point of failure | Dev, truly disposable cache |
| **Primary + replicas** | Read scale, hot standby | Manual/semiautomatic failover | Moderate needs |
| **Sentinel** | Automatic failover, monitoring | One writable primary; data size limited to one node | HA for small/medium datasets |
| **Redis Cluster** | **Sharding** across nodes (16,384 hash slots) + replicas | Multi-key ops restricted to one slot; resharding complexity; clients must follow `MOVED/ASK` | Dataset or throughput beyond one node |
| **Managed service** (cloud Redis) | Ops offloaded | Cost, feature/config limits | Most teams, most of the time |

```mermaid
flowchart TD
    A[Redis need] --> B{Is data loss on failure<br/>acceptable and rebuildable?}
    B -- Yes --> C{Fits in one node's memory<br/>and throughput?}
    C -- Yes --> D[Single primary + replica<br/>or managed with HA]
    C -- No --> E[Redis Cluster]
    B -- No --> F{Is Redis really<br/>the right store?}
    F -- Yes --> G[AOF + replicas + failover plan<br/>+ accept WAIT limits]
    F -- No --> H[Use PostgreSQL or a broker]
```
**Cluster hash tags:** keys `{user:42}:cart` and `{user:42}:profile` share a slot and can be used together in one Lua script/transaction. Overusing a tag creates a **hot slot**.

---

## 22.9 Persistence, Durability and Failover

| Option | How | Data-loss window | Cost |
|--------|-----|------------------|------|
| **None** | Pure cache | Everything on restart | Fastest; caches must tolerate cold start |
| **RDB snapshots** | Periodic point-in-time dump | Since the last snapshot (minutes) | Fork cost on big datasets (latency spikes) |
| **AOF (`everysec`)** | Append log, fsync each second | ~1 second | More disk I/O |
| **AOF (`always`)** | fsync every write | Minimal | Much slower |
| **Replication (async)** | Replicas copy the primary | Writes not yet replicated are lost on failover | Lag |
| **`WAIT n timeout`** | Block until n replicas ack | Reduces but does not eliminate loss | Latency; not full consensus |

**Choose by role**

| Role | Persistence stance |
|------|-------------------|
| Pure cache | None or RDB; cold-start warm-up plan |
| Rate limits/counters | Loss tolerable; reconcile |
| Streams/work queues | AOF + replicas, and know the residual loss window; or use a real broker |
| Locks/idempotency | Treat as **advisory**; DB constraint is truth |
| Source of truth | **Don't.** Use a database |

---

## 22.10 Memory Management

| Topic | Practice |
|-------|----------|
| **`maxmemory` + eviction policy** | Cache: `allkeys-lru`/`allkeys-lfu`. Mixed workloads: `volatile-*` (only keys with TTL are evictable) so critical non-TTL keys are safe. `noeviction` makes writes fail when full |
| **TTL everywhere** for cache keys | Prevents unbounded growth; **add jitter** |
| **Key naming** | `service:entity:version:id` (versioned for safe format changes) |
| **Big keys** | Split (hash by bucket), compress values, paginate, avoid giant sets/lists |
| **Memory overhead** | Each key has overhead; millions of tiny keys cost more than a few hashes; measure with `MEMORY USAGE` |
| **Deleting big keys** | Use `UNLINK` (async) instead of `DEL` |
| **Serialization** | Compact formats (MessagePack/Protobuf) for large volumes; JSON for debuggability |
| **Fragmentation/forks** | Monitor `mem_fragmentation_ratio`; leave headroom for snapshot/replication buffers |
| **Never `KEYS *`** | Use `SCAN` with a cursor |

---

## 22.11 Hot Keys, Big Keys, and Scaling Redis

| Problem | Symptom | Remedy |
|---------|---------|--------|
| **Hot key** (one key gets most traffic) | One node/CPU saturated; latency spikes | **L1 in-process cache** with short TTL in front of Redis; replicate the key under several suffixed names (`key#0..#7`) and pick randomly; read replicas |
| **Big key** | Latency spikes during reads/deletes/replication | Split, trim, compress, paginate |
| **Single-thread saturation** | CPU 100% on the main thread | Reduce O(N) commands, pipeline, shard (Cluster), move heavy logic out |
| **Network saturation** | High bandwidth, large values | Smaller values, compression, local cache |
| **Cold-start stampede** | After restart/failover the DB is flooded | Warm-up, single-flight, rate-limit rebuilds, staggered TTLs |

**Two-level cache (L1 + L2)**
```mermaid
flowchart LR
    A[Request] --> L1[In-process memory cache<br/>seconds TTL]
    L1 -. miss .-> L2[(Redis<br/>minutes TTL)]
    L2 -. miss .-> DB[(Database)]
    PUB[Invalidation via Pub/Sub or events] -.-> L1
```
**.NET 9 HybridCache** provides L1+L2 with stampede protection built in; evaluate it before hand-rolling.

---

## 22.12 Failure Modes and Fallbacks (Extended)

| Failure | What happens | Design response |
|---------|--------------|-----------------|
| **Redis unreachable/slow** | Timeouts, thread blocking if sync calls | Short timeouts, async only, **circuit breaker**, fall back to DB/local cache, shed load |
| **Failover (Sentinel/Cluster)** | Seconds of errors; some acknowledged writes lost | Retry idempotently; reconnect with backoff; reconcile counters/locks |
| **Replica read returns stale data** | Cache/state slightly behind | Read primary for correctness-sensitive keys |
| **Eviction under memory pressure** | Keys vanish unexpectedly | Never rely on presence; plan memory headroom; alert on evictions |
| **Fork/snapshot latency** | Latency spike during RDB/AOF rewrite | Right-size memory, schedule, monitor |
| **Cluster resharding** | `MOVED`/`ASK` redirections; brief errors | Cluster-aware client, retry |
| **Big key / slow command** | Whole instance stalls | Slowlog monitoring, command review, ACL-deny dangerous commands |
| **Pub/Sub gap** | Missed messages during disconnect | Resync state on reconnect; use Streams for important events |
| **Security breach** (exposed port, no auth) | Data exfiltration/destruction | Private network, ACLs, TLS, disable dangerous commands |

---

## 22.13 Case Studies

### Case A (Familiar): Station Availability at Scale
- **Need:** millions of map views asking "which stations have batteries?"
- **Design:** station availability counts maintained by the swap workflow (DB authoritative) → published as events → projection writes a **hash per region/tile** in Redis (`avail:v1:{tile}`) with short TTL; clients read via API with ETag; L1 cache for hottest tiles.
- **Consistency:** displayed availability may lag by seconds; **the actual unlock decision always checks the DB**.
- **Failure:** Redis down → read from a replica/read model with a stale marker.

### Case B (Familiar): Swap Progress over SSE
- Worker `XADD`s to `swap:{id}:events` with `MAXLEN ~ 200` and key expiry; SSE controller reads with `Last-Event-ID`; on cursor-too-old → `reset` and snapshot refetch (Part 6.11).

### Case C (New): API Gateway Rate Limiting
- Sliding-window Lua per API key; plan tiers set limit/window; fail-open with a local token-bucket if Redis is down; metrics for rejections per key; hot-key mitigation for very large tenants.

### Case D (New): Ride-Sharing Driver Matching
- Drivers send location every few seconds → `GEOADD` into **per-city, per-cell keys** with TTL; nearby search uses `GEOSEARCH`; trip state stays in PostgreSQL. Redis loss only causes drivers to reappear within seconds.

### Case E (New): Payment Idempotency Front-Door
- Redis `SET NX` claims the idempotency key and returns stored responses for replays; the **DB unique constraint on (merchant, idempotency_key)** is the real guarantee; Redis only reduces DB load and handles in-flight duplicates quickly.

### Case F (New): Flash Sale
- CDN + Redis page cache with single-flight; **Lua stock gate** admits only as many buyers as stock; accepted buyers go to a queue → DB guarded update/reservation; reconciliation corrects the gate; excess requests get a fast "sold out".

---

## 22.14 When NOT to Use Redis
- The data is the **source of truth** and loss is unacceptable.
- A single database query with a good index already meets latency and load targets.
- You'd store large blobs or unbounded collections.
- The team can't operate failover, memory monitoring, and security.
- A broker (RabbitMQ/Kafka) is the correct tool for durable messaging.

## 22.15 Checklist
- Which structure fits the access pattern? Is any command O(N) on a big key?
- Is every cache key TTL'd (with jitter), versioned, and bounded in size?
- Is the Redis role defined (cache / counter / limiter / lock / stream), with its loss tolerance?
- Are timeouts short, calls async, and a breaker + fallback in place?
- Is persistence/replication matched to the role? Is failover tested?
- Are hot keys and big keys monitored? Are evictions alerting?
- Do locks have owners, TTLs, and (if correctness matters) fencing or DB constraints?
- Is access secured (private network, ACLs, TLS)?

---

