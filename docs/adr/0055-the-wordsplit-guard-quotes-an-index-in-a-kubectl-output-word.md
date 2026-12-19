---
status: accepted
---

# The wordsplit guard quotes an index in a kubectl output word

Amends [ADR-0037](0037-the-wordsplit-guard-rewrites-a-url-query-string.md),
which names a URL query as the one bare-word glob shape no one writes on
purpose. Issue #1089 found a second one: a kubectl or jq output word.

    kubectl get pod -o custom-columns=NAME:.metadata.name,IMG:.spec.containers[0].image
    kubectl get pod -o jsonpath={.items[0].metadata.name}   # zsh: no matches found

The value is a word of its own after a short flag, so the flag-value rule
(`--name=value`) does not see it.

## The line

A bare word or a redirection target holding an index subscript, `[` digits
`]`, outside `${…}`, `$name[…]`, `$(…)` and backticks, is treated like a URL
query when the word also holds `=` or `:`, or starts with `{`. That is the
syntax of custom-columns, jsonpath and go-template, not a file glob.

- **Rewritten** in single quotes when the word is literal text. jsonpath's
  `{…}` counts as literal when no `,` follows the `{`: without one, neither
  shell brace-expands it.
- **Denied**, naming the word with each glob escaped, when it holds an
  expansion, a quote or an escape, or a `{…,…}` that bash brace-expands.
- **Escaped**, not quoted, when the path-glob rule (ADR-0043) also matches
  the word (`scp host:dir/f[1] .` in the call's first command): a span keeps
  the first rule's edit, so two edits never land on one word.
- **Left alone**: an assignment value, a `case` pattern, `[[ ]]`, a
  here-string, and every other bare glob (`ls a[0]`, `ls a[0-9]:x`).

Like ADR-0037, the rewrite is unconditional: the issue asked to rewrite only
when no file matches, but the path-glob check (ADR-0043) asks zsh about the
call's first command only, and `kubectl … | jq` is the usual shape. A file
named like a custom-columns spec is far rarer than the trap.

`[*]` (`{.items[*].metadata.name}`) aborts the same way and is not covered:
the issue scoped the rule to digits. Widen `INDEX_WORD` in `expansion.js` if
it shows up.
