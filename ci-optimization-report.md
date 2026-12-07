# CI optimization report

Baseline is `eb0386e` on `main`. Read this checklist and `git log` first if the job restarts.

## Checklist

- [x] Read repository guidance, all four workflows, and the called reusable workflows. The checkout has no `AGENTS.md`, dedicated CI guide, or local composite action. The README documents the Deno 2 build commands.
- [x] Inventory triggers, checks, and public runner durations.
- [x] Implement pull-request change detection and preserve the build check.
- [x] Gate the downstream preview and optimize deploy scheduling.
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

## Pull-request build

The PR workflow has a `changes` check on every existing PR event, including drafts and forks. It compares the tested PR merge commit with its merge base against the event's base SHA. Two commits of checkout depth cover the merge commit and its direct parents. An unavailable comparison triggers the full build. The diff records deletions, treats renames as deletion plus addition, and separates paths with NUL bytes.

Only the known documentation paths and Markdown under `docs/` can skip the build. The frontend, `public/`, server entry points, submodules, tooling, lockfiles, configuration, workflows, and unfamiliar paths all trigger a full build. The current CI has no test suite or lint command to split by affected files.

The build still reports as `build / Build deploy artifact`. A local reusable job keeps the install, bundle, placeholder guard, and artifact upload on one runner. It runs with read-only repository permissions, a five-minute timeout, a shallow checkout without persisted credentials, and Deno dependency caching keyed to the lockfiles and build/dependency manifests. Install and build run on both cache hits and misses. Superseded PR builds are cancelled per PR number.

## Deployment and comment automation

The preview workflow still consumes the exact upstream run's artifact under `workflow_run`. A small read-only job checks whether `build / Build deploy artifact` succeeded on that run attempt. A successful docs-only `changes` job therefore skips the deployment. A completed build still takes the original deploy path, including its artifact download and verification checks. The extra API job is needed because a `workflow_run` event exposes the overall conclusion and cannot distinguish these two successful runs in a job condition alone.

Push deployment skips edits confined to the enumerated documentation files. The finite list keeps the number of ignored paths well below GitHub's 300-file comparison limit. New paths, workflow edits, and dependency or toolchain changes still trigger it. Manual runs and tag pushes work as before. Feature pushes still deploy the pushed tree, including on branches without a PR, and PR previews use the tested merge tree. These are separate deployment paths, so dropping feature pushes wholesale would remove branch previews.

Push deployments serialize per ref and previews serialize per upstream SHA with `cancel-in-progress: false`. The caller groups use different names from the shared workflow's inner groups so equivalent invocations queue before entering the shared job. The external deploy job still owns its timeout, checkout, and dependency setup. It provides no caller input for these settings and its 360-minute timeout supports its external rate-limit retry loop. Claude stays mention-triggered and has a 30-minute timeout.
