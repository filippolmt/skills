---
status: accepted
---

# A checked move off history is recorded

Amends [ADR-0041](0041-refuse-a-pinned-sha-moved-off-its-history.md). That ADR fails
`validate` when a pinned `sha` moves behind, diverged or onto an unrelated history,
so that a human decides. It left the human no way to say yes: every pull request
making that move compares the same two shas and stays red, `/add-external-skill
update` included.

The case that surfaced it is a legitimate one. `pbakaus/impeccable` tagged
`skill-v4.13.2` on `release/skill-4.13.2`, a branch never merged back, then tagged
`skill-v4.13.8` on `main`. The two diverge, and the only `plugin/` file 4.13.8 lacks
was deleted on `main` on purpose.

## Decision

`historyReviewed` in `scripts/catalog-meta.json` maps a source repo to the move a
human checked: `{ "from": <old sha>, "to": <new sha> }`, both full shas.
`check-sha-history.js` lets a move off history pass when its `from` matches the
record and its target is the record's `to` or ahead of it. A later Renovate bump of
the same pull request therefore still passes; a move from any other pin, or onto a
target off the reviewed history, still fails.

The record is the review: it is committed in its own pull request, which states what
was checked (the files under the entry's `path` that the move drops, and why
upstream dropped them).

## Considered options

- **A pull-request label that skips the check.** It leaves no record in the
  repository, does not reach `validate.sh` run locally, and waives every move in
  the pull request instead of one.
- **Key the record by entry name.** Entries sharing a repo share one move, and a
  prune that leaves a repo with no entry already drops `catalog-meta.json` lines
  keyed by the repo (ADR-0051).

## Consequences

- Once the pin moves past `from`, the record matches nothing. It is inert, and the
  next edit of the file drops it.
