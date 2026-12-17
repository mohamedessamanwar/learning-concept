# Write-ahead log

> Log the change before applying it, so a crash can be recovered and replicas can replay the stream.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Database Internals](../databases/part-27-database-internals-how-things-work-inside.md) | 28 | [27.3 Writing Data: WAL, MVCC, Checkpoints](../databases/part-27-database-internals-how-things-work-inside.md#273-writing-data-wal-mvcc-checkpoints) |
| [Resource Mindset](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md) | 12 | — |
| [Scaling Databases for Millions of Reads and…](../databases/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 9 | — |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 5 | — |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 4 | — |

## Related concepts

<div class="chips"><a href="indexing.md">Indexing</a><a href="partitioning.md">Partitioning</a><a href="replication.md">Replication</a><a href="caching.md">Caching</a><a href="sharding.md">Sharding</a><a href="idempotency.md">Idempotency</a></div>
