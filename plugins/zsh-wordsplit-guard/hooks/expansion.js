#!/usr/bin/env node
// zsh-wordsplit-guard, expansion rules — the second PreToolUse hook on Bash,
// beside guard.js, which owns the `for x in $var` rule and its opt-out.
//
// The Bash tool runs zsh, and three of its expansions turn a word a bash-trained
// author meant literally into something else. Measured in the toolbox container
// (zsh 5.9, non-interactive, default options):
//
//   1. Equals expansion. An unquoted word starting with `=` expands to the path
//      of the command it names: `echo =ls` prints `/usr/bin/ls`, `echo =====`
//      fails with `==== not found`, and so does `[ a == b ]`. The same holds in
//      a `case` pattern and for an assignment value (`v==ls`), not for an
//      argument with `=` inside (`echo v==ls`).
//   2. A glob in a `--flag=value` word. The pattern is the whole word, so
//      `--include=*.md` matches no file even when `a.md` exists, and `nomatch`
//      aborts the command: `no matches found: --include=*.md`. A `case`
//      pattern generates no file names, so `--x=*)` there is no trap.
//      The same holds for a bare word with a URL query string (`HEAD?a=1`),
//      or with an index in a kubectl/jq output word (`jsonpath={.items[0].x}`),
//      the two bare-word shapes no one globs on purpose; an assignment value
//      generates no file names and is left alone.
//      And for a path glob in the call's first command that matches nothing
//      in its cwd, asked of zsh before the call runs: a deliberate glob, but
//      bash would pass the word on where zsh aborts the line.
//   3. Parentheses in a `${v/pat/repl}` pattern. They are a glob group in zsh and
//      literal in bash, so `${b/(x, y)/X}` on "see (x, y)" gives "see (X)": a
//      wrong result, no error.
//
// A fourth form is bash syntax zsh lacks:
//
//   4. `${!…}`. `${!t}`, `${!T*}`, `${!arr[@]}`, `${!1}` and `${!@}` abort with
//      `bad substitution` once the commands before them have run; `${!#}`
//      gives `$!` instead of the last argument, no error.
//   5. `${v@Q}` and the rest of bash's parameter transformations. zsh has no
//      `@` operator, so every `${…@…}` aborts with `bad substitution`.
//
// And one trap that expands nothing, a special parameter clobber:
//
//   6. Assigning `path`, tied to `PATH`, so every later command fails with
//      `command not found`, or the read-only `status`, with bash habits:
//      `while read id path br`, `for path in …`, `local status=1`.
//
// And one builtin that reads its arguments differently:
//
//   7. `echo` interprets backslash escapes, bash's does not: `echo "$json" | jq`
//      hands jq raw control characters. A consumed `echo` becomes `print -r --`.
//
// Rules 1 and 2 rewrite instead of denying when the word is plain literal text,
// so the call runs with no round trip: the rewrite gives bash's reading of it
// whenever bash's own glob matches no file. A word holding an expansion, a
// quote or anything outside LITERAL is still denied.
//
// Scope and the missing opt-out: docs/adr/0022-the-wordsplit-guard-also-flags-zsh-expansions.md,
// docs/adr/0023-the-wordsplit-guard-flags-indirect-expansion.md,
// docs/adr/0030-the-wordsplit-guard-flags-parameter-transformations.md; the rewrite:
// docs/adr/0025-the-wordsplit-guard-rewrites-literal-words.md; the URL query:
// docs/adr/0037-the-wordsplit-guard-rewrites-a-url-query-string.md; the clobber:
// docs/adr/0042-the-wordsplit-guard-flags-a-special-parameter-clobber.md; the
// unmatched path glob: docs/adr/0043-the-wordsplit-guard-escapes-a-path-glob-that-matches-nothing.md;
// the consumed echo: docs/adr/0052-the-wordsplit-guard-rewrites-a-consumed-echo.md;
// the kubectl index: docs/adr/0055-the-wordsplit-guard-quotes-an-index-in-a-kubectl-output-word.md.
const { spawnSync } = require('child_process');
const { readBashInput, deny, rewrite, maskedViews, maskNonSplitting, stdoutConsumed } = require('./scan');
const { FAMILIES, EXPAND_NOTHING, REWRITE_WHY } = require('./families');

const input = readBashInput();
if (!input) process.exit(0);
const command = input.command;

// `m` with every character but a newline turned into `filler`.
const fill = (m, filler) => m.replace(/[^\n]/g, filler);
const blankRun = (m) => fill(m, ' ');
// `text` with every match of `nested` filled with `filler`, innermost first
// until none is left, so an outer span can match once its inner ones are gone.
function blankNested(text, nested, filler = ' ') {
  for (let prev; prev !== text;) {
    prev = text;
    text = text.replace(nested, (m) => fill(m, filler));
  }
  return text;
}
const { words: masked, patterns } = maskedViews(command);
// `[[ a == b ]]` and arithmetic (`(( a == b ))`, `$(( … ))`) read `==` as an
// operator, not a word.
const words = maskNonSplitting(masked);
// `case` patterns, blanked for the glob rules (rule 2 and the URL query):
// zsh generates no file names there.
// shortcut: a pattern holding `(` or `;` stays visible, so a glob flag in it
// is still denied; widen the regex if one shows up.
const globWords = words.replace(/(\bcase\s+\S+\s+in\b|;;|;&|;\|)(\s*\(?)([^()\n;]*)\)/g,
  (m, lead, open, pattern) => lead + open + blankRun(pattern) + ')');
// Rules match on a masked view; messages quote the command itself.
const original = (start, length) => command.slice(start, start + length);
// Text bash takes literally whether quoted or not. Left out: `$` and backticks
// (expansions), quotes and `\`, `{` (bash brace-expands `*.{md,txt}` into two
// words), and `!`, `^`, `#`. `~` is in: after `=` in an argument neither
// shell expands it.
const LITERAL_CHARS = '\\w.*?[\\]\\/,:@%+=~-';
const LITERAL = new RegExp('^[' + LITERAL_CHARS + ']+$');
// The edit putting `to` in place of the text at `start`, or null unless that
// text is LITERAL and fully visible in the masked view (nothing quoted or
// escaped glued inside).
function literalEdit(start, length, to, literal = LITERAL) {
  const text = original(start, length);
  if (text !== words.slice(start, start + length) || !literal.test(text)) return null;
  return { start: start, length: length, from: text, to: to(text) };
}
const quoteEdit = (start, length, literal) =>
  literalEdit(start, length, (text) => "'" + text + "'", literal);
// `${…}`, `$name[…]`, `$(…)` and backticks hold subscripts, modifiers and
// commands, not globs of the flag value.
const NOT_VALUE = /\$\{[^}]*\}|\$[A-Za-z_]\w*\[[^\]]*\]|\$\([^()]*\)|`[^`]*`/g;
// The value with each glob character zsh would match escaped: that keeps any
// expansion, quote or brace around it working, as the deny's hint.
const valueView = (start, length) =>
  globWords.slice(start, start + length).replace(NOT_VALUE, blankRun);
function escapeGlobs(start, length, chars = /[*?[]/) {
  const view = valueView(start, length);
  let out = '';
  for (let i = 0; i < length; i++) out += (chars.test(view[i]) ? '\\' : '') + command[start + i];
  return out;
}
// A `--name=` flag word, the flag-value rule's.
const FLAG = '--[A-Za-z0-9][\\w-]*=';
// A query key, after `?` or `&`: PHP and Rails keys carry `[]`.
const QUERY_KEY = '[\\w.[\\]%+:-]+=';
const QUERY = new RegExp('\\?' + QUERY_KEY);
// A fragment's `#` is literal mid-word in both shells.
const QUERY_LITERAL = new RegExp('^[#' + LITERAL_CHARS + ']+$');
// The same with the `&` a whole query holds, for the quoted form in a deny.
const QUERY_LITERAL_AMP = new RegExp('^[#&' + LITERAL_CHARS + ']+$');
// The length of a query's rest that an unquoted `&` cut off at `at`
// (`&key=…`, not `&&`), or 0.
const cutQueryLength = (at) => (new RegExp('^&' + QUERY_KEY).test(globWords.slice(at))
  ? /^&[^\s;|<>()`]*/.exec(globWords.slice(at))[0].length : 0);
// A kubectl/jq output word (custom-columns, jsonpath, go-template): an index
// subscript `[0]` in a word holding `=` or `:`, or starting with `{` (#1089).
// No one globs a file name in that shape on purpose.
const INDEX_WORD = /\[\d+\](?<=[=:].*|^\{.*)/;
// LITERAL with jsonpath's `{…}` groups (`{range.items[0]}{.x}{end}`); a `,`
// inside one is bash brace expansion, so that word is only escaped, in the deny.
const INDEX_LITERAL = new RegExp('^[' + LITERAL_CHARS + ']*(?:\\{[' + LITERAL_CHARS.replace(',', '') + ']+\\}[' +
  LITERAL_CHARS + ']*)*$');
// A word assigning a name or an array element.
const ASSIGNMENT = /^[A-Za-z_]\w*(\[[^\]]*\])?=/;
// Whether the word at `at` is an assignment, where zsh expands a value starting
// with `=` and generates no file names: it follows only other assignments in
// its command, or is an argument of a declaration builtin. Substitutions are
// blanked first, so the `)` left is a command boundary: a `case` pattern's or
// a function definition's.
function isAssignment(at) {
  const before = wordsBefore(at);
  return before.every((w) => ASSIGNMENT.test(w)) || DECLARATION.test(before[0]);
}
const DECLARATION = /^(?:export|typeset|local|declare|readonly|integer|float)$/;
// The words of its command before `at` in `view`, keywords left out.
function wordsBefore(at, view = words) {
  const head = blankNested(view.slice(0, at).replace(/`[^`\n]*`/g, blankRun), /(?<=[$<>=])\([^()]*\)/g);
  return head.split(/[;&|()\n]/).pop().trim().split(/\s+/)
    .filter((w) => w && !/^(?:\{|!|then|do|else|time|while|until|if|elif)$/.test(w));
}

// The length of the expansion at `at` when it can only yield a number, which
// holds no backslash: `$#`, `$?`, `$$`, `$!` or `$(( … ))`; else 0.
function numberAt(at) {
  if (/^\$[#?$!]/.test(command.slice(at, at + 2))) return 2;
  if (!command.startsWith('$((', at)) return 0;
  for (let i = at + 1, depth = 0; i < command.length; i++) {
    if (command[i] === '(') depth++;
    else if (command[i] === ')' && --depth === 0) return i - at + 1;
  }
  return 0;
}

// Whether the text `from`..`end` hands `echo` a `$` expansion that may hold a
// backslash, or a backslash that survives quote removal: `\=` or `a\ b`
// unquoted, and `\$` in double quotes, reach it as plain text, the same in
// both shells. `counts(i)` skips redirection targets.
function reachesEcho(from, end, counts) {
  let quote = '';
  for (let i = from; i < end; i++) {
    const ch = command[i];
    if (quote === "'") { if (ch === "'") quote = ''; else if (ch === '\\' && counts(i)) return true; continue; }
    if (ch === '$' && counts(i)) {
      const number = numberAt(i);
      if (!number) return true;
      i += number - 1;
      continue;
    }
    if (ch === '\\') {
      const next = command[i + 1];
      if (counts(i) && (next === '\\' || (quote === '"' && !/[$`"\n]/.test(next)))) return true;
      i++;
    } else if (ch === '"') quote = quote ? '' : '"';
    else if (ch === "'" && !quote) quote = "'";
  }
  return false;
}

// The `echo` at `at` as `print -r --`, or null unless zsh's `echo` would hand
// a consumer other bytes than bash's (ADR-0052).
//
// It reads `masked`, not `words`: a substitution inside `[[ … ]]` or `(( … ))`
// is a command of its own, and its `echo` feeds a consumer like any other.
function echoEdit(at) {
  if (!echoIsBuiltinCommand(at)) return null;
  const span = echoSpan(at);
  if (!stdoutConsumed(span.view, at, span.from) || !echoReadsBackslash(span)) return null;
  return echoFlagsEdit(at, span);
}

// Whether the `echo` at `at` is the builtin in command position, after
// assignments or `builtin` only: `command echo` runs the external one, which
// reads no escapes.
function echoIsBuiltinCommand(at) {
  const before = wordsBefore(at, masked);
  return before.slice(before.findLastIndex((w) => w.includes('`')) + 1)
    .every((w) => w === 'builtin' || ASSIGNMENT.test(w));
}

// The command of the `echo` at `at`: `view` is `masked` with the substitutions
// and parameters nested after `echo` blanked, and its arguments run from
// `from` to `end`. A backtick closes the one the `echo` stands in, if any.
function echoSpan(at) {
  const from = at + 'echo'.length;
  const inBacktick = (masked.slice(0, at).match(/`/g) || []).length % 2 === 1;
  const nested = new RegExp('\\$\\{[^{}]*\\}|\\([^()]*\\)' + (inBacktick ? '' : '|`[^`]*`'), 'g');
  const rest = blankNested(masked.slice(from), nested, '_');
  const stop = rest.search(/[;|\n)}`]|(?<![<>])&(?!>)/);
  return { view: masked.slice(0, from) + rest, from: from, end: from + (stop === -1 ? rest.length : stop) };
}

// Whether an argument hands the `echo` of `span` a `$` or a backslash it reads.
// Redirection targets are not arguments.
function echoReadsBackslash({ view, from, end }) {
  const args = view.slice(from, end).replace(/(?:\d*[<>]+[&|]?|&>>?)\s*\S*/g, blankRun);
  return reachesEcho(from, end, (i) => args[i - from] !== ' ');
}

// The edit for the `echo` at `at` given its flags: none (`--` counts as none:
// both shells print it as data) or a sole unquoted `-n`; else null. bash takes
// every leading `-[neE]+` word as flags, and zsh stops at `-`: after `-n`, any
// `-…` word is left alone.
function echoFlagsEdit(at, { from, end }) {
  // The argument after `offset`: as written, as masked, and the offset past it.
  const argAt = (offset) => {
    const m = /^\s+(\S+)/.exec(masked.slice(from + offset, end));
    if (!m) return { text: '', masked: '', next: offset };
    const next = offset + m.index + m[0].length;
    return { text: command.substr(from + next - m[1].length, m[1].length), masked: m[1], next: next };
  };
  const isFlag = (arg) => /^-(?!-$)/.test(arg.text.replace(/['"\\]/g, ''));
  const first = argAt(0);
  if (!isFlag(first)) return { start: at, length: 4, from: 'echo', to: 'print -r --' };
  if (first.text !== '-n' || first.masked !== '-n' || isFlag(argAt(first.next))) return null;
  const length = first.next + 4;
  return { start: at, length: length, from: command.substr(at, length), to: 'print -rn --' };
}

// What a parameter pattern holds, from `from` up to the `/` that starts the
// replacement (`stopAtSlash`) or the `}` that closes the expansion. Nested
// `${…}` and `$(…)` are skipped, and their text left out of `pattern`.
function patternAt(text, from, stopAtSlash) {
  let pattern = '';
  let depth = 0;
  let i = from;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === '$' && (text[i + 1] === '{' || text[i + 1] === '(')) { depth++; i++; continue; }
    if (depth && (ch === '}' || ch === ')')) { depth--; continue; }
    if (!depth && (ch === '}' || (stopAtSlash && ch === '/'))) break;
    if (!depth) pattern += ch;
  }
  return { pattern: pattern, end: i };
}

// The opening of a deny reason for bash syntax zsh lacks.
const bashSyntaxReason = (what, form) => what + ': `' + form + '`. It is bash syntax: zsh ' +
  'aborts with `bad substitution`. ';
// The `${…}` starting at `at`, closed: an unterminated one stops at the first
// blank, and is quoted with a `}`.
function braceForm(at) {
  const { end } = patternAt(patterns, at + 2, false);
  return patterns[end] === '}' ? command.slice(at, end + 1)
    : /^\$\{[^}\s]*/.exec(command.slice(at))[0] + '}';
}

// Deny reasons for zsh's lowercase special parameters a bash habit assigns
// (ADR-0042).
const CLOBBER_REASON = {
  path: '`path` is tied to `PATH` in zsh: assigning it replaces the command search ' +
    'path, and every later command fails with `command not found`. Use another name ' +
    '(`p`, `file_path`); to change the search path on purpose, write `path+=(…)` or ' +
    '`path=(/x $path)`.',
  status: '`status` is read-only in zsh (it mirrors `$?`): assigning it aborts the ' +
    'command with `read-only variable: status`. Use another name (`rc`, `state`).',
};
// Whether the value starting at `from` is an array reading the search path, a
// deliberate edit of it: `path=(/x $path)`, `path=(${(s.:.)PATH})`. A scalar
// value joins the array into one entry, so `path=$path` breaks it too.
function readsSearchPath(from) {
  if (words[from] !== '(') return false;
  let end = from;
  for (let depth = 0; end < words.length; end++) {
    if (words[end] === '(') depth++;
    else if (words[end] === ')' && --depth === 0) break;
  }
  return /\$(?:\{(?:\([^)]*\))?)?(?:path|PATH)\b/.test(patterns.slice(from, end));
}
// Whether the bare name at `at` is assigned by its command: a `for`/`select`
// variable, a `read` or `getopts` name, a `printf -v` target, or a declared
// `path`.
function assignsBareName(name, at) {
  const before = wordsBefore(at);
  // Precommand modifiers run the command after them.
  while (/^(?:builtin|command|noglob|exec|nohup)$/.test(before[0]) ||
    ASSIGNMENT.test(before[0] || '')) before.shift();
  const [head] = before;
  if (/[<>]$/.test(before[before.length - 1] || '')) return false; // a redirection target
  return (/^(?:for|select)$/.test(head) && !before.includes('in')) ||
    head === 'read' ||
    (head === 'getopts' && before.length === 2) ||
    (/^(?:printf|print)$/.test(head) && before.length === 2 && before[1] === '-v') ||
    // A bare `local status` assigns nothing; a bare `local path` empties PATH.
    (DECLARATION.test(head) && name === 'path');
}

// An unquoted literal word with a glob in the call's first command: one zsh
// can match against the cwd before anything in the call has run. The command
// ends at `;`, `|`, a newline or a `&` that is not part of a redirection
// (`2>&1`, `&>`). A word with `=` is the flag-value, query and equals rules';
// a here-string word and a `case` word generate no file names. A leading `~`
// is a home directory; `~-`, `~+` and `~1` name the hook's directory stack,
// not the call's.
const FIRST_END = globWords.search(/[;|\n]|(?<![<>])&(?!>)/);
const FIRST_COMMAND = FIRST_END === -1 ? globWords.length : FIRST_END;
const PATH_GLOB = /(?<=^|[\s(`]|(?<!<)[<>])[^\s;&|<>()`=]*[*?[][^\s;&|<>()`=]*(?=$|[\s;&|<>)`])/g;
const LITERAL_PATH = /^(?:~(?![-+\d]))?[\w.*?[\]\/,:@%+-]+$/;
// The starts of the path globs that match nothing, asked of zsh itself in the
// call's cwd: `${~p}` globs the word without running any `$(…)` in it, and
// `always` answers -1 for a word zsh fails on (`~nosuchuser/*`) without a
// subshell, so the timeout's kill stops every search. No answer (no zsh, a
// missing cwd, a timeout) leaves every word alone.
const NO_MATCH_STARTS = new Set();
const candidates = [...globWords.slice(0, FIRST_COMMAND).matchAll(PATH_GLOB)]
  .filter((m) => !/(?:\bcase|<<<)\s*$/.test(globWords.slice(0, m.index)) &&
    literalEdit(m.index, m[0].length, (t) => t, LITERAL_PATH));
if (candidates.length) {
  const r = spawnSync('zsh', ['-f', '-c',
    'cd -- "$1" || exit 3; shift; for p; do { a=( ${~p}(N) ); print -r -- $#a } ' +
    'always { (( TRY_BLOCK_ERROR )) && print -- -1; TRY_BLOCK_ERROR=0 }; done', 'zsh',
    input.cwd].concat(candidates.map((m) => m[0])), { encoding: 'utf8', timeout: 2000 });
  const counts = r.status === 0 ? r.stdout.split('\n') : [];
  candidates.forEach((m, i) => { if (counts[i] === '0') NO_MATCH_STARTS.add(m.index); });
}

// Each rule scans one view and turns a match into a reason, or null to pass it.
const RULES = [
  {
    family: 'glob',
    // A path glob in the first command that matches nothing (ADR-0043).
    view: globWords,
    regex: PATH_GLOB,
    reason(m) {
      if (!NO_MATCH_STARTS.has(m.index)) return null;
      return 'Glob that matches nothing: `' + m[0] + '`. zsh aborts the whole command ' +
        'line with `no matches found`; bash passes the word on. Escape the glob: `' +
        escapeGlobs(m.index, m[0].length) + '`.';
    },
    rewrite: (m) => literalEdit(m.index, m[0].length, () => escapeGlobs(m.index, m[0].length),
      LITERAL_PATH),
  },
  {
    family: 'special',
    // A special parameter as an assignment word or a bare name its command
    // assigns, including zsh's `read "path?prompt"`. `path+=…`, `path[1]=…` and
    // an array value reading the search path are zsh written on purpose. The
    // view keeps double-quoted text for the prompt form; any other match there
    // is ignored.
    view: patterns,
    regex: /(?<=^|[\s;&|(`])(?:"(path|status)\?|(path|status)(?:(\+?)=|(?=[\s;&|)?]|$)))/g,
    reason(m) {
      if (m[1]) return assignsBareName(m[1], m.index) ? CLOBBER_REASON[m[1]] : null;
      const name = m[2];
      if (words.slice(m.index, m.index + name.length) !== name) return null; // quoted text
      const clobbers = m[0].endsWith('=')
        ? isAssignment(m.index) && !m[3] && !(name === 'path' && readsSearchPath(m.index + m[0].length))
        : assignsBareName(name, m.index);
      return clobbers ? CLOBBER_REASON[name] : null;
    },
  },
  {
    family: 'modifier',
    // Unbraced parameters accept history modifiers even inside double quotes.
    view: patterns,
    regex: /(?<!\$)\$([A-Za-z_]\w*):[fgw]*[aAcehlpqQrstux&]/g,
    reason(m) {
      return 'History modifier after an unbraced parameter: `' + m[0] + '`. ' +
        'zsh consumes the colon and modifier instead of keeping the suffix literal, ' +
        'even inside double quotes. Brace the name: `${' + m[1] + '}:…`. ' +
        'For an intentional modifier, make it explicit inside braces (`${' + m[1] + ':…}`).';
    },
  },
  {
    family: 'glob',
    // `--name=value` in word position, the value up to an operator or a
    // parenthesis that is not part of a `$(…)` or backtick substitution in it.
    view: globWords,
    regex: new RegExp('(^|[\\s;&|(`])(' + FLAG + ')((?:\\$\\([^()]*\\)|`[^`]*`|[^\\s;&|<>()`])*)', 'g'),
    span: (m) => [m.index + m[1].length + m[2].length, m[3].length],
    reason(m, start, length) {
      const value = original(start, length);
      const escaped = escapeGlobs(start, length);
      if (escaped === value) return null;
      return 'Glob in a flag value: `' + m[2] + value + '`. zsh matches the WHOLE ' +
        'word against file names, finds none, and aborts with `no matches ' +
        'found`. Escape the glob: `' + m[2] + escaped + '`.';
    },
    rewrite: (m, start, length) => quoteEdit(start, length),
  },
  {
    family: 'glob',
    // A bare word holding a URL query string, `?key=`, or an index in a
    // kubectl output word (INDEX_WORD), or a redirection target of that shape
    // (not a heredoc or here-string word): no one globs on purpose there. A
    // `--name=` word is the rule above's; an assignment value generates no
    // file names. The word stops at `(`, so each word inside a `$(…)` is a
    // word of its own.
    view: globWords,
    regex: new RegExp('(^|[\\s;&|(`]|(?<!<)[<>])(?!' + FLAG + ')([^\\s;&|<>()`]+)', 'g'),
    span: (m) => [m.index + m[1].length, m[2].length],
    reason(m, start, length) {
      const view = valueView(start, length);
      const word = original(start, length);
      if (!QUERY.test(view)) {
        m.subscript = INDEX_WORD.test(view);
        if (!m.subscript || (ASSIGNMENT.test(word) && isAssignment(start))) return null;
        return 'Index read as a glob: `' + word + '`. zsh reads `[…]` as a glob, finds ' +
          'no file, and aborts with `no matches found`; bash passes the word on. Quote ' +
          'it, or escape the glob: `' + escapeGlobs(start, length) + '`.';
      }
      m.cut = cutQueryLength(start + length);
      if (m.cut) {
        const total = length + m.cut;
        const url = original(start, total);
        const fix = literalEdit(start, total, (t) => "'" + t + "'", QUERY_LITERAL_AMP);
        return 'Unquoted `&` in a URL query string: `' + url + '`. Both shells ' +
          'end the command at `&` and run it in the background. ' + (fix
          ? 'Quote the whole URL: `' + fix.to + '`.'
          : 'Escape the `&` and the glob: `' + escapeGlobs(start, total, /[*?[&]/) + '`.');
      }
      if (m[1] !== '<' && m[1] !== '>' && ASSIGNMENT.test(word) && isAssignment(start)) return null;
      return 'Glob in a URL query string: `' + word + '`. zsh reads `?` and `[` as ' +
        'a glob, finds no file, and aborts with `no matches found`. Escape the ' +
        'glob: `' + escapeGlobs(start, length) + '`.';
    },
    // Quoting a leading `~` would stop its expansion; a query cut by `&` is
    // broken in bash too, and only the author can say where it ends.
    rewrite: (m, start, length) => (m[2].startsWith('~') || m.cut ? null
      : quoteEdit(start, length, m.subscript ? INDEX_LITERAL : QUERY_LITERAL)),
  },
  {
    family: 'equals',
    // A word starting with `=` and something after it, or an assignment value
    // starting with `=` (`NAME=` in group 2). The word stops at a parenthesis:
    // the `)` closing a `$(…)` around it is not part of it, and `=(cmd)`, zsh
    // process substitution written on purpose, matches as a lone `=`.
    view: words,
    regex: /(^|[\s;&|(`])([A-Za-z_]\w*=)?(=[^\s;&|()<>`]*)/g,
    span: (m) => [m.index + m[1].length + (m[2] || '').length, m[3].length],
    reason(m, start, length) {
      if (m[3] === '=' || (m[2] && !isAssignment(m.index + m[1].length))) return null;
      const word = original(start, length);
      const fix = /[*?[]/.test(word)
        ? 'Escape the `=` to keep the pattern, as a `case` branch wants: `\\' + word +
          "`; quote the word for the literal text: `'" + word + "'`."
        : 'Escape the `=`: `\\' + word + '`.';
      return 'Equals expansion: `' + word + '`. zsh replaces an unquoted word ' +
        'starting with `=` by the path of the command it names, or fails with ' +
        '`not found`. ' + fix + ' For the path of a command, write `${commands[name]}`.';
    },
    // Escaping the `=` alone is right in every position, a `case` pattern
    // included, once no glob follows it: zsh's `[ ]` and `test` accept `\==`.
    rewrite: (m, start, length) => (/[*?[]/.test(m[3]) ? null
      : literalEdit(start, length, (text) => '\\' + text)),
  },
  {
    family: 'pattern',
    // A pattern-taking modifier on a named parameter: `${v/`, `${v//`, `${v:/`,
    // `${v#`, `${v##`, `${v%`, `${v%%`. `${#v}`, `${=v}` and `${(f)v}` start
    // differently.
    view: patterns,
    regex: /\$\{[A-Za-z_]\w*(\/\/?|:\/|##?|%%?)/g,
    reason(m) {
      const at = m.index + m[0].length;
      const { pattern, end } = patternAt(patterns, at, m[1].endsWith('/'));
      // A parenthesis inside a bracket class (`[(]`) is literal: that is the
      // bracket form of the escape.
      const bare = pattern.replace(/\[\^?\]?[^\]]*\]/g, '');
      // `(a|b)` alternation and `(#…)` flags are zsh pattern syntax on purpose.
      if (!/[()]/.test(bare) || /\||\(#/.test(bare)) return null;
      return 'Parentheses in a parameter pattern: `' + original(m.index, end - m.index) +
        '`. zsh reads `(…)` as a glob group, so the parentheses themselves are ' +
        'never matched: a wrong result, no error. Escape each one (`\\(`, ' +
        '`\\)`), or do the replacement in python or sed.';
    },
  },
  {
    family: 'bashonly',
    // bash's `${!…}`: indirection, name and key lists, last argument. `${!}`,
    // `${!-x}` and `${!:-x}` are `$!` in both shells.
    view: patterns,
    regex: /\$\{!(?:[\w@*$]|#\})/g,
    reason(m) {
      // Unlike rule 3's pattern, the quoted form includes the closing `}`.
      const form = braceForm(m.index);
      const inner = form.slice(3, -1);
      if (inner === '#') {
        return 'Last argument: `${!#}`. zsh expands it to `$!`, the PID of the ' +
          'last background job: a wrong result, no error. Write `${argv[-1]}`.';
      }
      if (/^[@*$]$/.test(inner)) {
        return 'Not a parameter: `' + form + '`. zsh aborts with `bad ' +
          'substitution`. Write `$!` for the PID of the last background job, ' +
          (inner === '$' ? '`$$` for the PID of the shell.' : '`"$@"` for the arguments.');
      }
      // bash's `@` keeps one word per name inside double quotes and `*` joins
      // them; zsh's `(@)` flag is the `@` and its absence the `*`.
      const keys = /^(\w+)\[([@*])\]$/.exec(inner);
      if (keys) {
        const [, name, each] = keys;
        const flags = each === '@' ? '@k' : 'k';
        return bashSyntaxReason('Key list', form) + 'Write `${(' + flags + ')' + name + '}` for the ' +
          'keys of an associative array; for the indices of an array, loop with ' +
          '`for ((i = 1; i <= $#' + name + '; i++))`, zsh indices starting at 1.';
      }
      const prefix = /^(\w+)([@*])$/.exec(inner);
      if (prefix) {
        const [, start, each] = prefix;
        // `(o)` sorts the names, as bash does.
        const flags = each === '@' ? '@ok' : 'ok';
        return bashSyntaxReason('Name list', form) + 'Write `${(' + flags + ')parameters[(I)' + start + '*]}`.';
      }
      // `(P)` takes the place of `!` and keeps any modifier: `${(P)t:-d}`.
      return bashSyntaxReason('Indirect expansion', form) + 'Write `${(P)' + inner + '}`.';
    },
  },
  {
    family: 'bashonly',
    // bash's `${v@Q}` family on a name, a positional or `@`/`*`, with an
    // optional subscript. zsh has no `@` operator: every form aborts.
    view: patterns,
    regex: /\$\{(#?)([A-Za-z_]\w*|\d+|[@*?$-])(\[[^\]]*\])?@([^}\s]?)/g,
    reason(m) {
      const [, hash, name, subscript, op] = m;
      const form = braceForm(m.index);
      if (hash || !/^[QEPAKaUuLk]$/.test(op)) {
        return 'Not a transformation: `' + form + '`. zsh and bash both abort ' +
          'with `bad substitution`.';
      }
      // `[@]` and `$@` keep one word per element inside double quotes, as zsh's
      // `(@)` flag does; `[*]` and `$*` join them.
      const each = subscript === '[@]' || name === '@';
      const list = each || subscript === '[*]' || name === '*';
      // A literal index moves up by one: bash counts from 0, zsh from 1.
      const index = (subscript || '').replace(/^\[(\d+)\]$/, (s, i) => '[' + (+i + 1) + ']');
      const target = (/^[@*]$/.test(name) ? 'argv' : name) + (list ? '' : index);
      const flag = (f) => '${(' + (each ? '@' : '') + f + ')' + target + '}';
      const rewrites = {
        // `"${(qq)a}"` joins before quoting, `'a b c'`; bash quotes each word
        // first, `'a b' 'c'`.
        // `${v+…}`: bash quotes an unset scalar as nothing, zsh's `(qq)` as `''`.
        Q: list ? (each ? flag('qq') : '${(j: :)${(@qq)' + target + '}}')
          : '${' + target + '+' + flag('qq') + '}',
        // `o` reads `\101` as octal, as bash's `@E` does.
        E: flag('g:o:'),
        U: flag('U'),
        L: flag('L'),
        // `(C)` capitalises every word; bash's `@u` only the first character.
        u: list ? null : '${(U)' + target + '[1]}${' + target + '[2,-1]}',
      };
      const trap = bashSyntaxReason('Parameter transformation', form);
      if (op === 'P') {
        return trap + 'Write `' + flag('%') + '`, with zsh\'s prompt escapes ' +
          "(`%n`, `%~`) in place of bash's (`\\u`, `\\w`).";
      }
      // The shifted index assumes an indexed array, the usual case.
      const shifted = index !== (subscript || '') ? ' That reads `' + name + '` as an ' +
        "indexed array; an associative array's key stays as written." : '';
      return rewrites[op] ? trap + 'Write `' + rewrites[op] + '`.' + shifted
        : trap + 'zsh has no flag for it: do it in python or sed.';
    },
  },
  {
    family: 'echo',
    // zsh's `echo` reads backslash escapes, bash's does not: `echo "$json" | jq`
    // hands jq raw control characters (ADR-0052).
    view: masked,
    regex: /(?<=^|[\s;&|(`{])echo(?=[\s;&|)<>`}]|$)/g,
    reason(m) {
      m.edit = echoEdit(m.index);
      return m.edit && 'echo';
    },
    rewrite: (m) => m.edit,
  },
];

// A rule without a known family would ship without its session-summary line,
// even when no test triggers it (ADR-0044).
for (const rule of RULES) {
  if (!FAMILIES[rule.family]) throw new Error('expansion.js: a rule without a known family: ' + rule.regex);
}

// Every rewritable hit is collected; the first hit a rule cannot rewrite denies.
const reasons = [];
const edits = [];
const reasonFamilies = new Set();
const editFamilies = new Set();
for (const rule of RULES) {
  for (const m of rule.view.matchAll(rule.regex)) {
    const span = rule.span ? rule.span(m) : [];
    const reason = rule.reason(m, ...span);
    if (!reason) continue;
    const edit = rule.rewrite && rule.rewrite(m, ...span);
    // A span an earlier rule already rewrote keeps that edit: the path-glob
    // escape and a quoted kubectl index word can match the same word.
    const overlaps = (e) => edit.start < e.start + e.length && e.start < edit.start + edit.length;
    if (edit && edits.some(overlaps)) continue;
    if (edit) { edits.push(edit); editFamilies.add(rule.family); continue; }
    reasons.push(reason);
    reasonFamilies.add(rule.family);
    break;
  }
}

if (reasons.length) {
  // The edits are dropped: the retry gets them again.
  deny('zsh-wordsplit-guard: the Bash tool runs zsh, which ' + ([...reasonFamilies].every((f) => EXPAND_NOTHING.has(f)) ? 'reads' : 'expands') + ' this ' +
    'differently from bash.\n' + reasons.map((r) => '- ' + r).join('\n'), [...reasonFamilies]);
} else if (edits.length) {
  let rewritten = command;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    rewritten = rewritten.slice(0, e.start) + e.to + rewritten.slice(e.start + e.length);
  }
  // A family without a REWRITE_WHY clause quotes a word zsh would expand.
  const families = [...editFamilies];
  const quoting = families.every((f) => !REWRITE_WHY[f]);
  const why = [!families.every((f) => REWRITE_WHY[f]) && 'which would otherwise expand them',
    ...families.map((f) => REWRITE_WHY[f])].filter(Boolean).join(' and ');
  rewrite(input.toolInput, rewritten, 'zsh-wordsplit-guard rewrote ' +
    edits.reverse().map((e) => '`' + e.from + '` as `' + e.to + '`').join(', ') +
    ': the Bash tool runs zsh, ' + why + '. The command ran ' +
    (quoting ? 'with that quoting' : 'rewritten') + '; write it yourself next time.',
    [...editFamilies]);
}
