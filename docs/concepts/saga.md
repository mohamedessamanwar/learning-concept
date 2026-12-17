# Saga

> A long business transaction split into local steps with compensating actions instead of a distributed lock.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Saga Deep Dive](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md) | 30 | [37.1 What a Saga Gives Up](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#371-what-a-saga-gives-up)<br>[Persisted Saga State](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#persisted-saga-state)<br>[37.6 Testing Sagas](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#376-testing-sagas)<br>[37.8 When NOT to Use a Saga](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#378-when-not-to-use-a-saga) |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 20 | [30.1 Why Sagas? The Problem of Multi-Step Operations](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#301-why-sagas-the-problem-of-multi-step-operations)<br>[30.7 More Use Cases for Saga + Workflow + Audit](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#307-more-use-cases-for-saga--workflow--audit) |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 12 | [6.14 Coordinating Multi-Step Processes: Choreography, Orch](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#614-coordinating-multi-step-processes-choreography-orchestration-and-saga) |
| [Scalability, Performance & Distributed Syste…](../scalability/part-8-scalability-performance-distributed-systems-concepts.md) | 8 | [Saga Example: Booking a Swap Slot + Payment](../scalability/part-8-scalability-performance-distributed-systems-concepts.md#saga-example-booking-a-swap-slot--payment) |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 7 | — |
| [Code Design, Responsibilities & Orchestration](../foundations/part-2-code-design-responsibilities-orchestration.md) | 4 | — |
| [Practical End-to-End Business Scenarios](../use-cases/part-11-practical-end-to-end-business-scenarios.md) | 4 | — |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 4 | — |

## Related concepts

<div class="chips"><a href="idempotency.md">Idempotency</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="partitioning.md">Partitioning</a><a href="outbox-pattern.md">Outbox pattern</a><a href="replication.md">Replication</a><a href="caching.md">Caching</a></div>
