# Rate limiting

> Cap how much work a client can ask for, to protect shared capacity.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Caching & Redis Design Decisions](../caching/part-5-caching-redis-design-decisions.md) | 7 | [Distributed Rate Limiting](../caching/part-5-caching-redis-design-decisions.md#distributed-rate-limiting) |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 6 | — |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 6 | [Recipe 3: Sliding-Window Rate Limiter (Sorted Set + Lua = ](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#recipe-3-sliding-window-rate-limiter-sorted-set--lua--atomic)<br>[Case C (New): API Gateway Rate Limiting](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#case-c-new-api-gateway-rate-limiting) |
| [Resilience Engineering & Resilient Patterns](../reliability/part-13-resilience-engineering-resilient-patterns.md) | 5 | — |
| [Input/Output and Concurrency Engineering](../runtime/part-16-input-output-and-concurrency-engineering.md) | 4 | — |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 4 | — |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 4 | — |

## Related concepts

<div class="chips"><a href="redis.md">Redis</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="idempotency.md">Idempotency</a><a href="caching.md">Caching</a><a href="replication.md">Replication</a><a href="high-availability-and-spof.md">High availability and SPOF</a></div>
