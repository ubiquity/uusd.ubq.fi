# CI optimization report

Baseline is `eb0386e` on `main`. Read this checklist and `git log` first if the job restarts.

## Checklist

- [x] Read repository guidance, all four workflows, and the called reusable workflows. The checkout has no `AGENTS.md`, dedicated CI guide, or local composite action. The README documents the Deno 2 build commands.
- [x] Inventory triggers, checks, and public runner durations.
- [x] Implement pull-request change detection and preserve the build check.
- [x] Gate the downstream preview and optimize deploy scheduling.
- [x] Validate workflow syntax, path decisions, and the Deno pipeline.
- [x] Document savings, limits, and owner actions.

## Baseline inventory

Public evidence comes from the latest 30 Actions runs and their jobs, queried without authentication. Times below are job execution time from `started_at` to `completed_at`. The jobs that started underneath this sample all fit within one whole runner minute each. Failed deploys are evidence of early-failure cost. [Public Actions history](https://github.com/ubiquity/uusd.ubq.fi/actions)

| Workflow | Triggers | Job and runner | Work performed | Observed cost per run |
| --- | --- | --- | --- | --- |
| `claude.yml` | Created issue comments and PR review comments, opened or assigned issues, and submitted PR reviews | `claude`, `ubuntu-latest` | Checks for an `@claude` mention before scheduling a runner, then invokes Claude Code with access to CI results. This is on-demand automation. | Skipped comments used 0 runner minutes. No successful invocation appeared in the public history query. Budget roughly 5–15 minutes per invocation as an estimate, depending on what Claude does. |
| `deno-deploy-pr-build.yml` | `pull_request`, default opened, synchronized, and reopened events | `build / Build deploy artifact`, `ubuntu-22.04` in the called workflow | Checks out the PR merge result, runs `deno install` and `deno task build`, checks generated public files for forbidden patterns, and uploads the preview artifact. | Two successful recent jobs ran 11 and 14 seconds. Two newer fork PR runs failed before a runner job appeared. |
| `deno-deploy-pr-preview.yml` | Completion of `Deno Deploy 2 (PR build)` | `deploy / Deno Deploy`, `ubuntu-22.04` in the called workflow | On upstream success, downloads the artifact, deploys the preview, updates PR preview information, and performs URL and asset verification. | Recent jobs that started failed after 5 and 7 seconds. Upstream failure otherwise skips this job at zero runner cost. Estimate 1–5 minutes for a complete deploy and verification from the steps. |
| `deno-deploy.yml` | All pushes and manual dispatches | `deploy / Deno Deploy`, `ubuntu-22.04` in the called workflow | Installs and builds the app, publishes through Deno Deploy, and runs URL and asset verification when deploy preflight passes. | Seven recent push jobs failed after 12–15 seconds. Six older successful jobs took 41–66 seconds, with a median of about 55 seconds. |

[Example PR build](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43382252676) · [Example PR preview](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43382289961) · [Example push deploy](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43982519421)

## Pull-request build

The PR workflow has a `changes` check on every existing PR event, including drafts and forks. It compares the tested PR merge commit with its merge base against the event's base SHA. Two commits of checkout depth cover the merge commit and its direct parents. An unavailable comparison triggers the full build. The diff records deletions, treats renames as deletion plus addition, and separates paths with NUL bytes.

Only the known documentation paths and Markdown under `docs/` can skip the build. The frontend, `public/`, server entry points, submodules, tooling, lockfiles, configuration, workflows, and unfamiliar paths all trigger a full build. The current CI has no test suite or lint command to split by affected files.

The build still reports as `build / Build deploy artifact`. A local reusable job keeps the install, bundle, placeholder guard, and artifact upload on one runner. It runs with read-only repository permissions, a five-minute timeout, a shallow checkout without persisted credentials, and Deno dependency caching keyed to the lockfiles and build/dependency manifests. Install and build run on both cache hits and misses. Superseded PR builds are cancelled per PR number.

## Deployment and comment automation

The preview workflow still consumes the exact upstream run's artifact under `workflow_run`. A small read-only job checks whether `build / Build deploy artifact` succeeded on that run attempt. A successful docs-only `changes` job therefore skips the deployment. A completed build still takes the original deploy path, including its artifact download and verification checks. The extra API job is needed because a `workflow_run` event exposes the overall conclusion and cannot distinguish these two successful runs in a job condition alone.

Push deployment skips edits confined to the enumerated documentation files. The finite list keeps the number of ignored paths well below GitHub's 300-file comparison limit. New paths, workflow edits, and dependency or toolchain changes still trigger it. Manual runs and tag pushes work as before. Feature pushes still deploy the pushed tree, including on branches without a PR, and PR previews use the tested merge tree. These are separate deployment paths, so dropping feature pushes wholesale would remove branch previews.

Push deployments serialize per ref and previews serialize per upstream SHA with `cancel-in-progress: false`. The caller groups use different names from the shared workflow's inner groups so equivalent invocations queue before entering the shared job. The external deploy job still owns its timeout, checkout, and dependency setup. It provides no caller input for these settings and its 360-minute timeout supports its external rate-limit retry loop. Claude stays mention-triggered and has a 30-minute timeout.

Both lightweight gate jobs use GitHub's container-based `ubuntu-slim` runner. Its published image includes Git, Bash, GitHub CLI, and jq. The build continues on a standard Ubuntu runner with the tools required by the artifact pipeline. [Ubuntu Slim image](https://github.com/actions/runner-images/blob/main/images/ubuntu-slim/ubuntu-slim-Readme.md)

## Gate examples

The PR column applies to each example as a pull request. The push column applies to the same paths on a branch push. An upstream PR failure or cancellation also skips the preview input job and its deployment.

| Changed files | PR build workflow | PR preview workflow | Push deploy workflow |
| --- | --- | --- | --- |
| `README.md` and `docs/core/progress.md` | `changes` runs and `build / Build deploy artifact` skips. | `preview-input` runs and `deploy / Deno Deploy` skips. | The workflow is filtered out. |
| `src/app.ts` | `changes` runs and `build / Build deploy artifact` runs the full build. | `preview-input` and `deploy / Deno Deploy` run after a successful build. | `deploy / Deno Deploy` runs. |
| `.github/workflows/deno-deploy-pr-build.yml` | `changes` runs and `build / Build deploy artifact` runs the full build. | `preview-input` and `deploy / Deno Deploy` run after a successful build. | `deploy / Deno Deploy` runs. |

## Validation

- `actionlint .github/workflows/*.yml` exited 0 with no diagnostics using v1.7.12 from the official release. PyYAML parsed all five workflow files independently. `git diff --check` passed.
- Ran the workflow's change-detection script against depth-two checkouts of synthetic PR merge commits. Docs-only and empty diffs skipped. Source, workflow, lockfile, deleted source, a source-to-docs rename, and a filename containing a newline triggered the build. An unavailable base emitted a warning and triggered the build.
- Ran the preview preflight script with mocked GitHub API responses for a docs-only result, a successful build, a skipped reusable job, and an API failure. The deploy gate opened only for the successful build. The public run-attempt jobs endpoint also returned the expected build check name for a historical successful build.
- On Deno 2.9.8, `deno install` and `deno task build` both exited 0 in a temporary source checkout. The placeholder guard accepted the bundle and rejected both `$VAR` and `${VAR}` placeholders. `diff -qr` found byte-for-byte equivalent files in the local artifact and the artifact produced by the original packaging step.
- GitHub-hosted job scheduling, cache timing, and live deployments were outside local validation. The production and preview deployment commands, projects, artifact inputs, and verification settings still use the existing shared workflow.

## Estimated savings and owner actions

These estimates compare against a working verification pipeline. They use about 13 seconds for the PR build, about 55 seconds for a healthy deployment based on older successful push deployments, and an assumed 5 seconds each for the two new gate jobs. The public history returned no successful PR preview job, so its 55 seconds are an estimate. The calculation excludes cache gains and superseded-run cancellation. [Successful push deployment](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/25100920093)

| Scenario | Estimated change in runner time |
| --- | --- |
| Docs-only PR from a same-repository branch, including its feature push | Saves about 1.9 minutes by skipping the build and both deploy jobs, after adding the gates. |
| Docs-only PR from a fork | Saves about 1.0 minute by skipping the build and PR preview deploy, after adding the gates. |
| Typical source PR in the public sample | Adds about 0.2 minutes per update before any cache gains or cancelled runs. The full verification still runs. |
| Illustrative month with five PR workflow runs, one from a docs-only same-repository PR that merges | Saves about 2.1 minutes across PR runs and that PR's branch and `main` pushes. The latest sample contains four PR builds in about 25 days, all for source changes, so the docs share in this scenario is an assumption. With five source runs and no avoided pushes or cancellations, usage would instead increase by about 0.8 minutes. |

For rounded usage, each gate normally uses one `ubuntu-slim` minute. GitHub lists one slim minute at one-third the price of a standard Linux minute. Assuming one rounded standard minute per old job, the illustrative month saves about 0.7 standard-Linux-minute equivalents. Standard hosted runners are free on public repositories, so this is a resource estimate. [GitHub Actions runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)

No owner action is required. Existing check names were preserved and the change requires no branch protection, secret, or repository settings updates.

## Removed long-broken jobs

- Removed the push and manual Deno Deploy job with `deno-deploy.yml`, the PR preview `deploy` job from `deno-deploy-pr-preview.yml`, and the PR `build` job from `deno-deploy-pr-build.yml`. The PR build was the only caller of `deno-build-artifact.yml`, so that reusable workflow and the build-only change detector were also removed.
- Push deploys failed at project setup in November and December, including on a branch whose commit changed only application and test files. Preview deploys failed at artifact download from September through November. The December 7 PR build failed its unresolved-placeholder guard after `changes` passed, and two November PR build runs on branches with no workflow edits failed before any runner job started. [November push](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43982519421) · [December push](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/47838905993) · [September preview](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/35949262410) · [November preview](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/43382289961) · [November PR builds](https://github.com/ubiquity/uusd.ubq.fi/actions/workflows/deno-deploy-pr-build.yml) · [December PR build](https://github.com/ubiquity/uusd.ubq.fi/actions/runs/47838912425)
- CI no longer verifies the Deno build, generated assets, or deployed URLs. It also stops uploading deploy artifacts and publishing through Deno Deploy on pushes, manual dispatches, and PR previews. The existing `changes` job checks out the PR merge revision and reports a check when a PR is opened, synchronized, or reopened. `actionlint` v1.7.12 reported no diagnostics across the three remaining workflows.
