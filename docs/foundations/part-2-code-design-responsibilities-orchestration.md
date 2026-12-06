# Part 2 – Code Design, Responsibilities & Orchestration

> **Related deep dives:** [Part 24 – Product Mindset: From Business Requirement to Architecture](../practice/part-24-product-mindset-from-business-requirement-to-archite.md#part-24--product-mindset-from-business-requirement-to-architecture), [Part 30 – Sagas, Workflows, Audit, and the Transaction Table (InstaPay-Style Design Exercise)](../reliability/part-30-sagas-workflows-audit-and-the-transaction-table-inst.md#part-30--sagas-workflows-audit-and-the-transaction-table-instapay-style-design-exercise), [Part 37 – Saga Deep Dive: Implementation, Isolation, Compensation and Testing](../reliability/part-37-saga-deep-dive-implementation-isolation-compensation.md#part-37--saga-deep-dive-implementation-isolation-compensation-and-testing)




> **Why this matters:** most unmaintainable codebases are not unmaintainable because of the wrong pattern. They are unmaintainable because nobody decided **which class is responsible for what**.

---

## 2.1 Class Responsibility & Dependency Design

### 1. The Problem

A `CreateSwapHandler` grows to 600 lines, 14 injected dependencies, three `if (channel == ...)` blocks, direct SQL, an HTTP call, and a Kafka publish. Changing the pricing rule means editing the handler. Testing it needs 14 mocks. Nobody dares touch it.

### 2. The Mental Model: Three Kinds of Logic

> **Every line of code in a use case is one of three things. Keep them apart.**

| Kind | Question it answers | Example | Where it lives |
|------|--------------------|---------|----------------|
| **Orchestration** | *In what order do things happen, and who is called?* | "Load user → check rules → calculate cost → save → publish event" | Handler / Application Service |
| **Business (Domain) logic** | *What are the rules of the business?* | "A swap can only start if the user has no unfinished swap and balance ≥ minimum." "Cost = base + kWh × tariff − discount." | Domain entities / Domain Services / Strategies |
| **Data access** | *How do I get/save data?* | `SELECT ... WHERE ...`, `INSERT`, HTTP call to a station API | Repository / Query service / External API client |

```mermaid
flowchart TB
    C[Controller / Endpoint
    HTTP in, HTTP out, validation of shape] --> H[Handler / Application Service
    ORCHESTRATION]
    H --> D[Domain Service / Entity / Strategy
    BUSINESS LOGIC]
    H --> R[Repository / Query]
    H --> X[External API Client]
    H --> P[Event Publisher / Outbox]
    R --> DB[(Database)]
    X --> EXT[External System]
```

**Test:** *Can I unit-test the business rule without a database, an HTTP client, or a mock framework?* If yes, the business logic is isolated. If no, it is tangled with data access or orchestration.

### 3. Who Does What

| Component | Responsible for | NOT responsible for |
|-----------|-----------------|---------------------|
| **Controller / Endpoint** | HTTP concerns: routing, auth attributes, binding, status codes, mapping request → command | Business rules, DB access, calling other services |
| **Handler** (CQRS/MediatR style) | One use case, from command to result. Orchestrates. Opens the transaction boundary. | Complex calculations, protocol details of external systems |
| **Application Service** | Same as a handler but grouped by feature (`SwapService`). Use if you don't use CQRS. | Same |
| **Domain Service** | Business logic that spans multiple entities and doesn't belong to one (`PricingService`, `SwapEligibilityPolicy`). **Pure**: no I/O. | Loading data, saving, HTTP |
| **Entity / Aggregate** | Rules about its own state (`swap.Finish(now)` validates transition) | Anything involving other aggregates or I/O |
| **Repository** | Load/save aggregates; encapsulate queries | Business decisions |
| **Query service / read model** | Optimized reads for screens (DTO projection) | Writes |
| **External API Client** | Talk to one external system: HTTP, auth, serialization, retries, mapping errors to domain errors | Business decisions about the response |
| **Strategy** | One interchangeable algorithm (pricing by tariff type, payment method) | Orchestration |
| **Factory** | Choosing/creating the right implementation or object | Running the algorithm |
| **Background Worker** | Running things outside the request (consume messages, poll outbox, scheduled jobs) | Business rules (it calls handlers/services) |

### 4. The Worked Example

**Business operation: Finish a swap**

1. Get user information.
2. Retrieve the last transaction.
3. Validate business conditions.
4. Get station information.
5. Calculate the cost.
6. Save the transaction.
7. Publish an event.

#### Design A: Fat handler (anti-pattern)

```csharp
public class FinishSwapHandler
{
    private readonly AppDbContext _db;
    private readonly HttpClient _http;
    private readonly IConnection _rabbit;
    private readonly IConfiguration _cfg;
    private readonly ILogger<FinishSwapHandler> _log;

    public async Task<Result> Handle(FinishSwapCommand cmd, CancellationToken ct)
    {
        var user = await _db.Users.FirstAsync(u => u.Id == cmd.UserId, ct);
        var last = await _db.Swaps.Where(s => s.UserId == user.Id)
                                  .OrderByDescending(s => s.StartedAt).FirstOrDefaultAsync(ct);
        if (last == null || last.Status != "InProgress") return Result.Fail("No active swap");
        if (user.Balance < 10 && user.PlanType != "Corporate") return Result.Fail("Low balance");

        var station = await _http.GetFromJsonAsync<StationDto>($"{_cfg["StationApi"]}/{last.StationId}", ct);

        decimal cost;
        if (user.PlanType == "Corporate") cost = station.BasePrice * 0.8m;
        else if (user.PlanType == "Subscription") cost = station.BasePrice * 0.9m;
        else cost = station.BasePrice;

        last.Status = "Finished";
        last.Cost = cost;
        await _db.SaveChangesAsync(ct);

        using var ch = _rabbit.CreateModel();
        ch.BasicPublish("swaps", "finished", null, JsonSerializer.SerializeToUtf8Bytes(last));
        return Result.Ok();
    }
}
```

**Problems:**
- Handler knows about HTTP URLs, config keys, RabbitMQ channels, plan types, pricing math.
- Pricing change → edit the handler. New plan type → edit the handler.
- Publishing after SaveChanges can fail independently (see Outbox, Part 6.12).
- Can't unit test pricing without mocks for everything.
- Business rules are string comparisons spread inline.

#### Design B: Layered responsibilities (recommended)

```mermaid
classDiagram
    class SwapsController {
        +Finish(request)
    }
    class FinishSwapHandler {
        +Handle(command, ct)
    }
    class ISwapRepository {
        <<interface>>
        +GetActiveForUserAsync(userId)
        +SaveAsync(swap)
    }
    class IUserReader {
        <<interface>>
        +GetAsync(userId)
    }
    class IStationClient {
        <<interface>>
        +GetAsync(stationId, ct)
    }
    class SwapEligibilityPolicy {
        +Check(user, activeSwap) Result
    }
    class IPricingStrategy {
        <<interface>>
        +Calculate(context) Money
    }
    class PricingStrategyResolver {
        +For(planType) IPricingStrategy
    }
    class Swap {
        +Finish(cost, now)
        +Status
    }
    class IOutbox {
        <<interface>>
        +Add(event)
    }

    SwapsController --> FinishSwapHandler
    FinishSwapHandler --> ISwapRepository
    FinishSwapHandler --> IUserReader
    FinishSwapHandler --> IStationClient
    FinishSwapHandler --> SwapEligibilityPolicy
    FinishSwapHandler --> PricingStrategyResolver
    FinishSwapHandler --> IOutbox
    PricingStrategyResolver --> IPricingStrategy
    ISwapRepository --> Swap
```

```csharp
// --- Controller: HTTP only ---
[HttpPost("{swapId}/finish")]
public async Task<IActionResult> Finish(Guid swapId, CancellationToken ct)
{
    var result = await _mediator.Send(new FinishSwapCommand(User.GetUserId(), swapId), ct);
    return result.IsSuccess ? Ok(result.Value) : result.ToProblemDetails();
}

// --- Handler: orchestration only ---
public class FinishSwapHandler : IRequestHandler<FinishSwapCommand, Result<SwapDto>>
{
    private readonly ISwapRepository _swaps;
    private readonly IUserReader _users;
    private readonly IStationClient _stations;
    private readonly SwapEligibilityPolicy _policy;
    private readonly PricingStrategyResolver _pricing;
    private readonly IOutbox _outbox;
    private readonly IUnitOfWork _uow;
    private readonly IClock _clock;

    public async Task<Result<SwapDto>> Handle(FinishSwapCommand cmd, CancellationToken ct)
    {
        var swap = await _swaps.GetAsync(cmd.SwapId, ct);
        if (swap is null) return Result.NotFound();

        var user = await _users.GetAsync(cmd.UserId, ct);

        var check = _policy.CanFinish(user, swap);              // business rule (pure)
        if (!check.IsSuccess) return check.Error;

        var station = await _stations.GetAsync(swap.StationId, ct);  // external call

        var cost = _pricing.For(user.PlanType)                   // strategy (pure)
                           .Calculate(new PricingContext(user, swap, station));

        swap.Finish(cost, _clock.UtcNow);                        // entity enforces its own state rules
        _outbox.Add(new SwapFinished(swap.Id, swap.UserId, cost));

        await _uow.CommitAsync(ct);                              // swap + outbox in ONE transaction
        return SwapDto.From(swap);
    }
}

// --- Domain service (pure, no I/O) ---
public class SwapEligibilityPolicy
{
    public Result CanFinish(UserInfo user, Swap swap)
    {
        if (swap.Status != SwapStatus.InProgress) return Error.InvalidState("Swap not in progress");
        if (swap.UserId != user.Id) return Error.Forbidden();
        return Result.Success();
    }
}

// --- Strategy ---
public interface IPricingStrategy { Money Calculate(PricingContext ctx); }
public class StandardPricing : IPricingStrategy { public Money Calculate(PricingContext c) => c.Station.BasePrice; }
public class CorporatePricing : IPricingStrategy { public Money Calculate(PricingContext c) => c.Station.BasePrice * 0.8m; }

// --- Entity guards its own transitions ---
public void Finish(Money cost, DateTimeOffset now)
{
    if (Status != SwapStatus.InProgress) throw new InvalidOperationException("Invalid transition");
    Status = SwapStatus.Finished;
    Cost = cost;
    FinishedAt = now;
}
```

**What improved:**
- New plan → add one strategy class (open/closed). Handler unchanged.
- Pricing and eligibility are testable with plain objects.
- Handler reads like the business story: easy to review.
- Event goes through an outbox in the same transaction.

### 5. Decision Questions (Use These Every Time)

#### "Should this class retrieve the data itself, or receive it?"

| Retrieve itself | Receive prepared data |
|-----------------|-----------------------|
| It is an **I/O boundary** class (repository, API client) | It is **business logic** (policy, strategy, calculator) |
| It's the only caller of that data | The same data is used by several collaborators |
| | You want to unit-test with plain objects |

> **Rule:** *Pure logic receives data. Orchestrators fetch data.* A pricing calculator that queries the database is a design smell. Give it a `PricingContext`.

#### "Should this class call another service?"

Ask:
1. Is the other service **part of my responsibility's workflow**? Then the orchestrator calls it.
2. Am I a **domain service**? Then **no**. Don't do I/O.
3. Is it a **cross-aggregate side effect**? Prefer an **event** (decouples) over a direct call.
4. Does the caller **need the result now** to continue? Then a direct (sync) call. If not, publish an event.

#### "Should the handler coordinate multiple operations?"

**Yes,** that is exactly what a handler is for. The question is whether it **also** contains rules and protocol details. Coordinating 6 collaborators is fine **if each does one clear thing**. Coordinating while implementing the math inline is not.

#### "Should I introduce a dedicated service?"

Introduce when **at least one** is true:
- The same logic is needed by **2+ handlers**.
- The logic is **business rule-heavy** and deserves unit tests.
- The handler is **hard to read** because of it.
- The logic needs **its own dependencies** you don't want in the handler.

**Do not** introduce `XxxService` for a one-liner or a pass-through that just forwards to the repository.

#### "Should I introduce a strategy?"

Introduce when:
- You have (or will certainly have) **2+ interchangeable algorithms** chosen by data/config at runtime.
- The `if/switch` over a type is **growing** and appears in multiple places.

Do not when there are 2 variants unlikely to grow, and the `if` is in one place.

#### "When should a class know about another class?"

```mermaid
flowchart TD
    A[Class X wants to use class Y] --> B{Does X need Y to do its single job?}
    B -- No --> C[Don't depend. Maybe you are in the wrong class.]
    B -- Yes --> D{Is Y a stable abstraction or a volatile detail?}
    D -- Volatile detail: HTTP, DB, broker --> E[Depend on an interface owned by X's layer]
    D -- Stable/pure --> F[Direct dependency is fine]
```

**Direction rule:** high-level policy should not depend on low-level details. Domain does not know EF Core. Handlers know interfaces (`IStationClient`), not `HttpClient`.

#### "When am I creating unnecessary dependencies?"

Signals:
- Constructor with **more than ~5–6** dependencies.
- A dependency used by only **one** of 10 methods.
- You inject `IServiceProvider` to resolve things lazily (hidden dependencies).
- A class depends on a class **above** it in the layering.
- Two classes need each other (**circular**).
- You inject a repository into an entity or a domain service.

**Fixes:**

| Smell | Fix |
|-------|-----|
| Too many constructor params | Split the class by responsibility; or group collaborators behind a facade that has a **real** meaning |
| One dependency used in one method | That method belongs in another class |
| Circular dependency A ↔ B | Extract the shared piece to C; or invert with an interface/event |
| Handler calling handler | Extract shared logic to a service; handlers shouldn't be chained |

### 6. Where Each Piece Fits in the Flow

```mermaid
sequenceDiagram
    participant Client
    participant Ctrl as Controller
    participant H as Handler
    participant Repo as Repository
    participant API as StationClient
    participant Dom as Domain (Policy/Strategy)
    participant Out as Outbox
    participant DB as Database

    Client->>Ctrl: POST /swaps/{id}/finish
    Ctrl->>H: FinishSwapCommand
    H->>Repo: Get swap + user
    Repo->>DB: SELECT
    DB-->>Repo: rows
    H->>API: Get station
    API-->>H: station
    H->>Dom: CanFinish / Calculate cost
    Dom-->>H: Result / Money
    H->>Repo: Save swap
    H->>Out: Add SwapFinished
    H->>DB: COMMIT (swap + outbox)
    H-->>Ctrl: Result
    Ctrl-->>Client: 200 OK
```

### 7. Other Responsibilities

#### Factory: who decides which implementation?

Use a factory/resolver when **the choice depends on runtime data**.

```csharp
public class PaymentGatewayResolver
{
    private readonly IReadOnlyDictionary<PaymentMethod, IPaymentGateway> _gateways;
    public PaymentGatewayResolver(IEnumerable<IPaymentGateway> gateways)
        => _gateways = gateways.ToDictionary(g => g.Method);

    public IPaymentGateway For(PaymentMethod method)
        => _gateways.TryGetValue(method, out var g) ? g : throw new NotSupportedException(method.ToString());
}
// Registration
services.AddScoped<IPaymentGateway, CardGateway>();
services.AddScoped<IPaymentGateway, WalletGateway>();
services.AddScoped<PaymentGatewayResolver>();
```

#### Background Worker

The worker should **call a handler**, not duplicate it. This way HTTP and message consumers share the same use case.

```csharp
// Consumer receives message -> sends the same command a controller would
await _mediator.Send(new FinishSwapCommand(msg.UserId, msg.SwapId), ct);
```

### 8. Smells and How to Fix Them

| Smell | What you notice | Why it hurts | Fix |
|-------|-----------------|--------------|-----|
| **Fat handler** | 300+ lines, many `if`s on types, inline math | Hard to test and change | Extract policy/strategy/service |
| **God class** (`SwapManager`, `Helper`, `Utils`) | Name is vague, 40 methods | Every change touches it | Split by responsibility; name by role |
| **Too many dependencies** | 10+ ctor params | Doing too much | Split; move logic into collaborators |
| **Hidden responsibilities** | A getter saves to DB; a "validator" calls an API; a repository applies business rules | Surprises | Name must reflect everything the method does |
| **Circular dependencies** | A needs B needs A | Can't construct; tight coupling | Extract common piece, use events/interfaces |
| **Unnecessary abstractions** | `IFooService` with one implementation, only forwards calls | Indirection with no benefit | Remove until you have a second implementation or need a seam for tests |
| **Anemic everything** | All logic in services, entities are bags of properties | Rules scatter | Put state-transition rules in entities |

### 9. Performance Impact

- More layers = more small allocations, but this is negligible compared to a single DB call (~1 ms) or HTTP call (~50–300 ms).
- **Where design hurts performance:** hidden I/O. A "simple" property or method that secretly loads data (lazy loading in EF Core) in a loop produces N+1.
- Handlers that fetch the same entity in three different collaborators = 3 DB hits. Fetch once in the handler, pass the object down.

### 10. Failure Scenarios

- Handler saves, then publishes; the process dies between → lost event (Outbox solves this).
- Domain service doing HTTP calls → a slow dependency now hangs a "pure" calculation, and tests need network.
- Two handlers update the same aggregate with no concurrency token → last writer wins silently.

### 11. When NOT to Layer This Much

- A simple CRUD endpoint: controller → EF Core `DbContext` can be fine. Don't build 6 classes to save a name.
- Early prototypes. Start simple, extract when the second requirement shows up.
- **Do not** add Repository over EF Core *just because*; `DbContext` already is a unit of work + repository. Add a repository when you need to hide complex queries or enable testing seams, not by reflex.

---

## 2.2 Strategy, Factory, DI, Application/Domain Services, Pipeline Behaviors, Decorators

### 1. The Problem

You need different behavior depending on **a runtime value** (payment method, channel, battery operation type), or you need to add **cross-cutting behavior** (logging, validation, transactions, caching) without editing every handler.

### 2. The Mental Model

> **Pick the pattern from the *shape of the variation*.**

| Shape of the problem | Tool |
|----------------------|------|
| "Same operation, different algorithm chosen at runtime" | **Strategy** |
| "I need to pick/construct the right implementation from a key" | **Factory / Resolver** |
| "I need collaborators provided, not constructed" | **Dependency Injection** |
| "Orchestrate one use case" | **Application Service / Handler** |
| "Pure business rule across entities" | **Domain Service** |
| "Same cross-cutting concern around every handler" | **Pipeline Behavior** |
| "Add behavior around one specific service without modifying it" | **Decorator** |

### 3. Decision Flow

```mermaid
flowchart TD
    A[Behavior varies] --> B{What varies?}
    B -- "The algorithm, chosen by data (plan, method, channel)" --> C[Strategy + Resolver]
    B -- "Cross-cutting: logging, validation, tx, retry, cache" --> D{Around all handlers or one service?}
    D -- All handlers --> E[Pipeline Behavior]
    D -- One service/client --> F[Decorator]
    B -- "Nothing varies, just needs collaborator" --> G[Plain DI]
    B -- "Choice of implementation needs runtime key" --> H[Factory/Resolver]
```

### 4. Strategy: Multiple Payment Methods / Battery Operations / Notification Channels

#### Example: Notification Channels

```mermaid
classDiagram
    class INotificationChannel {
        <<interface>>
        +Channel Channel
        +SendAsync(message, ct) DeliveryResult
    }
    class PushChannel
    class SmsChannel
    class EmailChannel
    class ChannelResolver {
        +For(channel) INotificationChannel
    }
    class SendNotificationHandler

    INotificationChannel <|.. PushChannel
    INotificationChannel <|.. SmsChannel
    INotificationChannel <|.. EmailChannel
    ChannelResolver --> INotificationChannel
    SendNotificationHandler --> ChannelResolver
```

```csharp
public interface INotificationChannel
{
    Channel Channel { get; }
    Task<DeliveryResult> SendAsync(OutboundMessage message, CancellationToken ct);
}

public class SendNotificationHandler
{
    private readonly ChannelResolver _channels;
    public async Task Handle(SendNotification cmd, CancellationToken ct)
    {
        var channel = _channels.For(cmd.Channel);
        var result = await channel.SendAsync(cmd.Message, ct);
        // record delivery result, decide on retry
    }
}
```

**Execution flow:**

```mermaid
sequenceDiagram
    participant H as Handler
    participant R as ChannelResolver
    participant S as SmsChannel
    participant P as SMS Provider
    H->>R: For(Sms)
    R-->>H: SmsChannel
    H->>S: SendAsync(msg)
    S->>P: HTTP POST
    P-->>S: 202 Accepted
    S-->>H: DeliveryResult.Accepted
```

**Why this is better than a switch:** adding WhatsApp = new class + registration. Retry settings, rate limits, and error mapping can differ per channel without bloating one method.

#### Example: Battery Operation Types

`OpenSlot`, `LockBattery`, `ReleaseBattery`, `RunDiagnostics`: each has different validation, hardware call, and compensation steps. Use a **handler per operation type** (a Strategy), resolved by `OperationType`.

```csharp
public interface IOperationExecutor
{
    OperationType Type { get; }
    Task<OperationResult> ExecuteAsync(OperationRequest request, CancellationToken ct);
}
```

### 5. When NOT to Use Strategy

- Two variants that will not grow and the branch is in a single place: use an `if`.
- Strategies that all share 90% of their code and differ in 2 lines: consider a template method or a parameter object.
- Creating an interface per class "just in case" with one implementation.

### 6. Factory vs. Strategy vs. Direct DI

| Scenario | Choose | Why |
|----------|--------|-----|
| One implementation, never changes | **Direct DI** | Simplest. |
| Implementation depends on **environment** (dev vs prod, feature flag) | **DI registration** (choose at startup) | Decision made once, not per request. |
| Implementation depends on **request data** (payment method) | **Strategy + Resolver/Factory** | Decision per call. |
| Object needs complex construction with parameters | **Factory** | Hide construction details. |
| Many algorithms, each pure | **Strategy** (resolver optional) | Easy to test each. |

> **Note:** a "Factory" and a "Resolver" often coexist with Strategy: the Factory *picks*, the Strategy *does*.

### 7. Application Services vs. Domain Services

| | Application Service / Handler | Domain Service |
|-|------------------------------|----------------|
| Does I/O? | **Yes** (through abstractions) | **No** (pure) |
| Knows about transactions? | Yes | No |
| Contains business rules? | Delegates to domain | Yes |
| Example | `FinishSwapHandler` | `PricingCalculator`, `SwapEligibilityPolicy` |
| Test style | Integration or mocked collaborators | Plain unit tests |

### 8. Pipeline Behaviors (Cross-Cutting Concerns for All Handlers)

Problem: every handler needs logging, validation, a transaction, and timing. Copy-pasting this is wrong.

```mermaid
flowchart LR
    Req[Command] --> L[Logging Behavior] --> V[Validation Behavior] --> T[Transaction Behavior] --> H[Handler]
    H --> T --> V --> L --> Res[Result]
```

```csharp
public class ValidationBehavior<TRequest, TResponse> : IPipelineBehavior<TRequest, TResponse>
    where TRequest : notnull
{
    private readonly IEnumerable<IValidator<TRequest>> _validators;
    public ValidationBehavior(IEnumerable<IValidator<TRequest>> validators) => _validators = validators;

    public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken ct)
    {
        var failures = (await Task.WhenAll(_validators.Select(v => v.ValidateAsync(request, ct))))
            .SelectMany(r => r.Errors).Where(f => f != null).ToList();
        if (failures.Count > 0) throw new ValidationException(failures);
        return await next();
    }
}
```

**Good candidates:** logging with correlation IDs, validation, transaction scope, performance timing, idempotency-key checking, authorization.

**Careful:**
- A transaction behavior that wraps **every** command, including read-only ones, wastes DB time. Apply only to commands.
- A retry behavior around a non-idempotent handler is dangerous (Part 7).
- Behaviors with hidden side effects make flow hard to follow. Keep them few and well-named.

### 9. Decorators

Add behavior around **one specific interface** without editing it.

```csharp
public class CachedStationClient : IStationClient
{
    private readonly IStationClient _inner;
    private readonly IMemoryCache _cache;
    public async Task<StationDto> GetAsync(Guid id, CancellationToken ct)
        => (await _cache.GetOrCreateAsync(id, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5);
            return await _inner.GetAsync(id, ct);
        }))!;
}
// Registration (Scrutor): services.Decorate<IStationClient, CachedStationClient>();
```

**Use decorators for:** caching, resilience (retry/circuit breaker), logging, metrics around **one** client. The handler remains unaware: it still calls `IStationClient`.

**Avoid:** stacking 5 decorators so nobody can tell what runs; order of decorators matters (cache outside of retry, not inside).

### 10. Performance & Failure Notes

- Strategy resolution via dictionary is O(1) and negligible.
- Pipeline behaviors add small per-request overhead; ignore unless measured.
- Decorator caching can serve stale data: define TTL.
- Failure: a missing strategy registration for a new enum value → runtime `NotSupportedException`. **Add a startup test** that every enum value has an implementation.

```csharp
[Fact]
public void Every_PaymentMethod_has_a_gateway()
{
    foreach (var m in Enum.GetValues<PaymentMethod>())
        Should.NotThrow(() => resolver.For(m));
}
```

---

