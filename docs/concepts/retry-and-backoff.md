# Retry and backoff

> Retry transient failures with growing, randomized delays and a limit, never in a tight loop.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 93 | [5. Retry with Delay and Dead-Lettering (the Topology Every](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#5-retry-with-delay-and-dead-lettering-the-topology-everyone-needs)<br>[6.7.13 Retries and Dead-Letter Topics (DLT)](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md#6713-retries-and-dead-letter-topics-dlt) |
| [Resilience Engineering & Resilient Patterns](../reliability/part-13-resilience-engineering-resilient-patterns.md) | 47 | [13.1 Retry and Exponential Backoff](../reliability/part-13-resilience-engineering-resilient-patterns.md#131-retry-and-exponential-backoff)<br>[5. Retry Budgets, Storms, and When Retries Make Things Wor](../reliability/part-13-resilience-engineering-resilient-patterns.md#5-retry-budgets-storms-and-when-retries-make-things-worse) |
| [Connection Management & Reconnection Strateg…](../runtime/part-14-connection-management-reconnection-strategies.md) | 45 | [14.2 Reconnect vs. Retry vs. Replay vs. Resume](../runtime/part-14-connection-management-reconnection-strategies.md#142-reconnect-vs-retry-vs-replay-vs-resume)<br>[Angular SSE/WebSocket Client (resume + backoff)](../runtime/part-14-connection-management-reconnection-strategies.md#angular-ssewebsocket-client-resume--backoff) |
| [Incident Case Library](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md) | 30 | [Case 1: Double Charge After a Timeout and Retry](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-1-double-charge-after-a-timeout-and-retry)<br>[Case 13: Retry Storm After a Dependency Recovers](../use-cases/part-23-incident-case-library-diagnose-mitigate-fix-prevent.md#case-13-retry-storm-after-a-dependency-recovers) |
| [Failure Thinking, Observability & Fault Tole…](../observability/part-7-failure-thinking-observability-fault-tolerance.md) | 28 | [4. When Retries Are Dangerous](../observability/part-7-failure-thinking-observability-fault-tolerance.md#4-when-retries-are-dangerous) |
| [Communication Patterns & Protocol Selection](../eda/part-12-communication-patterns-protocol-selection.md) | 14 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 14 | — |
| [Practical End-to-End Business Scenarios](../use-cases/part-11-practical-end-to-end-business-scenarios.md) | 13 | — |
| [Payment Processing Architecture](../use-cases/payment-processing.md) | 13 | — |
| [Sagas, Workflows, Audit, and the Transaction…](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md) | 12 | — |
| [Scalability, High Availability, Fault Tolera…](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md) | 11 | — |
| [Real-Time Delivery Lab](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md) | 10 | — |
| [Code Design, Responsibilities & Orchestration](../foundations/part-2-code-design-responsibilities-orchestration.md) | 7 | — |
| [Decision-Making Cheat Sheets](../practice/part-10-decision-making-cheat-sheets.md) | 7 | [10.8 Retry vs. Fallback](../practice/part-10-decision-making-cheat-sheets.md#108-retry-vs-fallback) |
| [Runtime Performance, CPU, Memory & Resource…](../runtime/part-15-runtime-performance-cpu-memory-resource-starvation.md) | 7 | — |
| [Advanced Scalability & Capacity Engineering](../scalability/part-20-advanced-scalability-capacity-engineering.md) | 7 | — |
| [Redis in Depth](../caching/part-22-redis-in-depth-data-structures-recipes-topologies-an.md) | 7 | — |
| [Scalability Levers, Config-Driven Design and…](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md) | 7 | — |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 6 | — |
| [Saga Deep Dive](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md) | 6 | — |
| [Efficiency Engineering & Optimization Scenar…](../scalability/part-17-efficiency-engineering-optimization-scenarios.md) | 4 | — |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 4 | — |

## Related concepts

<div class="chips"><a href="partitioning.md">Partitioning</a><a href="idempotency.md">Idempotency</a><a href="replication.md">Replication</a><a href="outbox-pattern.md">Outbox pattern</a><a href="kafka.md">Kafka</a><a href="redis.md">Redis</a></div>
