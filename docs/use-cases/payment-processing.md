# Payment Processing Architecture

How to design a service that moves real money: idempotency, a double-entry ledger, the authorize/capture lifecycle, webhooks, reconciliation and the failures that cost money when you get them wrong.

> **Related deep dives:** [Saga deep dive](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md) · [Outbox, inbox and event-driven architecture](../eda/part-6-event-driven-architecture-eda-messaging-pub-sub-strea.md) · [Resilience patterns](../reliability/part-13-resilience-engineering-resilient-patterns.md) · [Ledger, audit and the transaction table](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md)

## Architecture sketch

```arch
{
 "title": "Payment service: the money path end to end",
 "nodes": [
  {"id":"app","label":"Checkout\n(web / mobile)","type":"client","col":0,"row":1},
  {"id":"api","label":"Payments API","type":"gateway","col":1,"row":1,"note":"idempotency key"},
  {"id":"risk","label":"Risk / fraud\ncheck","type":"shield","col":2,"row":0},
  {"id":"pdb","label":"Payments DB\n+ outbox","type":"db","col":2,"row":1},
  {"id":"ledger","label":"Ledger\n(append only)","type":"ledger","col":2,"row":2.1},
  {"id":"orch","label":"Payment\norchestrator","type":"service","col":3,"row":1},
  {"id":"psp","label":"PSP / acquirer","type":"psp","col":4,"row":0.5},
  {"id":"hook","label":"Webhook\nreceiver","type":"worker","col":4,"row":1.6},
  {"id":"bus","label":"Kafka\npayment.events","type":"kafka","col":5,"row":1.6},
  {"id":"recon","label":"Reconciliation\njob","type":"worker","col":5,"row":2.8},
  {"id":"files","label":"Settlement files\n(S3)","type":"s3","col":4,"row":2.8}
 ],
 "groups": [{"label":"Our trust boundary — no card numbers stored","nodes":["api","pdb","ledger","orch","risk"]}],
 "edges": [
  ["app","api","POST /payments"],
  ["api","risk","score"],
  ["api","pdb","1 tx: intent + outbox"],
  ["api","ledger","reserve"],
  ["pdb","orch","claim work"],
  ["orch","psp","authorize"],
  ["psp","hook","captured / failed",{"dashed":true}],
  ["hook","bus","domain events"],
  ["psp","files","daily file",{"dashed":true}],
  ["files","recon","compare"],
  ["recon","ledger","post corrections",{"accent":true}]
 ]
}
```

## 1. Why payments are not just another CRUD service

Three facts shape every decision below. Everything else follows from them.

**Money is not a column you overwrite.** If you store `balance = 500` and update it, a bug or a lost update destroys history and you can never prove what happened. Payments systems record *movements*, and balance is the sum of movements. This is why the ledger is append-only.

**The network fails exactly when it matters.** The riskiest moment is after you send `authorize` to the provider and before you get a reply. You do not know whether the customer was charged. A naive retry charges twice. Idempotency is not a nicety here — it is the core of the design.

**You are not the source of truth.** The provider (PSP) and ultimately the bank decide whether money moved. Your database holds your *belief* about the money. Those two drift apart every single day, which is why reconciliation is a first-class component, not a cleanup script.

!!! warning "What you must never do"
    Never store raw card numbers (PAN), CVV, or full magnetic stripe data. Use the PSP's tokenization: the card details go from the browser straight to the PSP, and you only ever hold an opaque token. This keeps you out of the most expensive parts of PCI DSS scope. Every design below assumes you hold a token, never a card.

## 2. The vocabulary, in the order money actually moves

| Step | What it means | Who decides | Typical latency |
|---|---|---|---|
| **Authorize** | The issuer puts a hold on the customer's funds | Issuing bank | Seconds (online call) |
| **Capture** | You tell the acquirer to actually take the held funds | You, within the hold window | Seconds, often batched |
| **Settlement** | Money lands in your merchant account, minus fees | Card network / acquirer | Usually days |
| **Refund** | A new movement in the other direction | You | Days to appear |
| **Chargeback** | The customer disputes; funds are pulled back | Issuing bank | Weeks or months later |

The point of the table: **authorize and capture are not settlement.** A payment showing "succeeded" in your database only means the authorization was approved. Your ledger must distinguish a hold from money you actually have.

## 3. The payment state machine

Model the payment as an explicit state machine, not a pile of booleans. A boolean `is_paid` cannot express "captured but refund pending" or "authorized and expiring tonight".

```mmd
stateDiagram-v2
    [*] --> Created
    Created --> RiskHeld: flagged by risk
    RiskHeld --> Created: released
    RiskHeld --> Rejected: blocked
    Created --> Authorizing: send to PSP
    Authorizing --> Authorized: approved
    Authorizing --> Declined: issuer declined
    Authorizing --> Unknown: timeout or network error
    Unknown --> Authorized: resolved by status query
    Unknown --> Declined: resolved by status query
    Authorized --> Captured: capture
    Authorized --> Expired: hold window passed
    Captured --> PartiallyRefunded: refund part
    Captured --> Refunded: refund all
    PartiallyRefunded --> Refunded: refund rest
    Captured --> Disputed: chargeback
    Disputed --> Captured: dispute won
    Disputed --> ChargedBack: dispute lost
    Declined --> [*]
    Refunded --> [*]
    ChargedBack --> [*]
```

`Unknown` is the state most teams forget, and it is the one that costs money. Any call that times out lands there, and a background job resolves it by **asking the PSP for the status**, never by retrying the charge blindly.

```sql
-- states are data, transitions are enforced in code and by a constraint
CREATE TABLE payments (
    id              uuid PRIMARY KEY,
    merchant_id     uuid        NOT NULL,
    order_id        text        NOT NULL,
    amount_minor    bigint      NOT NULL CHECK (amount_minor > 0),  -- 1050 = 10.50
    currency        char(3)     NOT NULL,
    status          text        NOT NULL,
    psp_reference   text,                       -- filled once the PSP answers
    token           text        NOT NULL,       -- never a card number
    version         int         NOT NULL DEFAULT 0,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (merchant_id, order_id)              -- one payment per order, enforced by the DB
);
CREATE INDEX ON payments (status, created_at) WHERE status IN ('Authorizing','Unknown','Authorized');
```

Two things earn their place here. **Amounts are integers in the currency's minor unit** — never floating point, because `0.1 + 0.2` is not `0.3` and money bugs are unforgivable. And the **unique constraint on `(merchant_id, order_id)`** turns "don't create two payments for one order" from a hope into a guarantee the database enforces under concurrency.

## 4. Idempotency: the one thing you cannot skip

The client sends an `Idempotency-Key` header. The same key must always produce the same outcome and the same response body, however many times it arrives, and even if two copies arrive at the same instant on different servers.

```arch
{
 "title": "Idempotent authorize: one key, one charge, whatever the network does",
 "nodes": [
  {"id":"c","label":"Client","type":"client","col":0,"row":1},
  {"id":"a1","label":"API pod A","type":"service","col":1,"row":0.3},
  {"id":"a2","label":"API pod B\n(retry lands here)","type":"service","col":1,"row":1.8},
  {"id":"k","label":"idempotency_keys\n(unique index)","type":"db","col":2,"row":1},
  {"id":"p","label":"payments +\nledger","type":"db","col":3,"row":1.8},
  {"id":"psp","label":"PSP","type":"psp","col":3,"row":0.3}
 ],
 "edges": [
  ["c","a1","key=abc"],
  ["c","a2","key=abc (retry)"],
  ["a1","k","INSERT wins"],
  ["a2","k","INSERT conflicts",{"dashed":true}],
  ["a1","psp","authorize once"],
  ["a1","p","record result"],
  ["k","a2","replay stored response",{"accent":true}]
 ]
}
```

```sql
CREATE TABLE idempotency_keys (
    key            text PRIMARY KEY,
    merchant_id    uuid        NOT NULL,
    request_hash   text        NOT NULL,   -- so the same key with a different body is an error
    status         text        NOT NULL,   -- in_progress | completed
    response_code  int,
    response_body  jsonb,
    payment_id     uuid,
    created_at     timestamptz NOT NULL DEFAULT now(),
    expires_at     timestamptz NOT NULL
);
```

```csharp
public async Task<IResult> Authorize(PaymentRequest req, string idempotencyKey, CancellationToken ct)
{
    var hash = Hash(req);

    // 1. Claim the key. The database decides the winner, not our code.
    var claimed = await _db.TryInsertKeyAsync(idempotencyKey, req.MerchantId, hash, ct);
    if (!claimed)
    {
        var existing = await _db.GetKeyAsync(idempotencyKey, ct);

        if (existing.RequestHash != hash)                      // same key, different body
            return Results.Problem(statusCode: 422, title: "Idempotency key reused with a different request");

        if (existing.Status == "in_progress")                  // a twin is mid-flight
            return Results.Problem(statusCode: 409, title: "Request already in progress, retry shortly");

        return Results.Json(existing.ResponseBody, statusCode: existing.ResponseCode);  // replay
    }

    // 2. Do the work exactly once.
    var payment = await _payments.CreateAsync(req, ct);
    var result  = await _psp.AuthorizeAsync(payment, req.Token, ct);   // may time out -> Unknown
    await _payments.ApplyAsync(payment.Id, result, ct);

    // 3. Store the response so every later retry gets the identical answer.
    await _db.CompleteKeyAsync(idempotencyKey, 200, result.ToResponse(), payment.Id, ct);
    return Results.Ok(result.ToResponse());
}
```

Four rules that make this hold up in production:

- **The uniqueness check is the database's job.** Two pods inserting the same key at the same microsecond: one wins, one gets a constraint violation. A `SELECT` then `INSERT` in application code is a race.
- **Hash the request body.** The same key with a different amount is a client bug, and silently replaying the old response would hide it.
- **Store the response, not just "done".** The client that retried deserves the payment id, not a bare 200.
- **Expire keys, don't keep them forever.** A retention window of a day or so is typical; sweep expired rows on a schedule so the table stays small.

!!! tip "Idempotency also has to reach the PSP"
    Send your own idempotency/reference key to the provider too. If your pod dies *after* calling the PSP but *before* writing the result, your own table has no record — only the PSP's copy of the key prevents the second charge.

## 5. The double-entry ledger

A ledger entry is never updated and never deleted. Every movement is written as balanced postings: the sum of a transaction's postings is always zero. That one invariant catches an enormous class of bugs, because money cannot appear or vanish without a matching counter-posting.

```sql
CREATE TABLE ledger_transactions (
    id           uuid PRIMARY KEY,
    kind         text        NOT NULL,       -- authorize | capture | refund | fee | chargeback
    payment_id   uuid        NOT NULL,
    occurred_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ledger_entries (
    id             bigserial PRIMARY KEY,
    transaction_id uuid     NOT NULL REFERENCES ledger_transactions(id),
    account        text     NOT NULL,        -- merchant:42:available, psp:clearing, fees:income
    amount_minor   bigint   NOT NULL,        -- signed: + debit, - credit
    currency       char(3)  NOT NULL
);
CREATE INDEX ON ledger_entries (account, transaction_id);
```

A capture of 100.00 with a 2.50 fee is one transaction with three balanced entries:

| account | amount_minor | meaning |
|---|---:|---|
| `psp:clearing` | `+10000` | money owed to us by the provider |
| `merchant:42:available` | `-9750` | credited to the merchant |
| `fees:income` | `-250` | our fee |

Sum: `10000 - 9750 - 250 = 0`. Enforce it:

```sql
-- the invariant, checked continuously rather than hoped for
SELECT transaction_id, SUM(amount_minor) AS drift
FROM   ledger_entries
GROUP  BY transaction_id
HAVING SUM(amount_minor) <> 0;
```

Balances are a **projection**, not a stored field. Compute them from entries, and when the table grows, keep rolling daily snapshots (`balance_at_day_end`) and sum only the entries since the last snapshot. You keep the audit trail and the fast read.

!!! note "Where the ledger lives"
    Keep the ledger in the same database and the same transaction as the payment-state change where you can: one local ACID transaction is dramatically simpler than a distributed one. Cross-service money movement is where a [saga](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md) with compensating entries becomes necessary — and note that the compensation is a *new reversing posting*, never a delete.

## 6. Authorize and capture, end to end

```mmd
sequenceDiagram
    autonumber
    participant C as Checkout
    participant A as Payments API
    participant D as Payments DB
    participant P as PSP
    participant W as Webhook receiver
    participant K as Kafka
    C->>A: POST /payments (token, amount, Idempotency-Key)
    A->>D: claim key + create payment (Created)
    A->>P: authorize(token, amount, reference)
    alt approved
        P-->>A: approved (psp_reference)
        A->>D: status Authorized + ledger hold + outbox row
        A-->>C: 200 authorized
    else timeout
        P--xA: no answer
        A->>D: status Unknown
        A-->>C: 202 pending
    end
    Note over D,K: outbox relay publishes, never the request thread
    D->>K: PaymentAuthorized
    P-->>W: webhook capture.succeeded
    W->>D: inbox insert (dedup by event id)
    W->>D: status Captured + ledger postings
    D->>K: PaymentCaptured
```

Three design choices worth naming:

**The response to the customer does not wait for everything.** Authorization is synchronous because the shopper is staring at a spinner. Capture, fulfilment, email and analytics are not — they hang off events.

**The outbox row is written in the same transaction as the state change.** Without it you get the classic dual-write bug: the database says captured, the event never fired, and the warehouse never ships. With it, a relay or CDC connector publishes afterwards, and at-least-once delivery is fine because consumers are idempotent.

**A timeout is a state, not an exception to swallow.** `Unknown` payments are picked up by a poller that asks the PSP `GET /payments/{reference}` and resolves them.

```csharp
// the reconciler for Unknown payments: ask, never re-charge
public async Task ResolveUnknownAsync(CancellationToken ct)
{
    foreach (var p in await _db.GetStuckAsync("Unknown", olderThan: TimeSpan.FromSeconds(30), ct))
    {
        var status = await _psp.GetStatusAsync(p.Reference, ct);   // read-only, safe to retry
        await (status.Kind switch
        {
            PspKind.Approved => _payments.MarkAuthorizedAsync(p.Id, status, ct),
            PspKind.Declined => _payments.MarkDeclinedAsync(p.Id, status, ct),
            PspKind.NotFound when p.Age > TimeSpan.FromMinutes(15)
                             => _payments.MarkDeclinedAsync(p.Id, status, ct),  // it never reached them
            _                => Task.CompletedTask                              // still pending, try later
        });
    }
}
```

## 7. 3-D Secure: when the bank wants to talk to the customer

Strong customer authentication breaks the simple request/response shape: the issuer may need the shopper to approve in their banking app. The payment pauses mid-flight and resumes through a redirect.

```mmd
flowchart LR
    A[POST /payments] --> B{Issuer requires<br/>authentication?}
    B -- no --> C[Authorized]
    B -- yes --> D[Return redirect URL<br/>status: RequiresAction]
    D --> E[Shopper approves<br/>in bank app]
    E --> F[Return URL hits our callback]
    F --> G[Confirm with PSP]
    G --> C
    E -. abandons .-> H[Expires after timeout]
```

Two traps. The **return URL is not trustworthy on its own** — always confirm the outcome with the PSP server-side before marking the payment authorized, because anyone can open a URL. And the shopper may simply never come back, so `RequiresAction` needs an expiry sweep, or you will accumulate payments that are neither alive nor dead.

## 8. Webhooks: the inbox pattern

Webhooks arrive out of order, more than once, and sometimes years-old retries arrive after an outage. Treat every webhook as untrusted, duplicated and unordered.

```csharp
[HttpPost("/webhooks/psp")]
public async Task<IResult> Receive([FromBody] JsonElement body, [FromHeader(Name="PSP-Signature")] string sig, CancellationToken ct)
{
    if (!_psp.VerifySignature(_raw.Body, sig))        // 1. verify before parsing anything
        return Results.Unauthorized();

    var evt = _psp.Parse(body);

    // 2. dedup on the provider's event id: the insert is the lock
    if (!await _db.TryInsertInboxAsync(evt.Id, evt.Type, ct))
        return Results.Ok();                          // already handled, acknowledge happily

    // 3. ignore events that move the payment backwards
    var payment = await _db.GetAsync(evt.PaymentId, ct);
    if (!StateMachine.CanApply(payment.Status, evt.Type))
    {
        await _db.MarkInboxIgnoredAsync(evt.Id, ct);
        return Results.Ok();
    }

    await _payments.ApplyWebhookAsync(payment, evt, ct);   // state + ledger + outbox, one transaction
    return Results.Ok();
}
```

- **Verify the signature on the raw bytes**, before deserialization. Re-serializing changes the bytes and the signature will not match.
- **Return 200 quickly.** Providers retry on non-2xx and a slow handler turns into a retry storm. Do the heavy work off the request thread.
- **Order is not guaranteed.** `capture.succeeded` can arrive before `authorize.succeeded`. The state machine, not arrival order, decides what is legal.

## 9. Reconciliation: where belief meets reality

Every day the provider publishes a settlement file: what they actually settled, with fees. Reconciliation compares three sources and produces *breaks* — differences a human or a rule must resolve.

```arch
{
 "title": "Daily reconciliation: three sources, one truth",
 "nodes": [
  {"id":"psp","label":"PSP settlement\nfile","type":"doc","col":0,"row":0},
  {"id":"bank","label":"Bank statement","type":"doc","col":0,"row":1.1},
  {"id":"led","label":"Our ledger","type":"ledger","col":0,"row":2.2},
  {"id":"load","label":"Loader\n(S3 -> staging)","type":"worker","col":1,"row":0.55},
  {"id":"stg","label":"Staging tables","type":"db","col":2,"row":1.1},
  {"id":"match","label":"Matching engine","type":"service","col":3,"row":1.1},
  {"id":"br","label":"Breaks queue","type":"queue","col":4,"row":0.2},
  {"id":"post","label":"Auto postings\n(fees, FX)","type":"worker","col":4,"row":2},
  {"id":"ops","label":"Ops dashboard","type":"client","col":5,"row":0.2}
 ],
 "edges": [
  ["psp","load","daily file"],
  ["bank","load","statement"],
  ["load","stg","normalize"],
  ["led","match","our view"],
  ["stg","match","their view"],
  ["match","br","mismatches",{"accent":true}],
  ["match","post","explained diffs"],
  ["br","ops","review"]
 ]
}
```

The classes of break, and what each usually means:

| Break | Meaning | Usual resolution |
|---|---|---|
| In PSP file, not in ledger | A charge we never recorded — often a lost webhook | Post the missing entries, investigate the gap |
| In ledger, not in PSP file | We believe we captured, they did not settle | Query the PSP; may be a later settlement batch |
| Amount differs | Fees, FX, or partial capture | Post the fee/FX entries, then match |
| Duplicate reference | A retry charged twice | Refund one, and find the idempotency hole |

**Reconciliation is not optional and is not a cron job you write "later".** Without it, drift is invisible until an auditor or an angry customer finds it, and by then the evidence is gone.

## 10. Failure scenarios

| What happens | What the customer sees | What the system must do |
|---|---|---|
| PSP times out during authorize | "Payment pending" | Mark `Unknown`, resolve by status query, never re-charge blindly |
| Our pod dies after calling the PSP | Request fails | PSP-side idempotency key prevents the double charge; reconciler finds the orphan |
| Webhook delivered twice | Nothing | Inbox dedup swallows the second copy |
| Webhook never delivered | Order never ships | Poller sweeps payments stuck in a non-terminal state |
| Database write fails after PSP success | Error | `Unknown` state plus reconciliation; the ledger is corrected, not the history rewritten |
| Duplicate submit (double-click) | One charge | Idempotency key, plus `UNIQUE (merchant_id, order_id)` |
| PSP is down entirely | Checkout degraded | Circuit breaker, queue for later, or fail over to a secondary PSP |
| Refund issued twice | Customer gets double refund | Refunds need their own idempotency key — this is the most commonly missed one |

!!! danger "The asymmetry that should guide you"
    Failing to take money is recoverable: ask again. Taking money twice, or shipping goods that were never paid for, is not. When in doubt, prefer the path that risks a *declined* payment over the path that risks a *duplicate* payment.

## 11. Scaling and operating it

**Partition by something that keeps related things together.** Keying Kafka partitions by `payment_id` keeps each payment's events ordered; keying by `merchant_id` keeps a merchant's events ordered but risks a hot partition when one merchant is far larger than the rest. Pick based on which ordering you actually need.

**The ledger is write-heavy and append-only**, which is the friendliest possible shape for a database: no in-place updates, no hot rows, sequential inserts. Partition it by month, and move old partitions to cheaper storage.

**Keep the synchronous path short.** Only authorization needs to be in the request. Everything else is an event.

**Metrics that matter here** are business metrics, not just technical ones:

| Metric | Why |
|---|---|
| Authorization success rate, by issuer and card type | A drop usually means a provider or routing problem, not your code |
| Payments stuck in non-terminal states, by age | The early warning for lost webhooks |
| Ledger imbalance count | Must be zero; alert on anything else |
| Unmatched breaks after reconciliation | Drift between belief and reality |
| Webhook processing lag | Growing lag means fulfilment is falling behind |
| Duplicate-charge count | Should be zero; any value is an incident |

## 12. Checklist before this goes live

- [ ] Card data never touches our servers — token only, PCI scope documented
- [ ] Amounts are integer minor units everywhere, including JSON
- [ ] Currency stored next to every amount; no implicit "it's all USD"
- [ ] Idempotency key required on every mutating endpoint, including refunds
- [ ] Request body hashed and compared against the stored key
- [ ] Our own reference sent to the PSP as its idempotency key
- [ ] Every state transition validated against the state machine
- [ ] `Unknown` and `RequiresAction` have sweepers with an expiry policy
- [ ] Webhook signatures verified on the raw body, inbox dedup in place
- [ ] Outbox written in the same transaction as every state change
- [ ] Ledger balanced-to-zero check runs continuously and alerts
- [ ] Daily reconciliation against the settlement file, with a breaks queue
- [ ] Refunds cannot exceed captured amount, enforced in the database
- [ ] Timeouts, retries with jitter, and a circuit breaker on every PSP call
- [ ] Runbook: what to do when the PSP is down, and who can approve manual postings

## 13. The mental model to keep

Your database holds a **claim** about money. The PSP holds another. The bank holds the one that counts. A payment system is the machinery that keeps those three in agreement, admits when they disagree, and never loses the evidence of what it did.

Everything in this page is downstream of that sentence: the append-only ledger exists so evidence survives, idempotency exists so retries do not create new facts, the state machine exists so impossible transitions are rejected, and reconciliation exists because drift is certain.
