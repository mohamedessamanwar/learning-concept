# Start here

> A practical engineering playbook for designing backend systems, databases, APIs, microservices, and distributed systems.
> Stack used in examples: **C# / ASP.NET Core / EF Core / PostgreSQL / Redis / RabbitMQ / Kafka**.

---

## How to Use This Document

This is not a list of definitions. Every section is written to help you ask better questions **before** you write code and **while** you review code.

**The core habit:** for every feature, run this mental loop:

```mermaid
flowchart LR
    A[Business requirement] --> B[What data does it own?]
    B --> C[What operations touch it?]
    C --> D[How many calls / how much data?]
    D --> E[What can fail?]
    E --> F[What happens at 100x scale?]
    F --> G[Simplest design that survives all of the above]
```

### The Concept Template

Major concepts in this document follow this skeleton (sections are merged or skipped when they would be filler):

| # | Section | Question it answers |
|---|---------|--------------------|
| 1 | The Problem | What pain am I solving? |
| 2 | The Mental Model | How should I think about it? |
| 3 | The Design Decision | What options exist? |
| 4 | Business Use Case | What does it look like in a real system? |
| 5 | Architecture / Diagram | What is the flow? |
| 6 | Implementation | What does the code/SQL look like? |
| 7 | Performance Impact | Latency, throughput, payload, CPU, memory, DB load |
| 8 | Failure Scenarios | What breaks? |
| 9 | Tricks & Tips | What should I always watch for? |
| 10 | When NOT to Use It | Limits and trade-offs |

### Labels used throughout

- **[Best practice]** – almost always correct. Break it only with a documented reason.
- **[Context-dependent]** – correct only under specific conditions. The conditions are listed.
- **[Red flag]** – a smell worth stopping for. Not always wrong, but always worth a question.

### The Golden Rules (memorize these)

1. **Every network hop costs milliseconds; every loop multiplies it.**
2. **Anything that can happen twice, will happen twice.** Design for duplicates.
3. **Anything that can arrive out of order, will arrive out of order.** Decide whether you care.
4. **Anything that can fail, will fail at the worst moment.** Decide what happens next.
5. **Simplicity is a feature.** Add Redis, brokers, partitions, or shards only when you can name the problem they solve.
6. **A technology never "automatically" solves a problem.** It moves the problem somewhere else. Know where.

---

