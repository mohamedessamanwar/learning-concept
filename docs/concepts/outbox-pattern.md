# Outbox pattern

> Write the business change and the event to the same database in one transaction, then publish the event reliably afterwards.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 43 | [6.12 Reliability: The Dual-Write Problem, Outbox, Inbox an](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#612-reliability-the-dual-write-problem-outbox-inbox-and-idempotency)<br>[Transactional Outbox, Step by Step](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#transactional-outbox-step-by-step) |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 14 | — |
| [Practical End-to-End Business Scenarios](../use-cases/part-11-practical-end-to-end-business-scenarios.md) | 11 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 10 | — |
| [Code Design, Responsibilities & Orchestration](../foundations/part-2-code-design-responsibilities-orchestration.md) | 8 | — |
| [Payment Processing Architecture](../use-cases/payment-processing.md) | 8 | — |
| [Efficiency Engineering & Optimization Scenar…](../scalability/part-17-efficiency-engineering-optimization-scenarios.md) | 6 | — |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 6 | [Case 11: Outbox Publisher Stalls, and Events Arrive Hours ](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-11-outbox-publisher-stalls-and-events-arrive-hours-late) |
| [Failure Thinking, Observability & Fault Tole…](../observability/part-7-failure-thinking-observability-fault-tolerance.md) | 5 | — |
| [Communication Patterns & Protocol Selection](../eda/part-12-communication-patterns-protocol-selection.md) | 4 | — |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 4 | — |

## Related concepts

<div class="chips"><a href="retry-and-backoff.md">Retry and backoff</a><a href="idempotency.md">Idempotency</a><a href="partitioning.md">Partitioning</a><a href="replication.md">Replication</a><a href="kafka.md">Kafka</a><a href="dead-letter-queue.md">Dead-letter queue</a></div>
