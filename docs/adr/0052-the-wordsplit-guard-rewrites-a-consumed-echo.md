---
status: accepted
---

# The wordsplit guard rewrites a consumed echo to print -r --

zsh's `echo` interprets backslash escapes (`\n`, `\t`, `\\`, `\c`); bash's does
not. Under zsh 5.9 (`zsh -f`), with `out='[{"t":"a\nb","p":"C:\\x"}]'`,
`echo "$out" | jq -c .` fails on raw control characters, while bash's `echo`,
`print -r --` and `printf '%s\n'` hand `jq` the value intact (#900). A run lost
the iids of seven new issues this way. ADR-0035 only covered word splitting of
an unquoted `echo` argument, so the quoted form passed.

## The line

`expansion.js` rewrites the word `echo` into `print -r --`, or `echo -n` into
`print -rn --`, when all of these hold:

- `echo` is the builtin in command position: after a command boundary, a
  keyword, assignment prefixes or `builtin`. `command echo` runs the external
  `echo`, which reads no escapes, and is left alone. A substitution inside
  `[[ … ]]` or `(( … ))` counts: the rule reads the masked view before
  `maskNonSplitting()` blanks those, so `[[ $(echo "$v" | tr a b) == x ]]` is
  rewritten. The other rules still read the blanked view.
- Its stdout reaches a consumer, by ADR-0035's definition through the shared
  `stdoutConsumed()` in `scan.js`: a pipe (`|`, `|&`), a stdout redirection, an
  enclosing substitution, or an enclosing group whose closing word pipes or
  redirects stdout. `2>f`, `2>&1` and `>&2` alone do not count.
  A `>&2` on the `echo` itself also overrides what encloses it:
  `x=$(echo "$v" >&2)` and `{ echo "$v" >&2; } | cat` are left alone, since
  the redirection replaces the stdout the `echo` inherits. Beside a pipe or a
  file it does not: under zsh 5.9 (`zsh -f`), MULTIOS tees `echo "$v" >&2 | cat`
  into both stderr and `cat`, so that form is still rewritten, although bash
  pipes nothing. The second review proposed leaving it alone; the measurement
  overruled it. The change lives in `stdoutConsumed()`, so `command.js` follows
  it too (ADR-0035, amended).
- An argument hands `echo` a `$` (any quoting), or a backslash that survives
  quote removal: anything in single quotes, `\\`, or `\x` in double quotes for
  an `x` other than `$`, `` ` ``, `"` or a newline. A redirection target is no
  argument. A `$` that can only yield a number does not count, since a number
  holds no backslash: `$((…))`, `$#` (and `$#name`), `$?`, `$$`, `$!`. Any
  other `$`, `$(…)` and `${…}` included, does.
- Its first argument is no flag, or exactly an unquoted `-n` followed by no
  other `-…` word. `--` counts as no flag: both shells print it as data, so
  `echo -- "$v"` becomes `print -r -- -- "$v"` (bash prints `-- ` and the raw
  value; zsh's `echo` prints `--` and interprets the value). `-e`, `-E`, a
  cluster (`-ne`), any other `-…` word and `-` are left alone: the hook never
  guesses a meaning it cannot keep. bash reads every leading `-[neE]+` word as
  flags, so `echo -n -e "$v"` interprets escapes there too, and zsh ends its
  flags at a sole `-`. The first cut rewrote `echo -n -e "$v" | cat` into
  `print -rn -- -e "$v" | cat`, printing `-e` and the value raw; review caught
  it.

ADR-0025's condition, that the hook rewrites only plain literal text, applies
to the text it edits: the word `echo` (and a sole `-n`), which is always
literal. The arguments are not edited, so an expansion among them does not
block the rewrite.

A `$` in single quotes (`echo '$v' | cat`) does not trigger the rule: it never
reaches `echo` as an expansion, only as the text `$v`. Leaving it alone is
harmless because zsh's `echo` changes only backslash sequences; a single-quoted
argument holding a backslash does trigger it.

`print` joins them with spaces as `echo`
does, and `--` keeps a value starting with `-` as data. That last point departs
from bash on purpose: `v=-n; echo "$v"` prints nothing in both shells, the
rewrite prints `-n`.

Considered: `echo -E` as the rewrite. Measured under bash and `zsh -f`, it
matches bash on flag-like values (`-n`, `-e`, `-ne`) but drops a sole `-`, which
bash prints. Both forms depart from bash on one class of rare values; the choice
goes to the one that never loses data. Reading `-n` out of a value is bash's own
trap, not a reading worth reproducing, and the family line should teach a form
that prints a value as data (`print -r --`), not another `echo`.

**Narrowed from #915.** The issue said "a backslash, in any quoting". An
unquoted `\=` or `a\ b` never reaches `echo` as a backslash, so both shells print
the same bytes. Counting it would also make the guard rewrite its own output: the
equals rule turns `$(echo =ls)` into `$(echo \=ls)`, which the test harness
re-runs through the hook and expects to pass. No form where the shells differ is
left out.

## Rewrite over deny

The fix has one correct form, ADR-0025's criterion for a rewrite: a deny would
only cost the round trip. The rule is one more entry of `RULES` in
`expansion.js`, the script that already applies every rewrite, so all rewrites
of a call land in one `updatedInput`; how Claude Code merges `updatedInput` from
two hook scripts is unverified. A call that also holds a hit the guard denies is
denied as before, and the `echo` rewrite waits for the retry. A deny from
`guard.js` or `command.js` (an unquoted multi-word `echo $v | cmd`) wins over the
rewrite in the same way. `additionalContext` says what ran and why.

## Tool output exempt

An `echo` whose output reaches only the tool output is left alone, for
ADR-0035's reason: there the difference is cosmetic, and a rewrite of every
status line would be noise.

## Family

The rule family `echo` adds one line to `families.js`, which feeds the session
summary (118 words, under the test's 120) and the pi fallback in
`docs/distribution-parity.md`. That fills the room ADR-0044 left for one more
family: the next one needs the limit raised or the lines shortened. The line
names the substitution as well as a pipe or redirection: `x=$(echo "$v")` is
rewritten too.

The plugin description had to shrink to stay under the 500-character limit
with the new clause: "Catches commands zsh runs differently from bash" became
"Catches what zsh runs unlike bash", and a few phrases were cut the same way.

`assignmentContexts` in `hooks/testing.js` placed an assignment after
`x=$(echo $(date))`, which the new rule rewrites; the fixture now uses
`x=$(basename $(pwd))`, the same nesting without an `echo`, so the other rules'
assignment cases keep a single verdict. The echo rule's own cases in those
contexts are explicit (`assignmentContexts` over `x=$(echo "$v")`).

## Replay

`node scripts/replay-wordsplit-guard.js --hook expansion.js --base main --filter
'\becho\b'` over this machine's Claude transcripts: 12,007 unique commands
holding `echo`, 444 verdicts changed, all to a rewrite, none to a deny. 442 calls
were allowed on `main`; 2 were already rewritten for a glob or `=` and now carry
an `echo` edit too. They hold 571 `echo` edits: 359 piped, 117 redirected, 35 in
a substitution, 60 closing a group or a loop that redirects or pipes.

Only 2 edits carry a literal escape (a single-quoted JSON holding `\n` piped to a
consumer, a single-quoted `printf` format holding `\n`); the other 569 hand
`echo` a `$` expansion, whose bytes change only when the runtime value holds a
backslash. A sample of every eleventh rewrite showed no misread: each is a
builtin `echo` whose stdout goes to a pipe, file, substitution or redirected
group. Typical forms: `print -r -- "$out" | grep -q …` in a polling loop,
`h=$(print -r -- "$h" | jq -r .id)`.

After the second review, the same replay against the first cut
(`--base feat/echo-print-raw`, 12,135 commands): 74 calls went from a rewrite
back to allowed, each an `echo` whose only `$` yield a number (`"exit=$?" >>
log` in most), and 2 kept a rewrite with one such `echo` fewer. None was newly
rewritten or denied. `command.js` replayed with `--filter '='` against `main`
and the first cut (27,776 commands) changed no verdict.

## Consequences

- The check reads the command line only: an `echo` in a function body is judged
  by the body (`f() { echo "$v"; }; x=$(f)` is left alone), as in ADR-0035.
- `echo` in a script the command runs (`zsh s.sh`, `bash -c '…'`) and other
  builtins that differ (`read` without `-r`) are out of scope.
