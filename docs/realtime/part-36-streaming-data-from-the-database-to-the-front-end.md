# Part 36 – Streaming Data from the Database to the Front End

> **Related deep dives:** [Part 31 – Real-Time Delivery Lab: WebSocket vs. Server-Sent Events (and the Alternatives)](part-31-real-time-delivery-lab-websocket-vs-server-sent-even.md#part-31--real-time-delivery-lab-websocket-vs-server-sent-events-and-the-alternatives), [Part 3 – API & Database Performance Mindset](../foundations/part-3-api-database-performance-mindset.md#part-3--api--database-performance-mindset), [Part 16 – Input/Output and Concurrency Engineering](../runtime/part-16-input-output-and-concurrency-engineering.md#part-16--inputoutput-and-concurrency-engineering)

## Architecture sketch

```arch
{
 "title": "Streaming rows from the database to Angular",
 "nodes": [
  {
   "id": "db",
   "label": "PostgreSQL\n(cursor)",
   "type": "db",
   "col": 0,
   "row": 1
  },
  {
   "id": "api",
   "label": "ASP.NET Core\nIAsyncEnumerable",
   "type": "service",
   "col": 1,
   "row": 1
  },
  {
   "id": "ng",
   "label": "Angular\nfetch stream",
   "type": "client",
   "col": 2,
   "row": 1
  },
  {
   "id": "k",
   "label": "Kafka\nlive updates",
   "type": "kafka",
   "col": 1,
   "row": 0
  }
 ],
 "edges": [
  [
   "db",
   "api",
   "fetch in batches"
  ],
  [
   "api",
   "ng",
   "NDJSON stream"
  ],
  [
   "ng",
   "api",
   "backpressure: reader pace",
   {
    "dashed": true
   }
  ],
  [
   "k",
   "api",
   "new rows"
  ]
 ]
}
```




> **The mindset:** "load everything, then send" costs memory at every hop and makes the user wait for the *last* row before seeing the *first*. **Streaming** moves rows through the pipeline as they are produced, with **bounded memory** and **backpressure**, so the first row appears fast and a slow client slows the whole chain instead of exhausting RAM.

**Terms you must own:** buffering vs. streaming, time to first byte, backpressure, server-side cursor, `IAsyncEnumerable`, chunked transfer, NDJSON, SSE, `ReadableStream`, `AbortController`, virtual scrolling, keyset pagination.

---

## 36.1 The End-to-End Pipeline and Where It Buffers

```mermaid
flowchart LR
    DB[(PostgreSQL<br/>produces rows)] -->|wire protocol| RD[Npgsql DataReader<br/>row by row]
    RD --> API[ASP.NET Core<br/>IAsyncEnumerable]
    API -->|HTTP chunks / frames| PX[Proxy / CDN<br/>may BUFFER]
    PX --> BR[Browser fetch stream]
    BR --> UI[Angular<br/>batched rendering]
    UI -. slow client: TCP window fills .-> BR
    BR -. backpressure propagates .-> API
    API -. awaits WriteAsync .-> RD
    RD -. stops reading socket .-> DB
```
**Backpressure chain:** a slow browser stops reading, TCP buffers fill, Kestrel's `WriteAsync` stops completing, your `await foreach` pauses, the DataReader stops reading, and PostgreSQL blocks sending. Memory stays bounded at every hop. **The price:** the database session, connection and snapshot stay held while the client is slow.

---

## 36.2 Database Side

| Technique | How | Notes |
|-----------|-----|-------|
| **Row-by-row reading** | Npgsql `ExecuteReaderAsync` and read rows as they arrive; EF Core `AsNoTracking().AsAsyncEnumerable()`; Dapper `QueryUnbufferedAsync` | Don't call `ToListAsync()` on big sets |
| **Large columns** | `CommandBehavior.SequentialAccess` | Read columns in order without buffering whole rows |
| **Server-side cursor** | `DECLARE c CURSOR ...; FETCH 1000 FROM c;` inside a transaction | Explicit fetch size; holds a transaction open |
| **Keyset batches** | `WHERE (created_at, id) > (@a, @b) ORDER BY created_at, id LIMIT 5000` repeatedly | **No long-held transaction**; resumable; preferred for exports |
| **Use a replica** | Run exports/streams against a read replica | Protect the primary; mind replica query conflicts (Part 27.6) |
| **Timeouts and limits** | `statement_timeout`, max rows/time per stream | A stalled client must not hold resources forever |

**Cost of streaming from one query:** the connection and snapshot are held for the whole duration (long snapshots delay vacuum). For very long or huge exports prefer **keyset batches** or a **background job that writes a file**.

---

## 36.3 API Side (ASP.NET Core)

### Formats
| Format | Shape | Client parsing | Use when |
|--------|-------|----------------|----------|
| **JSON array** | `[ {...}, {...} ]` | Needs a streaming JSON parser; usually waits for end | Small/medium results |
| **NDJSON** (newline-delimited JSON) | One JSON object per line | Split on `\n`, `JSON.parse` each line: trivial | **Large result streaming (default choice)** |
| **SSE** | `data:` events over one response | `EventSource`/fetch stream | Server-push feeds (live updates) |
| **CSV** | Lines | Line split | Exports |
| **File via job** | Pre-generated file + download link | Browser download | Huge or slow exports |

### Streaming Endpoint with Explicit Control
```csharp
app.MapGet("/exports/swaps", async (AppDbContext db, DateTime from, HttpContext ctx, CancellationToken ct) =>
{
    ctx.Response.ContentType = "application/x-ndjson";
    ctx.Response.Headers["X-Accel-Buffering"] = "no";                    // tell NGINX not to buffer
    var count = 0;
    var query = db.Swaps.AsNoTracking()
        .Where(s => s.StartedAt >= from).OrderBy(s => s.Id)
        .Select(s => new SwapRow(s.Id, s.StationId, s.CostMinor, s.StartedAt));

    await foreach (var row in query.AsAsyncEnumerable().WithCancellation(ct))
    {
        await JsonSerializer.SerializeAsync(ctx.Response.Body, row, cancellationToken: ct);
        await ctx.Response.Body.WriteAsync("\n"u8.ToArray(), ct);
        if (++count % 500 == 0) await ctx.Response.Body.FlushAsync(ct);   // flush in batches, not per row
    }
    // Completeness marker: the status code is already sent, so signal success explicitly
    await ctx.Response.WriteAsync($"{{\"_done\":true,\"count\":{count}}}\n", ct);
});
// Check your framework version's behavior if you return IAsyncEnumerable<T> directly (MVC historically buffered it).
```
| Concern | Practice |
|---------|----------|
| **Cancellation** | `HttpContext.RequestAborted` flows to EF/Npgsql: closing the tab stops the query |
| **Errors mid-stream** | Headers are already sent → emit an error/trailer line (`{"_error":...}`) and a final `_done` marker; clients treat a missing marker as incomplete |
| **Flushing** | Batch flushes (every N rows/ms); per-row flush is slow |
| **Compression** | Streaming gzip/brotli buffers internally: verify it flushes; may delay early rows |
| **Memory** | Keep per-row allocation tiny (records, `Utf8JsonWriter`); no `List` accumulation |
| **Limits** | Max rows/duration per request, auth/rate limits (a stream is a long request) |

### Proxies and Infrastructure
Reverse proxies and CDNs **buffer responses by default**, defeating streaming: NGINX `proxy_buffering off` (or `X-Accel-Buffering: no`), raise `proxy_read_timeout`, ensure the LB idle timeout exceeds quiet gaps, and prefer HTTP/2 (Part 33).

---

## 36.4 Front End (Angular)

### Consuming NDJSON with `fetch` Streams
```typescript
async function* streamNdjson<T>(url: string, signal: AbortSignal): AsyncGenerator<T> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/x-ndjson' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim(); buffer = buffer.slice(nl + 1);
      if (line) yield JSON.parse(line) as T;
    }
  }
}
```
```typescript
@Injectable({ providedIn: 'root' })
export class ExportService {
  stream$(url: string): Observable<SwapRow[]> {                 // emits batches, not single rows
    return new Observable(sub => {
      const ctrl = new AbortController();
      (async () => {
        let batch: SwapRow[] = [];
        try {
          for await (const row of streamNdjson<any>(url, ctrl.signal)) {
            if (row._done) { if (batch.length) sub.next(batch); sub.complete(); return; }
            if (row._error) throw new Error(row._error);
            batch.push(row);
            if (batch.length >= 500) { sub.next(batch); batch = []; }     // batch UI updates
          }
          sub.error(new Error('Stream ended without completion marker'));  // incomplete data
        } catch (e) { if (!ctrl.signal.aborted) sub.error(e); }
      })();
      return () => ctrl.abort();                                // unsubscribe = cancel request = cancel DB query
    });
  }
}
```

### Rendering Without Freezing the Browser
| Technique | Why |
|-----------|-----|
| **Batch updates** (e.g., per 200 to 500 rows or per animation frame) | One change-detection pass per batch, not per row |
| **Virtual scrolling** (CDK `cdk-virtual-scroll-viewport`) | Render only visible rows; the DOM stays small for millions of rows |
| **Don't keep all rows in reactive state** | Append to a plain array/store; expose slices |
| **Web Worker parsing** | Keep JSON parsing off the main thread for heavy streams |
| **Progress indicator** | Row count so far, bytes received |
| **Abort on destroy** | `takeUntil(destroy$)` / `AbortController` |
| **Incremental search/sort** | Server-side for large sets; client-side only on loaded window |

**Alternatives in Angular:** `HttpClient` with `observe: 'events', reportProgress: true, responseType: 'text'` exposes partial text on download progress events (works, but `fetch` streams are cleaner); `EventSource` for server-push feeds (Part 31).

---

## 36.5 Choosing: Pagination vs. Streaming vs. SSE vs. Background File

```mermaid
flowchart TD
    A[Need to show or deliver a lot of data] --> B{Will the user browse<br/>and jump around?}
    B -- Yes --> C[Keyset pagination + virtual scroll<br/>with server-side filter and sort]
    B -- No --> D{Is it a one-shot download<br/>or export?}
    D -- Yes --> E{Typically under a minute and<br/>moderate size?}
    E -- Yes --> F[Streamed NDJSON/CSV download]
    E -- No --> G[Background job writes a file,<br/>notify with link: Part 17 Scenario F]
    D -- No, live feed --> H[SSE or WebSocket with<br/>cursor and snapshot: Part 31]
```

## 36.6 Failure Scenarios and Cases
| Case | Symptom | Fix |
|------|---------|-----|
| **Export of 5M rows kills the API** | Memory spike, GC pauses | `AsAsyncEnumerable`, NDJSON, no `ToList` |
| **Nothing appears until the end** | Proxy buffering | `X-Accel-Buffering: no`, disable proxy buffering, flush batches |
| **Stream stops at ~60 s** | LB/proxy idle timeout | Heartbeats/keepalive lines, raise timeouts |
| **Primary slows during exports** | Long snapshot + load | Use replica, keyset batches, rate-limit |
| **UI freezes on large stream** | Per-row change detection | Batch, virtual scroll, worker |
| **Truncated data accepted as complete** | No completion marker | `_done` + count check |
| **User closes the tab, query continues** | No cancellation | Pass `RequestAborted` everywhere |

## 36.7 Checklist
- Is every hop **streaming** (DB reader, API, proxy, client) with **bounded memory**?
- Are connection/snapshot hold times **capped** (timeouts, keyset batches, replica)?
- Is there a **completion marker** and an **error line** convention?
- Is the UI **batched and virtualized**? Is cancellation wired end to end?

---

