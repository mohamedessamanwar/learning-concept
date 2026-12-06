# Appendix A – Glossary

| Term | Meaning (practical) |
|------|---------------------|
| **At-least-once delivery** | A message is never lost but may be delivered more than once → handlers must be idempotent |
| **Backpressure** | Mechanism that slows or rejects producers when consumers/buffers are full |
| **Bulkhead** | Isolation of resources per dependency so one failure can't exhaust everything |
| **Circuit breaker** | Stops calls to a failing dependency for a period (closed/open/half-open) |
| **Competing consumers** | Several consumers on one queue; each message goes to one of them |
| **Consumer group (Kafka)** | Consumers sharing a topic's partitions; ≤ one consumer per partition per group |
| **Correlation / Trace ID** | Identifier propagated across services/messages to join logs and spans |
| **Covering index** | Index containing all columns a query needs, enabling index-only scans |
| **DLQ (Dead Letter Queue)** | Parking place for messages that repeatedly fail; needs alerts and replay |
| **Eventual consistency** | Replicas/derived data converge over time rather than instantly |
| **Fan-out** | One event/message results in many deliveries |
| **Idempotency** | Executing an operation twice has the same effect as once |
| **Inbox pattern** | Recording processed message IDs (same transaction as the effect) to dedupe |
| **Jitter** | Randomness added to delays to prevent synchronized retries/reconnects |
| **Keyset pagination** | Paging by "after last seen key"; constant cost on large tables |
| **Last-Event-ID** | SSE header with the last event ID the client received; used to resume |
| **Load shedding** | Deliberately rejecting/dropping low-priority work under overload |
| **Materialized view** | Stored precomputed query result that must be refreshed |
| **MVCC** | PostgreSQL's multi-version concurrency; updates create new row versions |
| **N+1 query** | One query for a list plus one per item |
| **OLTP / OLAP** | Transactional workloads / analytical workloads |
| **Optimistic concurrency** | Detect conflicting updates via a version/token instead of locking |
| **Outbox pattern** | Writing events to a table in the same transaction as state; a publisher sends them later |
| **Partition (DB)** | Physical split of one logical table (range/list/hash) |
| **Partition (Kafka)** | Ordered log shard of a topic; unit of parallelism and ordering |
| **Partition pruning** | Planner skipping partitions that cannot match the query |
| **Poison message** | A message that always fails processing |
| **Prefetch (QoS)** | Max unacked messages a RabbitMQ consumer may hold |
| **RPO / RTO** | Tolerable data loss / tolerable downtime |
| **Replication lag** | Delay between primary commit and replica visibility |
| **Retry storm** | Mass simultaneous retries that overload a recovering dependency |
| **Saga** | Multi-step process with compensating actions instead of a global transaction |
| **Shard key** | Value deciding which shard stores a row |
| **Single-flight** | Only one caller rebuilds a cache entry; others wait/serve stale |
| **Thread pool starvation** | Too few free pool threads because many are blocked; work queues up |
| **TTL** | Time-to-live: expiry for cached data or messages |
| **Webhook** | HTTP callback from an external system to your endpoint |

---

