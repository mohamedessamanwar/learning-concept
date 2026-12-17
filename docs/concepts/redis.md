# Redis

> An in-memory data-structure server used for caching, locks, rate limits, pub/sub and streams.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Caching & Redis Design Decisions](../caching/part-5-caching-redis-design-decisions.md) | 50 | [5.4 Redis Beyond Caching](../caching/part-5-caching-redis-design-decisions.md#54-redis-beyond-caching)<br>[Redis Counters](../caching/part-5-caching-redis-design-decisions.md#redis-counters)<br>[5.5 Caching vs. Redis as Messaging/Streaming Infrastructur](../caching/part-5-caching-redis-design-decisions.md#55-caching-vs-redis-as-messagingstreaming-infrastructure)<br>[5.6 When Redis Is Useful vs. Unnecessary Complexity](../caching/part-5-caching-redis-design-decisions.md#56-when-redis-is-useful-vs-unnecessary-complexity) |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 41 | [22.1 How Redis Behaves (the Facts That Drive Design)](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#221-how-redis-behaves-the-facts-that-drive-design)<br>[22.3 Practical Recipes (C# with StackExchange.Redis)](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#223-practical-recipes-c-with-stackexchangeredis)<br>[22.4 Redis Streams and Pub/Sub (moved)](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#224-redis-streams-and-pubsub-moved)<br>[22.11 Hot Keys, Big Keys, and Scaling Redis](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md#2211-hot-keys-big-keys-and-scaling-redis) |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 24 | [6.8 Redis Streams and Pub/Sub](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#68-redis-streams-and-pubsub)<br>[6.8.1 Redis Streams in Depth (Light Durable Queue and Even](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#681-redis-streams-in-depth-light-durable-queue-and-event-buffer) |
| [Scalability, High Availability, Fault Tolera…](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md) | 15 | [Lab 1: Stateless API ×3 behind Nginx (+ Redis + PostgreSQL](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#lab-1-stateless-api-3-behind-nginx--redis--postgresql) |
| [Scaling Databases for Millions of Reads and…](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 13 | — |
| [Communication Patterns & Protocol Selection](../eda/part-12-communication-patterns-protocol-selection.md) | 8 | — |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 8 | [Case 3: Cache Stampede After Redis Restart](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-3-cache-stampede-after-redis-restart)<br>[Case 15: Redis Pub/Sub Message Lost During Deploy → Stuck ](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-15-redis-pubsub-message-lost-during-deploy--stuck-order) |
| [Connection Management & Reconnection Strateg…](../runtime/part-14-connection-management-reconnection-strategies.md) | 6 | [Redis Connection](../runtime/part-14-connection-management-reconnection-strategies.md#redis-connection) |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 6 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 6 | [21.7 Observing Redis, RabbitMQ and Kafka](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md#217-observing-redis-rabbitmq-and-kafka)<br>[Redis](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md#redis) |
| [Real-Time Delivery Lab](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md) | 6 | — |
| [CI/CD with GitHub Actions](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md) | 6 | — |
| [Failure Thinking, Observability & Fault Tole…](../observability/part-7-failure-thinking-observability-fault-tolerance.md) | 5 | — |
| [Advanced Scalability & Capacity Engineering](../scalability/part-20-advanced-scalability-capacity-engineering.md) | 5 | — |
| [RAG and Vector Databases](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md) | 5 | — |
| [Resilience Engineering & Resilient Patterns](../reliability/part-13-resilience-engineering-resilient-patterns.md) | 4 | — |
| [Data Processing](../runtime/part-28-data-processing-batch-vs-stream-and-disk-vs-ram.md) | 4 | — |

## Related concepts

<div class="chips"><a href="caching.md">Caching</a><a href="replication.md">Replication</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="idempotency.md">Idempotency</a><a href="partitioning.md">Partitioning</a><a href="kafka.md">Kafka</a></div>
