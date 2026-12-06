# Part 5 – Caching & Redis Design Decisions

> **Related deep dives:** [Part 22 – Redis in Depth: Data Structures, Recipes, Topologies and Failure Behavior](part-22-redis-in-depth-data-structures-recipes-topologies-an.md#part-22--redis-in-depth-data-structures-recipes-topologies-and-failure-behavior), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability), [Part 38 – RAM Budgeting and the .NET Garbage Collector in Depth](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#part-38--ram-budgeting-and-the-net-garbage-collector-in-depth)

## Architecture sketch

```arch
{
 "title": "Cache-aside: read path and invalidation",
 "nodes": [
  {
   "id": "c",
   "label": "Client",
   "type": "client",
   "col": 0,
   "row": 1
  },
  {
   "id": "lb",
   "label": "Load balancer",
   "type": "lb",
   "col": 1,
   "row": 1
  },
  {
   "id": "a1",
   "label": "API",
   "type": "service",
   "col": 2,
   "row": 0.3
  },
  {
   "id": "a2",
   "label": "API",
   "type": "service",
   "col": 2,
   "row": 1.7
  },
  {
   "id": "r",
   "label": "Redis\n(cache-aside)",
   "type": "cache",
   "col": 3,
   "row": 0
  },
  {
   "id": "pg",
   "label": "PostgreSQL",
   "type": "db",
   "col": 3,
   "row": 2
  }
 ],
 "edges": [
  [
   "c",
   "lb",
   "GET /product/42"
  ],
  [
   "lb",
   "a1"
  ],
  [
   "lb",
   "a2"
  ],
  [
   "a1",
   "r",
   "1. get (hit?)"
  ],
  [
   "a2",
   "pg",
   "2. miss: query"
  ],
  [
   "a1",
   "pg",
   "3. fill cache, TTL",
   {
    "dashed": true
   }
  ]
 ]
}
```





> **The honest starting point:** a cache is a **second copy of data that can be wrong**. Every cache you add trades correctness and simplicity for speed. Add one only when you can name the expensive thing it protects.

---

## 5.0 The Mental Model

```mermaid
flowchart LR
    A[Request] --> B{In cache?}
    B -- Hit --> C[Return fast: ~1 ms]
    B -- Miss --> D[Load from DB / API: ~20-500 ms]
    D --> E[Store in cache with TTL]
    E --> C
```

**Before adding Redis, ask:**

1. What is expensive? (a slow query, a third-party API, a heavy computation)
2. How often is the same thing read vs. changed? (**read/write ratio**; caching shines at high read, low change)
3. How stale can it be? (seconds, minutes, never)
4. What happens if the cache is empty or down? (can the source survive the full load?)
5. Is a simpler option enough? (an index, an in-process `IMemoryCache`, HTTP caching, a summary table)

### Cache Layers

| Layer | Good for | Catch |
|-------|----------|-------|
| In-process (`IMemoryCache`) | Tiny, hot, rarely changing data (config, station list) | Each instance has its own copy; inconsistency across pods; lost on restart |
| Distributed (Redis) | Shared across instances; larger data; shared counters | Network hop (~0.5 ms), another system to run |
| HTTP/CDN/browser | Public, static-ish responses | Hard to invalidate quickly |
| Database-level (materialized view, summary table) | Expensive aggregations | Refresh logic |

> **Tip:** two-level cache (small in-memory L1 in front of Redis L2) reduces Redis round trips for very hot keys, at the price of short-lived inconsistency between instances.

---

## 5.1 Caching Patterns

### Cache-Aside (Lazy Loading) – the default

**Problem solved:** repeated expensive reads.
**How:** app checks cache; on a miss, loads from DB and writes to cache.

```csharp
public async Task<StationDto> GetStationAsync(Guid id, CancellationToken ct)
{
    var key = $"product:{id}";
    var cached = await _redis.StringGetAsync(key);
    if (cached.HasValue) return JsonSerializer.Deserialize<StationDto>(cached!)!;

    var station = await _db.Stations.AsNoTracking().Where(s => s.Id == id)
                       .Select(s => new StationDto(s.Id, s.Name, s.Region)).FirstAsync(ct);

    await _redis.StringSetAsync(key, JsonSerializer.Serialize(station), TimeSpan.FromMinutes(10));
    return station;
}
```

| Question | Answer |
|----------|--------|
| Use when | Read-heavy, tolerable staleness, data can be reloaded from source |
| Avoid when | Data must always be exactly current (balances, stock reservations) |
| If Redis is down | **Fall back to the DB.** Wrap Redis calls in try/catch + short timeout; log; continue. But beware: all traffic now hits the DB (see stampede/avalanche) |
| Consistency | **Eventually consistent**: stale until TTL expires or you invalidate |

### Read-Through

Same idea as cache-aside, but the **cache layer itself** loads from the source on a miss (the app only talks to the cache abstraction). In .NET this is usually a wrapper like `HybridCache`/`GetOrCreateAsync`.

| Use when | You want one place implementing load-on-miss and stampede protection |
|----------|---------------------------------------------------------------------|
| Avoid when | You need custom loading logic per call site |
| Redis down | The wrapper must fall through to the source |
| Consistency | Same as cache-aside |

### Write-Through

Writes go to the cache **and** the database as part of the same operation.

| Use when | Reads right after writes must hit a fresh cache; read-heavy data with infrequent writes |
|----------|------------------------------------------------------------------------------------------|
| Avoid when | Write-heavy data (you pay cache write cost for values never read) |
| Redis down | Writes still succeed to DB; cache must be rebuilt/invalidated after recovery |
| Consistency | Better than cache-aside; but two writes can fail independently (DB ok, cache failed) → stale. Prefer **write DB, then delete cache key**. |

### Write-Behind (Write-Back)

App writes to the cache; cache asynchronously persists to the DB later.

| Use when | Extremely high write rates where DB can't keep up and **some loss is acceptable** (e.g., counters, view counts) |
|----------|-----------------------------------------------------------------------------------------------------------------|
| **Avoid when** | **Financial or critical business data.** If Redis loses data before flush, it's gone |
| Redis down | Unflushed writes may be lost |
| Consistency | Weak; DB lags behind |

> **[Red flag]** Treating Redis as the system of record for important data via write-behind, without durable queues and reconciliation.

---

## 5.2 TTL and Invalidation

### The Problem

> "There are only two hard things in computer science: cache invalidation and naming things."

### TTL (Time To Live)

- **Solves:** guarantees staleness is **bounded**, even if you forget to invalidate.
- **Pick a TTL by asking:** "how long can wrong data be shown before it matters?" Station name: hours. Battery availability: seconds. Wallet balance: don't cache, or ≤ 1–2 s.
- **Add jitter** (random ± 10–20%) so keys created together don't expire together (avalanche).

```csharp
var ttl = TimeSpan.FromMinutes(10) + TimeSpan.FromSeconds(Random.Shared.Next(0, 60));
```

### Invalidation Strategies

| Strategy | How | Trade-off |
|----------|-----|-----------|
| **TTL only** | Wait for expiry | Simple, but stale for up to TTL |
| **Delete on write** | After DB commit, `DEL key` | Fresh; but if the delete fails, stale until TTL |
| **Update on write** | Write new value into the cache | Risk of race with concurrent readers writing old data |
| **Event-based** | Publish "StationChanged" and let subscribers evict | Decoupled; eventual |
| **Versioned keys** | `station:v12:{id}`; bump version | No delete needed; old keys expire on their own |

**Race to watch (stale write after invalidation):**

```mermaid
sequenceDiagram
    participant A as Reader A
    participant B as Writer B
    participant C as Cache
    participant D as DB
    A->>C: GET key (miss)
    A->>D: SELECT (old value)
    B->>D: UPDATE (new value)
    B->>C: DEL key
    A->>C: SET key (OLD value!)
    Note over C: Cache now holds stale data until TTL
```

**Mitigation:** TTL as a safety net; version numbers in values; shorter TTL for data that changes often.

> **Rule:** *always combine invalidation with a TTL.* Invalidation can fail; TTL ensures eventual cleanup.

---

## 5.3 Cache Failure Modes

```mermaid
flowchart TD
    A[Cache problems] --> S[Stampede
    one hot key expires, many requests hit DB]
    A --> P[Penetration
    requests for keys that don't exist, always miss]
    A --> V[Avalanche
    many keys expire at once or Redis is down]
```

### Cache Stampede (Thundering Herd)

| | |
|-|-|
| **Problem** | A popular key expires; 5,000 concurrent requests all miss and hit the DB with the same expensive query. |
| **Solutions** | **Single-flight / per-key lock** (one request recomputes, others wait); **stale-while-revalidate** (serve old value while one refresher updates); **early/probabilistic refresh** before expiry; TTL jitter. |
| **Avoid when** | Don't add locks around cheap queries. |
| **Redis down** | Everyone stampedes the DB. Add in-process single-flight so each instance sends at most one query per key. |
| **Consistency** | Locking reduces load, not correctness. |

```csharp
// In-process single-flight per key (prevents N identical loads within one instance)
private static readonly ConcurrentDictionary<string, Lazy<Task<StationDto>>> _inflight = new();

public Task<StationDto> GetAsync(Guid id, CancellationToken ct)
    => _inflight.GetOrAdd($"product:{id}", _ => new Lazy<Task<StationDto>>(async () =>
    {
        try { return await LoadAndCacheAsync(id, ct); }
        finally { _inflight.TryRemove($"product:{id}", out _); }
    })).Value;
```

### Cache Penetration

| | |
|-|-|
| **Problem** | Requests for non-existent keys (bad IDs, attacks) always miss and always hit the DB. |
| **Solutions** | **Cache negative results** briefly (`null` marker, short TTL); **validate input** early; **Bloom filter** for large key spaces; rate limiting. |
| **Avoid** | Long TTL on "not found" if the item may be created soon. |
| **Consistency** | Newly created item may appear "missing" until the negative entry expires. Short TTL (30–60 s) or delete on create. |

### Cache Avalanche

| | |
|-|-|
| **Problem** | Many keys expire simultaneously or Redis crashes → the DB receives the full load at once. |
| **Solutions** | **TTL jitter**; staggered warm-up; **Redis high availability** (replica + failover); **circuit breaker / rate limit** protecting the DB; graceful degradation (serve stale, reduced functionality). |
| **Key point** | Ask "**can the database survive with zero cache?**" If not, the cache is a hidden dependency (a single point of failure) and you must protect the database separately. |

---

## 5.4 Redis Beyond Caching

### Distributed Locks

| | |
|-|-|
| **Problem** | Ensure only one instance performs an action (run a scheduled job, process a resource). |
| **How** | `SET lock:key <token> NX PX 30000`; release only if the token matches (Lua script). |
| **Use when** | Coordinating work across instances where occasional double execution is tolerable or the action is idempotent. |
| **Avoid when** | Correctness depends on **exclusive** access. Redis locks can fail (clock drift, GC pauses, failover). Use **database constraints / row locks / optimistic concurrency / fencing tokens** for correctness. |
| **Redis down** | Can't acquire the lock → decide: fail the operation, skip, or proceed (only if idempotent). |
| **Consistency** | Best-effort mutual exclusion. **Never rely on it alone for money or inventory.** |

```csharp
var token = Guid.NewGuid().ToString();
if (await _redis.StringSetAsync("lock:daily-report", token, TimeSpan.FromSeconds(60), When.NotExists))
{
    try { await RunReportAsync(ct); }
    finally
    {
        // release only if we still own it
        await _redis.ScriptEvaluateAsync(
            "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end",
            new RedisKey[] { "lock:daily-report" }, new RedisValue[] { token });
    }
}
```

> **Better for correctness:** a unique constraint or `UPDATE ... WHERE status = 'Pending'` in the database. It is atomic and survives Redis failure.

### Redis Counters

| | |
|-|-|
| **Problem** | High-frequency increments (page views, rate counters, "swaps today") would hammer the DB. |
| **How** | `INCR` / `INCRBY` are atomic and very fast. Periodically flush totals to the DB. |
| **Use when** | Approximate or ephemeral counts; rate limiting. |
| **Avoid when** | Counts are legally/financially exact and must survive a crash. |
| **Redis down** | Counts reset or are lost. Decide if acceptable; otherwise use the DB. |
| **Consistency** | Atomic within Redis; the DB copy lags. |

### Distributed Rate Limiting

```mermaid
flowchart LR
    C[Client] --> A1[API instance 1]
    C --> A2[API instance 2]
    A1 --> R[(Redis counters per user/window)]
    A2 --> R
    R -->|count > limit| X[429 Too Many Requests]
```

| | |
|-|-|
| **Problem** | N instances each rate-limit locally, so the real limit is N × limit. |
| **How** | Shared counter per key & window in Redis (fixed window, sliding window, token bucket via Lua). |
| **Use when** | Public APIs, protecting third-party quotas, abuse prevention. |
| **Avoid when** | A per-instance limit is enough, or accuracy is not important. |
| **Redis down** | **Fail open** (allow traffic, log) for availability, or **fail closed** for security-critical endpoints. Choose consciously. Fall back to a coarse in-memory limiter. |
| **Consistency** | Near-exact within Redis; small races at window boundaries. |

### Pub/Sub and Streams
Redis Pub/Sub (ephemeral, no replay) and Redis Streams (durable-ish log with consumer groups) are covered in **Part 6.9**, next to RabbitMQ and Kafka.

## 5.5 Caching vs. Redis as Messaging/Streaming Infrastructure

| | Redis as **cache** | Redis as **message/stream infra** |
|-|--------------------|-----------------------------------|
| Data loss on Redis failure | **Acceptable** (can be rebuilt from source) | **Not acceptable** for important messages |
| Source of truth | The DB/API | **Redis itself** (until processed) |
| Persistence needed | No | Yes (AOF/replication), and still weaker than a broker |
| Failure plan | Fall back to source | Need durable recovery |
| Eviction policy | LRU/TTL is fine | **Eviction can silently drop your data!** |
| Typical config | `maxmemory-policy allkeys-lru` | `noeviction`, persistence on |

> **Warning:** the same Redis instance configured for **cache** (evict when full) and for **queues/locks** (never evict) is a dangerous combination. **Separate instances (or at least separate configs) for cache vs. critical data.**

---

## 5.6 When Redis Is Useful vs. Unnecessary Complexity

```mermaid
flowchart TD
    A[Considering Redis] --> B{What is the problem?}
    B -- Slow repeated read --> C{Can an index / query fix / summary table fix it?}
    C -- Yes --> D[Do that first]
    C -- No --> E[Cache-aside with TTL]
    B -- Shared counters / rate limits --> F[Redis counters]
    B -- Coordinate instances --> G{Is exclusivity correctness-critical?}
    G -- Yes --> H[DB constraint / row lock]
    G -- No --> I[Redis lock]
    B -- Messaging --> J{Must not lose messages?}
    J -- Yes --> K[RabbitMQ / Kafka]
    J -- No, ephemeral --> L[Pub/Sub]
```

**Redis is a good fit:** hot read caches, counters, rate limiting, short-lived coordination, session/state with TTL, leaderboards, deduplication keys with TTL.

**Redis adds unnecessary complexity when:**
- A single app instance with `IMemoryCache` suffices.
- The "slow query" would be fixed by an index.
- Data must be strongly consistent.
- You can't operate it (HA, memory sizing, persistence, monitoring).
- You use it as a primary datastore for critical data without a plan.

### General Failure Checklist for Redis

| Question | Good answer |
|----------|-------------|
| What if Redis is down? | The app degrades gracefully: falls back to DB/skips cache, with timeouts and a circuit breaker |
| What if it's slow? | Short `ConnectTimeout`/`SyncTimeout`; don't let Redis latency stall requests |
| What if it's full? | Eviction policy matches use; memory alerts |
| What if data is lost? | Can be rebuilt or loss is acceptable |
| What if keys collide? | Namespaced keys: `app:env:entity:id` |

```csharp
// Defensive cache read: never let cache failure break the request
try
{
    var v = await _redis.StringGetAsync(key).WaitAsync(TimeSpan.FromMilliseconds(100), ct);
    if (v.HasValue) return Deserialize(v);
}
catch (Exception ex) when (ex is RedisException or TimeoutException)
{
    _logger.LogWarning(ex, "Cache unavailable for {Key}; falling back to source", key);
}
return await LoadFromSourceAsync(ct);
```

### Tricks & Tips

- Namespace and **version** your keys; include all inputs that affect the value.
- Keep values **small**; large values block Redis (single-threaded command execution).
- Avoid `KEYS *` in production; use `SCAN`.
- Cache **DTOs**, not EF entities.
- Monitor **hit ratio**: a cache with a 20% hit ratio may cost more than it saves.
- Never cache security-sensitive data without thinking about key scoping per user/tenant.

---

