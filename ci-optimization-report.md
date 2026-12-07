# CI optimization report

Baseline is `eb0386e` on `main`. Read this checklist and `git log` first if the job restarts.

## Checklist

- [x] Read repository guidance, all four workflows, and the called reusable workflows. The checkout has no `AGENTS.md`, dedicated CI guide, or local composite action. The README documents the Deno 2 build commands.
- [x] Inventory triggers, checks, and public runner durations.
- [ ] Implement pull-request change detection and preserve the build check.
- [ ] Gate the downstream preview and optimize deploy scheduling.
- [ ] Validate workflow syntax, path decisions, and the Deno pipeline.
- [ ] Document savings, limits, and owner actions.

## Baseline inventory

Public evidence comes from the latest 30 Actions runs and their jobs, queried without authentication. Times below are job execution time from `started_at` to `completed_at`. The jobs that started underneath this sample all fit within one whole runner minute each. Failed deploys are evidence of early-failure cost. [Public Actions history](https://github.com/ubiquity/uusd.ubq.fi/actions)

| Workflow | Triggers | Job and runner | Work performed | Observed cost per run |
| --- | --- | --- | --- | --- |
| `claude.yml` | Created issue comments and PR review comments, opened or assigned issues, and submitted PR reviews | `claude`, `ubuntu-latest` | Checks for an `@claude` mention before scheduling a runner, then invokes Claude Code with access to CI results. This is on-demand automation. | Skipped comments used 0 runner minutes. No successful invocation appeared in the public history query. Budget roughly 5–15 minutes per invocation as an estimate, depending on what Claude does. |
| `deno-deploy-pr-build.yml` | `pull_request`, default opened, synchronized, and reopened events | `build / Build deploy artifact`, `ubuntu-22.04` in the called workflow | Checks out the PR merge result, runs `deno install` and `deno task build`, checks generated public files for forbidden patterns, and uploads the preview artifact. | Two successful recent jobs ran 11 and 14 seconds. Two newer fork PR runs failed before a runner job appeared. |
| `deno-deploy-pr-preview.yml` | Completion of `Deno Deploy 2 (PR build)` | `deploy / Deno Deploy`, `ubuntu-22.04` in the called workflow | On upstream success, downloads the artifact, deploys the preview, updates PR preview information, and performs URL and asset verification. | Recent jobs that started failed after 5 and 7 seconds. Upstream failure otherwise skips this job at zero runner cost. Estimate 1–5 minutes for a complete deploy and verification from the steps. |
| `deno-deploy.yml` | All pushes and manual dispatches | `deploy / Deno Deploy`, `ubuntu-22.04` in the called workflow | Installs and builds the app, publishes through Deno Deploy, and runs URL and asset verification when deploy preflight passes. | Seven recent push jobs failed after 12–15 seconds. The full cost depends on deploy and verification time. |

[Example PR build](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43382252676) · [Example PR preview](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43382289961) · [Example push deploy](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43982519421)
