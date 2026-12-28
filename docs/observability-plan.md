# OmniCodeSpace — Observability Implementation Plan

## 1. Vision

Introduce **Observability** as a top-level section in OmniCodeSpace, connecting software development activity with measurable runtime outcomes.

Grafana remains responsible for telemetry storage, querying, visualization and alerting. OmniCodeSpace connects that information to projects, Git commits, agent runs, models and development costs.

The central question becomes:

**Does spending more on an AI model produce better-performing software?**

## 2. User interface

Add Observability alongside the existing navigation tabs, reusing the project selector and current design system.

```text
Observability

  Overview | Changes | Benchmarks | Models | Investigations | Settings

  Project      [ Selected project ▼ ]
  Environment  [ Development      ▼ ]
  Period       [ Last 7 days      ▼ ]

  Response time     Error rate      Throughput      Memory
  142 ms            0.3%            284 req/s       312 MB
  ↓ 18%             ↓ 0.2 pp        ↑ 12%           ↑ 4%

  Recent changes
  ─────────────────────────────────────────────────────────
  Commit    Agent     Model       Latency    Errors   Cost
  a83bc12   Codex     Model A     -18%       -0.2 pp  $2.40
  f19ed45   Claude    Model B      +7%        0.0 pp  $0.65

  [View in Grafana]                 [Compare changes]
```

Illustrative data only.

| Tab | Responsibility |
|---|---|
| Overview | Runtime health, recent changes and regressions |
| Changes | Commit and agent attribution |
| Benchmarks | Reproducible performance comparisons |
| Models | Cost versus measured software quality |
| Investigations | Runtime issues, proposed fixes and verification |
| Settings | Grafana connection and project mappings |

## 3. Implementation phases

### Phase 1 — Grafana integration

**Goal:** Establish read-only connectivity.

- [ ] Add Observability navigation and Settings.
- [ ] Implement a server-side Grafana Cloud Metrics client.
- [ ] Configure the endpoint, instance ID and dedicated `metrics:read` token.
- [ ] Add connection testing, timeout handling and connection status.
- [ ] Support direct links to Grafana dashboards with selected time ranges.
- [ ] Keep credentials out of browser responses, agent environments, Git and public snapshots.

Use the [Grafana Cloud Metrics HTTP API](https://grafana.com/docs/grafana-cloud/send-data/metrics/metrics-prometheus/query-http-api/). Existing coding-agent telemetry remains independently accessible through [Grafana Coding Agents](https://grafana.com/docs/grafana-cloud/observe-and-act/agent-observability/observe-and-troubleshoot/coding-agents/).

**Done when** OmniCodeSpace can validate its connection and retrieve existing metrics without write permissions.

### Phase 2 — Project observability

**Goal:** Connect OmniCodeSpace projects to existing telemetry.

- [ ] Map each project to Grafana services, environments and dashboards.
- [ ] Implement the Overview tab.
- [ ] Display aggregated runtime measurements and changes over time.
- [ ] Add time filtering and manual refresh.
- [ ] Distinguish missing telemetry, connection failures and zero activity.
- [ ] Provide synthetic fixtures for development and testing.

Initial measurements:

| Metric | Purpose |
|---|---|
| P50 / P95 / P99 latency | Response performance |
| Requests per second | Throughput |
| Error rate | Reliability |
| CPU usage | Processing efficiency |
| Memory usage | Resource efficiency |

Keep detailed charts, logs and traces in Grafana.

**Done when** a project can display runtime results through configuration alone.

### Phase 3 — Git and agent attribution

**Goal:** Establish which code changes correspond to runtime results.

- [ ] Reuse existing agent run IDs, worktrees, base commits and session usage.
- [ ] Record the resulting commit or immutable working-tree fingerprint.
- [ ] Introduce deployment records linking revisions, environments and deployment times.
- [ ] Match telemetry against deployment windows.
- [ ] Add bidirectional navigation between Observability, Tracks, Roster and Reports.
- [ ] Mark ambiguous attribution, overlapping deployments and missing model information.

Each attributed result should connect:

```text
Project
  └── Agent run
       ├── Agent, model and reasoning effort
       ├── Development cost
       ├── Base revision
       ├── Result revision
       └── Deployment
            ├── Environment
            ├── Runtime measurements
            └── Grafana evidence
```

A commit timestamp alone cannot establish when code started running.

**Done when** users can select a regression and identify the associated revision, contributing runs and supporting evidence.

### Phase 4 — Reproducible benchmarks and model comparison

**Goal:** Measure whether code changes improve software performance and justify their development cost.

Implement two separate comparison modes, as agreed.

#### A. Historical comparisons

Analyze naturally occurring development activity.

- Compare runtime measurements before and after deployment.
- Identify improvements and regressions.
- Group results by agent, model, project and task category.
- Label these results as observational evidence.

#### B. Controlled model trials

Run different models against identical development tasks.

- Start from the same Git revision and task description.
- Use isolated worktrees and equivalent permissions.
- Apply identical acceptance tests and benchmark workloads.
- Control hardware, runtime configuration, datasets and warm-up.
- Alternate execution order and perform at least five measured repetitions per candidate.
- Record failed implementations and their costs.
- Require explicit approval of trial budgets before launching paid runs.

Use [Grafana k6](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/) as the initial HTTP benchmark runner. Keep benchmark definitions versioned and independent of candidate changes.

#### Model comparison view

| Measurement | Model A | Model B |
|---|---:|---:|
| Development cost | $0.80 | $3.20 |
| Tests passed | 100% | 100% |
| P95 latency improvement | 8% | 31% |
| Throughput improvement | 5% | 24% |
| Memory reduction | 3% | 12% |
| Improvement per dollar | 10 pp/$ | 9.69 pp/$ |

Illustrative results.

Report absolute improvements, cost efficiency, sample size, variability and success rate separately. Distinguish actual costs from estimated costs. Exclude unknown costs from cost-efficiency calculations.

Keep these results separate from the existing external Coding Agent Ranking.

**Done when** users can determine which model produced the fastest correct implementation, which delivered the best value and how reliable that conclusion is.

### Phase 5 — Agent investigation tools

**Goal:** Give coding agents structured access to runtime evidence.

Introduce restricted tools through OmniCodeSpace.

| Tool | Purpose |
|---|---|
| `get_runtime_metrics` | Retrieve scoped runtime measurements |
| `get_regressions` | Identify performance deterioration |
| `compare_revisions` | Compare two revisions |
| `get_related_runs` | Find associated development activity |
| `get_benchmark_results` | Retrieve reproducible measurements |
| `request_benchmark` | Request an approved verification run |

- [ ] Restrict queries to the selected project and approved metrics.
- [ ] Supply sanitized evidence through the existing agent launcher.
- [ ] Keep Grafana credentials inaccessible to agents.
- [ ] Reuse Reports for findings and verification results.
- [ ] Require evidence for claims that a performance issue was fixed.

**Done when** an agent can investigate a regression, propose a fix and verify the outcome through OmniCodeSpace.

### Phase 6 — Automated investigation

**Goal:** Detect regressions and investigate them automatically while preserving human control.

```text
Regression detected
        │
        ▼
Collect runtime evidence
        │
        ▼
Identify related commits and agent runs
        │
        ▼
Launch read-only investigation
        │
        ▼
Prepare isolated candidate fix
        │
        ▼
Run tests and benchmarks
        │
        ▼
Present findings and measured improvements
        │
        ▼
Human review and merge decision
```

- [ ] Add opt-in regression rules per project.
- [ ] Poll approved Grafana measurements.
- [ ] Deduplicate incidents and enforce cooldowns.
- [ ] Introduce configurable investigation budgets and concurrency limits.
- [ ] Reuse existing isolated worktrees, run reviews and notifications.
- [ ] Require human approval before applying or merging changes.
- [ ] Invalidate approval if the reviewed revision changes.

Automation defaults to disabled. Automatic merging remains prohibited.

**Done when** a regression can produce a verified candidate fix awaiting human review.

## 4. Technical architecture

```text
                     OmniCodeSpace
 ┌──────────────────────────────────────────────┐
 │              Observability UI                │
 ├──────────────────────────────────────────────┤
 │              Observability API               │
 ├─────────────┬───────────────┬────────────────┤
 │ Grafana     │ Attribution   │ Benchmark      │
 │ client      │ and history   │ runner         │
 ├─────────────┴───────────────┴────────────────┤
 │ Existing Git, Runs, Sessions and Reports     │
 └──────────────────────┬───────────────────────┘
                        │ Read-only
                        ▼
                     Grafana
              Metrics, logs and traces
```

Follow the existing React, TypeScript and Node architecture.

- Add `src/Observability.tsx` as the section entry point.
- Introduce focused server modules under `server/observability/` as each phase requires.
- Extend `server/api.ts` with `/api/observability/*` routes, reusing project validation and protected write requests.
- Store mappings, deployment records, benchmark summaries and investigations locally alongside existing Omni metadata.
- Keep raw telemetry in Grafana.
- Hide Observability from the public GitHub Pages snapshot.

Introduce five core record types incrementally: `ObservabilityConfig`, `Deployment`, `RuntimeComparison`, `BenchmarkResult` and `Investigation`.

No additional database required initially.

## 5. Delivery and verification

| Milestone | Phases | Deliverable |
|---|---|---|
| MVP | 1–2 | Connected runtime overview |
| Attribution | 3 | Runtime results linked to code and agents |
| Model evaluation | 4 | Measured performance versus development cost |
| Agent assistance | 5 | Evidence-based runtime investigations |
| Automation | 6 | Verified fixes awaiting human approval |

Each phase must pass type checking, relevant automated tests and desktop/mobile UI verification before advancing.

Test credential isolation, unavailable Grafana services, incorrect attribution, inconsistent benchmark environments, failed correctness checks, missing costs and unauthorized automation.

**Recommended priority:** Deliver phases 1–3 as the foundation. Phase 4 is the differentiating feature.

**Scope:** OmniCodeSpace only. Application instrumentation and changes to other repositories are deferred. Grafana Cloud is the initial integration target, with live connectivity still unverified.
