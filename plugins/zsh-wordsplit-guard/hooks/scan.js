// Shared by guard.js and expansion.js: the hook's input and output, and a masked
// reading of a command that keeps only the text zsh itself expands.
const fs = require('fs');

// The Bash command of a PreToolUse payload, or null for anything else.
// `toolInput` is the whole input, which a rewrite returns with only `command` changed;
// `cwd` is where the command will run.
// The hook's JSON payload, or {} when stdin holds none.
function readPayload() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8')) || {}; } catch (e) { return {}; }
}

function readBashInput() {
  const input = readPayload();
  const toolInput = input.tool_input || {};
  const command = String(toolInput.command || '');
  if (input.tool_name !== 'Bash' || !command) return null;
  return { command: command, description: String(toolInput.description || ''), toolInput: toolInput,
    cwd: String(input.cwd || process.cwd()) };
}

// `families`: the rule families (families.js) behind a verdict. Logged under
// ZSH_GUARD_FAMILIES for rewrites.test.js, which ties every rule to its line
// in the session summary.
function logFamilies(families) {
  if (process.env.ZSH_GUARD_FAMILIES) fs.appendFileSync(process.env.ZSH_GUARD_FAMILIES, JSON.stringify(families || []) + '\n');
}

function deny(reason, families) {
  logFamilies(families);
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

// `updatedInput` without a `permissionDecision`: the call keeps its normal
// permission flow, and permission rules are evaluated against the rewritten
// command. Measured on 2.1.302 — the docs only describe it beside `"allow"` or
// `"ask"`. `additionalContext` tells the model what actually ran.
function rewrite(toolInput, command, context, families) {
  logFamilies(families);
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: Object.assign({}, toolInput, { command: command }),
      additionalContext: context,
    },
  }));
}

// The delimiter of a heredoc opened at `at` (the first `<`), or null for the
// `<<<` here-string. Quotes and backslashes around the word are not part of it;
// any of them makes the body literal, otherwise zsh expands parameters in it.
function heredocAt(text, at) {
  const m = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()])+)/.exec(text.slice(at));
  if (!m || text[at + 2] === '<') return null;
  return {
    length: m[0].length,
    delimiter: m[2].replace(/['"\\]/g, ''),
    stripTabs: m[1] === '-',
    expands: !/['"\\]/.test(m[2]),
  };
}

// Two views of the command, each the same length as it, so a position in one is
// a position in the command. Both blank what zsh does not expand: single-quoted
// text, a backslash-escaped character, a `#` comment, a heredoc body up to its
// terminator line. `words` also blanks double-quoted text, where neither word
// splitting, equals expansion nor globbing happens, except for a `$(…)` or
// backtick inside it, which is a shell of its own. `patterns` keeps
// double-quoted text, because `"${v/(x)/y}"` still matches a pattern, and the
// body of a heredoc with an unquoted delimiter, which zsh expands the same way:
// such a body reads like double-quoted text whose `"` is literal, with its
// `$(…)` and backticks a shell of their own in both views.
// A quote character becomes `_`, so `'a'b` stays one word.
function maskedViews(text, context) {
  let words = '';
  let patterns = '';
  const keep = (ch) => { words += ch; patterns += ch; };
  const blank = (ch) => keep(ch === '\n' ? '\n' : '_');
  // Each frame is a quoting context; `depth` counts open `(` inside a `$(…)`.
  const stack = [{ kind: context || 'plain', depth: 0 }];
  const pending = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const top = stack[stack.length - 1];
    const prev = i ? text[i - 1] : '\n';
    if (top.kind === 'single') {
      blank(ch);
      if (ch === "'") stack.pop();
    } else if (top.kind === 'comment') {
      if (ch === '\n') { stack.pop(); i--; } else blank(ch);
    } else if (ch === '\\' && i + 1 < text.length) {
      // One placeholder per source character: offsets in the views are offsets in text.
      if (text[i + 1] === '\n') keep('  '); else { blank(ch); blank(text[i + 1]); }
      i++;
    } else if (top.kind === 'double' || top.kind === 'body') {
      if (ch === '"' && top.kind === 'double') { stack.pop(); words += '_'; patterns += ch; }
      else if (ch === '$' && text[i + 1] === '(') { keep('$('); i++; stack.push({ kind: 'subst', depth: 0 }); }
      else if (ch === '`') { keep(ch); stack.push({ kind: 'backtick', depth: 0 }); }
      else { words += ch === '\n' ? '\n' : '_'; patterns += ch; }
    } else if (ch === "'") {
      blank(ch); stack.push({ kind: 'single' });
    } else if (ch === '"') {
      words += '_'; patterns += ch; stack.push({ kind: 'double' });
    } else if (ch === '`' && top.kind === 'backtick') {
      keep(ch); stack.pop();
    } else if (ch === '#' && /\s/.test(prev)) {
      blank(ch); stack.push({ kind: 'comment' });
    } else if (ch === '$' && text[i + 1] === '(') {
      keep('$('); i++; stack.push({ kind: 'subst', depth: 0 });
    } else if (ch === '(') {
      keep(ch); top.depth++;
    } else if (ch === ')' && top.kind === 'subst' && top.depth === 0) {
      keep(ch); stack.pop();
    } else if (ch === ')') {
      keep(ch); top.depth = Math.max(0, top.depth - 1);
    } else if (ch === '<' && text[i + 1] === '<' && prev !== '<') {
      const heredoc = heredocAt(text, i);
      if (heredoc) {
        pending.push(heredoc);
        // Delimiter quoting controls body expansion; never treat it as a command word.
        for (const c of text.slice(i, i + heredoc.length)) blank(c);
        i += heredoc.length - 1;
      } else keep(ch);
    } else if (ch === '\n' && pending.length) {
      keep(ch);
      // The bodies start on the next line, one after another, each ending on a
      // line that is exactly its delimiter.
      for (const { delimiter, stripTabs, expands } of pending.splice(0)) {
        // Every line up to the terminator, each with its newline, is body.
        let body = '';
        let terminator = '';
        for (let at = i + 1; ;) {
          const end = text.indexOf('\n', at);
          const line = text.slice(at, end === -1 ? text.length : end);
          if ((stripTabs ? line.replace(/^\t+/, '') : line) === delimiter) { terminator = line; break; }
          if (end === -1) { body += line; break; }
          body += line + '\n';
          at = end + 1;
        }
        const views = expands ? maskedViews(body, 'body') : null;
        if (views) { words += views.words; patterns += views.patterns; }
        else for (const c of body) blank(c);
        for (const c of terminator) blank(c);
        i += body.length + terminator.length;
      }
    } else {
      keep(ch);
    }
  }
  return { words: words, patterns: patterns };
}

// Conditions and arithmetic use operators, not splitting command words.
function maskNonSplitting(text) {
  return text
    .replace(/\[\[[\s\S]*?\]\]/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\(\((?:[^()]|\([^()]*\))*\)\)/g, (m) => m.replace(/[^\n]/g, ' '));
}

// The opt-out of the word-splitting rules, guard.js and command.js: `[nosplit]`
// in the call's description, or ALLOW_ZSH_NOSPLIT for the session. Explicit
// values only: `ALLOW_ZSH_NOSPLIT=0` must mean off, not "non-empty string,
// therefore on".
const ON = new Set(['1', 'true', 'yes']);
function noSplitOptedOut(input) {
  return ON.has(String(process.env.ALLOW_ZSH_NOSPLIT || '').toLowerCase()) ||
    /\[nosplit\]/i.test(input.description);
}
const NOSPLIT_OPT_OUT_HINT = 'Deliberate non-split: [nosplit] in the description, or ' +
  'ALLOW_ZSH_NOSPLIT=1 for the session.';

// Where `text`, following an argument or a group's closing word, sends that
// command's stdout: true for a consumer (`>f`, `1>f`, `>>f`, `&>f`, `| x`),
// false for the tool output alone (`>&2`, `1>&2`: a redirection replaces the
// stdout the command inherits), null when it leaves stdout as inherited (`2>f`,
// `2>&1`, `||`, nothing). zsh's MULTIOS writes to every stdout target, so a
// file or pipe beside `>&2` still counts.
function stdoutRoute(text) {
  // Up to the command's end; `&>` and `>&` are redirections, not separators.
  const rest = /^(?:[^;&|\n)}`]|&(?=>)|(?<=>)&)*/.exec(text)[0];
  const next = text.slice(rest.length);
  if (/(?<![\d>&])(?:1?>>?|&>>?)(?!&)/.test(rest) || (next[0] === '|' && next[1] !== '|')) return true;
  return /(?<![\d>&])1?>&\s*(?:[02-9]|-)/.test(rest) ? false : null;
}

// A group whose output a command reads: `$(…)`, `<(…)`, `>(…)`, backticks.
const SUBSTITUTION = /^(?:\$\(|[<>]\(|`)$/;

// What opens or closes a group: substitutions, parentheses, braces, backticks,
// and compound keywords in command position.
const GROUP_TOKEN = /\$\(|[<>]\(|[(){}`]|(?<=(?:^|[;&|\n(){]|\b(?:then|do|else|elif))\s*)(?:if|while|until|for|select|case|fi|done|esac)\b/g;

// Whether the text at `start`..`end` of the masked view `view` hands its
// stdout to a consumer: a pipe or redirection after it, an enclosing
// substitution, or an enclosing group whose closing word pipes or redirects,
// unless a `>&2` nearer to it sends stdout to the tool output (ADR-0035).
// Shared by every hook script that needs that definition.
// shortcut: a function body counts as a group, so `f() { echo $v; }; x=$(f)` is allowed; follow calls if that bites.
function stdoutConsumed(view, start, end) {
  const groups = [];
  // Pushes an opener, pops on a closer and returns what it closed. A `)` in a
  // `case` closes a pattern, not a group.
  const step = (token) => {
    const top = groups[groups.length - 1];
    if ((token === '`' && top === '`') || (token === ')' && top !== 'case') ||
      /^(?:\}|fi|done|esac)$/.test(token)) return groups.pop();
    if (token !== ')') groups.push(/^(?:\$\(|[<>]\(|`|case)$/.test(token) ? token : 'group');
    return undefined;
  };
  const blank = (text) => text.replace(/\$\{[^}]*\}/g, (m) => '_'.repeat(m.length));
  for (const m of blank(view.slice(0, start)).matchAll(GROUP_TOKEN)) step(m[0]);
  // From the command outward: the first redirection or pipe decides, and an
  // enclosing substitution reads whatever reaches it.
  const after = blank(view.slice(end));
  const own = stdoutRoute(after);
  if (own !== null) return own;
  let level = groups.length;
  for (const m of after.matchAll(GROUP_TOKEN)) {
    if (!level) break;
    const closed = step(m[0]);
    if (!closed || groups.length >= level) continue;
    level = groups.length;
    if (SUBSTITUTION.test(closed)) return true;
    const route = stdoutRoute(after.slice(m.index + m[0].length));
    if (route !== null) return route;
  }
  return groups.slice(0, level).some((g) => SUBSTITUTION.test(g));
}

module.exports = { readPayload, readBashInput, deny, rewrite, maskedViews, maskNonSplitting, noSplitOptedOut, NOSPLIT_OPT_OUT_HINT, stdoutConsumed };
