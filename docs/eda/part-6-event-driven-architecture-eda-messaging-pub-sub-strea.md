# Part 6 – Event-Driven Architecture (EDA): Messaging, Pub/Sub, Streams, Ordering and Reliability

> **Related deep dives:** [Part 12 – Communication Patterns & Protocol Selection](part-12-communication-patterns-protocol-selection.md#part-12--communication-patterns--protocol-selection), [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 37 – Saga Deep Dive: Implementation, Isolation, Compensation and Testing](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#part-37--saga-deep-dive-implementation-isolation-compensation-and-testing), [Part 33 – TCP Connections, Connection Pools, Channels and Multiplexing](../runtime/part-33-tcp-connections-connection-pools-channels-and-multip.md#part-33--tcp-connections-connection-pools-channels-and-multiplexing), [Part 31 – Real-Time Delivery Lab: WebSocket vs. Server-Sent Events (and the Alternatives)](../realtime/part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#part-31--real-time-delivery-lab-websocket-vs-server-sent-events-and-the-alternatives), [Part 41 – RAG and Vector Databases: Concepts, Internals and a Hands-On Lab](../delivery/part-41-rag-and-vector-databases-concepts-internals-and-a-ha.md#part-41--rag-and-vector-databases-concepts-internals-and-a-hands-on-lab)

## Architecture sketch

```arch
{
 "title": "ShopFast: order flow on Kafka (outbox + CDC, one consumer group per service)",
 "nodes": [
  {
   "id": "c",
   "label": "Shopper",
   "type": "client",
   "col": 0,
   "row": 1
  },
  {
   "id": "api",
   "label": "Order API",
   "type": "service",
   "col": 1,
   "row": 1
  },
  {
   "id": "db",
   "label": "Orders DB\n+ outbox table",
   "type": "db",
   "col": 1,
   "row": 2.3
  },
  {
   "id": "cdc",
   "label": "CDC connector\n(Debezium)",
   "type": "worker",
   "col": 2,
   "row": 2.3
  },
  {
   "id": "k",
   "label": "Kafka\norders.events",
   "type": "kafka",
   "col": 3,
   "row": 1
  },
  {
   "id": "pay",
   "label": "Payment svc",
   "type": "worker",
   "col": 4,
   "row": 0
  },
  {
   "id": "inv",
   "label": "Inventory svc",
   "type": "worker",
   "col": 4,
   "row": 1
  },
  {
   "id": "not",
   "label": "Notification svc",
   "type": "worker",
   "col": 4,
   "row": 2
  },
  {
   "id": "s3",
   "label": "Invoice PDFs\n(S3)",
   "type": "s3",
   "col": 5,
   "row": 0
  },
  {
   "id": "rd",
   "label": "Stock cache\n(Redis)",
   "type": "cache",
   "col": 5,
   "row": 1
  },
  {
   "id": "dlt",
   "label": "orders.DLT\n(poison msgs)",
   "type": "queue",
   "col": 3,
   "row": 2.3
  }
 ],
 "groups": [
  {
   "label": "Order service boundary",
   "nodes": [
    "api",
    "db",
    "cdc"
   ]
  }
 ],
 "edges": [
  [
   "c",
   "api",
   "POST /orders"
  ],
  [
   "api",
   "db",
   "1 tx: order + outbox"
  ],
  [
   "db",
   "cdc",
   "reads WAL"
  ],
  [
   "cdc",
   "k",
   "OrderPlaced"
  ],
  [
   "k",
   "pay",
   "group: payment"
  ],
  [
   "k",
   "inv",
   "group: inventory"
  ],
  [
   "k",
   "not",
   "group: notify"
  ],
  [
   "pay",
   "s3",
   "invoice"
  ],
  [
   "inv",
   "rd",
   "stock"
  ],
  [
   "k",
   "dlt",
   "after N retries",
   {
    "dashed": true
   }
  ]
 ]
}
```



> **The mindset:** in an event-driven system, services **announce facts** (events) and **react to facts** instead of calling each other and waiting. A **message broker** sits in the middle and makes that safe at scale. This single part is the home of everything about messaging: pub/sub, queues, Kafka, RabbitMQ, Redis Streams, ordering, outbox/inbox, duplicates, retries and multi-step workflows. Every example uses one running application: **ShopFast**, an e-commerce store.

**Running example, ShopFast:** a customer **checks out** → the **Order** service records the order → **Inventory** reserves stock → **Payment** charges the card through an external **payment gateway** → **Shipping** books a courier → **Notifications** emails the customer → **Search** and **Analytics** update their data.

**Terms you must own:** event, command, producer/consumer, topic, queue, exchange, partition, offset, consumer group, ack, prefetch, at-least-once, idempotency, ordering key, outbox, inbox, dual write, DLQ, backpressure, choreography, orchestration, saga, consumer lag.

---

## 6.1 The Big Picture: What Lives Under the EDA Umbrella

```mermaid
flowchart TD
    EDA[Event-Driven Architecture] --> W[WHAT travels<br/>events, commands, envelope, schemas]
    EDA --> M[HOW it travels<br/>queue, pub/sub, log/stream]
    EDA --> B[WHICH technology<br/>RabbitMQ, Kafka, Redis, managed queues]
    EDA --> G[WHAT you can trust<br/>delivery guarantees, ordering]
    EDA --> R[HOW it stays correct<br/>outbox, inbox, idempotency, retries, DLQ]
    EDA --> C[HOW processes coordinate<br/>choreography, orchestration, saga]
    EDA --> O[HOW you run it<br/>scaling, lag, observability, schemas, tests]
```
| Question | Answered in |
|----------|-------------|
| What is an event vs. a command? What goes in a message? | 6.2 |
| Why not just call the other service? | 6.3 |
| Queue vs. pub/sub vs. log? | 6.4, 6.5 |
| RabbitMQ / Kafka / Redis: how do they work and when to pick each? | 6.6 to 6.9 |
| How do consumers scale? | 6.10 |
| What if messages arrive out of order? | 6.11 |
| What if the broker or consumer crashes, or a message repeats? | 6.12, 6.13 |
| How do multi-step flows (checkout) coordinate? | 6.14 |
| What does the whole design look like? | 6.15 |

**What EDA is not:** it is not "use Kafka". It is a way to **decouple who does something from who finds out about it**. It adds eventual consistency, duplicates and ordering problems, so use it where decoupling pays for that cost (6.9).

---

## 6.2 Events, Commands and the Message Envelope

| | **Command** | **Event** | **Query** |
|---|-------------|-----------|-----------|
| Meaning | "Please do this" | "This already happened" | "Tell me something" |
| Name | Imperative: `ReserveStock` | Past tense: `OrderPlaced` | `GetOrder` |
| Receivers | **One** handler | **Zero or many** subscribers | One |
| Can be rejected? | Yes | No (it's history) | n/a |
| Typical transport | Queue | Topic / pub/sub / log | Request/response (REST/gRPC) |

**Event styles** (how much data an event carries, details in 6.5): *notification* (IDs only), *event-carried state transfer* (the data consumers need), *event sourcing* (events are the source of truth).

### The Envelope: Metadata Every Message Should Carry
```json
{
  "id": "0b1e6c1e-7f0a-4a0e-9c3a-2f1d9b7f3a11",
  "type": "OrderPlaced",
  "version": 1,
  "occurredAt": "2026-03-02T10:15:30Z",
  "aggregateId": "ord_48213",
  "aggregateVersion": 1,
  "correlationId": "chk_9fd2",
  "causationId": "cmd_41a7",
  "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
  "data": {
    "orderId": "ord_48213", "customerId": "cus_771",
    "items": [{ "sku": "SKU-RED-42", "qty": 2, "unitPriceMinor": 129900 }],
    "currency": "EGP", "totalMinor": 259800
  }
}
```
| Field | Why it exists |
|-------|---------------|
| `id` | **Deduplication** (inbox) and tracing |
| `type` + `version` | Routing and **schema evolution** |
| `occurredAt` | **Business time** (not arrival time) for ordering/staleness decisions |
| `aggregateId` (+ `aggregateVersion`) | **Ordering key** and out-of-order/stale detection (6.11) |
| `correlationId` / `causationId` | Follow one checkout across services / what caused what |
| `traceparent` | Distributed tracing across the broker (Part 21.3) |

**Rules:** name events as **facts**; keep them **small and stable**; **add fields, never repurpose them**; version breaking changes (`OrderPlaced.v2`); never put secrets or raw card data in events.

---

## 6.3 Why Not Just Call the Other Service? (Sync vs. Async Checkout)

### Synchronous Checkout
```mermaid
sequenceDiagram
    participant U as Customer
    participant O as Order service
    participant I as Inventory
    participant P as Payment service
    participant G as Payment gateway
    participant S as Shipping
    participant N as Email provider
    U->>O: POST /checkout
    O->>I: reserve stock
    I-->>O: ok
    O->>P: charge card
    P->>G: authorize
    G-->>P: approved after 1.5 s
    P-->>O: ok
    O->>S: create shipment
    S-->>O: ok
    O->>N: send confirmation email
    N-->>O: ok
    O-->>U: order confirmed after about 3 s
```
| Problem | Effect |
|---------|--------|
| **Latency adds up** | Response = sum of every hop |
| **Availability multiplies down** | If any one service/provider is down, checkout fails (five services at 99.9% give about 99.5%) |
| **Spikes hit everyone at once** | A flash sale overloads Inventory, Payment, Shipping simultaneously |
| **Failure in the middle is messy** | Stock reserved, payment charged, shipping failed: now what? |
| **Tight coupling** | Adding "loyalty points" means editing Order service |

### Event-Driven Checkout
```mermaid
sequenceDiagram
    participant U as Customer
    participant O as Order service
    participant DB as Order DB (orders + outbox)
    participant B as Broker
    participant I as Inventory
    participant P as Payment
    participant N as Notifications
    U->>O: POST /checkout
    O->>DB: one transaction: order PENDING + outbox OrderPlaced
    O-->>U: 202 order received, status PENDING (about 50 ms)
    DB-->>B: relay publishes OrderPlaced
    B->>I: OrderPlaced
    B->>N: OrderPlaced (confirmation email later)
    I->>B: StockReserved
    B->>P: StockReserved, so charge
    P->>B: PaymentCaptured
    B->>O: PaymentCaptured, so order CONFIRMED
```
**What changed:** the request does **only the essential local work** and returns; everything else happens **in the background, independently, with retries**, and the customer sees live status (Part 31, Part 36).

### What a Broker Does and Does NOT Do
| It does | It does NOT |
|---------|-------------|
| Accept work fast and **buffer spikes** (queue-based load leveling) | **Reduce total work**: the same operations still run, later and at a controlled rate |
| **Decouple** producers from consumers in time, speed and number | Guarantee **business ordering** (you design it, 6.11) |
| Let consumers **scale independently** | Guarantee **exactly-once** effects (you make processing idempotent, 6.12) |
| Redeliver after crashes | Make slow downstream systems faster (it protects them with backpressure) |

**Queue depth and age are the health signal:** if arrivals exceed processing, the backlog grows. Alert on the **oldest message age**, not only depth (Part 21).

### When Synchronous Is Still Right
The customer needs the answer **now** (price quote, address validation, "is this coupon valid"), volume is low, or the caller cannot proceed without the result. Mix both: **sync for decisions, async for consequences.**

---

## 6.4 The Three Messaging Models and Pub/Sub

| Model | Idea | After a message is read | Readers | Typical tools |
|-------|------|------------------------|---------|---------------|
| **Work queue** | Each message is a **task for one worker** | Deleted on ack | Competing consumers | RabbitMQ queues, SQS, Service Bus queues |
| **Pub/sub** | Publisher **broadcasts**; each subscriber gets a copy | Per subscriber | Many subscribers | RabbitMQ exchanges, SNS, Google Pub/Sub, Redis Pub/Sub |
| **Log / stream** | Append-only **ordered record**, readers track their own position | **Retained** (replayable) | Many independent groups | Kafka, Redis Streams |

```mermaid
flowchart LR
    subgraph sg1["Work queue: send the email ONCE"]
        P1[Notification service] --> Q[(email-queue)] --> W1[Worker A]
        Q --> W2[Worker B]
    end
    subgraph sg2["Pub/sub: everyone who cares about OrderPlaced"]
        P2[Order service] --> T{{Topic: order-events}}
        T --> S1[Inventory]
        T --> S2[Notifications]
        T --> S3[Analytics]
        T --> S4[Search]
    end
```
**Rule of thumb:** *queue when a unit of work must happen once; pub/sub when several systems react to the same fact.* Real systems combine them: a **topic fans out to one queue/subscription per subscriber**, and each subscription has **competing workers**.

### Pub/Sub in Three Levels
**Level 1: the concepts**
```mermaid
flowchart LR
    PR[Event producer<br/>Order service] -->|publishes OrderPlaced| CH{{Event channel / topic}}
    CH -->|delivers| C1[Consumer: Inventory]
    CH -->|delivers| C2[Consumer: Notifications]
    CH -->|delivers| C3[Consumer: Analytics]
```
**Level 2: many publishers and many subscribers on one bus**
```mermaid
flowchart LR
    A[Order service] -->|OrderPlaced, OrderCancelled| BUS{{Event bus}}
    B[Payment service] -->|PaymentCaptured, PaymentFailed| BUS
    C[Shipping service] -->|OrderShipped, OrderDelivered| BUS
    BUS -->|OrderPlaced| D[Inventory]
    BUS -->|PaymentCaptured| A
    BUS -->|OrderShipped, OrderDelivered| E[Notifications]
    BUS -->|all order events| F[Analytics]
    D -->|StockReserved, OutOfStock| BUS
```
A service can be **both publisher and subscriber**, and subscribe to several event types.

**Level 3: each subscriber has its own copy and position, with replay**
```mermaid
flowchart TD
    PUB[Order service] --> TOP[(Topic: order-events<br/>durable, offsets or replay ids)]
    TOP -->|subscription 1| QA[(Inventory group<br/>own position)]
    TOP -->|subscription 2| QB[(Notifications group<br/>own position)]
    TOP -->|subscription 3| QC[(Analytics group<br/>own position)]
    QA --> WA[Inventory workers<br/>competing consumers]
    QB --> WB[Notification workers]
    QC --> WC[Analytics workers]
    QC -. replay from offset 0 after a bug fix .-> TOP
```
- **One slow or broken subscriber never affects the others** (each has its own queue/offset).
- **Replay**: because events are retained, a new service (say "Recommendations") can read the full history, and a bug fix can reprocess old events.
- **Durable vs. ephemeral subscription:** a *durable* subscriber that is down still gets its messages later; an *ephemeral* one (Redis Pub/Sub) **misses everything sent while disconnected** (use it only for UI hints).

---

## 6.5 Event Styles and Topologies

### Three Styles of "Event-Driven"
```mermaid
flowchart TD
    A[Event notification<br/>OrderPlaced with only ids] --> A1[Consumers call back for details<br/>low data coupling, extra calls]
    B[Event-carried state transfer<br/>OrderPlaced with items, prices, address] --> B1[Consumers need no callback<br/>bigger events, schema care]
    C[Event sourcing<br/>events ARE the order's source of truth] --> C1[State = replay of OrderPlaced, ItemAdded, Paid ...<br/>perfect history, higher complexity]
```
| Style | Use when | Watch out |
|-------|----------|-----------|
| **Notification** | Consumers rarely need details, data is sensitive/volatile | Callback load, temporal coupling |
| **State transfer** | Many consumers need the same data (Search, Analytics, Shipping address) | Event size, versioning, stale copies |
| **Event sourcing** | Audit/replay is core (ledger) | Query models needed, schema evolution, steep learning curve |

### Broker Topology (Choreography) vs. Mediator Topology (Orchestration)
```mermaid
flowchart LR
    subgraph sg1["Broker topology: services react to each other's events"]
        O1[Order] -->|OrderPlaced| BR{{Broker}}
        BR --> I1[Inventory]
        I1 -->|StockReserved| BR
        BR --> P1[Payment]
        P1 -->|PaymentCaptured| BR
        BR --> O1
    end
    subgraph sg2["Mediator topology: one coordinator drives the flow"]
        M[Checkout orchestrator<br/>holds process state] -->|ReserveStock| I2[Inventory]
        M -->|ChargePayment| P2[Payment]
        M -->|CreateShipment| S2[Shipping]
        I2 -->|reply| M
        P2 -->|reply| M
    end
```
| | Broker (choreography) | Mediator (orchestration) |
|---|-----------------------|--------------------------|
| Where is the flow? | Implicit, spread across services | Explicit, in one place |
| Coupling | Lower | To the orchestrator |
| Risk | "Event spaghetti", hard to see the whole process | Orchestrator complexity/bottleneck |
| Best for | Simple reactions (send email on `OrderPlaced`) | Long, money-critical flows (checkout, refunds): see 6.14 |

## 6.6 RabbitMQ in Depth

### 1. Architecture and Routing

```mermaid
flowchart LR
    P[Producer] -->|routing key| X{{Exchange}}
    X -->|binding| Q1[(Queue: billing)]
    X -->|binding| Q2[(Queue: notifications)]
    X -->|binding| Q3[(Queue: analytics)]
    Q1 --> C1[Consumers]
    Q2 --> C2[Consumers]
    Q3 --> C3[Consumers]
```

| Exchange type | Routing rule | Use |
|---------------|-------------|-----|
| **Direct** | Exact routing-key match | Task routing by type (`order.finish`) |
| **Topic** | Pattern match (`order.*`, `inventory.#`) | Event categories, selective subscription |
| **Fanout** | Copy to all bound queues | Broadcast to every interested service |
| **Headers** | Match on message headers | Rare, attribute-based routing |
| **Consistent-hash** (plugin) | Hash of key chooses a queue | **Sharded queues preserving per-key order** with parallel consumers |

**Mental model:** producers talk to **exchanges**, never directly to queues. Each **service owns its queue(s)** and binds them to the exchanges it cares about, which is how you get decoupling: adding a new subscriber = a new queue + binding, no producer change.

### 2. Queue Types

| Type | Characteristics | Choose when |
|------|----------------|-------------|
| **Classic queue** | Simple, fast; replication model is legacy (classic mirrored queues are deprecated) | Non-critical, single-node, or transient |
| **Quorum queue** | **Raft-replicated**, durable, safer failover, poison-message handling via `x-delivery-limit` | **Default for important data** on clusters |
| **Stream** | Append-only log with offsets, replay, high fan-out | Kafka-like needs inside RabbitMQ |

### 3. Durability Is a Chain (Every Link Must Hold)

```mermaid
flowchart LR
    A[Durable exchange + durable queue<br/>quorum for replication] --> B[Persistent messages<br/>delivery_mode=2]
    B --> C[Publisher confirms<br/>broker says: stored]
    C --> D[Consumer manual ack<br/>after processing commit]
    D --> E[Idempotent handler<br/>for redelivery]
```
| Link missing | What you lose |
|--------------|---------------|
| Non-durable queue / transient messages | Messages vanish on broker restart |
| No publisher confirms | Publisher can't know whether the broker received it |
| `mandatory` flag unset | Unroutable messages silently dropped |
| Auto-ack | Message lost if the consumer crashes mid-processing |
| Non-idempotent handler | Duplicate effects after redelivery |

### 4. Publisher and Consumer (RabbitMQ.Client v7 async API)

```csharp
// PUBLISH with confirms: the awaited publish completes when the broker confirms (or throws)
var channel = await _conn.CreateChannelAsync(new CreateChannelOptions(
    publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true));
await channel.ExchangeDeclareAsync("shop", ExchangeType.Topic, durable: true);

var props = new BasicProperties
{
    Persistent = true, MessageId = msg.Id.ToString(), Type = "OrderPlaced.v1",
    ContentType = "application/json", Timestamp = new AmqpTimestamp(DateTimeOffset.UtcNow.ToUnixTimeSeconds()),
    Headers = new Dictionary<string, object?> { ["traceparent"] = traceparent, ["attempt"] = 0 }
};
await channel.BasicPublishAsync("shop", "order.placed", mandatory: true, props, body, ct);
```
```csharp
// CONSUME: bounded prefetch, manual ack AFTER the business transaction commits
await channel.BasicQosAsync(prefetchSize: 0, prefetchCount: _opt.PrefetchCount, global: false);
var consumer = new AsyncEventingBasicConsumer(channel);
consumer.ReceivedAsync += async (_, ea) =>
{
    try
    {
        await HandleIdempotentlyAsync(ea, ct);                          // inbox + business effect in one DB transaction
        await channel.BasicAckAsync(ea.DeliveryTag, multiple: false);
    }
    catch (TransientException) { await RetryLaterAsync(channel, ea); }  // see 6.6.5
    catch (Exception)          { await channel.BasicNackAsync(ea.DeliveryTag, false, requeue: false); }   // → DLX
};
await channel.BasicConsumeAsync(_opt.QueueName, autoAck: false, consumer);
```
(The v7 client API is async and differs from v6; check the version you install.)

### 5. Retry with Delay and Dead-Lettering (the Topology Everyone Needs)

**Problem:** `Nack(requeue:true)` puts the message straight back, creating a hot loop that burns CPU and hammers the failing dependency. You want **delayed retries with a limit, then a DLQ**.

```mermaid
flowchart LR
    X{{orders exchange}} --> M[(billing.main)]
    M --> C[Consumer]
    C -- success --> ACK[Ack]
    C -- transient failure --> R1[(billing.retry.30s<br/>TTL 30 s, DLX back to main)]
    R1 -- TTL expires --> M
    C -- attempts exceeded or permanent failure --> D[(billing.dlq)]
    D --> OPS[Alert + inspect + replay tool]
```
```csharp
async Task RetryLaterAsync(IChannel ch, BasicDeliverEventArgs ea)
{
    var attempt = GetAttempt(ea.BasicProperties) + 1;
    if (attempt > _opt.RetryCount) { await PublishToAsync(ch, "billing.dlq", ea, attempt); await ch.BasicAckAsync(ea.DeliveryTag, false); return; }

    var queue = attempt switch { 1 => "billing.retry.30s", 2 => "billing.retry.5m", _ => "billing.retry.30m" };   // escalating delays
    await PublishToAsync(ch, queue, ea, attempt);          // republish with attempt header, publisher-confirmed
    await ch.BasicAckAsync(ea.DeliveryTag, false);         // ack original only after the retry copy is confirmed
}
// Retry queues: x-message-ttl = delay, x-dead-letter-exchange = "" and x-dead-letter-routing-key = "billing.main"
```
**Trade-offs:** each retry copy loses strict ordering. Per-queue TTL expires only at the **head** of the queue, so use **one queue per delay** (don't mix TTLs in one queue). Alternatively use the delayed-message plugin or quorum-queue `x-delivery-limit` for simple poison-message capping.

### 6. Scaling and Ordering in RabbitMQ

| Goal | Technique | Ordering effect |
|------|-----------|-----------------|
| More throughput | **Competing consumers** on one queue | Per-queue order lost across consumers |
| Strict order | One consumer + `prefetch=1` or **single active consumer** | Ordered; throughput limited |
| Order **per key** + parallelism | **Consistent-hash exchange → N queues**, one consumer each (or single-active) | Per-key order preserved |
| Priorities | Separate queues per priority lane (preferred) or priority queue feature | Higher lanes first |
| Backpressure | `prefetch`, queue length limits (`x-max-length`, overflow `reject-publish`) | Producers get blocked/rejected |

### 7. Operations and Failure Behavior

| Situation | What happens | What to do |
|-----------|--------------|-----------|
| Memory/disk alarm | Broker blocks publishers (flow control) | Monitor, capacity, queue limits, drain backlog |
| Network partition in cluster | Behavior depends on partition-handling and queue type | Use quorum queues, odd node counts, tested partition strategy |
| Consumer connection drops | Unacked messages redelivered | Idempotent handlers; reconnect with backoff (Part 14) |
| Huge backlog of ready messages | Broker memory/disk pressure | Scale consumers within limits, shed/expire low-value messages |
| Poison message | Infinite redelivery if requeued | Retry limit + DLQ (or `x-delivery-limit`) |
| Large payloads | Broker slow, memory heavy | **Claim-check**: store blob in object storage, send a reference |
| Topology drift | Queues missing after restart or env mismatch | Declare topology in code/IaC at startup (idempotent declares) |

---

### 8. Internals Worth Knowing
| Topic | Detail |
|-------|--------|
| **Erlang/BEAM processes** | Each queue (and channel/connection) is a lightweight process; many queues are cheap, one very hot queue is single-process bound |
| **Queue types** | Classic (in-memory with disk paging), **quorum** (Raft-replicated log, safer), **streams** (append-only log with offsets) |
| **Quorum queue replication** | A leader and followers replicate via Raft; a message is confirmed when a majority has it; leader election on failure |
| **Persistence and confirms** | Persistent message to durable queue is written to disk; **publisher confirms** acknowledge storage (quorum: majority) |
| **Flow control** | Memory/disk watermarks block publishers to protect the broker |
| **Per-message features** | TTL, priority, dead-letter exchanges, delayed retry patterns, headers, message IDs |
| **Delivery semantics** | At-least-once with manual ack + confirms (duplicates on redelivery) |


## 6.7 Kafka in Depth: How It Is Built, How Producers and Consumers Work, and Why It Differs from RabbitMQ

> **The mindset:** Kafka is **a distributed, replicated, append-only log that clients read by position**. Almost everything surprising about Kafka (speed, ordering rules, rebalances, duplicates, lag) follows from that one sentence. If you can simulate a message's life through producer → broker → consumer → commit in your head, you understand Kafka.

**Terms you must own:** record, topic, partition, offset, log segment, leader/follower, replication factor, ISR, high watermark, log end offset, controller (KRaft), producer batch, partitioner, `acks`, idempotent producer, consumer group, group coordinator, rebalance, committed offset, `__consumer_offsets`, consumer lag, retention, compaction, push vs. pull.

---

### 6.7.1 The Problem Kafka Solves

```mermaid
flowchart LR
    subgraph sg1["Before: point-to-point integrations"]
        A1[Order service] --> B1[Billing]
        A1 --> C1[Notifications]
        A1 --> D1[Analytics]
        E1[Telemetry] --> D1
        E1 --> C1
    end
    subgraph sg2["With a log: producers write once, consumers read independently"]
        A2[Order service] --> K[(Kafka topics)]
        E2[Telemetry] --> K
        K --> B2[Billing]
        K --> C2[Notifications]
        K --> D2[Analytics]
        K --> N2[New consumer later: replay history]
    end
```
- Producers write **once**; any number of consumers read **independently, at their own speed**, and **replay** because the data is retained (Parts 6).
- It decouples **who produces** from **who consumes**, in time, speed and number.

---

### 6.7.2 The Core Model: Topic, Partition, Offset

```mermaid
flowchart TD
    T[Topic: order-events] --> P0[Partition 0]
    T --> P1[Partition 1]
    T --> P2[Partition 2]
    subgraph sg1["Partition 0 is an ordered, append-only log"]
        direction LR
        O0[offset 0] --> O1[offset 1] --> O2[offset 2] --> O3[offset 3] --> O4[offset 4<br/>next write]
    end
```
| Concept | Meaning |
|---------|---------|
| **Record** | Key (optional), value, timestamp, headers |
| **Topic** | Named stream of records (logical) |
| **Partition** | An **ordered, immutable sequence** of records; the unit of **parallelism and ordering** |
| **Offset** | The record's sequence number *within its partition* (0, 1, 2, ...) |
| **Ordering guarantee** | **Only within a partition**, never across partitions |
| **Key → partition** | `partition = hash(key) mod number_of_partitions`: same key, same partition, ordered |
| **Retention** | Records stay for a time/size window **regardless of whether they were consumed** |

> **Kafka does not delete a record when a consumer reads it.** Reading is just "give me records starting at offset N". That single design choice enables replay and independent consumers.

---

### 6.7.3 How the Cluster Is Formed

```mermaid
flowchart TD
    subgraph sg1["Kafka cluster (3 brokers)"]
        B1[Broker 1<br/>leader P0, follower P1]
        B2[Broker 2<br/>leader P1, follower P2]
        B3[Broker 3<br/>leader P2, follower P0]
    end
    CTRL[Controller quorum<br/>KRaft: Raft-replicated metadata] --- B1
    CTRL --- B2
    CTRL --- B3
    CL[Client] -->|1 bootstrap.servers: any broker| B1
    B1 -->|2 metadata: topics, partitions, leaders| CL
    CL -->|3 connect to each partition leader directly| B2
    CL --> B3
```
- A **broker** is a Kafka server process storing partitions on its disks.
- Every partition has **one leader** (handles all reads/writes for it) and **follower replicas** (copies). With **replication factor 3**, each partition lives on 3 brokers.
- A **controller** (a Raft quorum in modern KRaft mode; ZooKeeper in older versions) keeps **cluster metadata** (topics, partition → leader mapping), handles **leader elections** and broker membership.
- **Client bootstrap:** the client contacts any broker in `bootstrap.servers`, receives **metadata** (who leads each partition), then **connects directly to each relevant leader** (so a client holds a TCP connection to **several brokers**, Part 33.2). If leadership changes, the client refreshes metadata and reconnects.

#### What Happens When You Create a Topic
1. The controller decides **which brokers host each partition's replicas** (spreading leaders and replicas for balance).
2. Brokers create the partition directories (log segment files) and followers start **fetching** from their leaders.
3. Metadata is published; clients learn the leaders and can produce.

---

### 6.7.4 The Producer: From `Produce()` to Acknowledgment

```mermaid
sequenceDiagram
    participant App as Your code
    participant PR as Producer client
    participant L as Partition leader (broker)
    participant F as Followers
    App->>PR: ProduceAsync(key, value)
    PR->>PR: serialize, choose partition: hash(key) mod N
    PR->>PR: append to per-partition batch in accumulator (buffer.memory)
    Note over PR: sender thread waits for batch.size or linger.ms, then compresses the batch
    PR->>L: ProduceRequest(batch for partition 2, acks=all)
    L->>L: append to log segment, assign offsets (data lands in OS page cache)
    F->>L: fetch new records (followers pull)
    F-->>L: caught up to offset N
    L->>L: high watermark advances to N
    L-->>PR: ack (partition 2, base offset)
    PR-->>App: delivery result
```

| Producer concept | Detail |
|------------------|--------|
| **Batching** | Records for the same partition are grouped; `linger.ms` (wait a few ms to fill) and `batch.size` trade tiny latency for much higher throughput |
| **Compression** | Per batch (`lz4`, `zstd`, `snappy`, `gzip`): less network and disk |
| **Partitioner** | With a key: hash(key). Without a key: spread (sticky batches) across partitions |
| **`acks`** | `0` fire-and-forget; `1` leader wrote it; **`all`** leader + all in-sync replicas (durable) |
| **`min.insync.replicas`** | With `acks=all`, minimum ISR size required to accept a write (for RF=3, commonly 2) |
| **Idempotent producer** | Producer ID + per-partition **sequence numbers**; broker rejects duplicates caused by producer retries and preserves order |
| **Retries and ordering** | With idempotence on, retries are safe and ordering is kept (up to 5 in-flight requests per connection) |
| **`delivery.timeout.ms`** | Upper bound on retrying; after that the produce **fails**: you must handle it (outbox!) |
| **Buffer full** | If the accumulator fills (`buffer.memory`), `ProduceAsync` blocks/fails: **backpressure to your code** |

> **Durability reality:** a record is "committed" when all **in-sync** replicas have it (the **high watermark** moved past it). It may still only be in the OS page cache of those brokers; **replication across machines**, not an `fsync` per write, is what protects you.

---

### 6.7.5 Inside the Broker

```mermaid
flowchart LR
    subgraph sg1["Partition 0 directory on a broker"]
        S1["00000000000000000000.log<br/>+ .index + .timeindex"]
        S2["00000000000012345678.log<br/>+ .index + .timeindex"]
        S3["active segment<br/>appended here"]
    end
    S1 --> S2 --> S3
    PC[(OS page cache)] --- S3
    RET[Retention thread:<br/>deletes whole old segments<br/>or compacts by key] --> S1
```
- A partition is a **directory of segment files**. New records are **appended** to the active segment; when it reaches a size/time limit a new segment starts.
- A sparse **index** maps offsets (and timestamps) to byte positions, so a consumer can jump to offset N without scanning.
- **Retention** deletes **whole segments** (cheap) after a time or size limit; **compaction** keeps the latest record per key.
- Followers act like consumers of the leader: they **fetch** and append. The leader tracks which followers are **in sync** (ISR).

#### Offsets and Watermarks
```mermaid
flowchart LR
    A[offset 0 .. 99<br/>consumed and committed] --> B[offset 100 .. 119<br/>visible, not yet processed] --> C[High watermark = 120<br/>replicated to all ISR] --> D[Log end offset = 125<br/>leader has, followers not yet]
```
| Name | Meaning |
|------|---------|
| **Log end offset (LEO)** | Next offset to be written on that replica |
| **High watermark (HW)** | Highest offset replicated to **all ISR**; **consumers can only read below it**, so they never see data that could vanish on leader failover |
| **Committed offset (consumer group)** | The next offset that group will read after a restart |
| **Lag** | `LEO (or HW) − group's committed offset` per partition |

#### Leader Failure
If a leader dies, the controller elects a new leader **from the ISR** (data up to the high watermark is preserved). Producers/consumers get errors briefly, refresh metadata, and continue. (`unclean.leader.election` would allow an out-of-sync replica to lead: risks data loss; normally off.)

---

### 6.7.6 The Consumer: Pull, Groups, Offsets, Commits

#### 1. The Pull Loop
```mermaid
sequenceDiagram
    participant C as Consumer
    participant L as Partition leader
    loop poll loop
        C->>L: FetchRequest(partition 2, from offset 100, max bytes, wait up to fetch.max.wait.ms)
        L-->>C: records 100..149 (or waits until fetch.min.bytes available)
        C->>C: process records
        C->>C: commit offset 150 (next offset to read)
    end
```
- The consumer **asks** for data starting at an offset it chooses, and gets back a **batch**. **The consumer controls the pace** (this is the **pull model**). If it's slow, it simply asks less often; the broker doesn't need to do anything about it.

#### 2. Consumer Groups: Sharing Partitions

```mermaid
flowchart TD
    subgraph sg1["Topic with 4 partitions"]
        P0[P0]
        P1[P1]
        P2[P2]
        P3[P3]
    end
    subgraph sg2["Group billing: 2 consumers"]
        C1[Consumer A]
        C2[Consumer B]
    end
    subgraph sg3["Group analytics: 1 consumer"]
        C3[Consumer X]
    end
    P0 --> C1
    P1 --> C1
    P2 --> C2
    P3 --> C2
    P0 -.also.-> C3
    P1 -.also.-> C3
    P2 -.also.-> C3
    P3 -.also.-> C3
```
- **Within a group:** each partition is assigned to **exactly one consumer**; so **max useful consumers in a group = number of partitions**. Extra consumers sit idle (standby).
- **Across groups:** each group has **its own committed offsets**, so every group sees **all** records independently (this is how Kafka gives pub/sub semantics).
- **Ordering:** per partition, since one consumer handles a partition sequentially.

#### 3. Joining a Group and Rebalancing

```mermaid
sequenceDiagram
    participant C1 as Consumer 1
    participant C2 as Consumer 2 (new)
    participant GC as Group coordinator (a broker)
    C1->>GC: JoinGroup (already member)
    C2->>GC: JoinGroup
    GC->>GC: rebalance triggered (membership changed)
    GC-->>C1: you are group leader, members: C1, C2
    C1->>C1: compute assignment (partition assignor)
    C1->>GC: SyncGroup(assignment: C1 gets P0,P1  C2 gets P2,P3)
    GC-->>C1: your partitions: P0,P1
    GC-->>C2: your partitions: P2,P3
    loop while alive
        C1->>GC: Heartbeat (background thread)
        C2->>GC: Heartbeat
    end
```
| Rebalance trigger | Effect |
|-------------------|--------|
| Consumer joins/leaves/crashes | Partitions reassigned |
| Missed heartbeats beyond `session.timeout.ms` | Consumer declared dead |
| **No `poll()` within `max.poll.interval.ms`** (handler too slow) | Consumer kicked out → rebalance → **duplicates** (uncommitted work reprocessed) |
| Topic partitions added, subscription change | Reassignment |

| Assignment protocol | Behavior |
|---------------------|----------|
| **Eager** (range/round-robin) | All consumers **stop**, give up all partitions, re-join: "stop-the-world" |
| **Cooperative sticky** | Only partitions that must move are revoked: far less disruption |
| **Static membership** (`group.instance.id`) | A restarting consumer keeps its partitions if it returns within the session timeout: avoids rebalances on rolling deploys |

#### 4. Offsets and Commits: Precisely

- The **committed offset** means **"the next record this group should read"** (last processed offset + 1).
- Commits are stored in an internal compacted topic, **`__consumer_offsets`** (keyed by group+topic+partition), handled by the group coordinator.
- **Position** (what you will fetch next in this process) and **committed offset** (what's durable) are different. After a crash, consumption resumes from the **committed** offset.

```mermaid
flowchart LR
    A[Process records 100-149] --> B{When do you commit offset 150?}
    B -->|Before processing| C[Crash during processing:<br/>records LOST at-most-once]
    B -->|After processing succeeds| D[Crash before commit:<br/>records REPROCESSED at-least-once]
    B -->|In the same DB transaction as the effect, store offset yourself| E[Effectively-once for DB effects]
```
| Commit style | Behavior | Notes |
|--------------|----------|-------|
| **Auto-commit** (`enable.auto.commit`) | Commits on a timer, possibly **before** your processing finished | Risk of loss; avoid for important work |
| **Manual sync commit** | `Commit()` after processing a batch | Simple, at-least-once; blocks until acknowledged |
| **Manual async commit** | Non-blocking, retries tricky | Throughput |
| **External offset storage** | Save offsets in your DB in the same transaction as the effect | Strongest for DB sinks; you `Seek` on assignment |
| **Transactions (consume-transform-produce)** | Atomic output + offset commit **within Kafka** | Doesn't cover external side effects |

**Duplicates are normal:** crash, rebalance, or commit failure → reprocess from the last committed offset. **Handlers must be idempotent** (inbox, upsert, version guard; Part 6.12).

#### 5. Lag: The Health Metric
`lag(partition) = log end offset − committed offset`. Rising lag = consumers slower than producers. Also measure **lag in time** (age of the oldest unprocessed record). Command: `kafka-consumer-groups --bootstrap-server ... --describe --group billing`.

---

### 6.7.7 Delivery Semantics

| Semantics | How in Kafka | Limit |
|-----------|--------------|-------|
| **At-most-once** | Commit before processing | Loses on crash |
| **At-least-once** (default practice) | Commit after processing; `acks=all` | Duplicates → idempotent consumers |
| **Exactly-once (within Kafka)** | Idempotent producer + transactions + `read_committed` consumers | Not for external effects (DB writes, HTTP, email) |
| **Effectively-once** | At-least-once + idempotent processing | What you actually build for business logic |

---

### 6.7.8 Why Kafka Is Fast

| Reason | Mechanism |
|--------|-----------|
| **Sequential I/O** | Appends to the end of segment files; reads sequentially: disks (and SSDs) love this |
| **OS page cache** | Hot data is served from RAM by the OS, not by a custom cache; the JVM heap stays small |
| **Zero-copy** | `sendfile`: page cache → network card without copying through user space |
| **ANN (approximate nearest neighbor)** | Fast search that returns *almost* the nearest vectors, trading a little recall for speed |
| **Chunking** | Splitting documents into passages that are embedded and retrieved individually |
| **Cosine similarity** | Similarity of two vectors by the angle between them (1 = same direction) |
| **Dead-letter topic (DLT)** | Kafka topic where records that exhausted retries are parked with error metadata |
| **Debezium** | CDC platform (a Kafka Connect source) that turns database WAL changes into Kafka events |
| **Embedding** | Fixed-length vector of numbers capturing the meaning of a text (or image) |
| **HNSW** | Layered proximity-graph ANN index: high recall and speed, higher memory |
| **Hybrid search** | Combining keyword (lexical) and vector (semantic) retrieval, often fused with RRF |
| **IVFFlat** | ANN index that clusters vectors and scans only the nearest clusters (`probes`) |
| **Kafka Connect** | Runtime for moving data between Kafka and other systems using configured connectors |
| **Purgatory (Kafka)** | Holding area for fetch/produce requests waiting on a condition without blocking threads |
| **RAG** | Retrieval-Augmented Generation: retrieve relevant data and give it to an LLM to ground its answer |
| **Reranker** | Model that re-scores retrieved candidates against the question for better ordering |
| **Recall@k** | Fraction of relevant items found in the top k results |
| **Vector database** | Store that keeps vectors with their data and answers nearest-neighbor queries with filters |
| **Batching everywhere** | Producer batches, broker writes batches, consumer fetches batches, compression per batch |
| **Partition parallelism** | Partitions spread across brokers/disks/consumers |
| **No per-message broker state** | The broker does not track "delivered/acked" per message per consumer; consumers track **one number (offset)** |
| **Binary protocol, pipelining** | Efficient framing, many requests in flight per connection |
| **Immutable log** | Simple replication (followers just copy bytes) and no random updates |

---

### 6.7.9 Kafka vs. RabbitMQ: Push vs. Pull, and Who Tracks What

> **The statement you heard, made precise:** Kafka isn't fast because it "doesn't manage connections" (consumers still hold TCP connections to brokers: Part 33). It is fast and scalable because the **broker keeps almost no per-consumer, per-message state**: consumers **pull** at their own pace and remember **one offset per partition**. RabbitMQ is a **smart broker that pushes** messages and tracks **each message's delivery state**: more features, more broker work per message.

```mermaid
sequenceDiagram
    participant P as Publisher
    participant R as RabbitMQ broker
    participant C as Consumer (prefetch 3)
    Note over P,C: RabbitMQ: PUSH model, broker tracks per-message state
    P->>R: publish m1, m2, m3, m4
    R->>R: queue stores m1..m4 (ready)
    R->>C: push m1 (unacked 1)
    R->>C: push m2 (unacked 2)
    R->>C: push m3 (unacked 3)
    Note over R,C: prefetch limit reached: broker stops pushing until acks arrive
    C->>R: ack m1
    R->>R: delete m1, move m4 to unacked
    R->>C: push m4
```
```mermaid
sequenceDiagram
    participant P as Producer
    participant K as Kafka broker (log)
    participant C as Consumer
    Note over P,C: Kafka: PULL model, broker tracks nothing per message
    P->>K: append batch (records 0..3)
    C->>K: fetch from offset 0
    K-->>C: records 0..3 (batch)
    C->>C: process at own pace
    C->>K: commit offset 4 (one number)
    C->>K: fetch from offset 4
```

| Aspect | **RabbitMQ** | **Kafka** |
|--------|--------------|-----------|
| **Who moves data** | **Broker pushes** to consumers (up to `prefetch` unacked) | **Consumer pulls** from an offset |
| **Flow control** | Prefetch window per consumer/channel; broker slows pushing | Consumer simply fetches less often; fetch size limits |
| **Per-message state in broker** | Yes: ready, unacked, redelivered, TTL, priority | **No**: the log is immutable; consumer holds an offset |
| **After consumption** | Message **deleted** on ack | Message **retained** (replay) |
| **Position tracking** | Broker (ack state per message) | Consumer group (**one committed offset per partition**) |
| **Adding another independent reader** | Needs another queue (a copy of each message) | Just another group reading the same log (no extra storage) |
| **Per-message features** | Native: delay, TTL, priority, DLX, per-message routing | Not native; build with retry topics/consumer logic |
| **Work distribution** | Competing consumers on a queue, fine-grained | Partitions assigned to consumers: coarse (≤ partitions) |
| **Order** | Per queue, weakened by competing consumers/requeue | Per partition |
| **Throughput driver** | Per-message broker bookkeeping limits peak rate | Sequential batched I/O; bookkeeping is per batch/offset |
| **Latency for single small messages** | Excellent (push immediately) | Good; batching/`linger.ms`/fetch waits add small delays by design |
| **Typical scale limit** | Queue as a single process; broker memory | Partitions, disks, network |
| **Connections** | One TCP connection, many channels | One connection per broker the client uses (details: 6.7.10) |

#### When Each Wins
- **RabbitMQ wins** when you need **per-message control** (retries with delay, priorities, routing, TTL), moderate volume, low-latency task handoff, and simple operations.
- **Kafka wins** when you need **very high sustained throughput**, **many independent consumers**, **replay/reprocessing**, **ordered streams per key**, and long retention.
- Using Kafka as a task queue means rebuilding retry/delay/DLQ logic (and head-of-line blocking per partition); using RabbitMQ as an event history store means fighting its design.

---

### 6.7.10 How Kafka Handles TCP Connections and Data, Compared with RabbitMQ

> **Your mental model, made precise:** *pull vs. push* is exactly the right frame, and "Kafka doesn't care who is connected" is **almost** right. TCP connections are **always opened by the client** in both systems (a broker never dials out to a consumer). What differs is **what the broker does on that connection**: RabbitMQ **pushes** messages and tracks each one; Kafka only **answers fetch requests** and tracks nothing per consumer except an offset the *consumer* commits.

#### 1. Who Opens the Connections
```mermaid
flowchart LR
    subgraph sg1["Clients ALWAYS open the TCP connections"]
        P1[Producer] -->|connects| B1[Broker 1]
        P1 -->|connects| B2[Broker 2]
        C1[Consumer] -->|connects| B2
        C1 -->|connects| B3[Broker 3 as group coordinator]
    end
    subgraph sg2["Brokers act as clients of each other for replication"]
        F[Follower broker] -->|opens connection and fetches| L[Leader broker]
    end
```
- A Kafka client keeps **one TCP connection per broker it needs** (the bootstrap broker, the **leaders of the partitions it uses**, and the group coordinator), **not one per partition and not one per message**. Many requests share a connection (each carries a correlation id, and several can be in flight).
- **Replication uses the same mechanism:** a follower is just a client that sends fetch requests to the leader.
- An **idle** consumer connection costs the broker a socket and a little state. The broker does **not** schedule deliveries, remember which consumer got which message, or wait for per-message acks.

#### 2. Inside a Kafka Broker: Few Threads, Many Connections
```mermaid
flowchart LR
    S[Listener socket] --> A[Acceptor thread]
    A -->|hand over new connection| N1[Network thread 1<br/>non-blocking selector]
    A --> N2[Network thread 2]
    N1 --> RQ[(Request queue)]
    N2 --> RQ
    RQ --> H1[I/O handler thread]
    RQ --> H2[I/O handler thread]
    H1 -->|append batch or read batch| LOG[(Log segments + OS page cache)]
    H2 --> LOG
    H1 -. fetch with no new data yet .-> PU[Purgatory: parked fetch requests]
    PU -. data arrives or timeout .-> RS[(Response queue)]
    H1 --> RS
    RS --> N1
```
| Component | What it does |
|-----------|--------------|
| **Acceptor** | Accepts new TCP connections and assigns each to a network thread |
| **Network (processor) threads** (`num.network.threads`) | Each multiplexes **thousands of connections** with non-blocking I/O: read request bytes, enqueue; later write responses |
| **Request queue** | Buffers parsed requests (`queued.max.requests`) so overload becomes queueing, not collapse |
| **I/O handler threads** (`num.io.threads`) | Do the real work: append to the log, read from the log |
| **Purgatory** | A fetch that can't be satisfied yet (not enough bytes, `fetch.min.bytes`) is **parked without blocking a thread** until data arrives or `fetch.max.wait.ms` passes (this is how "long polling" is implemented efficiently) |
| **Quotas** | Per-client byte-rate and request-rate limits **throttle** noisy clients |

#### 3. Inside a RabbitMQ Node: A Process per Connection, Channel and Queue
```mermaid
flowchart LR
    CL[Client TCP connection] --> CP[Connection process<br/>reader and writer]
    CP --> CH[Channel process]
    CH --> EX{{Exchange: routing rules}}
    EX --> QP[(Queue process<br/>ready and unacked messages)]
    QP -->|push up to prefetch| CH
    CH -->|deliver frames over the SAME TCP connection| CL
    CL -->|ack frames| CH
```
RabbitMQ runs on Erlang's lightweight processes: **a process per connection, per channel and per queue**. Each published message is **parsed, routed through the exchange to queues, recorded** (ready/unacked bookkeeping, possibly written to disk), then **pushed** to a consumer and later **acked**.

#### 4. What the Wire Looks Like for 1,000 Messages (Illustrative)
```mermaid
sequenceDiagram
    participant C as RabbitMQ consumer
    participant R as RabbitMQ broker
    Note over C,R: PUSH: subscribe once, broker sends every message
    C->>R: basic.consume (prefetch 50)
    R->>C: deliver m1
    R->>C: deliver m2
    R->>C: deliver m50
    C->>R: ack m1..m50 (multiple=true)
    R->>C: deliver m51 ...
    Note over C,R: about 1,000 deliver frames and many ack frames, state updated per message
```
```mermaid
sequenceDiagram
    participant K as Kafka consumer
    participant B as Kafka broker
    Note over K,B: PULL: consumer asks for a range, broker returns a batch
    K->>B: FetchRequest(partition 2, offset 100, max 1 MB)
    B-->>K: record batch: offsets 100..499 (compressed, as stored)
    K->>K: process 400 records
    K->>B: OffsetCommit(offset 500)
    K->>B: FetchRequest(partition 2, offset 500)
    B-->>K: record batch: offsets 500..899
```
**The difference in work per message:** RabbitMQ does bookkeeping **per message** (route, store, push, track ack). Kafka does bookkeeping **per batch**: the broker never inspects individual records on the hot path; it **appends and serves byte batches**.

#### 5. How Kafka Handles the Data Itself
| Step | What happens | Why it's cheap |
|------|--------------|----------------|
| Producer builds a **batch** and compresses it | Batch is the unit of everything | One header and one checksum for many records |
| Broker receives the batch | Validates the batch header/CRC, assigns offsets | **Does not deserialize your values** |
| Broker appends the batch **as-is** to the segment | Sequential write into the **OS page cache** | No per-record parsing, no random I/O |
| Followers fetch the same bytes | Replication is "copy these bytes" | No transformation |
| Consumer fetches a batch | Served from page cache via **zero-copy** `sendfile` | No copy through broker user space |
| Consumer decompresses and deserializes | **Work is pushed to clients** | Broker CPU stays low; scale by adding consumers |
The on-disk format equals the on-the-wire format, so the broker avoids converting data.

#### 6. Side by Side
| Aspect | **Kafka** | **RabbitMQ** |
|--------|-----------|--------------|
| Who opens the TCP connection | Client | Client |
| Connections per client | One per broker it talks to | Typically **one per process**, with many **channels** inside |
| What travels on the connection | Requests/responses (Produce, Fetch, OffsetCommit, ...) | AMQP frames: publish, **deliver (broker→consumer)**, ack |
| Who sends data to the consumer | Broker **replies to a Fetch** | Broker **pushes** unprompted (within prefetch) |
| Server unit of work | **Batch** of records | **Message** |
| Per-message broker state | **None** (immutable log) | Yes (ready, unacked, redelivered, TTL, priority) |
| Where consumer progress lives | **Offset** (committed by the consumer group) | Ack state inside the queue |
| Backpressure | Consumer fetches less often; quotas | Prefetch window; broker flow control |
| Threads/processes | Few network + I/O threads serve many connections | Erlang process per connection/channel/queue |
| Strength | Throughput, fan-out, replay | Per-message control, routing, low-latency task handoff |

---

### 6.7.11 Offsets, Commits and Lag, Visualized

#### 1. One Partition and the Positions That Matter
```mermaid
flowchart LR
    subgraph sg1["Partition 0 log: offsets 0 to 11"]
        direction LR
        o0[0] --> o1[1] --> o2[2] --> o3[3] --> o4[4] --> o5[5] --> o6[6] --> o7[7] --> o8[8] --> o9[9] --> o10[10] --> o11[11]
    end
    CA["Group A committed offset = 5<br/>will restart reading at 5"] -.-> o5
    PA["Group A position = 8<br/>fetched, being processed, not committed"] -.-> o8
    HW["High watermark = 10<br/>readable offsets are below 10"] -.-> o10
    LEO["Log end offset = 12<br/>next write lands here"] -.-> o11
    CB["Group B committed = 11<br/>almost caught up"] -.-> o11
```
- **Each group has its own committed offset** per partition: the same log, many independent positions.
- **Position** (in memory, what you will fetch next) ≠ **committed** (durable, what you restart from).

#### 2. Lag, With Numbers
`lag = log end offset − committed offset` (per partition).
Example: LEO = 1,000,000, committed = 940,000 → **lag = 60,000 records**.
If producers add 500 records/s and the group consumes 2,000/s: **drain time = lag ÷ (consume rate − produce rate) = 60,000 ÷ 1,500 = 40 s**. If consume ≤ produce, lag **never drains**.
```mermaid
xychart-beta
    title "Consumer lag over time (illustrative)"
    x-axis "Time (minutes)" [0, 1, 2, 3, 4, 5, 6, 7]
    y-axis "Lag (records)" 0 --> 110000
    line [0, 20000, 60000, 100000, 80000, 40000, 5000, 0]
```
Reading it: a traffic spike (minutes 1 to 3) outruns consumers, lag rises; consumers keep draining (or are scaled out) and lag returns to 0. **Healthy = lag returns to ~0 after bursts; unhealthy = lag keeps growing.** Also watch **lag in time** (age of the oldest unprocessed record) and **per-partition skew** (one partition lagging means a hot key or a stuck message).
```text
$ kafka-consumer-groups --bootstrap-server b1:9092 --describe --group inventory   (illustrative output)
TOPIC         PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG      CONSUMER-ID
order-events  0          940000          1000000         60000    inventory-1
order-events  1          998500          1000100         1600     inventory-1
order-events  2          1000050         1000100         50       inventory-2
```

#### 3. The Commit Timeline and Why Duplicates Happen
```mermaid
sequenceDiagram
    participant C as Consumer
    participant B as Broker
    participant DB as Database
    C->>B: fetch from offset 100
    B-->>C: records 100..149
    C->>DB: process 100..119 (effects committed)
    C->>B: commit offset 120
    C->>DB: process 120..139 (effects committed)
    Note over C: crash before committing 140
    C->>B: restart: fetch from committed offset 120
    B-->>C: records 120..169
    C->>DB: 120..139 processed AGAIN (duplicates)
```
Offsets **120..139** were processed twice: this is **at-least-once**. The fix is an **idempotent handler** (inbox/unique key, Part 6.12), or storing the offset **in the same DB transaction** as the effect.

| Fact about commits | Detail |
|--------------------|--------|
| What is stored | The **next offset to read** (last processed + 1) |
| Where | Internal compacted topic **`__consumer_offsets`** (50 partitions by default), key = (group, topic, partition) |
| A commit is a write | It is a produce to that topic handled by the **group coordinator** broker |
| Auto-commit hazard | Timer may commit **before** processing finishes, so a crash **loses** records |
| Commit cost | Commit per **batch**, not per record |
| Expiry | Offsets of an inactive group expire after a retention period (7 days by default); a returning group then follows `auto.offset.reset` |
| "Commit" in transactions | A different concept: transactional producers write **commit markers** so `read_committed` consumers see atomic batches |

---

### 6.7.12 Partitioning in Depth

Partitioning is **the** central Kafka design decision: it defines **ordering, parallelism, load balance and how far you can scale**.

#### 1. What a Partition Gives You (and Costs)
| Gives | Costs |
|-------|-------|
| **Parallelism**: partitions are appended and read independently on different brokers, disks, and consumers | **Ordering only within a partition** |
| **Ordering per key**: same key → same partition | Max consumers per group = partitions |
| **Scale-out**: more partitions spread over more brokers | More partitions = more files, replication streams, memory, slower failover |

#### 2. How a Record Chooses Its Partition
```mermaid
flowchart TD
    R[Record] --> K{Has a key?}
    K -- Yes --> H["partition = murmur2(key bytes) mod number_of_partitions"]
    K -- No --> S[Sticky: fill a batch on one partition, then switch]
    H --> P[Same key always lands in the same partition<br/>while the partition count is unchanged]
    C[Custom partitioner] -. override .-> H
```
- **Key choice = ordering domain.** Everything with the same key is ordered relative to each other and processed by one consumer at a time.
- **Custom partitioner/composite keys** let you isolate big tenants or spread a hot key (only where ordering allows).

#### 3. Partitions Across Brokers and Consumers
```mermaid
flowchart TD
    subgraph sg1["Topic order-events: 6 partitions, replication factor 2"]
        subgraph sg2["Broker 1"]
            B1a[P0 leader]
            B1b[P3 leader]
            B1c[P2 follower]
            B1d[P5 follower]
        end
        subgraph sg3["Broker 2"]
            B2a[P1 leader]
            B2b[P4 leader]
            B2c[P0 follower]
            B2d[P3 follower]
        end
        subgraph sg4["Broker 3"]
            B3a[P2 leader]
            B3b[P5 leader]
            B3c[P1 follower]
            B3d[P4 follower]
        end
    end
```
**Leaders are spread** so every broker serves reads/writes; followers replicate for durability. On the consumer side, a group maps partitions to consumers:
```mermaid
flowchart LR
    subgraph sg1["3 consumers: balanced"]
        P0a[P0] --> C1a[Consumer 1]
        P1a[P1] --> C1a
        P2a[P2] --> C2a[Consumer 2]
        P3a[P3] --> C2a
        P4a[P4] --> C3a[Consumer 3]
        P5a[P5] --> C3a
    end
    subgraph sg2["8 consumers on 6 partitions: 2 idle"]
        Q0[P0] --> D1[Consumer 1]
        Q1[P1] --> D2[Consumer 2]
        Q2[P2] --> D3[Consumer 3]
        Q3[P3] --> D4[Consumer 4]
        Q4[P4] --> D5[Consumer 5]
        Q5[P5] --> D6[Consumer 6]
        D7[Consumer 7 idle]
        D8[Consumer 8 idle]
    end
```
**Rule:** consumer parallelism is capped by partition count; extra consumers are only standbys.

#### 4. Key Choice for ShopFast
| Topic | Key | Why | Risk |
|-------|-----|-----|------|
| `order-events` | `orderId` | Even spread, per-order ordering | None significant |
| `customer-events` | `customerId` | Per-customer ordering | Whale customers/bots |
| `inventory-events` | `sku` | Per-SKU ordering | **Hot SKU in a flash sale saturates one partition** |
| `clickstream` | `sessionId` or none | Order rarely matters | Skew if keyed by popular page |
| `price-updates` | `sku` | Latest wins per SKU | n/a |
**Hot partition** = one key dominates: that partition's consumer lags while others idle. Mitigate by changing the key (composite `sku:bucket` if per-SKU order isn't needed), handling hot SKUs with sharded counters/DB reservations instead of stream order, or giving big tenants dedicated partitions/topics.
```mermaid
xychart-beta
    title "Messages per partition (illustrative hot key)"
    x-axis "Partition" [P0, P1, P2, P3, P4, P5]
    y-axis "Messages per second" 0 --> 6000
    bar [800, 900, 850, 5200, 780, 820]
```

#### 5. Choosing the Partition Count
- `partitions ≥ max(target throughput ÷ per-partition producer throughput, target throughput ÷ per-partition consumer throughput)`, using **measured** numbers for your handler (a slow DB-bound handler needs many more partitions than a fast one).
- Add headroom for future consumers, but avoid extremes: more partitions mean **more open files, more replica fetchers, higher memory in clients, longer leader elections, and more rebalance time.**
- **Can increase, cannot decrease.** Increasing changes `hash(key) mod N` → **keys map to different partitions → per-key ordering is broken across the change**. For strict ordering, create a **new topic** with more partitions and migrate (dual-write, or a copy job, then cut over).
- Operational tools: **partition reassignment** (rebalance replicas across brokers), **preferred leader election**, **rack-aware replica placement**.

#### 6. Topic Design Rules
| Decision | Guidance |
|----------|----------|
| **Key** | The entity whose events must stay ordered; high cardinality, even spread |
| **Retention** | Replay needs and consumer downtime tolerance; storage ≈ throughput × retention × replication factor |
| **Compaction** | For "latest state per key" topics (changelogs), not event history |
| **Message size** | Keep small; claim-check for large payloads |
| **Schemas** | Registry + Avro/Protobuf; additive, backward-compatible changes |
| **Topic granularity** | One topic per aggregate/domain stream; avoid one "everything" topic |
```csharp
using var admin = new AdminClientBuilder(new AdminClientConfig { BootstrapServers = brokers }).Build();
await admin.CreateTopicsAsync(new[]
{
    new TopicSpecification
    {
        Name = "order-events", NumPartitions = 12, ReplicationFactor = 3,
        Configs = new Dictionary<string,string>
        {
            ["min.insync.replicas"] = "2",
            ["retention.ms"] = TimeSpan.FromDays(7).TotalMilliseconds.ToString("0"),
            ["compression.type"] = "producer"
        }
    }
});
```

---

### 6.7.13 Retries and Dead-Letter Topics (DLT)

**Kafka has no built-in per-message dead-letter queue.** The broker doesn't know a message "failed"; the consumer decides. You build the pattern with **topics**.
```mermaid
flowchart LR
    M[(order-events)] --> C[Consumer]
    C -- success --> OK[Commit offset]
    C -- transient failure --> R1[(order-events.retry.1m)]
    R1 --> C1[Retry consumer waits until due time]
    C1 -- still failing --> R2[(order-events.retry.10m)]
    R2 --> C2[Retry consumer]
    C2 -- attempts exhausted --> D[(order-events.dlt)]
    C -- permanent failure --> D
    D --> OPS[Alert + inspect + fixed replay tool]
    OPS -. republish after fix .-> M
```
| Choice | Behavior | Trade-off |
|--------|----------|-----------|
| **In-place retry** | Retry the same record before moving on | **Blocks the partition** (everything behind it waits) |
| **Retry topics** (non-blocking) | Failed record is republished to a delay tier, consumer commits and continues | Per-key order is **not** preserved for that record |
| **DLT** | After N attempts or on a permanent error, publish to `*.dlt` with metadata, commit past it | Needs an owner, alerts, replay tooling |
| **Stop and alert** | For strict-order, money-critical keys: halt that partition | Backlog grows until fixed |

```csharp
async Task HandleFailureAsync(ConsumeResult<string,string> r, Exception ex, CancellationToken ct)
{
    var attempt = GetAttempt(r.Message.Headers);
    var permanent = ex is ValidationException or JsonException;
    var target = permanent || attempt >= _opt.MaxAttempts ? "order-events.dlt"
               : attempt == 0 ? "order-events.retry.1m" : "order-events.retry.10m";

    var headers = new Headers
    {
        { "attempt", Encoding.UTF8.GetBytes((attempt + 1).ToString()) },
        { "orig-topic", Encoding.UTF8.GetBytes(r.Topic) }, { "orig-partition", Encoding.UTF8.GetBytes(r.Partition.Value.ToString()) },
        { "orig-offset", Encoding.UTF8.GetBytes(r.Offset.Value.ToString()) },
        { "error", Encoding.UTF8.GetBytes(ex.GetType().Name + ": " + ex.Message) },
        { "due-at", Encoding.UTF8.GetBytes(DateTimeOffset.UtcNow.Add(Delay(attempt)).ToUnixTimeSeconds().ToString()) }
    };
    await _producer.ProduceAsync(target, new Message<string,string> { Key = r.Message.Key, Value = r.Message.Value, Headers = headers }, ct);
    _consumer.Commit(r);                                   // move past it ONLY after the retry/DLT copy is safely produced
}
// A retry-tier consumer reads the record, and if due-at is in the future it calls consumer.Pause(partition),
// waits, then Resume(): a simple way to implement delay without blocking other partitions.
```
**Kafka Connect** sinks have DLQ support built in (`errors.tolerance=all`, `errors.deadletterqueue.topic.name=...`, `errors.deadletterqueue.context.headers.enable=true`). **RabbitMQ** has native dead-letter exchanges and TTL queues (Part 6.6); that is the main practical difference. Always alert on **DLT depth > 0**, and make replay **idempotent** and rate-limited.

---

### 6.7.14 Kafka Connect

**Kafka Connect** is a **runtime and framework** for moving data **between Kafka and other systems without writing consumer/producer code**. You configure *connectors* (JSON) and the Connect cluster runs them.
```mermaid
flowchart LR
    PG[(PostgreSQL orders DB)] -->|WAL via logical decoding| SRC[Source connector<br/>Debezium]
    SRC --> K[(Kafka topics)]
    K --> SNK1[Sink connector<br/>Elasticsearch]
    K --> SNK2[Sink connector<br/>S3 or object storage]
    K --> SNK3[Sink connector<br/>JDBC to analytics DB]
    SNK1 --> ES[(Search index)]
    SNK2 --> S3[(Data lake / archive)]
    SNK3 --> AN[(Warehouse)]
    subgraph sg1["Connect cluster: workers run tasks"]
        SRC
        SNK1
        SNK2
        SNK3
    end
```
| Concept | Meaning |
|---------|---------|
| **Worker** | A Connect process; several form a **distributed** cluster that balances work and survives failures |
| **Connector** | The configured integration (what to read/write) |
| **Task** | The unit of parallelism (`tasks.max`); a connector splits work into tasks |
| **Converter** | Serialization of keys/values (JSON, Avro, Protobuf) |
| **Transform (SMT)** | Light per-record changes (rename, route, mask fields) |
| **Offsets/config/status** | Stored in internal Kafka topics, so Connect is restartable and scalable |
| **REST API** | Create/pause/restart connectors and inspect status |
| **Error handling** | Retries, skip, and a **dead-letter topic** for failing sink records |

**Debezium (CDC) from PostgreSQL:** reads the **WAL** through a **logical replication slot**, turning every row change into an event with before/after values, ordered per key. It also offers an **outbox event router** transform that turns rows of an `outbox` table into properly routed domain events (Part 6.12). **Operational warning (Part 27):** a replication slot **retains WAL until consumed**, so a stopped connector can fill the database disk.
```json
{
  "name": "orders-cdc",
  "config": {
    "connector.class": "io.debezium.connector.postgresql.PostgresConnector",
    "plugin.name": "pgoutput",
    "database.hostname": "pg", "database.port": "5432", "database.user": "debezium", "database.password": "***",
    "database.dbname": "shop", "topic.prefix": "shop",
    "table.include.list": "public.orders,public.order_items",
    "slot.name": "orders_cdc_slot", "publication.name": "orders_pub",
    "tasks.max": "1"
  }
}
```
```json
{
  "name": "orders-to-search",
  "config": {
    "connector.class": "io.confluent.connect.elasticsearch.ElasticsearchSinkConnector",
    "topics": "shop.public.orders", "connection.url": "http://elasticsearch:9200",
    "key.ignore": "false", "tasks.max": "3",
    "errors.tolerance": "all", "errors.deadletterqueue.topic.name": "shop.orders.search.dlq",
    "errors.deadletterqueue.context.headers.enable": "true"
  }
}
```
(Connector class names and settings vary by version and vendor: verify against the connector's documentation.)

**When to use Connect:** standard integrations (DB → Kafka, Kafka → search/S3/warehouse) where a maintained connector exists. **When to write your own consumer:** business logic, complex enrichment, or no suitable connector.

---

### 6.7.15 Failure Scenarios
| Scenario | What happens | Defense |
|----------|-------------|---------|
| Broker/leader down | Brief errors; new leader from ISR | Producer retries + idempotence; consumers re-fetch metadata |
| ISR below `min.insync.replicas` | `acks=all` writes rejected | Alert; fix replicas; outbox buffers on the producer side |
| Consumer slow (> `max.poll.interval.ms`) | Kicked out, rebalance, duplicates | Faster handler, smaller `max.poll.records`, offload slow work, pause/resume |
| Rebalance storm | Repeated pauses, rising lag | Cooperative sticky, static membership, stable deploys |
| Poison record | One partition blocked if retried in place | Bounded retry then DLQ topic, commit past it |
| Hot partition | One consumer lagging | Better key, isolate tenants |
| Offset reset surprise | Replays or skips data | Deliberate `auto.offset.reset`; alert on lag jumps |
| Disk full | Broker stops | Retention + capacity alerts |

### 6.7.16 Checklist
- What is the **key** and why? Is **per-key ordering** actually required?
- Partitions ≥ intended consumers? Hot-key risk?
- `acks=all`, `min.insync.replicas`, idempotent producer on? Producer failure path (outbox)?
- Commit **after** processing; handlers **idempotent**; rebalance behavior tested?
- Lag (offsets and time) monitored per group/partition? Retention vs. consumer downtime?
- Am I using Kafka for **streaming/replay/fan-out**, not as a task queue?
- Do I understand **who opens each TCP connection** and what the broker does on it (fetch replies vs. push)?
- Is **lag (records and time)** tracked per partition, with an alert when it keeps growing?
- Is there a **retry-topic / DLT** design with an owner, alerts and a safe replay tool?
- Is the **partition count** justified by measured throughput, with a plan for adding partitions without breaking key order?
- Should this integration be a **Kafka Connect** connector instead of custom code?


## 6.8 Redis Streams and Pub/Sub

### 6.8.1 Redis Streams in Depth (Light Durable Queue and Event Buffer)

```mermaid
flowchart LR
    P[Producer] -->|XADD MAXLEN ~ N| S[(Stream)]
    S -->|XREADGROUP billing| C1[Consumer A]
    S -->|XREADGROUP billing| C2[Consumer B]
    C1 -->|XACK| S
    S --- PEL[Pending Entries List<br/>delivered but not acked]
    PEL -->|XAUTOCLAIM idle > 60s| C2
```

| Concept | Meaning | Design implication |
|---------|---------|-------------------|
| **Consumer group** | Entries are distributed among consumers of a group; each entry to one consumer | Competing-consumer scaling |
| **Pending Entries List (PEL)** | Delivered-but-unacked entries per consumer | Crash recovery: claim stale entries |
| **`XACK`** | Marks processed | Ack **after** the DB commit |
| **`XAUTOCLAIM`/`XCLAIM`** | Take over entries idle too long | Required for crashed consumers: no automatic redelivery otherwise |
| **Trimming (`MAXLEN`/`MINID`)** | Bound memory | Retention = replay window; unacked entries trimmed away are lost |
| **Multiple groups** | Independent readers of the same stream | Fan-out to different services |

```csharp
await db.StreamCreateConsumerGroupAsync(stream, "billing", "$", createStream: true);   // ignore BUSYGROUP if it exists

while (!ct.IsCancellationRequested)
{
    // 1) New entries
    var entries = await db.StreamReadGroupAsync(stream, "billing", consumerName, ">", count: 50);
    // 2) Recover entries other consumers abandoned
    var claimed = await db.StreamAutoClaimAsync(stream, "billing", consumerName, minIdleTimeInMs: 60_000, startAtId: "0-0", count: 50);
    foreach (var e in entries.Concat(claimed.ClaimedEntries))
    {
        try { await HandleIdempotentlyAsync(e, ct); await db.StreamAcknowledgeAsync(stream, "billing", e.Id); }
        catch (Exception ex) { _log.LogError(ex, "Failed {Id}", e.Id); /* stays pending → retried by claim; count deliveries → dead-letter stream */ }
    }
    if (entries.Length == 0) await Task.Delay(200, ct);
}
```
**Redis Streams vs. RabbitMQ/Kafka:** Streams are attractive when Redis already exists, volume is moderate, and the **loss window of Redis persistence/replication is acceptable**. Choose a real broker for strict durability, large retention, complex routing, delayed retries, or high-scale ordered streaming.

---

### 6.8.2 Pub/Sub: What It Is and What It Isn't

| Property | Redis Pub/Sub |
|----------|---------------|
| Delivery | **At-most-once, fire-and-forget** to currently connected subscribers |
| Persistence/replay | None |
| Acknowledgment | None |
| Backpressure | Slow subscribers can be disconnected when output buffers overflow |
| Ordering | In order per channel per connection (no cross-channel guarantees) |
| Scale | Messages go to all subscribers; cluster mode broadcasts across nodes |

**Good uses**
- **Cache invalidation hints** (subscribers drop local cache entries; TTL is the safety net).
- **SignalR/WebSocket backplane** (broadcast to connections on other instances).
- **Ephemeral signals** ("config changed", "refresh your view").

**Bad uses**
- Payment/order/billing events, anything where a missed message is a bug → **Streams or a real broker + outbox**.

```csharp
var sub = _mux.GetSubscriber();
await sub.SubscribeAsync(RedisChannel.Literal("cache-invalidate"), (_, value) => _localCache.Remove(value.ToString()));
await sub.PublishAsync(RedisChannel.Literal("cache-invalidate"), $"product:{id}");
// After reconnect: subscribers must also resync/flush because messages during the gap are gone.
```

---


---

## 6.9 Choosing the Technology (by ShopFast Use Case)

### Matrix
| Need | RabbitMQ | Kafka | Redis Streams | Redis Pub/Sub | Managed queue/topic (SQS/SNS, Service Bus) |
|------|----------|-------|---------------|---------------|--------------------------------------------|
| Task queue with ack/retry/DLQ | **Excellent** | Possible (retry topics) | Basic | No | **Excellent** |
| Per-message delay/TTL/priority | **Native** | Build it | Manual | No | Built-in delays |
| Rich routing | **Exchanges** | Topic/partition only | No | Channels | Topics/filters |
| Replay / reprocess history | Streams only | **Excellent** | Limited window | No | Limited |
| Very high sustained throughput | Good | **Excellent** | Good (RAM-bound) | Highest (no durability) | Good (managed scale) |
| Many independent consumers of history | Via separate queues | **Consumer groups** | Consumer groups | Broadcast only | Subscriptions |
| Per-key ordering | Sharded queues | **Partition key** | Per stream | Per channel | FIFO groups/sessions |
| Operations burden | Medium | **High** | Low if Redis exists | Lowest | **Lowest** |
| Durability | Strong (quorum) | **Strong** (replicated log) | Moderate (async replication) | **None** | Strong |

### Decision Tree
```mermaid
flowchart TD
    A[Messaging need] --> B{Loss acceptable and signal is ephemeral?}
    B -- Yes --> PS[Redis Pub/Sub or SignalR backplane]
    B -- No --> C{Need replay or many independent<br/>consumers of the same history?}
    C -- Yes --> KF[Kafka]
    C -- No --> D{Per-message retry, delay, priority, routing?}
    D -- Yes --> RB[RabbitMQ]
    D -- No --> E{Small scale and Redis already operated,<br/>loss window acceptable?}
    E -- Yes --> RS[Redis Streams]
    E -- No --> M[Managed queue or DB-backed queue]
```
### ShopFast Use Cases
| Use case | Choice | Why |
|----------|--------|-----|
| **Order commands** (reserve stock, capture payment, create shipment) with retries and DLQ | **RabbitMQ** (or managed queue) | Per-message retry/delay/DLQ, routing, moderate volume |
| **Order, inventory and price change events** feeding Search, Analytics, Recommendations | **Kafka** | Many independent consumers, replay when a new service appears |
| **Clickstream** (page views, add-to-cart) at huge volume | **Kafka** | Sequential batched writes, retention, partitions |
| **CDC** from the orders database into search and warehouse | **Kafka** (+ Debezium) | Durable ordered change feed per key |
| **Sending emails/SMS/push** | RabbitMQ or managed queue | Task queue, rate limits, retries, priority lanes (OTP before marketing) |
| **Live cart badge / "3 people are viewing this"** | **Redis Pub/Sub** | Ephemeral, loss is harmless |
| **Order status screen live updates** | Stream/Pub-Sub + SSE | Part 31 |
| **Small shop, Redis already deployed** | **Redis Streams** | No new infrastructure (know the loss window) |
| **Payment/refund events** | **Outbox + durable broker + inbox** | Never Pub/Sub only |
| **Low volume, team has no broker skills** | **DB-backed queue** (`SELECT ... FOR UPDATE SKIP LOCKED`) or managed queue | Fewer moving parts |

### Anti-Patterns
| Anti-pattern | Why it hurts |
|--------------|-------------|
| Kafka as a task queue with per-message retry | Head-of-line blocking; you rebuild RabbitMQ semantics badly |
| RabbitMQ as a long-term event store | No replay; queue growth pressure |
| Redis Pub/Sub for business events | Missed on any disconnect |
| One giant topic/queue for everything | No isolation of priorities and failures |
| Unbounded queues | Overload hidden until memory/disk dies |
| A broker where one HTTP call would do | Complexity without benefit |
| Assuming the broker gives business ordering | Order is a design (6.11) |

---

## 6.10 Consumer Architecture and Scaling

### Building Blocks in ASP.NET Core
| Concept | Use |
|---------|-----|
| **`BackgroundService`** | Long-running consumer loop inside a host |
| **Worker Service** | Separate deployable so consumers scale independently from the API |
| **Scheduled job** (Hangfire/Quartz/cron) | Time-driven work (nightly settlement), unlike event-driven consumers |
| **DI scope per message** | `BackgroundService` is a singleton; create a scope (`IServiceScopeFactory`) per message for `DbContext` |

```csharp
public sealed class OrderPlacedConsumer(IServiceScopeFactory scopes, IOptionsMonitor<ConsumerOptions> opt, ILogger<OrderPlacedConsumer> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        var attempt = 0;
        while (!stop.IsCancellationRequested)
        {
            try { await RunAsync(stop); attempt = 0; }                       // connect, subscribe, process until the link dies
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { break; }
            catch (Exception ex)
            {
                var delay = Backoff.WithJitter(++attempt, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(30));
                log.LogError(ex, "Consumer link failed, reconnecting in {Delay}", delay);
                await Task.Delay(delay, stop);
            }
        }
    }
}
```

### Sequential vs. Unbounded vs. Controlled Concurrency
| Model | Throughput | Ordering | Risk |
|-------|-----------|----------|------|
| **Sequential** (one message at a time) | Lowest: each message waits on I/O while the CPU idles | Kept | Falls behind quickly |
| **Unbounded parallel** | Highest burst | Lost | Overloads DB/APIs, pool exhaustion, retry storms |
| **Controlled concurrency** | Tunable | Per key if partitioned | Needs tuning (safest) |
> **Why a single thread is not automatically right:** if each message spends 200 ms waiting on the DB or the payment API, one thread handles about 5 messages/s while the CPU idles. Concurrency here **overlaps waiting**. **Why unbounded is not right either:** it moves the bottleneck to the database and breaks ordering.

### How the Numbers Relate
```mermaid
flowchart TD
    A[Messages per second in] --> B[Partitions or queues]
    B --> C[Consumer instances]
    C --> D[Concurrency per instance]
    D --> E[Concurrent DB operations] --> F[Connection pool size]
    D --> G[Concurrent downstream API calls] --> H[Downstream rate limit]
```
**Do the multiplication before scaling out:** 5 instances × 20 concurrent handlers = 100 simultaneous DB operations. If each instance's pool is 50, that's up to 250 connections against a database allowing 200. **`instances × concurrency ≤ pool`, and `instances × pool ≤ DB limit`** (Part 33).

| Lever | Use when | Caution |
|-------|----------|---------|
| **Batch consumption** (read N or T ms, one bulk write, ack after commit) | Each message does a small DB write | Bigger blast radius on failure; idempotent handlers |
| **More concurrency** | Waiting on I/O | Bound by pool/downstream; order lost |
| **More instances/partitions** | CPU-bound or already bounded | Limited by partitions (Kafka) and DB capacity |
| **Autoscale on queue age/lag** | Variable load | Cap by downstream capacity (Part 20.3) |
| **Priority lanes** (separate queues) | OTP/payment events vs. marketing | More queues to run |

```csharp
// Batch consumer: one DB round trip for many messages, ack only after commit
var batch = await reader.ReadBatchAsync(maxItems: opt.BatchSize, maxWait: TimeSpan.FromMilliseconds(opt.BatchMaxWaitMs), ct);
await using var tx = await db.Database.BeginTransactionAsync(ct);
var fresh = await inbox.FilterUnprocessedAsync(batch, ct);        // dedupe (6.12)
await ApplyAsync(fresh, ct);                                       // bulk upsert
await tx.CommitAsync(ct);
await reader.AckAsync(batch, ct);
```

---

## 6.11 Ordering: When Messages Arrive in the Wrong Order

### The Problem
A shopper places an order, pays, then cancels it. The events are `OrderPlaced` → `PaymentCaptured` → `OrderCancelled`. If a consumer sees `OrderCancelled` **before** `PaymentCaptured`, it may cancel nothing, then later mark the order paid: the customer is charged for a cancelled order.

### Two Different Orderings
| | **Delivery ordering** | **Business ordering** |
|---|----------------------|----------------------|
| Question | In what order do messages *arrive*? | In what order must their *effects be applied*? |
| Given by | Transport (per partition or queue, under conditions) | **Your logic** (state machine, versions) |
| Broken by | Retries, competing consumers, multiple partitions, concurrent handlers | Concurrent handlers, late or duplicate events, missing events |
```mermaid
flowchart TD
    A[Events produced in order] --> B[Transport: partitions, queues, retries]
    B --> C[Delivery order may differ]
    C --> D[Consumer concurrency]
    D --> E[Execution order may differ again]
    E --> F[State machine + version + idempotency<br/>= correct result regardless]
```
> **A broker that preserves delivery order does not guarantee correct business order.** A concurrent or retrying handler can still break it.

### Where Order Matters in ShopFast
| Scenario | What goes wrong out of order |
|----------|------------------------------|
| `OrderPlaced` → `PaymentCaptured` → `OrderShipped` | Shipping before payment confirmed |
| `OrderCancelled` after `PaymentCaptured` | Missed refund |
| Stock adjustments `+10`, `-3` | Wrong final count if applied non-commutatively |
| Price change events | Old price overwrites new price |
| Gateway webhooks `PaymentCreated`, `PaymentCompleted`, `PaymentRefunded` | `Completed` arrives before `Created` |
| Cart updates per user | Last change lost |

### Why Order Breaks
| Cause | Explanation |
|-------|-------------|
| **Competing consumers** | Two consumers process neighbouring messages concurrently; the faster wins |
| **Retries / requeue** | Message 1 fails and returns later while message 2 already succeeded |
| **Concurrency inside one consumer** | Handler processes messages in parallel |
| **Multiple partitions/queues** | No ordering across them |
| **Producer side** | Two API instances publish near-simultaneously; arrival ≠ business order |
| **Third parties (webhooks)** | Providers retry and send in parallel |

### Broker Behavior
| | RabbitMQ | Kafka |
|---|----------|-------|
| Guarantee | FIFO **per queue**, while there is one consumer and no requeue | Ordered **per partition** |
| Breaks it | Competing consumers, `prefetch > 1` with concurrency, nack/requeue, DLQ retries | Parallel processing inside a consumer, partition-count change, producer retries without idempotence |
| Preserve it | Single active consumer, or **consistent-hash exchange** into per-key queues | **Key = orderId**, process each partition sequentially |
```mermaid
flowchart LR
    P[Order service<br/>key = orderId] -->|hash orderId| R{Partitioner}
    R --> P0[Partition 0<br/>orders A, D]
    R --> P1[Partition 1<br/>orders B, E]
    R --> P2[Partition 2<br/>orders C, F]
    P0 --> C0[Consumer 0: sequential per partition]
    P1 --> C1[Consumer 1]
    P2 --> C2[Consumer 2]
```
All events of order A land in one partition, in order, handled by one consumer; different orders proceed in parallel: **ordering where it matters, parallelism everywhere else.**

### Solutions and Trade-offs
| Solution | How | Pros | Cons |
|----------|-----|------|------|
| **A. Ordering key** (Kafka key / hashed queues) | Same `orderId` → same ordered stream | Simple, parallel across orders | Hot keys; breaks if you parallelize inside a partition or repartition |
| **B. Single consumer** | One consumer, `prefetch=1` | Strict order | Throughput ceiling, single point of failure |
| **C. State-machine guard** | Handler checks the order's current state; defer/reject impossible transitions | Works even when order is imperfect | Needs delayed retry logic |
| **D. Versions / sequence numbers** | Apply only `expected = current + 1`, ignore older | Detects gaps and stale events | Gap policy needed |
| **E. Order-independent design** | Commutative updates, idempotent upserts with "latest wins" | No ordering needed | Not always possible |
| **F. Reconciliation** | Periodically compare with the source of truth | Fixes the unknown | Delay |

```csharp
// State machine + version guard + deferral, in one handler
public async Task Handle(PaymentCaptured msg, CancellationToken ct)
{
    var order = await _orders.GetAsync(msg.OrderId, ct);
    if (order is null || order.Status == OrderStatus.Pending && !order.StockReserved)
        throw new DeferException("Prerequisite not applied yet");          // retry later with DELAY, not a hot requeue loop

    if (msg.AggregateVersion <= order.Version) return;                      // duplicate or stale: ignore (idempotent)
    if (order.Status == OrderStatus.Cancelled) { await _refunds.RequestAsync(order, ct); return; }   // late payment on a cancelled order → refund

    order.MarkPaid(msg.OccurredAt);                                          // entity validates the transition
    await _uow.CommitAsync(ct);                                              // optimistic concurrency on Version
}
```
```sql
-- Race-safe, order-tolerant update
UPDATE orders SET status = 'PAID', version = @v
WHERE id = @id AND status IN ('PENDING','STOCK_RESERVED') AND version < @v;
-- 0 rows: duplicate, stale, or already cancelled: read the row and decide
```
```mermaid
sequenceDiagram
    participant PS as Payment service
    participant B as Broker
    participant C as Order consumer
    participant DB as Order DB
    PS->>B: PaymentCaptured v3
    PS->>B: OrderCancelled v4 (customer cancelled)
    B->>C: OrderCancelled v4 arrives first
    C->>DB: status CANCELLED, version 4
    B->>C: PaymentCaptured v3 arrives late
    C->>DB: version 3 is older than 4, but payment must be refunded
    C->>C: state machine says cancelled order with captured payment, request refund
```
**Retries reintroduce old messages:** a retried message arrives after newer ones. Options: block the partition until it succeeds (strict, risks head-of-line blocking), move to a **delay/retry topic** (keeps flowing, loses strict order), or tolerate with the guards above.

### Webhooks Arrive Out of Order Too
```mermaid
sequenceDiagram
    participant GW as Payment gateway
    participant API as ShopFast webhook endpoint
    participant DB as Payments table
    GW->>API: payment.completed (evt_2)
    API->>DB: upsert payment pay_9, status completed, rank 3
    GW->>API: payment.created (evt_1, delayed)
    API->>DB: upsert pay_9 only if rank is higher, so ignored
    GW->>API: payment.completed (evt_2 retried)
    API->>DB: inbox says already processed, no-op
```
```sql
-- Monotonic status rank: a late "created" can never overwrite "completed"
INSERT INTO payments (provider_payment_id, status, status_rank, updated_at)
VALUES (@pid, @status, @rank, @occurred_at)
ON CONFLICT (provider_payment_id) DO UPDATE
SET status = EXCLUDED.status, status_rank = EXCLUDED.status_rank, updated_at = EXCLUDED.updated_at
WHERE payments.status_rank < EXCLUDED.status_rank;
```
Rank works for strictly progressing lifecycles; for lifecycles with loops use explicit transition rules plus provider timestamps. Missing events are repaired by **reconciliation** (poll the gateway for payments stuck in a non-final status). Acknowledge the webhook with `200` **after storing it durably**, process asynchronously; `200` means "received", not "business done" (Part 12).

### Ordering Checklist
- What is the **ordering key** (aggregate id)? Is order needed globally or per key? (Almost always per key.)
- What breaks order here: competing consumers, retries, repartitioning, third parties?
- Does the handler tolerate **early** (defer with delay, bounded), **late/stale** (ignore by version), and **duplicate** (idempotent) events?
- Include `occurredAt` and `aggregateVersion` in every event; never rely on arrival time.

---

## 6.12 Reliability: The Dual-Write Problem, Outbox, Inbox and Idempotency

### The Problem: Two Systems, No Shared Transaction
```csharp
await _db.SaveChangesAsync(ct);                       // (1) save the order in the database
await _bus.PublishAsync(new OrderPlaced(order.Id));   // (2) publish the event
```
Two different systems fail **independently**:
```mermaid
flowchart TD
    A[Handler] --> B[1 DB commit]
    B -- fails --> X1[Nothing happened: consistent]
    B -- ok --> C[2 Publish event]
    C -- ok --> OK[Consistent]
    C -- broker down or crash --> X2[Order saved, event LOST<br/>no stock reserved, no email]
    B -. crash right here .-> X2
    D[Publish first, then DB] -- DB fails --> X3[Event for an order that does not exist<br/>phantom event]
```
You cannot "just retry": if the process dies between the two steps, the intent existed only in memory.

| Option | Idea | Trade-off |
|--------|------|-----------|
| **Transactional outbox** | Write the event into an `outbox` table **in the same DB transaction**; a relay publishes later | Atomic with state; at-least-once; relay to operate |
| **CDC** (Debezium reads the DB log) | Publish changes captured from the log | No polling; extra infrastructure; schema coupling |
| **Event sourcing** | Events are the state | Big paradigm shift |
| **Two-phase commit** | Distributed transaction | Blocking, rarely supported; avoid |
| **Best effort + reconciliation** | Publish after commit and repair later | Windows of inconsistency |
**Standard answer:** outbox (or CDC) on the producer + inbox/idempotency on the consumer.

### Transactional Outbox, Step by Step
```mermaid
sequenceDiagram
    participant H as Checkout handler
    participant DB as Order database
    participant R as Outbox relay
    participant B as Broker
    H->>DB: BEGIN
    H->>DB: INSERT orders (status PENDING)
    H->>DB: INSERT outbox_messages (OrderPlaced)
    H->>DB: COMMIT (both or neither)
    loop continuously
        R->>DB: SELECT pending FOR UPDATE SKIP LOCKED LIMIT n
        R->>B: publish with message id, wait for confirm
        B-->>R: confirmed
        R->>DB: UPDATE processed_at = now()
    end
```
```sql
CREATE TABLE outbox_messages (
    id uuid PRIMARY KEY, type text NOT NULL, aggregate_id text NOT NULL, payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz NULL,
    attempts int NOT NULL DEFAULT 0, last_error text NULL
);
CREATE INDEX ix_outbox_pending ON outbox_messages (created_at) WHERE processed_at IS NULL;   -- tiny partial index
```
```csharp
// Handler: order + outbox row in ONE transaction
db.Orders.Add(order);
db.Outbox.Add(OutboxMessage.From(new OrderPlaced(order.Id, order.CustomerId, order.Total)));
await db.SaveChangesAsync(ct);

// Relay: SKIP LOCKED lets several relays run without colliding
var batch = await db.Database.SqlQuery<OutboxRow>($@"
    SELECT * FROM outbox_messages WHERE processed_at IS NULL
    ORDER BY created_at LIMIT {batchSize} FOR UPDATE SKIP LOCKED").ToListAsync(ct);
foreach (var m in batch)
{
    try { await broker.PublishAsync(m.Type, m.AggregateId, m.Payload, messageId: m.Id, ct); m.ProcessedAt = DateTimeOffset.UtcNow; }
    catch (Exception ex) { m.Attempts++; m.LastError = ex.Message; }          // keep going: one bad row must not block the others
}
await db.SaveChangesAsync(ct);
```
| Where it fails | State | Recovery |
|----------------|-------|----------|
| Before commit | Nothing changed | Customer retries with an idempotency key |
| After commit, before relay runs | Outbox row pending | Relay publishes it |
| Relay crashes after publish, **before** marking processed | Row still pending | **Republished: duplicate message** (consumer dedupes) |
| Broker down | Publish fails | Row stays; relay backs off; alert on **oldest pending age** |
| Relay stuck on a bad row | Head-of-line blocking | Per-row attempts, quarantine after N, continue |
Ordering: publish with the aggregate id as key; avoid parallel relays on the same key. Cleanup: purge processed rows (batch delete or partition by day).

### Duplicates Are Inevitable
```mermaid
flowchart TD
    A[Duplicate sources] --> B[Producer retries after timeout]
    A --> C[Outbox relay republishes after crash]
    A --> D[Broker redelivers: consumer crashed or ack lost]
    A --> E[Rebalance reprocesses from last committed offset]
    A --> F[Customer double-click or mobile retry]
    A --> G[Payment gateway webhook retries]
```
**You cannot eliminate duplicates; you make them harmless.** "Exactly-once delivery" over a network is not achievable in general. **Effectively-once = at-least-once delivery + idempotent processing.**

### Inbox Pattern, Step by Step
```mermaid
sequenceDiagram
    participant B as Broker
    participant C as Inventory consumer
    participant DB as Inventory database
    B->>C: OrderPlaced (message id M)
    C->>DB: BEGIN
    C->>DB: INSERT inbox (message_id M) ON CONFLICT DO NOTHING
    alt row inserted (first time)
        C->>DB: reserve stock for the order
        C->>DB: COMMIT
        C->>B: ack
    else conflict (already processed)
        C->>DB: ROLLBACK
        C->>B: ack and drop duplicate
    end
```
**The inbox insert and the business effect must share one transaction.** Separately, a crash between them either loses the effect (inbox first) or doubles it (effect first).
```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);
var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
    $"INSERT INTO inbox (message_id, consumer) VALUES ({msg.Id}, 'inventory') ON CONFLICT DO NOTHING", ct);
if (inserted == 0) { await tx.RollbackAsync(ct); return; }                  // duplicate: skip
await ReserveStockAsync(msg.Data, ct);                                        // effect + inbox row commit together
await tx.CommitAsync(ct);
```
### Idempotency Techniques
| Technique | How | ShopFast example |
|-----------|-----|------------------|
| **Inbox table** | Unique `message_id` per consumer | Inventory reservation |
| **Natural idempotency** | "Set" not "increment" | `SET status = 'SHIPPED'` |
| **Unique business constraint** | Unique key per effect | `UNIQUE (order_id)` on payments: one charge per order |
| **Version/sequence guard** | `WHERE version < @v` | Price updates |
| **Compare-and-set** | `WHERE status = 'PENDING'` | State machine transitions |
| **Idempotency key to external API** | Provider dedupes by key | Gateway charge, email provider |
| **Idempotent upsert** | `INSERT ... ON CONFLICT DO UPDATE` | Search index documents |

**Side effects outside your DB** (charge a card, send an email): record intent first (outbox row `ChargePayment`), call the provider with the **message id as its idempotency key**, then record the outcome. A retry after a crash re-sends with the same key and the provider dedupes. For a timeout with **unknown outcome**, query the provider's status before retrying (Part 30).

### The Complete Reliable Pipeline
```mermaid
flowchart LR
    subgraph sg1["Producer service"]
        H[Business tx: state + outbox row]
        R[Outbox relay]
    end
    H --> R --> BR[[Broker: durable, confirms]]
    subgraph sg2["Consumer service"]
        C[Consumer] --> I[Inbox check + effect in one tx]
    end
    BR --> C
    I --> ACK[Ack after commit]
    I -. failure .-> RT[Delayed retry or DLQ]
```
**Guarantee chain:** producer atomicity (outbox) + durable broker (confirms, replication) + consumer atomicity (inbox + effect) + ack after commit = **no lost and no duplicated effects**, provided idempotency keys are stable and constraints exist.

---

## 6.13 Failure Handling Playbook

### Decide the Reaction Before It Happens
| Scenario | What happens | What should happen |
|----------|--------------|--------------------|
| **Broker unavailable (producer)** | Publish throws | Outbox keeps rows, relay backs off, alert on age. Without outbox: fail loudly, never drop silently |
| **Connection lost** | Consumers stop | Auto-reconnect with **backoff + jitter**, re-declare topology, resume (Part 33) |
| **Consumer crash** | Unacked messages return (RabbitMQ) / offset not committed (Kafka) | Redelivery to another consumer; idempotent handler |
| **Duplicate messages** | Producer retry, relay republish, rebalance | Inbox dedupe |
| **Poison message** | Always fails | **Bounded retries then DLQ**; never block the queue forever |
| **Retry storm** | Dependency recovers, everyone retries at once | Backoff + jitter, bounded concurrency, circuit breaker |
| **Delayed retry** | Need to wait | Delay queues (RabbitMQ), retry topics (Kafka), scheduled outbox |
| **Message expiry (TTL)** | Old messages dropped | Only for stale-irrelevant messages (OTP, "flash sale ends in 5 min" push). Never for payments |
| **Queue overflow** | Limits hit | Bounded queues, alert on depth/age, backpressure, scale consumers |
| **Database down** | Handler fails | Don't ack; delayed retry; **breaker pauses consumption**; don't dead-letter (the message isn't bad) |
| **External API timeout** | Slow/failed call | Timeout, bounded retry with idempotency key, breaker, fallback |
```mermaid
flowchart TD
    M[Message received] --> P[Process]
    P -- success --> ACK[Ack]
    P -- failure --> T{Transient error?<br/>DB down, timeout, 503}
    T -- Yes --> R{Attempts below max?}
    R -- Yes --> D[Delay then retry with backoff and jitter]
    R -- No --> DLQ[Dead letter queue + alert]
    T -- No --> BAD[Permanent error: validation, bad schema]
    BAD --> DLQ
    D --> P
    DLQ --> FIX[Fix, then replay safely]
```
**Classify errors:** *transient* (retry) vs. *permanent* (dead-letter immediately). Retrying a permanent failure only wastes resources. The retry mechanics for each broker are in 6.6 (RabbitMQ delay queues) and 6.7 (Kafka retry topics); general retry/breaker rules are in Part 13.

### Settings to Externalize (Change Without Redeploying)
```json
{ "Messaging": { "Consumers": { "OrderPlaced": {
    "QueueName": "inventory.order-placed", "PrefetchCount": 20, "Concurrency": 8,
    "BatchSize": 100, "BatchMaxWaitMs": 500, "RetryCount": 5, "RetryDelaySeconds": 10,
    "MaxRetryDelaySeconds": 300, "OperationTimeoutSeconds": 30, "DeadLetterQueue": "inventory.order-placed.dlq" },
  "ReconnectDelaySeconds": 5, "ShutdownTimeoutSeconds": 30 } } }
```
Bind with `ValidateOnStart` and bounds (Part 39). You will tune prefetch, concurrency and retries **in production under real load**.

### Graceful Shutdown, Health, Alerts
On SIGTERM: stop fetching, finish in-flight work within a deadline, ack/nack, close connections (`HostOptions.ShutdownTimeout`). Readiness = broker and DB reachable; liveness stays simple. Alert on: **DLQ > 0**, **oldest message age**, **consumer count 0 while backlog exists**, lag growing, outbox oldest pending age, redelivery rate.

---

## 6.14 Coordinating Multi-Step Processes: Choreography, Orchestration and Saga

Checkout is several local transactions across services: reserve stock → capture payment → create shipment. No single database transaction spans them, so use a **saga**: each step is a local transaction with a **compensating action** if a later step fails.

### Choreography: Services React to Events
```mermaid
sequenceDiagram
    participant O as Order
    participant B as Broker
    participant I as Inventory
    participant P as Payment
    participant S as Shipping
    O->>B: OrderPlaced
    B->>I: OrderPlaced
    I->>B: StockReserved
    B->>P: StockReserved
    P->>B: PaymentCaptured
    B->>S: PaymentCaptured
    B->>O: PaymentCaptured so order CONFIRMED
    S->>B: ShipmentCreated
```
**Failure path (compensation):**
```mermaid
sequenceDiagram
    participant O as Order
    participant B as Broker
    participant I as Inventory
    participant P as Payment
    O->>B: OrderPlaced
    I->>B: StockReserved
    P->>B: PaymentFailed (card declined)
    B->>I: PaymentFailed so release the reservation
    I->>B: StockReleased
    B->>O: PaymentFailed so order CANCELLED
```
### Orchestration: One Coordinator Drives the Flow
```mermaid
sequenceDiagram
    participant C as Customer
    participant K as Checkout orchestrator
    participant I as Inventory
    participant P as Payment
    participant S as Shipping
    C->>K: place order
    K->>I: ReserveStock
    I-->>K: reserved
    K->>P: CapturePayment
    alt captured
        P-->>K: captured
        K->>S: CreateShipment
        S-->>K: created
        K-->>C: confirmed
    else declined
        P-->>K: declined
        K->>I: ReleaseStock (compensation)
        K-->>C: payment failed
    else timeout, outcome unknown
        K->>P: query payment status (never blind retry)
    end
```
| | Choreography | Orchestration |
|---|--------------|---------------|
| Visibility of the process | Spread across services; add a tracking view by `correlationId` | One place, easy to audit |
| Coupling | Event contracts | Orchestrator API |
| Best for | 2 to 3 simple steps | Longer, money-critical flows with timeouts and compensation |

**Saga rules in one list:** order steps *compensable → pivot (point of no return) → retryable*; persist saga state before acting; every command/reply idempotent; **timers** for steps that never reply; a **stuck-order reaper** that re-drives or escalates; tombstone a cancellation so a late original is ignored; test failure at every step. Full detail (step types, isolation anomalies, persistence schema, compensation design, testing) is in **Part 37**, and the ledger/audit design for payments is in **Part 30**.

---

## 6.15 ShopFast Reference Architecture and Cases

```mermaid
flowchart TD
    WEB[Web and mobile apps] --> GW[API gateway]
    GW --> ORD[Order service]
    ORD -->|tx: order + outbox| ODB[(Orders DB)]
    ODB --> REL[Outbox relay] --> BUS{{Event bus: Kafka topics + RabbitMQ queues}}
    BUS -->|OrderPlaced| INV[Inventory]
    INV -->|StockReserved, OutOfStock| BUS
    BUS -->|StockReserved| PAY[Payment service]
    PAY <--> GWY[Payment gateway]
    GWY -- webhooks --> WH[Webhook ingress: verify, inbox, ack, enqueue]
    WH --> BUS
    PAY -->|PaymentCaptured, PaymentFailed| BUS
    BUS -->|PaymentCaptured| SHP[Shipping] <--> CAR[Courier API]
    SHP -->|ShipmentCreated, OrderShipped| BUS
    BUS --> NOTI[Notifications: email, SMS, push]
    BUS -->|all order and catalog events| SRCH[(Search index)]
    BUS --> ANA[(Analytics warehouse)]
    BUS -->|progress events| RS[(Redis Stream)] --> SSE[SSE endpoint] --> UI[Order status page]
    ORD --> REAP[Stuck-order reaper and reconciliation]
```

### Case A: Normal Checkout
`POST /checkout` (with an **idempotency key**) → order `PENDING` + outbox in one transaction → `202` → `OrderPlaced` → stock reserved → payment captured → shipment created → customer notified. Each consumer uses an inbox; the order status page follows progress events (Part 31).

### Case B: Flash Sale (Midnight Spike)
Pages: CDN + cache with single-flight. Checkout: **admission control**, **atomic stock reservation** (`UPDATE stock SET qty = qty - @n WHERE sku = @s AND qty >= @n`), then the broker **levels the load** so Payment and Shipping run at their own safe rate. Excess buyers get a fast "sold out". Autoscale consumers on **queue age**, capped by gateway/DB limits (Part 20.3). Never decide stock from a cache.

### Case C: Cancellation and Refund After Payment
`OrderCancelled` arrives after `PaymentCaptured`: state machine detects "cancelled with captured payment" → refund command with an idempotency key → `PaymentRefunded` webhook updates status (rank guard) → reconciliation confirms against the gateway.

### Case D: Notification Fan-Out
`OrderShipped` → Notifications subscription → per-channel queues (email, SMS, push) with separate worker pools and rate limits; **OTP/security** on a priority lane; TTL on "your order is arriving today" pushes; dedupe key `(orderId, template, channel)` so retries never double-send.

### Case E: Keeping Search and Analytics in Sync
CDC (or outbox) publishes catalog and order changes to **Kafka**; Search and Analytics are **independent consumer groups**. A new "Recommendations" service later reads the topic **from offset 0** to build its state; a bug in Search is fixed by resetting that group's offsets and reprocessing (idempotent upserts).

### Case F: Payment Gateway Webhooks
Verify signature → store with unique `event_id` (inbox) → `200` → queue → idempotent status update with rank guard → reconciliation job polls the gateway for payments stuck in non-final states.

---

## 6.16 Operating an Event-Driven System

| Area | What to do |
|------|-----------|
| **Metrics** | Queue depth **and oldest age**, consumer lag (offsets and time), publish vs. consume rate, redelivery/retry rate, DLQ size, outbox oldest pending age, end-to-end latency (`processedAt − occurredAt`) |
| **Tracing** | Propagate `traceparent` in message headers; one span per consume; **span links** for batches (Part 21.3) |
| **Business flow tracking** | Orders stuck in `PENDING` older than N minutes as a gauge; saga state table |
| **Governance** | **Event catalog** (owner, schema, producers, consumers), schema registry with compatibility rules, naming conventions, one owner per event type |
| **Contracts** | Additive changes only; version breaking changes; tolerant readers |
| **Replay and DLQ tooling** | A safe re-injection tool with filters and rate limits; DLQ has an owner |
| **Capacity** | Backlog drain time = `backlog ÷ (consume rate − produce rate)` must fit within retention and SLOs |

### Testing Matrix
| Test | How |
|------|-----|
| **Crash between DB commit and publish** | Kill the process at a failpoint; the event must still arrive (outbox) |
| **Duplicate every message** | Harness republishes each message twice; state must be unchanged |
| **Reorder messages** | Shuffle events; final state correct or deferred |
| **Broker down** | Stop the broker; outbox grows then drains |
| **Poison message** | Inject malformed payload; DLQ + alert, queue keeps flowing |
| **Consumer crash mid-handler** | Kill after effect, before ack; no double effect |
| **Late original after compensation** | Deliver "do" after "undo"; ignored |
| **Reconciliation** | Delete a downstream record; the sweeper detects and repairs |

### Anti-Patterns (Whole-System)
Saving then publishing without an outbox · consumers that are not idempotent · assuming order · unbounded retries without DLQ · one queue for everything · events that leak internal table structure · no owner for DLQs · no replay tooling · using events for **queries** (use request/response).

---

## 6.17 Checklist
- Is this a **command, an event, or an ephemeral signal**, and does the chosen tool match (6.4, 6.9)?
- Is every event an **immutable fact** with an envelope (`id`, `type`, `version`, `occurredAt`, `aggregateId`, trace/correlation ids)?
- Is publishing done through an **outbox/CDC**, and does every consumer **dedupe in the same transaction** as its effect?
- What is the **ordering key**, what breaks order, and does the handler guard with **state machine + version**?
- What are the **retry delays, max attempts, DLQ owner, replay procedure**?
- Are prefetch/concurrency/batch sizes aligned with **DB and downstream limits**, and **configurable without redeploy**?
- Are multi-step flows **sagas** with compensations, timeouts and a stuck-process reaper?
- Do I monitor **lag, oldest age, DLQ, outbox age, redeliveries**, and have I **tested** crash, duplicate, reorder and broker-down scenarios?
- Do I really need a broker here, or would a **synchronous call or a DB-backed queue** be simpler?

---

