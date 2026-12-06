# Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)

> **Related deep dives:** [Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md#part-39--scalability-levers-config-driven-design-and-the-technique--benefit-matrix), [Part 40 – CI/CD with GitHub Actions: From Pull Request to Production](../delivery/part-40-ci-cd-with-github-actions-from-pull-request-to-produ.md#part-40--cicd-with-github-actions-from-pull-request-to-production), [Part 33 – TCP Connections, Connection Pools, Channels and Multiplexing](../runtime/part-33-tcp-connections-connection-pools-channels-and-multip.md#part-33--tcp-connections-connection-pools-channels-and-multiplexing)

## Architecture sketch

```arch
{
 "title": "High availability: no single point of failure",
 "nodes": [
  {
   "id": "c",
   "label": "Clients",
   "type": "client",
   "col": 0,
   "row": 1
  },
  {
   "id": "lb",
   "label": "Load balancer\n(2 nodes)",
   "type": "lb",
   "col": 1,
   "row": 1
  },
  {
   "id": "a1",
   "label": "API replica 1",
   "type": "service",
   "col": 2,
   "row": 0
  },
  {
   "id": "a2",
   "label": "API replica 2",
   "type": "service",
   "col": 2,
   "row": 2
  },
  {
   "id": "p",
   "label": "PG primary",
   "type": "db",
   "col": 3,
   "row": 0
  },
  {
   "id": "r1",
   "label": "PG standby",
   "type": "db",
   "col": 4,
   "row": 0
  },
  {
   "id": "rd",
   "label": "Redis\n+ replica",
   "type": "cache",
   "col": 3,
   "row": 2
  }
 ],
 "groups": [
  {
   "label": "Stateless tier: scale out",
   "nodes": [
    "a1",
    "a2"
   ]
  }
 ],
 "edges": [
  [
   "c",
   "lb"
  ],
  [
   "lb",
   "a1"
  ],
  [
   "lb",
   "a2"
  ],
  [
   "a1",
   "p",
   "writes"
  ],
  [
   "p",
   "r1",
   "stream WAL"
  ],
  [
   "a2",
   "rd",
   "cache"
  ]
 ]
}
```




> **The mindset:** a system is only as available as its **weakest unreplicated component**. Scalability answers *"can it handle more?"*; fault tolerance answers *"does it keep working when parts break?"*. You must be able to point at any box in a diagram and say *what happens when this dies*. Then you **prove it** by killing it, which is exactly what Docker Compose lets you do on your laptop.

**Terms you must own:** scalability (vertical/horizontal), elasticity, throughput, SPOF (single point of failure), redundancy, N+1, high availability (HA), fault tolerance, failure domain, blast radius, failover, health check, heartbeat, leader election, quorum, split brain, fencing, consensus (Raft/Paxos), replication (leader-follower, multi-leader, leaderless), CAP, PACELC, RTO/RPO, MTBF/MTTR, graceful degradation, chaos testing.

---

## 29.1 Scalability: What It Really Means

```mermaid
flowchart LR
    L[Load grows<br/>users, data, requests] --> S{System scales?}
    S -- "Add resources → proportional capacity" --> G[Scalable]
    S -- "Adding resources doesn't help or degrades" --> B[Bottleneck: serial part,<br/>shared state, single DB]
```

| Dimension of scale | Example | Typical approach |
|-------------------|---------|------------------|
| **Load scalability** | More requests/s | Stateless horizontal scaling, caching, queues |
| **Data scalability** | More rows/GB | Partitioning, sharding, archiving, columnar |
| **Geographic scalability** | Users worldwide | CDN, multi-region, data locality |
| **Organizational scalability** | More teams | Service/module boundaries, contracts |
| **Operational scalability** | More services | Automation, observability, standardization |

**Scalable ≠ "uses microservices".** A system scales when the **bottleneck can be relieved by adding resources or splitting work**, and each addition yields roughly proportional gains. Check every tier: web (easy), cache (moderate), database writes (hard), external dependencies (outside your control).

### Elasticity
Scaling **up and down automatically** with demand (autoscaling). Needs fast startup, stateless services, and downstream capacity (Part 20.3).

---

## 29.2 Failure Is Normal: Fault Tolerance vs. High Availability

| Term | Meaning | Example |
|------|---------|---------|
| **Reliability** | Continues to function correctly over time | Few failures, correct results |
| **Availability** | Fraction of time the service is usable | 99.9% ≈ 8.8 hours/year downtime allowed (arithmetic: 0.1% × 8,760 h) |
| **High availability (HA)** | Designed to minimize downtime via redundancy + fast failover | Primary/standby DB with automatic promotion (a short interruption is acceptable) |
| **Fault tolerance** | Continues operating **without interruption** despite component failure | Active-active nodes; request served by another node with no visible outage |
| **Resilience** | Ability to absorb, adapt, recover from failures | Retries, breakers, degradation, recovery automation |
| **Durability** | Committed data not lost | Replication, backups |

| Availability target | Allowed downtime per year (arithmetic) |
|---------------------|----------------------------------------|
| 99% | ≈ 87.6 hours |
| 99.9% | ≈ 8.76 hours |
| 99.99% | ≈ 52.6 minutes |
| 99.999% | ≈ 5.26 minutes |

> **Each extra nine costs disproportionately more** (redundancy, automation, testing, people). Choose from **the cost of downtime**, not from prestige.

### Availability Math for Dependencies
- **In series** (all required): availability multiplies. Three components at 99.9% each → `0.999³ ≈ 99.7%`.
- **In parallel** (any one sufficient, redundant): unavailability multiplies. Two independent replicas at 99.9% → `1 − (0.001)² = 99.9999%` (if failures are truly independent and failover works).

```mermaid
flowchart LR
    subgraph sg1["Series: all must work"]
        A1[LB] --> B1[API] --> C1[DB primary]
    end
    subgraph sg2["Parallel: any one works"]
        LB2[LB] --> API1[API 1]
        LB2 --> API2[API 2]
        LB2 --> API3[API 3]
    end
```
**Lesson:** every hard dependency on the request path *lowers* availability; every genuinely independent redundant copy *raises* it. Remove hard dependencies (make them optional/async) where possible.

---

## 29.3 Single Points of Failure (SPOF)

A **SPOF** is any component whose failure takes down the whole function. Find them by walking a request end-to-end and asking *"if this dies, then what?"*.

### The SPOF Audit

```mermaid
flowchart TD
    U[User] --> DNS[DNS provider]
    DNS --> CDN[CDN / WAF]
    CDN --> LB[Load balancer]
    LB --> API[API instances]
    API --> CACHE[(Redis)]
    API --> DB[(Primary DB)]
    API --> MQ[[Broker]]
    API --> EXT[External API]
    MQ --> W[Workers]
    W --> DB
    API --> SEC[Secrets / config store]
    API --> AUTH[Identity provider]
```
| Component | Becomes a SPOF when… | Mitigation |
|-----------|---------------------|------------|
| **DNS** | Single provider | Secondary DNS, low-risk TTLs |
| **Load balancer** | Single instance | Redundant LB pair / managed multi-AZ LB |
| **API tier** | Single instance, stateful sessions | ≥2 stateless instances across zones |
| **Database primary** | One node, no failover | Streaming replica + automatic failover, backups, PITR |
| **Redis** | Single node and system depends on it | Replica + Sentinel/Cluster; **design to survive without it** |
| **Broker** | Single node | Cluster with quorum queues / RF=3; outbox buffers when down |
| **External API** | Sole provider, no fallback | Timeouts, breaker, queue, alternative provider |
| **Identity/secrets** | Required on every request | Cache tokens/keys, replicate, graceful expiry handling |
| **Single AZ/region** | All in one failure domain | Multi-AZ; DR region per RTO/RPO |
| **A person / process** | Only one engineer knows how to fix | Runbooks, on-call rotation, automation |
| **Shared config/deploy pipeline** | One bad push breaks all | Canary, gradual rollout, quick rollback |
| **Cron/scheduler singleton** | One instance runs jobs | Leader election; idempotent jobs |

**Important distinction:** redundancy that has **never been tested** is a hope, not a design. Failover must be **exercised**.

---

## 29.4 Redundancy Patterns

| Pattern | How it works | Used for | Trade-off |
|---------|--------------|----------|-----------|
| **Active-active** | All nodes serve traffic | Stateless APIs, caches, multi-leader/leaderless stores | Needs consistency strategy; capacity planning for N−1 |
| **Active-passive (hot standby)** | Standby synchronized and ready; takes over on failure | Databases, brokers | Idle capacity; failover time; split-brain risk |
| **Warm / cold standby** | Standby needs warm-up/restore | DR, cost-sensitive | Longer RTO |
| **N+1 / N+2** | Spare capacity for 1 or 2 failures | Fleets | Cost |
| **Multi-AZ** | Spread across failure domains in a region | Standard production | Cross-AZ latency |
| **Multi-region** | Independent regions | DR, global users | Consistency/conflict complexity |

### Failure Domains and Blast Radius
- **Failure domain** = set of things that fail together (a host, rack, AZ, region, a shared dependency, a bad deploy).
- **Blast radius** = how much breaks when one domain fails. Reduce it with **cells/shards, bulkheads, canary releases, per-tenant isolation**.

---

## 29.5 How Failover Actually Works

```mermaid
sequenceDiagram
    participant P as Primary
    participant S as Standby
    participant M as Monitor / consensus (Patroni, Sentinel, orchestrator)
    participant A as Applications
    P-xM: heartbeat stops
    M->>M: failure detection timeout (avoid false positives)
    M->>M: elect new leader via quorum
    M->>S: promote to primary
    M->>P: fence old primary (STONITH / revoke lease) if it returns
    M->>A: update endpoint / DNS / virtual IP
    A->>S: reconnect, retry idempotent operations
```
| Step | Why it's hard |
|------|---------------|
| **Detection** | Distinguish "dead" from "slow/partitioned"; too fast → false failovers; too slow → long outage |
| **Election** | Needs **quorum** (majority) so two sides of a partition can't both elect |
| **Promotion** | Standby must have the latest data (sync replication) or accept loss (async) |
| **Fencing** | Prevent the old primary from continuing to accept writes → **split brain** (two primaries diverge) |
| **Redirection** | Apps must find the new primary (DNS TTL, proxy, service discovery) |
| **Client behavior** | In-flight requests fail → retries must be idempotent |
| **Data loss accounting** | Async replication may lose last commits (RPO > 0) |

### Quorum Math (why odd numbers)
A majority is `⌊N/2⌋ + 1`.
| Nodes (N) | Majority needed | Failures tolerated |
|-----------|-----------------|-------------------|
| 3 | 2 | 1 |
| 5 | 3 | 2 |
| 4 | 3 | 1 (no better than 3) |
Even sizes add cost without tolerance gain; use **3 or 5**. A partition leaves at most one side with a majority → no split brain.

### Consensus (Raft in one paragraph)
Nodes elect a **leader** via randomized timeouts and majority votes (terms). The leader appends client commands to its **log** and replicates to followers; an entry is **committed** when a majority has stored it. If the leader dies, a new election happens among up-to-date nodes. **Used by:** etcd, Kafka KRaft, RabbitMQ quorum queues, Consul, many databases' metadata layers.

---

## 29.6 Replication Models and Consistency

| Model | Description | Pros | Cons | Examples |
|-------|-------------|------|------|----------|
| **Leader-follower (single-leader)** | One writer, followers replicate | Simple, consistent writes | Write bottleneck; failover | PostgreSQL, MySQL, Redis, Kafka partitions |
| **Multi-leader** | Multiple writers, replicate to each other | Multi-region writes, offline-capable | **Write conflicts** need resolution | Some DB setups, collaborative apps |
| **Leaderless (quorum)** | Any replica accepts; reads/writes require quorums `R + W > N` | High availability, tunable | Complexity, conflict handling (read repair, hinted handoff) | Cassandra, Dynamo-style |

```mermaid
flowchart LR
    subgraph sg1["Leader-follower"]
        W1[Writes] --> L1[(Leader)] --> F1[(Follower)]
        L1 --> F2[(Follower)]
    end
    subgraph sg2["Leaderless quorum N=3, W=2, R=2"]
        W2[Write] --> N1[(Node 1)]
        W2 --> N2[(Node 2)]
        W2 -.async.-> N3[(Node 3)]
    end
```
**CAP theorem (practical reading):** during a **network partition**, you must choose to stay **consistent** (reject some requests) or **available** (serve possibly stale/conflicting data). **PACELC** adds: *even without a partition*, there is a trade-off between **latency** and **consistency**. Choose per data type: ledger → consistency; feeds → availability.

---

## 29.7 Health Checks, Detection, and Graceful Degradation

| Mechanism | Purpose |
|-----------|---------|
| **Liveness** | "Restart me if I'm stuck" (keep it dumb) |
| **Readiness** | "Send me traffic only when ready" (dependencies OK, warmed up) |
| **Startup probe** | Allow slow starts without being killed |
| **Heartbeats / leases** | Detect dead peers; leases expire automatically |
| **Circuit breakers / timeouts / bulkheads** | Contain failures (Part 13) |
| **Graceful degradation** | Serve a reduced but correct experience |
| **Load shedding** | Protect core flows under overload |
| **Chaos testing** | Verify all of the above by injecting failures |

---

## 29.8 Lab: Docker Compose Environments to See It for Real

> **Why Compose?** It lets you run your whole architecture locally, **kill pieces**, and watch behavior. Reading "failover" teaches little; `docker stop primary` teaches a lot. Pin image versions you tested; the snippets below are teaching skeletons: verify variables against each image's current documentation before relying on them.

### Lab 1: Stateless API ×3 behind Nginx (+ Redis + PostgreSQL)

```yaml
# docker-compose.yml
services:
  api:
    build: ./src/Swaps.Api
    environment:
      ConnectionStrings__Postgres: "Host=pgbouncer;Database=app;Username=app;Password=app;Maximum Pool Size=20"
      Redis__Connection: "redis:6379,abortConnect=false"
    depends_on:
      pgbouncer: { condition: service_started }
      redis: { condition: service_healthy }
    deploy: { replicas: 3, resources: { limits: { cpus: "1.0", memory: 512m } } }
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8080/health/ready"]
      interval: 5s
      timeout: 2s
      retries: 3

  nginx:
    image: nginx:1.27
    ports: ["8080:80"]
    volumes: ["./nginx.conf:/etc/nginx/nginx.conf:ro"]
    depends_on: [api]

  postgres:
    image: postgres:16
    environment: { POSTGRES_USER: app, POSTGRES_PASSWORD: app, POSTGRES_DB: app }
    volumes: ["pgdata:/var/lib/postgresql/data"]
    healthcheck: { test: ["CMD-SHELL","pg_isready -U app"], interval: 5s, timeout: 3s, retries: 10 }

  pgbouncer:
    image: edoburu/pgbouncer
    environment: { DB_HOST: postgres, DB_USER: app, DB_PASSWORD: app, POOL_MODE: transaction, MAX_CLIENT_CONN: 500, DEFAULT_POOL_SIZE: 20 }
    depends_on: { postgres: { condition: service_healthy } }

  redis:
    image: redis:7
    command: ["redis-server","--maxmemory","256mb","--maxmemory-policy","allkeys-lru"]
    healthcheck: { test: ["CMD","redis-cli","ping"], interval: 5s, timeout: 3s, retries: 5 }

volumes: { pgdata: {} }
```
```nginx
# nginx.conf (round-robin to the api service; Docker DNS resolves all replicas)
events {}
http {
  upstream api { server api:8080; }          # for per-replica balancing use a resolver or an explicit server list
  server { listen 80; location / { proxy_pass http://api; proxy_http_version 1.1; proxy_set_header Connection ""; } }
}
```
**Experiments**
| Command | What you learn |
|---------|----------------|
| `docker compose up --scale api=3` | Horizontal scaling of a stateless tier (statelessness is **tested** here: sessions in memory will break) |
| `docker stop <one api container>` | LB stops sending to it (or errors briefly): health checks and retries matter |
| `docker stop redis` | Does the API degrade gracefully or crash? Breaker/fallback verification |
| `docker compose exec postgres pg_ctl ...` / `docker stop postgres` | App behavior when DB is gone: timeouts, readiness failing, recovery after restart |
| `docker stats` | Real CPU/memory per container: resource mindset (Part 25) |

### Lab 2: PostgreSQL Primary + Streaming Replica (Concept)

```yaml
services:
  pg-primary:
    image: postgres:16
    environment: { POSTGRES_PASSWORD: pass }
    command: >
      postgres -c wal_level=replica -c max_wal_senders=10 -c hot_standby=on
    volumes: ["pg_primary:/var/lib/postgresql/data", "./init-primary.sh:/docker-entrypoint-initdb.d/init.sh"]
  pg-replica:
    image: postgres:16
    environment: { PGPASSWORD: pass }
    depends_on: [pg-primary]
    entrypoint: >
      bash -c "until pg_isready -h pg-primary; do sleep 1; done;
               rm -rf /var/lib/postgresql/data/*;
               pg_basebackup -h pg-primary -U replicator -D /var/lib/postgresql/data -R -X stream;
               exec postgres -c hot_standby=on"
volumes: { pg_primary: {} }
```
```bash
# init-primary.sh: creates the replication user and allows it in pg_hba.conf
psql -U postgres -c "CREATE ROLE replicator WITH REPLICATION LOGIN PASSWORD 'repl';"
echo "host replication replicator all md5" >> "$PGDATA/pg_hba.conf"
```
**Experiments:** write on primary, read on replica; run a long write load and watch `pg_stat_replication` lag; `docker stop pg-primary` and **promote** the replica with `pg_ctl promote` (or `SELECT pg_promote();`), then notice what the old primary would do if it came back (**why fencing matters**). For automated failover study **Patroni**; for managed services this is built in.

### Lab 3: RabbitMQ and Kafka (KRaft) with Consumers

```yaml
services:
  rabbit:
    image: rabbitmq:3-management
    ports: ["5672:5672", "15672:15672"]        # management UI shows queues, unacked, consumers
    healthcheck: { test: ["CMD","rabbitmq-diagnostics","-q","ping"], interval: 10s, timeout: 5s, retries: 10 }

  kafka:
    image: apache/kafka:3.7.0
    ports: ["9092:9092"]
    environment:
      KAFKA_NODE_ID: 1
      KAFKA_PROCESS_ROLES: broker,controller
      KAFKA_LISTENERS: PLAINTEXT://:9092,CONTROLLER://:9093
      KAFKA_ADVERTISED_LISTENERS: PLAINTEXT://localhost:9092
      KAFKA_CONTROLLER_LISTENER_NAMES: CONTROLLER
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT
      KAFKA_CONTROLLER_QUORUM_VOTERS: 1@kafka:9093
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: 1
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: 1

  consumer:
    build: ./src/Swaps.Consumer
    environment: { Rabbit__Host: rabbit, Kafka__Brokers: "kafka:9092" }
    depends_on: [rabbit, kafka]
    deploy: { replicas: 2 }
```
**Experiments**
| Action | Observe |
|--------|---------|
| `docker compose up --scale consumer=4` | RabbitMQ: competing consumers share a queue. Kafka: group assignment, idle consumers beyond partition count |
| Kill a consumer mid-message | RabbitMQ redelivery; Kafka rebalance + reprocessing from last committed offset (**duplicates!** → idempotency) |
| `docker stop rabbit` then start it | Reconnect logic, topology re-declare, outbox buffering |
| Publish faster than consumers | Queue depth/age grows; test prefetch, concurrency, DB limits |
| Send a poison message | Retry policy, DLQ behavior |
| Reset Kafka consumer offsets | Replay and the need for idempotent handlers |

*A 3-broker Kafka cluster* needs a shared `CLUSTER_ID`, three node IDs, and `KAFKA_CONTROLLER_QUORUM_VOTERS: 1@kafka1:9093,2@kafka2:9093,3@kafka3:9093` with replication factor 3; it's worth building once to *see* leader election when you stop a broker (`kafka-topics --describe` shows leader/ISR changes).

### Lab 4: Observability Stack
```yaml
services:
  otel-collector: { image: otel/opentelemetry-collector-contrib, volumes: ["./otel.yaml:/etc/otelcol-contrib/config.yaml"], ports: ["4317:4317"] }
  prometheus:     { image: prom/prometheus, volumes: ["./prometheus.yml:/etc/prometheus/prometheus.yml"], ports: ["9090:9090"] }
  grafana:        { image: grafana/grafana, ports: ["3000:3000"] }
  jaeger:         { image: jaegertracing/all-in-one, ports: ["16686:16686"] }
```
Point your apps' OTLP exporter at `otel-collector:4317`. Now every experiment above produces **visible** traces/metrics: queue depth, retries, breaker state, latency histograms.

### Compose Chaos Cheat Sheet
| Failure to simulate | How (Compose) | Question to answer |
|---------------------|--------------|--------------------|
| Instance crash | `docker kill <c>` | Is traffic rerouted? Are in-flight requests retried safely? |
| Dependency down | `docker stop <svc>` | Timeouts, breaker, fallback, readiness behavior |
| Slow dependency | `tc netem` inside container, or a toxiproxy container | Do timeouts and bulkheads hold? |
| Network partition | `docker network disconnect <net> <c>` | Split brain? Lease/fencing behavior? |
| Resource starvation | `cpus`/`mem_limit` low, run load | Throttling, OOM, autoscaling signals |
| Restart storm | `docker compose restart` | Reconnection storms, warm-up, pool exhaustion |
| Disk full | Small tmpfs volume | Failure mode of DB/broker |

---

## 29.9 Scalability + Fault Tolerance Together: Reference Design

```mermaid
flowchart TD
    U[Clients] --> CDN[CDN + WAF]
    CDN --> LB[Managed LB across 3 zones]
    subgraph sg1["Zone A"]
        A1[API]
        W1[Worker]
    end
    subgraph sg2["Zone B"]
        A2[API]
        W2[Worker]
    end
    subgraph sg3["Zone C"]
        A3[API]
        W3[Worker]
    end
    LB --> A1 & A2 & A3
    A1 & A2 & A3 --> R[(Redis primary + replica + sentinel)]
    A1 & A2 & A3 --> PGB[PgBouncer]
    PGB --> PG[(PostgreSQL primary<br/>sync standby in other zone<br/>async replicas for reads)]
    A1 & A2 & A3 --> MQ[[Broker cluster 3 nodes quorum]]
    MQ --> W1 & W2 & W3
    PG --> BK[(Backups + WAL archive<br/>tested restores)]
```
**What this design buys:** zone failure tolerated (N+1 across zones), stateless scaling, optional-Redis degradation, quorum broker, sync standby for RPO≈0 on critical data, read replicas for load, tested backups. **What it costs:** money, operations, and complexity: justify with your RPO/RTO.

## 29.10 Cases
| Case | Failure | Correct reasoning |
|------|---------|-------------------|
| **Primary DB host dies** | Writes fail | Detect (timeout), elect/promote sync standby, fence old, apps reconnect and retry idempotently; RPO=0 only with sync |
| **One AZ lost** | 1/3 capacity gone | Autoscale/N+1 absorbs; check DB/broker quorum still has majority |
| **Redis down** | Cache/limit/lock features degrade | Breaker + fallback; DB can handle degraded load? |
| **Broker partitioned** | Minority side can't accept | Quorum queues/KRaft keep majority side; outbox buffers publishers |
| **Bad deploy** | All instances break at once | Canary, automatic rollback, feature flags |
| **Single scheduler instance** | Nightly job didn't run | Leader election, idempotent catch-up runs, absence alert |

## 29.11 Checklist
- Have I done a **SPOF audit** end to end (DNS → LB → app → data → dependencies → people/process)?
- For each stateful component: **replication mode, failover mechanism, RPO/RTO, fencing, tested drill**?
- Are services **stateless**, health-checked, and gradually rolled out?
- Do I know the **availability math** of my request path (series vs. parallel)?
- Have I **killed things** in Compose/staging to confirm behavior?
- Is capacity sized for **N−1 failure** and does quorum survive a zone loss?

---

