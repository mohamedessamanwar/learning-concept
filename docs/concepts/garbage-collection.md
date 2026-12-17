# Garbage collection

> Automatic memory reclamation in .NET; generations, the large object heap and allocation rate decide pause behavior.

## Where it is covered

| Page | Mentions | Key sections |
|---|---|---|
| [.NET Runtime Internals](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md) | 62 | [26.1 How the Garbage Collector Works (Step by Step)](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#261-how-the-garbage-collector-works-step-by-step)<br>[1. The Problem GC Solves](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#1-the-problem-gc-solves)<br>[4. Why GC Pauses Hurt Latency](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#4-why-gc-pauses-hurt-latency)<br>[26.2 GC Modes and Settings](../runtime/part-26-net-runtime-internals-garbage-collector-memory-threa.md#262-gc-modes-and-settings) |
| [RAM Budgeting and the .NET Garbage Collector…](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md) | 39 | [38.3 The GC in Detail](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#383-the-gc-in-detail)<br>[3. Background (Concurrent) GC](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#3-background-concurrent-gc)<br>[7. Workstation vs. Server GC](../runtime/part-38-ram-budgeting-and-the-net-garbage-collector-in-depth.md#7-workstation-vs-server-gc) |
| [Runtime Performance, CPU, Memory & Resource…](../runtime/part-15-runtime-performance-cpu-memory-resource-starvation.md) | 15 | [9. GC overhead and CPU saturation](../runtime/part-15-runtime-performance-cpu-memory-resource-starvation.md#9-gc-overhead-and-cpu-saturation) |
| [Event-Driven Architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) | 11 | — |
| [Terminology Map, Senior Ladder and Question…](../practice/part-32-terminology-map-senior-ladder-and-question-bank.md) | 6 | — |
| [Advanced Observability](../observability/part-21-advanced-observability-seeing-inside-scaled-and-asyn.md) | 4 | — |
| [Resource Mindset](../runtime/part-25-resource-mindset-cpu-ram-disk-network-parallelism-an.md) | 4 | — |
| [Data Processing](../runtime/part-28-data-processing-batch-vs-stream-and-disk-vs-ram.md) | 4 | — |
| [Scalability Levers, Config-Driven Design and…](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md) | 4 | — |

## Related concepts

<div class="chips"><a href="caching.md">Caching</a><a href="retry-and-backoff.md">Retry and backoff</a><a href="replication.md">Replication</a><a href="partitioning.md">Partitioning</a><a href="kafka.md">Kafka</a><a href="indexing.md">Indexing</a></div>
