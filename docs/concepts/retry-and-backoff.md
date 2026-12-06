# Retry and backoff

> Retry transient failures with growing, randomized delays and a limit, never in a tight loop.

## Where it is covered

| Topic page | Mentions | Key sections |
|---|---|---|
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 93 | [5. Retry with Delay and Dead-Lettering (the Topology Everyon](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#5-retry-with-delay-and-dead-lettering-the-topology-everyone-needs)<br>[6.7.13 Retries and Dead-Letter Topics (DLT)](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#6713-retries-and-dead-letter-topics-dlt) |
| [Resilience Engineering & Resilie…](../reliability/part-13-resilience-engineering-resilient-patterns.md) | 47 | [13.1 Retry and Exponential Backoff](../reliability/part-13-resilience-engineering-resilient-patterns.md#131-retry-and-exponential-backoff)<br>[5. Retry Budgets, Storms, and When Retries Make Things Worse](../reliability/part-13-resilience-engineering-resilient-patterns.md#5-retry-budgets-storms-and-when-retries-make-things-worse) |
| [Connection Management & Reconnec…](../runtime/part-14-connection-management-reconnection-strategies.md) | 45 | [14.2 Reconnect vs. Retry vs. Replay vs. Resume](../runtime/part-14-connection-management-reconnection-strategies.md#142-reconnect-vs-retry-vs-replay-vs-resume)<br>[Angular SSE/WebSocket Client (resume + backoff)](../runtime/part-14-connection-management-reconnection-strategies.md#angular-ssewebsocket-client-resume--backoff) |
| [Incident Case Library](../reliability/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 30 | [Case 1: Double Charge After a Timeout and Retry](../reliability/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-1-double-charge-after-a-timeout-and-retry)<br>[Case 13: Retry Storm After a Dependency Recovers](../reliability/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-13-retry-storm-after-a-dependency-recovers) |
| [Failure Thinking, Observability…](../observability/part-7-failure-thinking-observability-fault-tolerance.md) | 28 | [4. When Retries Are Dangerous](../observability/part-7-failure-thinking-observability-fault-tolerance.md#4-when-retries-are-dangerous) |
| [Communication Patterns & Protoco…](../eda/part-12-communication-patterns-protocol-selection.md) | 14 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 14 | — |
| [Practical End-to-End Business Sc…](../practice/part-11-practical-end-to-end-business-scenarios.md) | 13 | — |
| [Sagas, Workflows, Audit, and the…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 12 | — |
| [Scalability, High Availability,…](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md) | 11 | — |
| [Real-Time Delivery Lab](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md) | 10 | — |
| [Code Design, Responsibilities &…](../foundations/part-2-code-design-responsibilities-orchestration.md) | 7 | — |
| [Decision-Making Cheat Sheets](../practice/part-10-decision-making-cheat-sheets.md) | 7 | [10.8 Retry vs. Fallback](../practice/part-10-decision-making-cheat-sheets.md#108-retry-vs-fallback) |
| [Runtime Performance, CPU, Memory…](../runtime/part-15-runtime-performance-cpu-memory-resource-starvation.md) | 7 | — |
| [Advanced Scalability & Capacity…](../scalability/part-20-advanced-scalability-capacity-engineering.md) | 7 | — |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 7 | — |
| [Scalability Levers, Config-Drive…](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md) | 7 | — |
| [Terminology Map, Senior Ladder a…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 6 | — |
| [Saga Deep Dive](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md) | 6 | — |
| [Efficiency Engineering & Optimiz…](../scalability/part-17-efficiency-engineering-optimization-scenarios.md) | 4 | — |
| [Practical Engineering Examples](../practice/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 4 | — |

## Related concepts

[Partitioning](partitioning.md) · [Idempotency](idempotency.md) · [Replication](replication.md) · [Outbox pattern](outbox-pattern.md) · [Kafka](kafka.md) · [Redis](redis.md)
