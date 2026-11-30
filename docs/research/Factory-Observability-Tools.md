## Revised for your use case: monitoring an AI dev factory on GitHub

[Best AI Agent Observability Tools 2026](https://resources.rework.com/tools/ai-agents/best-ai-agent-observability-tools-2026)

The article covers tools for instrumenting **agent code you write**. In your factory, the agents are most likely off-the-shelf coding agents: Claude Code, Copilot, or GitHub Agentic Workflows running in Actions. You can't add spans to their internals. You can only collect what they emit, plus what GitHub records about the results. Below I've assumed Claude Code is one of your agents. Swap in whichever you use.

### 1) Summary

The article's core advice still holds: trace every step, plan for evals early, stay portable with OTel, and expect costs to scale with ingestion. But most of its 13 tools are the wrong fit for you. What you need is one general-purpose OTel backend. It should take agent metrics and events, CI workflow traces, and later your production Axum/Solid telemetry, with GitHub outcome data (PRs, CI results, reviews) acting as your evaluation layer.

### 2) The three most relevant takeaways

1. **"Trace every step" now means the agent session plus the CI pipeline.** Claude Code exports metrics (time series), logs/events, and optionally traces (beta) over OTLP, Prometheus, or the console. Its events cover each tool call, with fields like `tool_name`, `success`, `duration_ms`, plus accept/reject decisions. CI runs can be exported separately as traces. For example, actions like `otel-cicd-action` export Github CI/CD workflows to any endpoint compatible with OpenTelemetry.
2. **Your evals already exist: CI, tests, and PR outcomes.** The article's gap between observability and evaluation becomes: "I can see what the agent did, but was the PR any good?" Your ground truth is cargo test, Playwright, CI passing on the first try, how many review rounds a PR needs, merge rate, and reverts. An AI reviewer is your "LLM-as-judge." The article's warning applies: don't treat it as ground truth, and spot-check it yourself.
3. **Ingestion cost is a bigger risk here.** The article's estimate of 10–20 spans per run is for app agents. A coding-agent session can run dozens to hundreds of tool calls (that's my estimate, not the article's). With tracing on, a few parallel agents can use up a per-span free tier quickly. Start with metrics and events, and turn on traces deliberately.

### 3) What this means for your role

You're the operator of a pipeline, so you need answers to three questions: **what did it cost, where did it stall or fail, and was the output acceptable?** That maps to three data sources:

| Layer         | Source                   | Key signals                                                                                                    |
| ------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Agent session | Claude Code OTel         | `claude_code.cost.usage`, `token.usage`, `tool_result` success/failure, `api_error`, `code_edit_tool.decision` |
| Pipeline      | Workflow-run OTel export | job durations, failures, queue time, retries                                                                   |
| Outcome       | GitHub API (`gh`)        | PR merge rate, first-try CI pass, review rounds, reverts, time from issue to merge                             |

The agent and pipeline layers can be linked. Non-interactive `-p` and Agent SDK sessions read `TRACEPARENT` and `TRACESTATE` from the environment, so Claude Code's spans become children of your pipeline's trace. The outcome layer is plain data you query, and SQLite plus a small Rust or TS script is enough. No observability vendor gives you this layer.

### 4) What no longer applies

- **Most of the 13 tools.** LangSmith, Braintrust, Galileo, Maxim, HoneyHive and Weave are built around SDKs inside your own LLM app. Langfuse and Opik center on traces, but agents mostly emit metrics and logs. Those tools would cover only part of what you collect.
- **The Rust SDK argument for Logfire.** It no longer matters for the factory, since you don't write the agents. It matters only for production, and there you're choosing a normal application performance monitoring (APM) tool, not an LLM tool.
- **Production LLM concerns:** online evals, guardrails, PII evaluators. You have no LLM feature in production.
- **Self-hosting as the default choice.** GitHub-hosted runners need an endpoint they can reach over the internet. A Docker backend on your own machine needs a tunnel or a VPS. A SaaS free tier is usually less hassle while the setup is still changing.

**What still applies:** OTel portability, re-checking pricing, and vendor-ownership risk. Your agent vendor counts too: telemetry formats change between agent versions.

### 5) Best practices and next steps for this week

**1. Choose one backend for all OTel signals (metrics, logs, traces) that GitHub runners can reach.** Candidates: Grafana Cloud (free tier, or self-host the `grafana/otel-lgtm` image on a VPS), SigNoz, or Logfire. The same backend can then hold production Axum (`tracing` + OTLP) and Solid (browser OTel or Sentry) telemetry later. That gives you one place to look.

**2. Turn on agent telemetry in the workflow environment, not in the repo.** Claude Code ignores exporter variables in repository settings, so a repo can't enable telemetry or choose its destination. A sketch for review:

```yaml
jobs:
  agent:
    runs-on: ubuntu-latest
    env:
      CLAUDE_CODE_ENABLE_TELEMETRY: "1"
      OTEL_METRICS_EXPORTER: otlp
      OTEL_LOGS_EXPORTER: otlp
      OTEL_EXPORTER_OTLP_PROTOCOL: http/protobuf
      OTEL_EXPORTER_OTLP_ENDPOINT: ${{ secrets.OTLP_ENDPOINT }}
      OTEL_EXPORTER_OTLP_HEADERS: ${{ secrets.OTLP_HEADERS }}
      # no spaces allowed in values
      OTEL_RESOURCE_ATTRIBUTES: repo=${{ github.repository }},run_id=${{ github.run_id }},workflow=${{ github.workflow }}
```

Check that your agent action passes the job's environment through to the CLI it runs. Then confirm data is arriving by looking for `claude_code.session.count`.

**3. Keep code content out of telemetry.** Prompts, responses and tool details are redacted by default. Leave `OTEL_LOG_TOOL_CONTENT` and `OTEL_LOG_RAW_API_BODIES` off, or your source code and possibly secrets end up at a third party.

**4. Export CI traces.** Add a `workflow_run`-triggered export workflow, such as `otel-cicd-action` or `int128/trace-workflows-action`, for your build and test workflows. This shows where time goes: Rust compile, Playwright, queueing.

**5. Build the outcome report.** This is the most valuable step. Write a weekly `gh api` script that stores the agents' PRs in SQLite: merged, closed, or reverted; CI passed on first push; number of review rounds; lines changed; and cost, joined from telemetry by run_id. A handful of SQL queries over this beats any dashboard.

**6. Start a small replay benchmark.** Pick 10–20 past issues with known-good merged fixes. Re-run them whenever you change the model, prompts or `CLAUDE.md`, and compare pass rate and cost. This is the article's "offline eval," adapted to a factory.

One question decides the backend choice: which agents does the factory run, and on GitHub-hosted or self-hosted runners? I've only checked Claude Code's telemetry. Copilot and GitHub Agentic Workflows emit different data, though OpenTelemetry is the observability layer for GitHub Agentic Workflows.

Sources: [Claude Code – Monitoring usage](https://code.claude.com/docs/en/monitoring-usage)
