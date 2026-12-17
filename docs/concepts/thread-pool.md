# Thread pool

> A shared set of worker threads; blocking them (sync over async) starves the whole service.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Runtime Performance, CPU, Memory & Resource…](../runtime/part-15-runtime-performance-cpu-memory-resource-starvation.md) | 10 | [5. Thread Pool Starvation (how it happens)](../runtime/part-15-runtime-performance-cpu-memory-resource-starvation.md#5-thread-pool-starvation-how-it-happens) |
| [.NET Runtime Internals](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md) | 9 | [Async and Thread Pool Behavior](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#async-and-thread-pool-behavior) |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 5 | — |

## Related concepts

<div class="chips"><a href="garbage-collection.md">Garbage collection</a><a href="caching.md">Caching</a><a href="retry-and-backoff.md">Retry and backoff</a></div>
