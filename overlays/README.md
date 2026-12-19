# Overlays

A **vendored copy** in `skills/` is byte-identical to its upstream at the
`sha` the catalog entry pins, except that a `SKILL.md` loses its Claude-only
frontmatter `hooks:` block after the overlay (ADR-0038). When a skill needs a
change for pi or Codex, the change lives here as a patch instead of being made
in the copy — an edit made *in* the copy is a fork, not an overlay.

- One file per skill: `<skill-name>.patch`, named after the skill's directory in
  the tree.
- The diff is relative to the **skill's own directory**: `git apply` runs from
  inside the vendored copy, so paths look like `SKILL.md`, not
  `skills/tdd/SKILL.md`.
- `node scripts/gen-skills-tree.js` copies first and applies the patch after,
  then records it in that skill's `SOURCE.md`.

The point is the failure mode. When upstream changes the lines a patch touches,
`git apply` **fails** and the generation stops. A replacement file would keep
working while silently freezing the skill at a months-old upstream — the same
silent-drift class as the Renovate seam this repo documents elsewhere.

## When a patch stops applying

The generator names the overlay, its catalog entry and the pinned `sha`. Fetch
the upstream file at that `sha` and look for the lines the patch rewrites:

- Still there, but moved or reworded: rebase the patch on the new upstream.
- Gone: delete the patch, check that the projected copy no longer needs it,
  and update any ADR that names it (taste-skill v2.6.0 dropped the sentences
  `design-taste-frontend.patch` rewrote; ADR-0038).
