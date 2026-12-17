# Replication

> Keep copies of data on other nodes for read scaling and failover, at the cost of lag and consistency questions.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 43 | — |
| [Large Database & High-Volume Data Design](../databases/part-4-large-database-high-volume-data-design.md) | 39 | [4.3 Replication and Sharding](../databases/part-4-large-database-high-volume-data-design.md#43-replication-and-sharding)<br>[2. Replication](../databases/part-4-large-database-high-volume-data-design.md#2-replication)<br>[3. When a Read Replica Is Useful](../databases/part-4-large-database-high-volume-data-design.md#3-when-a-read-replica-is-useful)<br>[5. Replication Failure Scenarios](../databases/part-4-large-database-high-volume-data-design.md#5-replication-failure-scenarios) |
| [Scalability, High Availability, Fault Tolera…](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md) | 36 | [29.6 Replication Models and Consistency](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#296-replication-models-and-consistency)<br>[Lab 2: PostgreSQL Primary + Streaming Replica (Concept)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#lab-2-postgresql-primary--streaming-replica-concept) |
| [Scaling Databases for Millions of Reads and…](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 32 | [2. Replica Routing That Respects Consistency](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md#2-replica-routing-that-respects-consistency) |
| [Database Internals](../databases/part-27-database-internals-how-things-work-inside.md) | 24 | [27.6 Replication: How a Read Replica Actually Works](../databases/part-27-database-internals-how-things-work-inside.md#276-replication-how-a-read-replica-actually-works) |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 19 | — |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 12 | [Case 4: "My Update Disappeared" (Replica Lag)](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-4-my-update-disappeared-replica-lag) |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 10 | — |
| [Scalability, Performance & Distributed Syste…](../scalability/part-8-scalability-performance-distributed-systems-concepts.md) | 9 | — |
| [Product Mindset](../practice/part-24-product-mindset-from-business-requirement-to-archite.md) | 9 | — |
| [Advanced Scalability & Capacity Engineering](../scalability/part-20-advanced-scalability-capacity-engineering.md) | 8 | — |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 8 | — |
| [Decision-Making Cheat Sheets](../practice/part-10-decision-making-cheat-sheets.md) | 7 | [10.5 Redis vs. Database, Cache vs. Read Replica](../practice/part-10-decision-making-cheat-sheets.md#105-redis-vs-database-cache-vs-read-replica)<br>[10.7 Replication vs. Sharding](../practice/part-10-decision-making-cheat-sheets.md#107-replication-vs-sharding) |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 7 | — |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 6 | — |
| [Resource Mindset](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md) | 6 | — |
| [Scalability Levers, Config-Driven Design and…](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md) | 6 | — |
| [Streaming Data from the Database to the Fron…](../realtime/part-36-streaming-data-from-the-database-to-the-front-end.md) | 5 | — |
| [RAG and Vector Databases](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md) | 5 | — |
| [API & Database Performance Mindset](../foundations/part-3-api-database-performance-mindset.md) | 4 | — |

## Related concepts

<div class="chips"><a href="partitioning.md">Partitioning</a><a href="caching.md">Caching</a><a href="indexing.md">Indexing</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="sharding.md">Sharding</a><a href="redis.md">Redis</a></div>
