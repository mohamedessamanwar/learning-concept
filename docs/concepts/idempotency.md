# Idempotency

> Doing an operation twice has the same effect as doing it once; the defense against duplicate delivery and retries.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 43 | [6.12 Reliability: The Dual-Write Problem, Outbox, Inbox an](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#612-reliability-the-dual-write-problem-outbox-inbox-and-idempotency)<br>[Idempotency Techniques](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#idempotency-techniques) |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 24 | — |
| [Payment Processing Architecture](../use-cases/payment-processing.md) | 24 | — |
| [Practical End-to-End Business Scenarios](../use-cases/part-11-practical-end-to-end-business-scenarios.md) | 14 | — |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 12 | — |
| [Failure Thinking, Observability & Fault Tole…](../observability/part-7-failure-thinking-observability-fault-tolerance.md) | 10 | — |
| [Connection Management & Reconnection Strateg…](../runtime/part-14-connection-management-reconnection-strategies.md) | 10 | — |
| [Efficiency Engineering & Optimization Scenar…](../scalability/part-17-efficiency-engineering-optimization-scenarios.md) | 9 | — |
| [Scaling Databases for Millions of Reads and…](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 9 | — |
| [Saga Deep Dive](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md) | 9 | — |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 8 | [Recipe 2: Idempotency Keys for APIs/Webhooks](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#recipe-2-idempotency-keys-for-apiswebhooks)<br>[Case E (New): Payment Idempotency Front-Door](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#case-e-new-payment-idempotency-front-door) |
| [Resilience Engineering & Resilient Patterns](../reliability/part-13-resilience-engineering-resilient-patterns.md) | 7 | — |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 7 | — |
| [Scalability, High Availability, Fault Tolera…](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md) | 7 | — |
| [Code Review Tricks & Engineering Red Flags](../practice/part-9-code-review-tricks-engineering-red-flags.md) | 6 | — |
| [Communication Patterns & Protocol Selection](../eda/part-12-communication-patterns-protocol-selection.md) | 6 | — |
| [Large Database & High-Volume Data Design](../databases/part-4-large-database-high-volume-data-design.md) | 5 | — |
| [Data Processing](../runtime/part-28-data-processing-batch-vs-stream-and-disk-vs-ram.md) | 5 | — |
| [RAG and Vector Databases](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md) | 4 | — |

## Related concepts

<div class="chips"><a href="retry-and-backoff.md">Retry and backoff</a><a href="partitioning.md">Partitioning</a><a href="outbox-pattern.md">Outbox pattern</a><a href="replication.md">Replication</a><a href="redis.md">Redis</a><a href="kafka.md">Kafka</a></div>
