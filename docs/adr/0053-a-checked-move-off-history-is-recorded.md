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

The record is the review. The pull request that adds it states what was checked:
for every entry pinned in the repo, the files under its `path` that the move drops,
and why upstream dropped them. The check reads the record from the tree it
validates, so a pull request can carry the record and the move together and pass:
human review of that pull request is the guard, as for `descriptionReviewed`
(ADR-0029).

Each record stays on one line. A prune that leaves the repo with no entry drops it
with the repo's other records, by line (ADR-0051).

## Considered options

- **A pull-request label that skips the check.** It leaves no record in the
  repository, does not reach `validate.sh` run locally, and waives every move in
  the pull request instead of one.
- **Key the record by entry name.** Entries sharing a repo share one move, and a
  prune that leaves a repo with no entry already drops `catalog-meta.json` lines
  keyed by the repo (ADR-0051).

## Consequences

- The record covers every entry of the repo pinned at `from`, not one entry: the
  review has to look at all of them.
- Once no entry is pinned at `from`, the record can match nothing. `regenerate`
  runs `gen-skills-tree.js` on every push to `main`, and it drops such a record, so
  the record leaves in the regeneration that follows its move's merge.
  `check-sha-history.js` runs before the generators in `validate.sh`, and pull
  requests never run them, so the drop never hides the record from the move it
  approves.
