// The rule families of zsh-wordsplit-guard: one line each, stated at session
// start by session.js. Every verdict a hook gives names its families (scan.js),
// and rewrites.test.js fails on a verdict with none or a family no verdict uses,
// so a new rule cannot ship without its line (ADR-0044).
const FAMILIES = {
  split: '`$var` is not word-split: use `${=var}`, `${(f)var}` or an array; run a ' +
    'stored command as a function.',
  glob: 'Quote a glob in a flag, URL or kubectl `[0]` (`--include=\'*.md\'`); ' +
    'escape a path glob matching nothing (`\\*.md`).',
  equals: 'A leading `=` expands to a command path: write `\\=`.',
  modifier: '`$name:x` is a history modifier, even in double quotes: write `${name}:x`.',
  pattern: '`(…)` in `${v/pattern/…}` is a glob group: escape the parentheses.',
  bashonly: 'Write `${(P)name}` and `${(qq)v}` for bash\'s `${!name}` and `${v@Q}`.',
  special: '`path` is tied to `PATH`, `status` is read-only: name variables otherwise.',
  echo: '`echo` reads backslash escapes: piped, redirected or in `$(…)`, write `print -r --`.',
};

// Families whose rules expand nothing: a deny made only of them says zsh
// "reads" the command differently, not "expands" it.
const EXPAND_NOTHING = new Set(['special']);

// Why a rewrite of a family that quotes nothing ran, as a clause of the
// rewrite's message ("the Bash tool runs zsh, …"). A family left out quotes a
// word zsh would otherwise expand.
const REWRITE_WHY = { echo: 'whose `echo` reads backslash escapes' };

const summary = () => 'The Bash tool runs zsh; zsh-wordsplit-guard rewrites or denies ' +
  'these bash habits:\n' +
  Object.values(FAMILIES).map((line) => '- ' + line).join('\n');

// The same lines as the pi fallback in docs/distribution-parity.md, where the
// guard cannot run (scripts/distribution-meta.json: fallbackFrom).
const fallback = Object.values(FAMILIES).join(' ');

module.exports = { FAMILIES, EXPAND_NOTHING, REWRITE_WHY, summary, fallback };
