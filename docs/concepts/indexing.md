# Indexing

> A side structure that lets the database find rows without scanning the table, paid for on every write.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Large Database & High-Volume Data Design](../databases/part-4-large-database-high-volume-data-design.md) | 64 | [4. Index Types and When to Use Them](../databases/part-4-large-database-high-volume-data-design.md#4-index-types-and-when-to-use-them)<br>[Basic and Composite Indexes](../databases/part-4-large-database-high-volume-data-design.md#basic-and-composite-indexes)<br>[Covering Indexes (`INCLUDE`)](../databases/part-4-large-database-high-volume-data-design.md#covering-indexes-include)<br>[Partial / Filtered Indexes](../databases/part-4-large-database-high-volume-data-design.md#partial--filtered-indexes) |
| [RAG and Vector Databases](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md) | 43 | [Why a Normal Index Can't Do This](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#why-a-normal-index-cant-do-this)<br>[41.5 ANN Index Internals](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#415-ann-index-internals)<br>[3. Creating Indexes and Searching](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#3-creating-indexes-and-searching) |
| [The Query Optimizer and RAM Inside the Datab…](../databases/part-34-the-query-optimizer-and-ram-inside-the-database.md) | 35 | [Worked Example: Sequential Scan vs. Index Scan (illustrati](../databases/part-34-the-query-optimizer-and-ram-inside-the-database.md#worked-example-sequential-scan-vs-index-scan-illustrative-arithmetic) |
| [Scaling Databases for Millions of Reads and…](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 33 | — |
| [Database Design & Data Modeling Mindset](../foundations/part-1-database-design-data-modeling-mindset.md) | 32 | [6. Practical Example: "Processing" Records and Indexing](../foundations/part-1-database-design-data-modeling-mindset.md#6-practical-example-processing-records-and-indexing) |
| [Database Internals](../databases/part-27-database-internals-how-things-work-inside.md) | 28 | [27.2 Reading Data: Buffer Pool, Index Scan, Heap Fetch](../databases/part-27-database-internals-how-things-work-inside.md#272-reading-data-buffer-pool-index-scan-heap-fetch)<br>[B-tree Index Structure](../databases/part-27-database-internals-how-things-work-inside.md#b-tree-index-structure) |
| [Data Modeling in Depth](../foundations/part-35-data-modeling-in-depth-from-business-rules-to-bytes.md) | 27 | — |
| [Resource Mindset](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md) | 17 | — |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 10 | — |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 10 | [32.1 Master Terminology Index (Where to Find Each Idea)](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md#321-master-terminology-index-where-to-find-each-idea)<br>[32.5 Index of the Deep-Dive Parts (6.7 and 33 to 41)](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md#325-index-of-the-deep-dive-parts-67-and-33-to-41) |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 8 | — |
| [CI/CD with GitHub Actions](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md) | 7 | — |
| [Code Review Tricks & Engineering Red Flags](../practice/part-9-code-review-tricks-engineering-red-flags.md) | 5 | — |
| [API & Database Performance Mindset](../foundations/part-3-api-database-performance-mindset.md) | 4 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 4 | — |
| [Product Mindset](../practice/part-24-product-mindset-from-business-requirement-to-archite.md) | 4 | — |

## Related concepts

<div class="chips"><a href="partitioning.md">Partitioning</a><a href="replication.md">Replication</a><a href="caching.md">Caching</a><a href="sharding.md">Sharding</a><a href="postgresql.md">PostgreSQL</a><a href="write-ahead-log.md">Write-ahead log</a></div>
