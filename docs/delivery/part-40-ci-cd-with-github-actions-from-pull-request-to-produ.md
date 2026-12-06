# Part 40 – CI/CD with GitHub Actions: From Pull Request to Production

> **Related deep dives:** [Part 39 – Scalability Levers, Config-Driven Design and the Technique → Benefit Matrix](../scalability/part-39-scalability-levers-config-driven-design-and-the-tech.md#part-39--scalability-levers-config-driven-design-and-the-technique--benefit-matrix), [Part 29 – Scalability, High Availability, Fault Tolerance and Single Points of Failure (with Docker Compose Labs)](../reliability/part-29-scalability-high-availability-fault-tolerance-and-si.md#part-29--scalability-high-availability-fault-tolerance-and-single-points-of-failure-with-docker-compose-labs), [Part 20 – Advanced Scalability & Capacity Engineering](../scalability/part-20-advanced-scalability-capacity-engineering.md#part-20--advanced-scalability--capacity-engineering)

## Architecture sketch

```arch
{
 "title": "From pull request to production",
 "nodes": [
  {
   "id": "d",
   "label": "Developer",
   "type": "client",
   "col": 0,
   "row": 1
  },
  {
   "id": "gh",
   "label": "GitHub\nPull Request",
   "type": "service",
   "col": 1,
   "row": 1
  },
  {
   "id": "ci",
   "label": "Actions CI\ntest + lint + scan",
   "type": "worker",
   "col": 2,
   "row": 0
  },
  {
   "id": "rv",
   "label": "AI + human\nreview",
   "type": "external",
   "col": 2,
   "row": 2
  },
  {
   "id": "rg",
   "label": "Docker registry\n(image by SHA)",
   "type": "queue",
   "col": 3,
   "row": 1
  },
  {
   "id": "ec",
   "label": "EC2\ndocker compose",
   "type": "service",
   "col": 4,
   "row": 1
  },
  {
   "id": "db",
   "label": "Postgres\n(not restarted)",
   "type": "db",
   "col": 4,
   "row": 2
  },
  {
   "id": "s3",
   "label": "S3\nassets",
   "type": "s3",
   "col": 4,
   "row": 0
  }
 ],
 "edges": [
  [
   "d",
   "gh",
   "push branch"
  ],
  [
   "gh",
   "ci",
   "checks"
  ],
  [
   "gh",
   "rv",
   "review"
  ],
  [
   "ci",
   "rg",
   "build once, push"
  ],
  [
   "rv",
   "rg",
   "merge"
  ],
  [
   "rg",
   "ec",
   "pull + up --no-deps"
  ],
  [
   "ec",
   "db"
  ],
  [
   "ec",
   "s3"
  ]
 ]
}
```




> **The mindset:** the pipeline is **the only door to production**. Make it fast on the way in (PR feedback in minutes), strict where it matters (guards), automatic where it's safe (build, test, deploy to staging), and **boringly reversible** (immutable images, rollback by redeploying the previous tag). Quality, security and operational safety should be *checks the pipeline enforces*, not habits people remember.

**Terms you must own:** CI, CD (delivery vs. deployment), workflow, event, job, step, runner, action, matrix, artifact, cache, environment, protection rule, required status check, branch protection/ruleset, CODEOWNERS, merge queue, OIDC, image tag/digest, SBOM, canary, rollback, expand/contract migration, DORA metrics.

---

## 40.1 CI vs. CD and the Whole Flow

| Term | Meaning |
|------|---------|
| **CI (continuous integration)** | Every change is built and tested automatically and often; main stays releasable |
| **Continuous delivery** | Every merge produces a deployable artifact; **a human approves** the production release |
| **Continuous deployment** | Every passing merge **deploys to production automatically** |

```mermaid
flowchart LR
    subgraph sg1["1 Pull request: fast feedback"]
        PR[Open PR] --> CI[Lint, build, tests,<br/>security scans, AI review]
        CI --> REV[Human review<br/>senior + CODEOWNERS]
    end
    subgraph sg2["2 Merge"]
        REV --> MQ[Auto-merge or merge queue<br/>re-test the merged result]
    end
    subgraph sg3["3 Build once"]
        MQ --> B[Build image tagged with git SHA<br/>push to registry, scan, SBOM]
    end
    subgraph sg4["4 Deploy"]
        B --> ST[Deploy to staging] --> SM[Smoke / e2e tests] --> APR{Approval gate}
        APR --> PRD[Deploy to production<br/>canary or rolling] --> VER[Post-deploy verification<br/>health + SLO check]
        VER -- fails --> RB[Automatic rollback to previous tag]
    end
```

---

## 40.2 GitHub Actions Building Blocks

| Concept | Meaning |
|---------|---------|
| **Workflow** | YAML file in `.github/workflows/` |
| **Event** | Trigger: `pull_request`, `push`, `workflow_dispatch`, `schedule`, `release` |
| **Job** | A set of steps on one runner; **jobs run in parallel** unless `needs:` orders them |
| **Step** | A shell command or an **action** (`uses:`) |
| **Runner** | The VM/container (GitHub-hosted or self-hosted) |
| **Matrix** | Run a job across variants (OS, .NET version, test shard) in parallel |
| **Artifact** | Files passed between jobs/workflows |
| **Cache** | Reuse dependencies (NuGet, npm, Docker layers) |
| **Environment** | Named target (staging, production) with **secrets, required reviewers, wait timers** |
| **Concurrency** | Group runs to cancel/queue duplicates (no two prod deploys at once) |
| **Permissions** | Least-privilege `GITHUB_TOKEN` scopes |
| **OIDC** | Short-lived cloud credentials without stored long-lived keys |
| **Reusable workflows / composite actions** | Share pipeline logic across repos |

---

## 40.3 The Pull-Request Pipeline (Fast, Parallel)

```mermaid
flowchart TD
    T[pull_request] --> J1[format + analyzers]
    T --> J2[build + unit tests matrix]
    T --> J3[integration tests<br/>service containers]
    T --> J4[CodeQL / SAST]
    T --> J5[dependency + secret scan]
    T --> J6[container build + Trivy scan<br/>no push]
    T --> J7[migration check]
    T --> J8[AI review agent advisory]
    J1 & J2 & J3 & J4 & J5 & J6 & J7 --> G[Required checks gate]
```
```yaml
# .github/workflows/ci.yml
name: CI
on:
  pull_request:
    branches: [main]
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true                       # new push cancels the older run
permissions:
  contents: read

jobs:
  quality:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with: { dotnet-version: '8.0.x', cache: true, cache-dependency-path: '**/packages.lock.json' }
      - run: dotnet restore --locked-mode
      - run: dotnet format --verify-no-changes                  # style gate
      - run: dotnet build -c Release --no-restore -warnaserror   # analyzers as errors
      - run: dotnet list package --vulnerable --include-transitive   # dependency audit (parse output to fail if needed)

  unit-tests:
    runs-on: ubuntu-latest
    strategy: { matrix: { shard: [1, 2, 3] } }                  # parallel test shards
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with: { dotnet-version: '8.0.x', cache: true, cache-dependency-path: '**/packages.lock.json' }
      - run: dotnet test tests/Unit --collect:"XPlat Code Coverage" --filter "Shard=${{ matrix.shard }}"

  integration-tests:
    runs-on: ubuntu-latest
    services:                                                    # real dependencies as containers
      postgres: { image: 'postgres:16', env: { POSTGRES_PASSWORD: pass }, ports: ['5432:5432'],
                  options: --health-cmd pg_isready --health-interval 5s --health-retries 10 }
      redis:    { image: 'redis:7', ports: ['6379:6379'] }
      rabbit:   { image: 'rabbitmq:3', ports: ['5672:5672'] }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with: { dotnet-version: '8.0.x' }
      - run: dotnet test tests/Integration
        env:
          ConnectionStrings__Postgres: Host=localhost;Database=postgres;Username=postgres;Password=pass
          Redis__Connection: localhost:6379
          Rabbit__Host: localhost

  codeql:
    runs-on: ubuntu-latest
    permissions: { security-events: write, contents: read }
    steps:
      - uses: actions/checkout@v4
      - uses: github/codeql-action/init@v3
        with: { languages: csharp }
      - uses: github/codeql-action/autobuild@v3
      - uses: github/codeql-action/analyze@v3

  secrets-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: gitleaks/gitleaks-action@v2
        env: { GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}' }

  image-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: docker build -t swaps-api:pr .
      - uses: aquasecurity/trivy-action@master            # pin to a version/SHA in real use
        with: { image-ref: 'swaps-api:pr', severity: 'CRITICAL,HIGH', exit-code: '1' }

  migrations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with: { dotnet-version: '8.0.x' }
      - run: dotnet tool restore
      - run: dotnet ef migrations has-pending-model-changes --project src/Swaps.Data   # model and migrations in sync
```
(Verify action versions and flags against current documentation, and **pin third-party actions to a full commit SHA** in real pipelines.)

---

## 40.4 Guards: Quality and Safety Gates and How to Create Them

| Guard | What it prevents | How to implement |
|-------|------------------|------------------|
| **Required status checks** | Merging with failing build/tests/scans | Branch protection or **rulesets** → "Require status checks" (select jobs) |
| **Required reviews + CODEOWNERS** | Unreviewed or wrong-owner changes | `CODEOWNERS` file (e.g., `/db/migrations/ @data-team`, `/src/payments/ @payments-leads`) + "Require review from Code Owners" |
| **Dismiss stale approvals / require up-to-date branch** | Approving code that later changed | Branch protection settings |
| **Merge queue** | "Green PR + green main ≠ green merged result" | Enable merge queue; run CI on `merge_group` event |
| **Signed commits / linear history** | Untraceable history | Rulesets |
| **Static analysis as errors** | Bug classes, nullability, security smells | Roslyn analyzers `-warnaserror`, SonarQube/SonarCloud quality gate |
| **Coverage threshold (carefully)** | Untested new code | Check coverage on changed lines, not a global vanity number |
| **Migration guard** | Unsafe schema changes | Path-based CODEOWNERS + lint/check job (no destructive DDL in one step; expand/contract) |
| **API/contract guard** | Breaking public APIs/events | OpenAPI diff / schema compatibility check |
| **Secret scanning + push protection** | Leaked credentials | GitHub secret scanning, gitleaks |
| **Dependency review / vulnerability audit** | Vulnerable/licensed-wrong packages | `dependency-review-action`, `dotnet list package --vulnerable` |
| **Container scan, SBOM, signing** | Vulnerable/unknown images | Trivy/Grype, `docker/build-push-action` SBOM+provenance, cosign |
| **Environment protection rules** | Unreviewed production deploys | Environments → required reviewers, wait timer, restrict to `main` |
| **Concurrency group on deploy** | Two deploys racing | `concurrency: group: deploy-prod`, `cancel-in-progress: false` |
| **Least-privilege tokens and OIDC** | Stolen long-lived keys | `permissions:` minimal, cloud role assumed via OIDC |
| **Pinned actions (SHA)** | Supply-chain attacks | Pin + Dependabot for updates |
| **Timeouts and runner limits** | Hung jobs wasting minutes | `timeout-minutes` on jobs |

---

## 40.5 What Runs After Review: Merge, Build, Deploy

```mermaid
sequenceDiagram
    participant D as Developer
    participant GH as GitHub
    participant CI as CI workflow
    participant R as Registry
    participant ST as Staging
    participant PR as Production
    D->>GH: open PR
    GH->>CI: run PR checks (parallel jobs)
    CI-->>GH: required checks green
    GH->>GH: senior review approves + CODEOWNERS ok
    GH->>GH: auto-merge enabled, merge queue re-tests merge result
    GH->>CI: push to main triggers CD workflow
    CI->>R: build image once, tag git SHA, scan, push
    CI->>ST: deploy that exact image
    CI->>ST: smoke and e2e tests
    GH->>GH: environment approval for production
    CI->>PR: deploy same image (canary or rolling)
    CI->>PR: verify health and SLO signals
    alt verification fails
        CI->>PR: roll back to previous image tag
    end
```
**Key principle: build once, promote the same artifact.** Staging and production run the **identical image (same digest)**; only **configuration (environment variables/secrets)** differs. Never rebuild per environment.

### Auto-merge
Enable **auto-merge** on a PR: GitHub merges automatically once required reviews and checks pass. Pair it with a **merge queue** so the merged result is tested before landing.

---

## 40.6 Parallelism in Pipelines

```mermaid
flowchart LR
    S[checkout + restore cache] --> A[lint]
    S --> B[unit tests shard 1]
    S --> C[unit tests shard 2]
    S --> D[integration tests]
    S --> E[security scans]
    A & B & C & D & E --> F[build image]
    F --> G[deploy staging]
    G --> H[e2e tests]
    G --> I[perf smoke]
    H & I --> J[approval + deploy prod]
```
| Can run in parallel | Must be sequential |
|---------------------|--------------------|
| Lint, unit tests (sharded), integration tests, SAST, secret/dependency scans, image scan | Build image **after** checks pass (or build in parallel and gate the push) |
| Frontend and backend builds | **DB migration before app rollout** |
| E2E suites and perf smoke on staging | Production deploy **after** staging verification and approval |
| Multi-region deploy *after* the first region verifies | Rollback decision after verification |
Speed levers: **cache** NuGet/npm/Docker layers, **matrix sharding**, `paths:` filters (skip backend jobs for docs-only changes), cancel superseded runs, small fast **required** set with slower **nightly** extras.

---

## 40.7 Docker Image to a Registry

```dockerfile
# Multi-stage build, small non-root runtime image
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY *.sln ./
COPY src/Swaps.Api/*.csproj src/Swaps.Api/
RUN dotnet restore
COPY . .
RUN dotnet publish src/Swaps.Api -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Swaps.Api.dll"]
```
```yaml
# .github/workflows/cd.yml  (build + push job)
name: CD
on:
  push:
    branches: [main]
permissions:
  id-token: write          # OIDC to AWS
  contents: read
  packages: write

jobs:
  build:
    runs-on: ubuntu-latest
    outputs:
      image: ${{ steps.meta.outputs.tags }}
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - uses: aws-actions/configure-aws-credentials@v4          # no stored keys: OIDC role
        with: { role-to-assume: 'arn:aws:iam::<ACCOUNT>:role/gha-ecr-push', aws-region: eu-central-1 }
      - id: ecr
        uses: aws-actions/amazon-ecr-login@v2
      - id: meta
        uses: docker/metadata-action@v5
        with:
          images: ${{ steps.ecr.outputs.registry }}/swaps-api
          tags: |
            type=sha,format=long                                 # immutable tag = git SHA
            type=raw,value=main-latest                           # convenience only; deploy by SHA
      - uses: docker/build-push-action@v6
        with:
          context: .
          push: true
          tags: ${{ steps.meta.outputs.tags }}
          cache-from: type=gha
          cache-to: type=gha,mode=max
          provenance: true
          sbom: true
```
| Practice | Reason |
|----------|--------|
| **Tag with the git SHA** (immutable); deploy **by tag/digest**, never `latest` | Reproducible deploys and rollbacks |
| **Multi-stage, minimal, non-root image** | Smaller attack surface and faster pulls |
| **Registry choice:** GHCR (simple with GitHub), **ECR** (native for AWS + EC2/ECS), Docker Hub | Pull speed and IAM integration |
| **Scan** (Trivy/Grype) and **SBOM/provenance**; optionally **sign** (cosign) | Supply-chain safety |
| **Lifecycle policy** in the registry | Old images don't accumulate |
| **Build cache** (`type=gha`, registry cache) | Faster builds |

---

## 40.8 Deploying to EC2 with Docker Compose Without Touching the Database

### The Layout on the Server
```yaml
# /opt/swaps/docker-compose.yml  (lives on the EC2 host)
services:
  postgres:
    image: postgres:16
    volumes: [pgdata:/var/lib/postgresql/data]     # data lives in a NAMED VOLUME, separate from containers
    restart: unless-stopped
  redis:
    image: redis:7
    restart: unless-stopped
  api:
    image: ${REGISTRY}/swaps-api:${API_TAG}         # the ONLY thing a deploy changes
    env_file: [/opt/swaps/app.env]                  # tuning knobs by environment variable (Part 39)
    depends_on: [postgres, redis]
    healthcheck: { test: ["CMD","curl","-f","http://localhost:8080/health/ready"], interval: 5s, retries: 10 }
    restart: unless-stopped
  nginx:
    image: nginx:1.27
    ports: ["80:80","443:443"]
    depends_on: [api]
volumes: { pgdata: {} }
```
### The Key Commands
```bash
# On the server (run by the pipeline via SSM or SSH)
cd /opt/swaps
export REGISTRY=<account>.dkr.ecr.eu-central-1.amazonaws.com API_TAG=<git-sha>
aws ecr get-login-password | docker login --username AWS --password-stdin $REGISTRY

docker compose pull api                               # fetch only the new image
docker compose run --rm api dotnet Swaps.Api.dll --migrate   # (optional) one-shot migration step BEFORE swapping the app (expand/contract!)
docker compose up -d --no-deps api                    # recreate ONLY the api service; DB/Redis untouched
docker compose ps && curl -f http://localhost/health/ready   # verify
```
| Rule | Why the DB is safe |
|------|--------------------|
| `up -d --no-deps api` | Compose recreates **only** the named service; `--no-deps` stops it from touching dependencies |
| Compose only recreates services whose **image/config changed** | `postgres` is unchanged → left running |
| Data in a **named volume**; **never** run `docker compose down -v` | Volumes survive container recreation; `-v` deletes them |
| Don't use `--force-recreate` on the DB | Avoid needless restarts |
| Pin DB image/version separately and change it deliberately | DB upgrades are their own planned operation |
| Migrations are **backward-compatible** (expand/contract) | Old and new app versions both work during rollout and rollback |

### Zero-Downtime Rollout of the App
`up -d --no-deps api` briefly stops the old container. For no downtime: run **two app instances behind nginx/Traefik**, replace them **one at a time** after the new one is healthy (the community tool *docker-rollout* automates this for Compose), or use **blue/green** (`api_blue`, `api_green` + nginx upstream switch + reload). Pair with **graceful shutdown** and **readiness** so in-flight requests finish.

### Triggering the Deploy from GitHub Actions
```yaml
  deploy-staging:
    needs: build
    runs-on: ubuntu-latest
    environment: staging                                         # secrets + (optional) reviewers
    concurrency: { group: deploy-staging, cancel-in-progress: false }
    steps:
      - uses: aws-actions/configure-aws-credentials@v4
        with: { role-to-assume: 'arn:aws:iam::<ACCOUNT>:role/gha-deploy-staging', aws-region: eu-central-1 }
      - name: Deploy via SSM (no SSH keys, no open port 22)
        run: |
          CMD_ID=$(aws ssm send-command --document-name "AWS-RunShellScript" \
            --targets "Key=tag:Env,Values=staging" \
            --parameters 'commands=["cd /opt/swaps && ./deploy.sh ${{ github.sha }}"]' \
            --query "Command.CommandId" --output text)
          aws ssm wait command-executed --command-id "$CMD_ID" --instance-id "$INSTANCE_ID"
      - name: Smoke test
        run: curl -fsS https://staging.example.com/health/ready

  deploy-prod:
    needs: deploy-staging
    runs-on: ubuntu-latest
    environment: production                                      # required reviewers = manual approval gate
    concurrency: { group: deploy-prod, cancel-in-progress: false }
    steps:
      - run: echo "same flow with the production role/targets; verify, and roll back on failure"
```
`deploy.sh` should: login → pull the **SHA tag** → migrate (if any) → `up -d --no-deps api` → wait for health → **on failure, redeploy the previous tag** and exit non-zero.

### Rollback
Because images are immutable and tagged, **rollback = redeploy the previous tag** (keep the last N tags). The DB stays compatible because migrations followed expand/contract. For behavior-only problems, **flip the feature flag or config knob** (Part 39) instead of redeploying.

---

## 40.9 Where S3 Fits

```mermaid
flowchart LR
    GH[GitHub Actions<br/>OIDC role] --> FE[Build Angular app]
    FE -->|aws s3 sync dist/ --delete| S3[(S3 bucket<br/>static front end)]
    S3 --> CF[CloudFront CDN]
    GH -->|invalidate index.html| CF
    GH -->|upload compose + env bundles| S3B[(S3: release bundles)]
    EC2[EC2 deploy.sh] -->|download bundle| S3B
    TF[Terraform] --> S3T[(S3: remote state with locking)]
    DB[(PostgreSQL WAL + backups)] --> S3W[(S3: archive, lifecycle to cold tiers)]
```
| Use of S3 | How |
|-----------|-----|
| **Static front end hosting** | `ng build` → `aws s3 sync dist/ s3://bucket --delete`; long cache headers for hashed assets, `no-cache` for `index.html`; CloudFront invalidation on deploy |
| **Release bundles/config** | Upload `docker-compose.yml`, versioned config; EC2 pulls the bundle matching the release SHA |
| **Terraform remote state** | State in S3 with locking, access limited to the pipeline role |
| **Backups and WAL archive** | PostgreSQL base backups and WAL archiving for PITR; lifecycle rules |
| **Build artifacts/logs/SBOMs** | Retention and audit |
```yaml
  deploy-frontend:
    runs-on: ubuntu-latest
    permissions: { id-token: write, contents: read }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm ci && npm run build -- --configuration production
      - uses: aws-actions/configure-aws-credentials@v4
        with: { role-to-assume: 'arn:aws:iam::<ACCOUNT>:role/gha-frontend-deploy', aws-region: eu-central-1 }
      - run: aws s3 sync dist/app s3://my-frontend-bucket --delete --cache-control "public,max-age=31536000,immutable" --exclude index.html
      - run: aws s3 cp dist/app/index.html s3://my-frontend-bucket/index.html --cache-control "no-cache"
      - run: aws cloudfront create-invalidation --distribution-id ${{ vars.CF_DIST_ID }} --paths "/index.html"
```

---

## 40.10 Putting an AI Review Agent in the Pipeline

An AI agent is a **reviewer that never gets tired**, not an approver. Use it for **advisory** feedback (bugs, security smells, missing tests, risky patterns, PR summaries) while **humans and required checks remain the gates**.

```yaml
# .github/workflows/claude-review.yml  (based on the official Claude Code GitHub Action docs: verify current inputs)
name: AI Review
on:
  pull_request:
    types: [opened, synchronize]
    paths: ['src/**', '!**/*.md']                    # only when code changes
concurrency: { group: ai-review-${{ github.ref }}, cancel-in-progress: true }
jobs:
  review:
    if: github.event.pull_request.draft == false
    runs-on: ubuntu-latest
    permissions: { contents: read, pull-requests: write }   # least privilege
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 1 }
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          prompt: |
            Review this pull request for correctness, security, concurrency and data-access problems
            (N+1 queries, missing timeouts, non-idempotent retries, unbounded memory). Be concise.
```
| Guidance | Reason |
|----------|--------|
| Quick setup: run `/install-github-app` in Claude Code, or add the workflow and the `ANTHROPIC_API_KEY` secret manually | Official setup path (see Appendix B) |
| Also supports **`@claude` mentions** in PR/issue comments for on-demand review or changes | Interactive use |
| Start **advisory** (not a required check); promote only if reliable | Avoid blocking on non-deterministic output |
| Give it **no production secrets**; `permissions` minimal; treat PR content as **untrusted input** (prompt injection) | Security |
| Use **path filters, skip drafts, `concurrency`** | Cost control |
| Add **specialized prompts** for sensitive paths (auth, payments, migrations) | Better signal |
| Keep deterministic tools (analyzers, tests, CodeQL) as the **enforced** gates | Reliability |

---

## 40.11 Pipeline Hygiene and Metrics
- **Secrets:** environment-scoped, never echoed; prefer **OIDC** and short-lived credentials.
- **Supply chain:** pin actions by SHA, Dependabot for updates, restrict allowed actions.
- **Flaky tests:** quarantine and fix; a flaky required check destroys trust.
- **Speed budget:** required PR checks in a few minutes; slow suites nightly.
- **Observability of the pipeline:** track **DORA metrics**: deployment frequency, lead time for changes, change failure rate, time to restore.
- **Release records:** tag releases, generate changelogs, link deploys to commits/incidents.

## 40.12 Database Migrations in CD (Never Break Rollback)
1. **Expand:** add nullable column/table/index (`CONCURRENTLY`), deploy migration **before** the app.
2. **Deploy app** that works with old and new schema; **dual-write/backfill** in batches.
3. **Switch reads** (flag), verify.
4. **Contract** in a later release: drop old structures.
Never ship a migration that makes the **previous app version** fail, or rollback becomes impossible.

## 40.13 Checklist
- **PR:** parallel checks (format, build, tests, SAST, secrets, dependency, image scan, migration check) required; CODEOWNERS and senior review enforced?
- **Merge:** auto-merge + merge queue; only `main` deploys?
- **Build once:** immutable SHA-tagged image, scanned, SBOM; promoted unchanged to staging then production?
- **Deploy:** only the app service changes (`--no-deps`); DB in a named volume; migrations backward-compatible; health-gated; automatic rollback?
- **Guards:** environment approvals, concurrency groups, OIDC, least privilege, pinned actions?
- **Config:** behavior tuned by environment variables/flags, not rebuilds (Part 39)?
- **AI/automation:** advisory, least-privilege, cost-controlled; deterministic checks remain the gates?

---

