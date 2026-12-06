# Part 9 – Code Review Tricks & Engineering Red Flags

> **Related deep dives:** [Part 25 – Resource Mindset: CPU, RAM, Disk, Network, Parallelism and Capacity](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md#part-25--resource-mindset-cpu-ram-disk-network-parallelism-and-capacity), [Part 26 – .NET Runtime Internals: Garbage Collector, Memory, Thread Pool and Throughput Tuning](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#part-26--net-runtime-internals-garbage-collector-memory-thread-pool-and-throughput-tuning), [Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#part-6--event-driven-architecture-eda-messaging-pubsub-streams-ordering-and-reliability), [Part 40 – CI/CD with GitHub Actions: From Pull Request to Production](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md#part-40--cicd-with-github-actions-from-pull-request-to-production)




> **How to use this part:** keep it open during code review (yours and others'). Each red flag lists **what to notice**, **why it is a problem**, **the better alternative**, and **when the original is acceptable**. A red flag is a reason to ask a question, not an automatic rejection.

---

## 9.1 Loops

| What to notice | Why it is a problem | Better alternative | When it is acceptable |
|----------------|--------------------|--------------------|----------------------|
| `await` DB/API call inside `foreach` | N round trips; latency = N × RTT; pool pressure | Single query with `IN`/`ANY`, bulk insert, `ExecuteUpdate`, batch API | N is tiny and fixed (≤3), or each item truly needs its own transaction/side effect |
| Loop that could be one batch | Same as above, plus N commits | Chunk (500 to 5,000) and commit per chunk | Per-item failure isolation is more important than speed |
| Sequential loop over **independent** calls | Latency adds instead of overlapping | Bounded parallelism (`Parallel.ForEachAsync`, `SemaphoreSlim`) | Calls depend on each other, or ordering matters |
| `Task.WhenAll` over unbounded list | Pool exhaustion, rate-limit bans, memory spikes | Bound with `MaxDegreeOfParallelism` or a channel | List is small and known (≤10) |
| `ToList()` inside a loop / nested loops over big collections | O(n²) CPU and allocations | Dictionary/HashSet lookup, pre-group | Collections are tiny |

```csharp
// RED FLAG
foreach (var id in ids) { var s = await _repo.GetAsync(id, ct); result.Add(s); }

// BETTER: one round trip, then in-memory lookup if needed
var stations = await _db.Stations.AsNoTracking().Where(s => ids.Contains(s.Id)).ToListAsync(ct);
```

## 9.2 Database

| What to notice | Why it is a problem | Better alternative | When acceptable |
|----------------|--------------------|--------------------|-----------------|
| `SELECT *` / loading whole entities for a list screen | Over-fetching; kills index-only scans | Projection to a DTO | Entity is narrow and you will modify it |
| `ToListAsync()` on thousands of rows | Memory + GC + long response | Pagination (keyset), streaming, `AsAsyncEnumerable` | Bounded small set (reference data) |
| No pagination on a list endpoint | One request can take the service down | Enforce max page size server-side | Endpoint returns a small, bounded set |
| Query on a column with no index | Sequential scan on large tables | Index matching the query (composite order!) | Table is small |
| N+1 (lazy loading or per-row lookups) | 1 + N queries | `Include`/projection/JOIN, batched lookups | Never on hot paths |
| `OFFSET` with large pages | DB reads and discards rows | Keyset pagination | Admin screens, small tables |
| Function on indexed column in `WHERE` | Index not used | Range predicate / expression index | Table is small |
| Transaction spans an HTTP call | Locks and connection held for external latency | Call first, short transaction after | Never |
| `Count()` for "has any?" | Counts all rows | `Any()` | Never |
| Tracking enabled on read-only queries | Memory + CPU | `AsNoTracking()` | You will update the entities |

## 9.3 APIs

| What to notice | Why | Better | Acceptable when |
|----------------|-----|--------|-----------------|
| Many external calls per request | Latency + failure probability multiply | Combine, cache, parallelize independent calls, move to async | Calls are genuinely required and fast |
| Independent calls executed sequentially | Wasted wall-clock time | `Task.WhenAll` with timeouts | One depends on the other's result |
| No timeout on `HttpClient` / DB command | Thread/connection held forever | Explicit per-call + overall timeouts | Never |
| Large payload for a small UI need | Bandwidth, serialization CPU | DTO projection, pagination, compression | Internal bulk export |
| No fallback for optional dependency | Optional feature breaks core flow | Fallback / degrade gracefully | Dependency is core and no substitute exists |
| Retrying non-idempotent `POST` | Duplicate charges/records | Idempotency key or no retry | Operation is idempotent |
| New `HttpClient` per request | Socket exhaustion | `IHttpClientFactory` / typed clients | Never |

## 9.4 Message Brokers

| What to notice | Why | Better | Acceptable when |
|----------------|-----|--------|-----------------|
| Handler not safe to run twice | At-least-once delivery means duplicates *will* happen | Inbox table / unique constraint / natural idempotency | Duplicates are harmless (idempotent by nature) |
| Assumes ordering | Retries, competing consumers, multi-partition break order | Partition by aggregate ID, version checks, state-machine guards | Events are independent |
| `SaveChanges` then `Publish` | Either can fail independently | Transactional outbox | Loss is acceptable (metrics pings) |
| Consumer crash leaves partial work | Half-applied state | One transaction per message, ack after commit | Steps are individually idempotent |
| Immediate infinite requeue on failure | Hot loop, CPU burn, head-of-line blocking | Retry limit + delay + DLQ | Never |
| No DLQ monitoring | Failures pile up unnoticed | Alert when DLQ > 0, replay tool | Never |
| Unbounded consumer concurrency / big prefetch | Overloads DB and APIs | Bounded concurrency tuned to downstream limits | Downstream is truly unbounded (rare) |
| Settings hardcoded | Can't tune in production | Options bound to configuration | Constants that never change |

## 9.5 Architecture and Code Structure

| What to notice | Why | Better | Acceptable when |
|----------------|-----|--------|-----------------|
| Handler >200 lines or >7 dependencies | Several responsibilities mixed | Extract domain rules, services, strategies | Simple CRUD with one dependency |
| Class injecting `DbContext` *and* `HttpClient` *and* Redis | Orchestration + data access + business rules mixed | Separate reader/gateway interfaces | Thin orchestrator by design |
| Singleton holding per-user state | Breaks horizontal scaling and concurrency | Move state to DB/Redis; keep services stateless | Immutable config/cache |
| Static mutable state | Race conditions, hidden coupling | Inject, use concurrent types, or remove | Truly constant data |
| Everything synchronous, including non-critical side effects | User waits on notification/analytics | Outbox + background processing | User needs the result immediately |
| `.Result` / `.Wait()` on tasks | Thread-pool starvation, deadlocks | `await` all the way up | Application entry points in console apps |
| Generic `catch (Exception)` that swallows | Failures become invisible | Catch specific, log with context, rethrow or handle | Top-level boundary that logs and returns an error |
| Abstraction with one implementation and no foreseeable second | Indirection tax | Delete the layer | Needed for test seams at I/O boundaries |

## 9.6 The 60-Second Review Routine

```mermaid
flowchart TD
    A[Open the change] --> B[Count I/O calls per request path<br/>DB, HTTP, Redis, broker]
    B --> C[Any await inside a loop?]
    C --> D[Is every external call bounded by a timeout?]
    D --> E[What if this runs twice? What if out of order?]
    E --> F[What if the dependency is down right now?]
    F --> G[How would I see this failing in production?<br/>log / metric / alert]
    G --> H[Does it still work at 100x data?]
```

---

