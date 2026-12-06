# Part 32 – Terminology Map, Senior Ladder and Question Bank

> **Purpose:** this part ties the whole document together. Terms are the **handles** you use to think and to talk to other engineers. Below: a master terminology index (with where each is explained), a "junior → mid → senior" ladder for key topics, and a question bank to practice design reviews and interviews.

---

## 32.1 Master Terminology Index (Where to Find Each Idea)

### Data and Database
| Term | One-line meaning | Read in |
|------|------------------|---------|
| Normalization / denormalization | Remove duplication / duplicate deliberately for reads | Part 1.1 |
| Index, covering index, partial index | Structures that avoid scans | Parts 4.1, 27.2 |
| Partitioning | Split one table physically by key (same server) | Parts 4.2, 27.7 |
| Sharding | Split data across servers | Parts 4.3, 19.5, 27.8 |
| Replication / read replica | Copy data to other servers via WAL | Parts 4.3, 27.6 |
| Replication lag / read-your-writes | Replica behind primary | Parts 19.3, 23 |
| MVCC / vacuum / bloat | Row versions and cleanup | Part 27.3 |
| WAL / checkpoint / fsync | Durability log and flush points | Parts 19.4, 27.3 |
| OLTP vs OLAP / columnar | Transactions vs analytics; column storage | Parts 4.4, 27.9 |
| Hot row / hot key / hot partition | Contention on one item | Parts 19.4, 22.11, 23 |
| Connection pooling | Reuse limited DB connections | Parts 14, 19.3 |

### Code and Architecture
| Term | Meaning | Read in |
|------|---------|---------|
| Orchestration vs business vs data-access logic | Who does what | Part 2.1 |
| Strategy / factory / pipeline / decorator | Variation and cross-cutting patterns | Part 2.2 |
| Invariant | A rule that must always hold | Parts 24.5, 30 |
| ADR | Recorded architecture decision | Part 24.7 |
| Quality attributes (NFRs) | Consistency, latency, availability, etc. | Part 24.3 |
| Modular monolith | One deployable with strict internal boundaries | Parts 8.4, 24.7 |
| Bounded context / service boundary | Ownership of data and logic | Part 8.4 |

### Performance and Resources
| Term | Meaning | Read in |
|------|---------|---------|
| Latency / throughput / concurrency | Time per op / ops per time / ops in flight | Parts 3.1, 8.3 |
| Utilization vs saturation | Busy vs queued | Part 25.4 |
| Working set / page cache | Hot data / OS file cache | Parts 25, 27.2 |
| Amdahl's law / parallelism | Limits of speedup | Part 25.11 |
| GC / generations / LOH / allocation rate | .NET memory management | Part 26 |
| Thread pool starvation | Blocked threads, queued work | Parts 15, 26.5 |
| Bulkhead / backpressure / load shedding | Isolation and overload control | Parts 13, 20.5 |

### Messaging and Streaming
| Term | Meaning | Read in |
|------|---------|---------|
| Queue / topic / exchange / partition / offset | Broker building blocks | Parts 6 |
| Consumer group / competing consumers | Scaling consumption | Parts 6.10, 6.7 |
| Ack / nack / prefetch | Delivery control (RabbitMQ) | Parts 6.6 |
| ISR / leader / high watermark | Kafka replication | Part 6.7 |
| Outbox / inbox / idempotency | Reliable processing | Parts 6.12 |
| Dual-write problem | Two systems, no shared tx | Part 6.12 |
| DLQ / retry storm / poison message | Failure handling | Parts 6.13, 6.6, 23 |
| Batch vs stream processing | Bounded vs unbounded computation | Part 28 |
| Event time / watermark / window | Streaming correctness | Part 28.6 |

### Reliability and Distributed Systems
| Term | Meaning | Read in |
|------|---------|---------|
| SPOF / redundancy / N+1 | Hidden fragility and spare capacity | Part 29.3, 29.4 |
| HA vs fault tolerance | Fast recovery vs no interruption | Part 29.2 |
| Failover / fencing / split brain | Promotion safety | Part 29.5 |
| Quorum / Raft / consensus | Majority agreement | Part 29.5 |
| CAP / PACELC | Consistency vs availability vs latency | Parts 8.4, 29.6 |
| Saga / compensation | Multi-step workflow without 2PC | Parts 8.4, 30.1 |
| State machine | Allowed transitions | Parts 1.3, 30.2 |
| Reconciliation | Compare systems and repair drift | Parts 6.11, 30 |
| Audit log / ledger / double-entry | Provable history of changes/money | Part 30.4, 30.5 |
| Circuit breaker / retry / timeout / fallback | Resilience toolkit | Part 13 |

### Real-Time and Observability
| Term | Meaning | Read in |
|------|---------|---------|
| SSE / WebSocket / long polling | Push mechanisms | Parts 12.2, 31 |
| `Last-Event-ID` / cursor / snapshot | Resume mechanics | Parts 6.11, 31.4 |
| Heartbeat / half-open connection | Liveness detection | Parts 14, 31.4 |
| SLI / SLO / error budget / burn rate | Reliability targets | Part 21.2 |
| Trace / span / correlation ID | Request journey across services | Parts 7.2, 21.3 |
| Cardinality | Number of distinct metric label values | Part 21.4 |

---

## 32.2 The Seniority Ladder (How the Same Topic Looks at Each Level)

| Topic | Junior view | Mid-level view | **Senior view** |
|-------|-------------|----------------|-----------------|
| **Slow query** | "Add an index" | Reads the plan, fixes the scan | Asks if the work is necessary at all; checks cache/working set, write cost of the index, resource limits, and whether a read model/summary is the right answer |
| **Scaling** | "Add more servers" | Adds cache/replicas | Finds the saturated resource; knows reads vs writes scale differently; does the math; chooses the cheapest rung; plans N+1 and tests it |
| **Messaging** | "Use Kafka/RabbitMQ" | Understands queues and consumers | Chooses model by use case; designs for duplicates, ordering, poison, replay; knows broker internals and failure modes; sizes concurrency to the DB |
| **Reliability** | "Add retries" | Adds retries + timeouts | Classifies failures; idempotency first; breaker/bulkhead/fallback with business sign-off; outbox/inbox; reconciliation; failure drills |
| **Consistency** | "Use transactions" | Knows eventual consistency | Per-flow consistency choice; invariants; where strong consistency is mandatory and where it is waste |
| **Real-time** | "Use WebSockets" | Knows SSE vs WebSocket | Picks by data direction and infra; designs IDs, resume, snapshot, heartbeats, backpressure, fan-out |
| **Memory/GC** | "It's managed, ignore" | Fixes leaks | Reads GC counters, controls allocation rate, sizes container limits, picks GC mode with evidence |
| **Architecture** | "Microservices are modern" | Knows patterns | Starts from business invariants and estimates; simplest design; documents ADRs with revisit triggers |
| **Operations** | "It works locally" | Adds logs | Defines SLOs, traces across async hops, alerts on burn rate/age, runbooks, game days |
| **Money/ledger** | "Update the balance" | Uses transactions | Double-entry, append-only, idempotency keys, state machine, unknown-outcome handling, audit, reconciliation |

---

## 32.3 Question Bank (Use for Design Reviews and Interviews)

### Fundamentals to Always Ask
1. What is the **invariant**, and what enforces it?
2. What happens if this runs **twice**? **Out of order**? **Never**? **Late**?
3. What is the **source of truth**, and how do we repair drift?
4. What is the **cost of failure** and the **tolerance** for staleness/loss?
5. Which **resource** saturates first at 10× load?
6. What is the **simplest design** that works, and what is the trigger to evolve it?

### Database
- Why would a query be slow even with an index? (selectivity, stats, type mismatch, cache, bloat, locks)
- When do replicas not help? When does partitioning not help? When is sharding wrong?
- How does an `UPDATE` work internally, and why does it cause bloat?
- Why can commit latency spike? (WAL fsync, checkpoints)
- How do you design a hot-account table?

### Messaging
- Why can't a broker guarantee business ordering?
- How do you avoid dual writes? What does the outbox guarantee and not guarantee?
- Kafka vs RabbitMQ for notification fan-out vs telemetry vs command processing?
- What breaks ordering in each broker? How do you restore it?
- How do you recover from a poison message? From a 3-hour backlog?

### Reliability and Scale
- Where are the SPOFs in this diagram? How would you test the failover?
- What does the retry policy do to a recovering dependency?
- How do you detect a stuck saga? Compensate safely?
- What is the unknown-outcome problem, and how do you handle it for payments?

### Runtime and Resources
- p99 spikes with normal average: what do you check? (GC, locks, noisy neighbor, throttling)
- CPU is low but latency high: list five possible causes.
- How would you decide between adding RAM and adding an index?

### Real-Time
- SSE or WebSocket for this feature? Why? What breaks at reconnect?
- How do you scale 500,000 concurrent connections? What are the limits?

### Product and Design
- Walk me through an **instant payment** design: entities, tables, flows, failures, audit, scale.
- How would you design **notifications for millions of users**? **A telemetry platform**? **A flash sale**?

---

## 32.4 Learning Path (How to Study This Document)

```mermaid
flowchart TD
    A[Foundations: Parts 1-3, 24, 25] --> B[Data scale: Parts 4, 19, 27]
    A --> C[Code and runtime: Parts 2, 15, 16, 26]
    B --> D[Messaging and processing: Parts 6, 12, 28]
    C --> D
    D --> E[Reliability: Parts 7, 13, 14, 6.11, 6.12]
    E --> F[Distributed systems and operations: Parts 20, 21, 29]
    F --> G[Applied design: Parts 11, 17, 18, 23, 30, 31]
    G --> H[Practice: question bank + build the Compose labs + kill things]
```
**Method:** for each part, (1) read the *mindset*, (2) draw the diagram from memory, (3) list the failure scenarios without looking, (4) run the matching Compose lab or a small .NET experiment, (5) answer the question bank items aloud. If you can explain **why** each piece exists and **what breaks without it**, you are thinking at senior level.

---

## 32.5 Index of the Deep-Dive Parts (6.7 and 33 to 41)

| Term / topic | Meaning | Read in |
|--------------|---------|---------|
| TCP connection, handshake, `TIME_WAIT`, ephemeral ports | The cost and limits of connections | Part 33.1 |
| Multiplexing: HTTP/2 streams, AMQP channels, one connection many streams | One TCP connection carrying many logical streams | Part 33.2 |
| Connection pool, pool sizing, pool failure modes | Reusing expensive connections | Part 33.3 |
| WebSocket frames/handshake, SSE wire format | Real-time protocols at the wire level | Part 33.5 |
| Kafka partition, offset, ISR, high watermark | Log structure and replication | Part 6.7.2 to 6.7.5 |
| Consumer group, rebalance, committed offset, lag | How consumption and commits work | Part 6.7.6 |
| Push vs. pull (RabbitMQ vs. Kafka) | Who moves data and who tracks state | Part 6.7.9 |
| Statistics, cardinality, cost model, join order | How the query optimizer decides | Part 34.1 to 34.4 |
| `EXPLAIN ANALYZE` estimate vs. actual | Finding wrong predictions | Part 34.5 |
| `shared_buffers`, `work_mem`, working set | RAM inside the database | Part 34.8 |
| Access patterns, aggregate, row width, alignment, hot/cold split | Data modeling from rules to bytes | Part 35 |
| Streaming, NDJSON, backpressure, virtual scroll | Streaming DB rows to the browser | Part 36 |
| Pivot step, semantic lock, tombstone, saga log | Saga implementation details | Part 37 |
| Generations, card table, LOH, regions, container memory | .NET GC and RAM budgeting | Part 38 |
| Config knob, feature flag, kill switch, named profile | Behavior change without redeploy | Part 39 |
| Technique to benefit matrix | What each technique buys and costs | Part 39.5 |
| Event vs. command, pub/sub, topologies | Event-driven diagram gallery | Part 6 |
| CI, CD, guards, merge queue, build once, OIDC, `--no-deps` | Pipeline from PR to production | Part 40 |
| Kafka TCP connections, network/I/O threads, purgatory vs. RabbitMQ processes | How each broker handles connections and data | Part 6.7.10 |
| Offset, committed offset, high watermark, lag (visualized) | Positions in a partition log and how commits work | Part 6.7.11 |
| Partitioning, keys, hot partitions, partition count | The central Kafka design decision | Part 6.7.12 |
| Retry topics, dead-letter topic (DLT) | Failure handling in Kafka | Part 6.7.13 |
| Kafka Connect, Debezium, sink connectors | Integrations without custom code | Part 6.7.14 |
| Embedding, vector database, HNSW, IVFFlat, pgvector | Semantic search internals | Part 41.3 to 41.8 |
| RAG pipeline, chunking, hybrid search, reranking | Retrieval-augmented generation | Part 41.2, 41.9 |
| RAG lab and evaluation | Hands-on and quality | Part 41.10, 41.11 |

---

