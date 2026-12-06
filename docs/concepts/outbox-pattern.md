# Outbox pattern

> Write the business change and the event to the same database in one transaction, then publish the event reliably afterwards.

## Where it is covered

| Topic page | Mentions | Key sections |
|---|---|---|
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 43 | [6.12 Reliability: The Dual-Write Problem, Outbox, Inbox and ](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#612-reliability-the-dual-write-problem-outbox-inbox-and-idempotency)<br>[Transactional Outbox, Step by Step](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#transactional-outbox-step-by-step) |
| [Sagas, Workflows, Audit, and the…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 14 | — |
| [Practical End-to-End Business Sc…](../practice/part-11-practical-end-to-end-business-scenarios.md) | 11 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 10 | — |
| [Code Design, Responsibilities &…](../foundations/part-2-code-design-responsibilities-orchestration.md) | 8 | — |
| [Efficiency Engineering & Optimiz…](../scalability/part-17-efficiency-engineering-optimization-scenarios.md) | 6 | — |
| [Incident Case Library](../reliability/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 6 | [Case 11: Outbox Publisher Stalls, and Events Arrive Hours La](../reliability/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-11-outbox-publisher-stalls-and-events-arrive-hours-late) |
| [Failure Thinking, Observability…](../observability/part-7-failure-thinking-observability-fault-tolerance.md) | 5 | — |
| [Communication Patterns & Protoco…](../eda/part-12-communication-patterns-protocol-selection.md) | 4 | — |
| [Practical Engineering Examples](../practice/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 4 | — |

## Related concepts

[Retry and backoff](retry-and-backoff.md) · [Idempotency](idempotency.md) · [Partitioning](partitioning.md) · [Replication](replication.md) · [Kafka](kafka.md) · [Dead-letter queue](dead-letter-queue.md)
