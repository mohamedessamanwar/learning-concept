# Partitioning

> Split one logical table or topic into parts, for pruning and maintenance (tables) or parallelism and ordering (Kafka).

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 151 | [6.7.2 The Core Model: Topic, Partition, Offset](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#672-the-core-model-topic-partition-offset)<br>[2. Consumer Groups: Sharing Partitions](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#2-consumer-groups-sharing-partitions)<br>[1. One Partition and the Positions That Matter](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#1-one-partition-and-the-positions-that-matter)<br>[6.7.12 Partitioning in Depth](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#6712-partitioning-in-depth) |
| [Large Database & High-Volume Data Design](../databases/part-4-large-database-high-volume-data-design.md) | 43 | [4.2 Large Tables and Partitioning](../databases/part-4-large-database-high-volume-data-design.md#42-large-tables-and-partitioning)<br>[3. Partitioning Types](../databases/part-4-large-database-high-volume-data-design.md#3-partitioning-types)<br>[4. Partition Pruning](../databases/part-4-large-database-high-volume-data-design.md#4-partition-pruning)<br>[6. When Partitioning Is Useful vs. Unnecessary](../databases/part-4-large-database-high-volume-data-design.md#6-when-partitioning-is-useful-vs-unnecessary) |
| [Database Internals](../databases/part-27-database-internals-how-things-work-inside.md) | 21 | [27.7 Partitioning Internals](../databases/part-27-database-internals-how-things-work-inside.md#277-partitioning-internals) |
| [Scaling Databases for Millions of Reads and…](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 19 | — |
| [Resource Mindset](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md) | 16 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 14 | — |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 12 | — |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 11 | [Case 6: Poison Message Blocks a Partition (Head-of-Line Bl](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-6-poison-message-blocks-a-partition-head-of-line-blocking)<br>[Case 12: One Giant Tenant Overloads a Single Shard/Partiti](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-12-one-giant-tenant-overloads-a-single-shardpartition) |
| [Scalability, High Availability, Fault Tolera…](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md) | 10 | — |
| [Data Modeling in Depth](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md) | 10 | — |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 9 | — |
| [Practical End-to-End Business Scenarios](../use-cases/part-11-practical-end-to-end-business-scenarios.md) | 7 | — |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 7 | — |
| [Database Design & Data Modeling Mindset](../foundations/part-1-database-design-data-modeling-mindset.md) | 6 | — |
| [Product Mindset](../practice/part-24-product-mindset-from-business-requirement-to-archite.md) | 5 | — |
| [The Query Optimizer and RAM Inside the Datab…](../databases/part-34-the-query-optimizer-and-ram-inside-the-database.md) | 5 | — |
| [Scalability Levers, Config-Driven Design and…](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md) | 5 | — |
| [Payment Processing Architecture](../use-cases/payment-processing.md) | 5 | — |
| [Scalability, Performance & Distributed Syste…](../scalability/part-8-scalability-performance-distributed-systems-concepts.md) | 4 | — |
| [Decision-Making Cheat Sheets](../practice/part-10-decision-making-cheat-sheets.md) | 4 | — |
| [Advanced Scalability & Capacity Engineering](../scalability/part-20-advanced-scalability-capacity-engineering.md) | 4 | — |

## Related concepts

<div class="chips"><a href="replication.md">Replication</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="indexing.md">Indexing</a><a href="caching.md">Caching</a><a href="kafka.md">Kafka</a><a href="sharding.md">Sharding</a></div>
