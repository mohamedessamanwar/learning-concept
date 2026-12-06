# Rate limiting

> Cap how much work a client can ask for, to protect shared capacity.

## Where it is covered

| Topic page | Mentions | Key sections |
|---|---|---|
| [Caching & Redis Design Decisions](../caching/part-5-caching-redis-design-decisions.md) | 7 | [Distributed Rate Limiting](../caching/part-5-caching-redis-design-decisions.md#distributed-rate-limiting) |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 6 | — |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 6 | [Recipe 3: Sliding-Window Rate Limiter (Sorted Set + Lua = at](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#recipe-3-sliding-window-rate-limiter-sorted-set--lua--atomic)<br>[Case C (New): API Gateway Rate Limiting](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#case-c-new-api-gateway-rate-limiting) |
| [Resilience Engineering & Resilie…](../reliability/part-13-resilience-engineering-resilient-patterns.md) | 5 | — |
| [Input/Output and Concurrency Eng…](../runtime/part-16-input-output-and-concurrency-engineering.md) | 4 | — |
| [Incident Case Library](../reliability/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 4 | — |
| [Sagas, Workflows, Audit, and the…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 4 | — |

## Related concepts

[Redis](redis.md) · [Retry and backoff](retry-and-backoff.md) · [Idempotency](idempotency.md) · [Caching](caching.md) · [Replication](replication.md) · [High availability and SPOF](high-availability-and-spof.md)
