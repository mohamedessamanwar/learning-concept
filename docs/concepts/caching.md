# Caching

> Keep a copy of expensive-to-compute data closer to the reader, and decide how it is invalidated.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Caching & Redis Design Decisions](../caching/part-5-caching-redis-design-decisions.md) | 58 | [Cache Layers](../caching/part-5-caching-redis-design-decisions.md#cache-layers)<br>[5.1 Caching Patterns](../caching/part-5-caching-redis-design-decisions.md#51-caching-patterns)<br>[Cache-Aside (Lazy Loading) – the default](../caching/part-5-caching-redis-design-decisions.md#cache-aside-lazy-loading--the-default)<br>[5.3 Cache Failure Modes](../caching/part-5-caching-redis-design-decisions.md#53-cache-failure-modes) |
| [Resource Mindset](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md) | 30 | — |
| [The Query Optimizer and RAM Inside the Datab…](../databases/part-34-the-query-optimizer-and-ram-inside-the-database.md) | 21 | [34.6 Plan Caching, Prepared Statements, Parameters](../databases/part-34-the-query-optimizer-and-ram-inside-the-database.md#346-plan-caching-prepared-statements-parameters) |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 20 | — |
| [Data Processing](../runtime/part-28-data-processing-batch-vs-stream-and-disk-vs-ram.md) | 19 | — |
| [CI/CD with GitHub Actions](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md) | 18 | — |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 17 | — |
| [Scaling Databases for Millions of Reads and…](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 17 | — |
| [API & Database Performance Mindset](../foundations/part-3-api-database-performance-mindset.md) | 12 | [6. Compression & Caching in ASP.NET Core](../foundations/part-3-api-database-performance-mindset.md#6-compression--caching-in-aspnet-core) |
| [Large Database & High-Volume Data Design](../databases/part-4-large-database-high-volume-data-design.md) | 12 | — |
| [RAM Budgeting and the .NET Garbage Collector…](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md) | 11 | — |
| [Advanced Scalability & Capacity Engineering](../scalability/part-20-advanced-scalability-capacity-engineering.md) | 10 | — |
| [.NET Runtime Internals](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md) | 10 | — |
| [Database Internals](../databases/part-27-database-internals-how-things-work-inside.md) | 10 | — |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 9 | [Case 3: Cache Stampede After Redis Restart](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-3-cache-stampede-after-redis-restart) |
| [Scalability Levers, Config-Driven Design and…](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md) | 9 | [Caching and Edge](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md#caching-and-edge) |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 8 | — |
| [Product Mindset](../practice/part-24-product-mindset-from-business-requirement-to-archite.md) | 8 | — |
| [Scalability, High Availability, Fault Tolera…](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md) | 8 | — |
| [RAG and Vector Databases](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md) | 7 | — |
| [Code Design, Responsibilities & Orchestration](../foundations/part-2-code-design-responsibilities-orchestration.md) | 5 | — |
| [Scalability, Performance & Distributed Syste…](../scalability/part-8-scalability-performance-distributed-systems-concepts.md) | 5 | — |
| [Decision-Making Cheat Sheets](../practice/part-10-decision-making-cheat-sheets.md) | 5 | [10.5 Redis vs. Database, Cache vs. Read Replica](../practice/part-10-decision-making-cheat-sheets.md#105-redis-vs-database-cache-vs-read-replica) |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 5 | — |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 4 | — |

## Related concepts

<div class="chips"><a href="replication.md">Replication</a><a href="redis.md">Redis</a><a href="partitioning.md">Partitioning</a><a href="indexing.md">Indexing</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="postgresql.md">PostgreSQL</a></div>
