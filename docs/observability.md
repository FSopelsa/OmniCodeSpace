# Observability

Open **Observability** in the local app and select a project. The public Pages copy has no Observability tab. Project data lives in the project's Git metadata under `omni/observability.json`. Raw series stay in Grafana. Run reports and investigation prompts can include a summary of the relevant measurements.

## Connect Grafana Cloud Metrics

Give the Omni server process these environment variables before starting `npm.cmd run dev`. Keep them out of source control, Vite client variables, shared shell profiles and agent configuration.

- `OMNI_GRAFANA_ENDPOINT` is the Cloud Portal **query** endpoint, such as `https://prometheus-us-central1.grafana.net/api/prom`.
- `OMNI_GRAFANA_INSTANCE` is the numeric metrics instance ID.
- `OMNI_GRAFANA_TOKEN` is a dedicated access policy token with only `metrics:read` for the intended stack.

Restart the server after changing credentials. **Settings** tests the read API with a constant query. This test cannot prove a token lacks additional privileges. Check the policy in Grafana. The server rejects redirects and waits up to eight seconds per query. See [Grafana Cloud Metrics authentication](https://grafana.com/docs/grafana-cloud/send-data/metrics/metrics-prometheus/query-http-api/).

Set the exact service and environment label values. Saving the same environment updates its mapping. Enter a different environment to add one. Use a Grafana Cloud dashboard link without secrets. Its existing dashboard variables are preserved. For a different Prometheus schema, expand **Prometheus labels and metrics**. Supply the histogram name without the `_bucket` and `_count` suffixes. The defaults use a classic seconds histogram, a status label for HTTP 5xx, a CPU seconds counter and a resident memory gauge in bytes. CPU is expressed as percent of one core. The overview compares equal adjacent periods. A missing series or undefined quantile is unavailable. A measured zero stays zero.

## Attribute changes

Record the **actual deployment time** in local time in Changes. Choose a commit or a completed run fingerprint. Supply an end time for overlapping rollouts. Otherwise the next deployment ends the preceding window. Each side of the comparison spans up to one hour, limited by available deployment history and the selected period. A change in request mix can change throughput or latency independently of code.

Only exact result matches from completed runs in this project before the deployment count. Older runs without a saved result, squash merges and cherry-picks can have no match. The Models view excludes uncertain matches. Enter actual or estimated development cost when recording the deployment. Unknown or zero spend yields no efficiency score. A positive P95 gain means lower latency. SD is sample standard deviation. Repetitions measure variability within this workload, not model success on unrelated tasks.

## Controlled benchmarks

Install k6 on PATH or point `OMNI_K6` at its executable. Each project using trials needs a trusted, committed `.omni/benchmark.mjs` at its base revision. See [the synthetic harness](../test/fixtures/benchmark.mjs). Omni reads this module from Git and runs it from stdin with the candidate folder as the working directory. Define these functions at module scope.

- `test()` runs the same acceptance tests against the checkout and throws on failure. Keep the tests and dataset in this pinned harness. Load candidate code from the working directory.
- `serve()` starts that checkout's HTTP server on `127.0.0.1`, port 0. Return the listening Node server. A GET of `/` must return HTTP 200. Keep startup and tests within the runner timeout of 45 seconds including load generation.

Use only trusted projects on an isolated test machine. The harness and candidate execute locally as the server user. A worktree isolates files and branches but provides no OS sandbox. Keep credentials and production data off that machine. The harness gets a minimal environment. It must not require a separate installation step or modify tracked and untracked source files.

The [versioned workload](../server/observability/http.k6.js) performs five warm-up requests, then [constant arrival rate](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/) at 10 requests/second for two seconds. Five rounds alternate forward and reverse order across the baseline and candidates. Each round restarts the server and reruns acceptance tests. HTTP errors, dropped iterations, revision changes and changed control settings invalidate results. Memory is the sampled peak RSS of the Node harness process. The offered rate limits measured throughput. Avoid unrelated load on the machine.

A trial launches two models from one tool with one task and base commit. Claude Code splits the approved budget equally using [its estimated API budget](https://code.claude.com/docs/en/cli-reference). Actual billing can exceed it. Codex requires approval for two launches and has no dollar cap here. Missing costs remain unknown. No trial runs automatically from the Models view.

## Investigations and human review

Investigations start with a read-only run on the deployed commit. The prompt includes scoped results. Authorized tools can POST JSON to `$OMNI_API/observability/tool` with `run` from `OMNI_RUN`, `key` from `OMNI_ASK_KEY`, and one approved `name`. The available names are `get_runtime_metrics`, `get_regressions`, `compare_revisions`, `get_related_runs`, `get_benchmark_results` and `request_benchmark`. The run can access only its evidence. A request records intent. It grants no permission to run tests or spend money.

Open Reports for findings. Approve an isolated candidate and then a benchmark. Only passing tests and lower mean P95 over five rounds against the deployed baseline qualify for review. Review the diff before approving the exact fingerprint. Changing the work invalidates approval. Merge manually.

Automation starts disabled. Enabling it authorizes bounded Claude Code investigations and local verification for one environment per project during this server session. Every minute it checks the newest deployment between 1 and 60 minutes old. It skips duplicates, applies a cooldown, and reserves one incident from the approved count before launching. The budget splits equally across review and candidate. Missing review cost or a review over budget stops the candidate. A changed harness requires renewed approval. Disable automation to prevent subsequent steps. Stop an active agent in Roster. Restarting clears the rule. Automated merging is unavailable.

## Verification

Run `npm.cmd run check` and `node --test test/observability*.test.ts`. Set `OMNI_K6` to run the optional loopback and automation tests. These use disposable Git repositories, simulated agent responses and synthetic metrics. They do not need Grafana credentials or a paid model.
