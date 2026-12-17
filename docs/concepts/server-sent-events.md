# Server-Sent Events

> A one-way server-to-browser stream over plain HTTP with automatic reconnection.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [Communication Patterns & Protocol Selection](../eda/part-12-communication-patterns-protocol-selection.md) | 27 | [12.2 REST vs. gRPC vs. Webhooks vs. SSE vs. WebSockets](../eda/part-12-communication-patterns-protocol-selection.md#122-rest-vs-grpc-vs-webhooks-vs-sse-vs-websockets)<br>[12.2.4 Server-Sent Events (SSE)](../eda/part-12-communication-patterns-protocol-selection.md#1224-server-sent-events-sse) |
| [Real-Time Delivery Lab](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md) | 26 | [31.2 When to Use SSE vs. WebSocket](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#312-when-to-use-sse-vs-websocket)<br>[SSE Drawbacks](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#sse-drawbacks)<br>[SSE Server Example (ASP.NET Core, minimal)](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#sse-server-example-aspnet-core-minimal) |
| [TCP Connections, Connection Pools, Channels…](../runtime/part-33-tcp-connections-connection-pools-channels-and-multip.md) | 8 | [33.5 WebSocket and SSE on the Wire](../runtime/part-33-tcp-connections-connection-pools-channels-and-multip.md#335-websocket-and-sse-on-the-wire)<br>[SSE on the Wire](../runtime/part-33-tcp-connections-connection-pools-channels-and-multip.md#sse-on-the-wire) |
| [Connection Management & Reconnection Strateg…](../runtime/part-14-connection-management-reconnection-strategies.md) | 7 | [Angular SSE/WebSocket Client (resume + backoff)](../runtime/part-14-connection-management-reconnection-strategies.md#angular-ssewebsocket-client-resume--backoff) |
| [Efficiency Engineering & Optimization Scenar…](../scalability/part-17-efficiency-engineering-optimization-scenarios.md) | 7 | — |
| [Practical Engineering Examples](../use-cases/part-18-practical-engineering-examples-familiar-and-new-doma.md) | 5 | — |
| [Streaming Data from the Database to the Fron…](../realtime/part-36-streaming-data-from-the-database-to-the-front-end.md) | 5 | [36.5 Choosing: Pagination vs. Streaming vs. SSE vs. Backgr](../realtime/part-36-streaming-data-from-the-database-to-the-front-end.md#365-choosing-pagination-vs-streaming-vs-sse-vs-background-file) |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 4 | — |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 4 | — |

## Related concepts

<div class="chips"><a href="websocket.md">WebSocket</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="redis.md">Redis</a><a href="rabbitmq.md">RabbitMQ</a><a href="idempotency.md">Idempotency</a><a href="grpc.md">gRPC</a></div>
