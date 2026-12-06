# Write-ahead log

> Log the change before applying it, so a crash can be recovered and replicas can replay the stream.

## Where it is covered

| Topic page | Mentions | Key sections |
|---|---|---|
| [Database Internals](../foundations/part-27-database-internals-how-things-work-inside.md) | 28 | [27.3 Writing Data: WAL, MVCC, Checkpoints](../foundations/part-27-database-internals-how-things-work-inside.md#273-writing-data-wal-mvcc-checkpoints) |
| [Resource Mindset](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md) | 12 | — |
| [Scaling Databases for Millions o…](../scalability/part-19-scaling-databases-for-millions-of-reads-and-writes.md) | 9 | — |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 5 | — |
| [Sagas, Workflows, Audit, and the…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 4 | — |

## Related concepts

[Indexing](indexing.md) · [Partitioning](partitioning.md) · [Replication](replication.md) · [Caching](caching.md) · [Sharding](sharding.md) · [Idempotency](idempotency.md)
