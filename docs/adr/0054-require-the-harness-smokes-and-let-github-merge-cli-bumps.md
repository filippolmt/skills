---
status: accepted
---

# Require the harness smokes and let GitHub merge CLI bumps

Amends [ADR-0049](0049-renovate-automerges-harness-cli-bumps-on-every-check.md).
That ADR made Renovate merge a harness CLI bump itself (`platformAutomerge:
false`), because the pi and Codex smokes ran on path filters and branch protection
could not require them. A merge then waited for Renovate's next run after the
checks went green. In December 2026 that wait was 3 to 16 hours per bump (#1059,
#1063, #1071, #1081), and each run merged one bump and opened the next.

## Decision

`pi-integration.yml` (`package`) and `codex-integration.yml` (`marketplace`) run
on every pull request. Their first step after checkout, `scope`, lists the files
the pull request changes and runs `scripts/smoke-scope.js` against the workflow's
own `push.paths`. Every later step runs only when `scope` answers `run=true`.

With every pull request now getting a result, branch protection requires
`package` and `marketplace` as well as `validate`. The `npm` rule in
`renovate.json` drops `platformAutomerge: false` and inherits the global `true`,
so GitHub merges a bump as soon as the required checks pass.

- One list per workflow: `push.paths` scopes both the push to `main` and the
  pull request, so the two cannot drift.
- `scope` fails closed. A failed API call or an unreadable trigger fails the
  job; the step has no pipe, because the default `bash -e` has no `pipefail`. A
  list at the API's 3000-file cap counts as in scope, since it may be cut short.
- `smoke-scope.js` matches exact paths and `dir/**` only, and rejects any other
  glob instead of reading it literally.

## Considered options

- **Keep ADR-0049.** Correct but slow: hours per bump, and bumps queue behind
  each other.
- **A separate `changes` job that the smoke `needs`.** A job skipped by `if:`
  reports success to branch protection, so a failing `changes` job would turn
  the required check green. Gating steps inside the one job does not have that
  hole.
- **Drop the path filters and run both smokes on every pull request.** ADR-0049
  rejected this for cost: 40 seconds to over a minute of runner time per smoke,
  and a Codex clone that can time out (#438), on pull requests that touch
  neither projection.

## Consequences

- Every pull request starts both workflows; outside their paths each finishes
  after checkout and one API call.
- Branch protection must list `package` and `marketplace` before Renovate runs
  with this config, or a Codex or pi bump merges on `validate` alone. The change
  is a repository setting, outside this repository's files.
- A smoke that fails for network reasons (#438) still blocks the merge until a
  re-run, as before.
