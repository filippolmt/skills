---
status: accepted
---

# The wordsplit guard flags an alternate word with whitespace

Extends ADR-0005's argument-position exceptions, as
[ADR-0032](0032-the-wordsplit-guard-flags-stored-arguments-and-history-modifiers.md)
does. Issue #1076: an unquoted `${p:+--pin v$p}` reached `gh` as one argument,
`--pin v2.107.0`, where bash passes two. gh printed its usage and the run
read like a real failure.

## The line

`command.js` denies an unquoted argument `${name:+word}`, `${name:-word}`,
`${name+word}` or `${name-word}` whose word holds whitespace outside a nested
`${…}`, `$(…)` or backticks; a nested alternate word keeps its whitespace
(`${p:+${q:-a b}}` splits in bash too). Unlike a bare `$var`, the whitespace is in the
source, so several words were meant: there is no assignment to track.

It reuses ADR-0032's argument contexts: `[[ … ]]`, an assignment value, a
`case` word, a here-string, a `for` list (the loop rule's) and `eval` are allowed, and so is
an `echo`/`print` whose output reaches only the tool output (ADR-0035). A
quoted word (`${p:+"a b"}`) and `${=p:+…}` are allowed. The deny offers
`${=name:+…}` and an array; `[nosplit]` and `ALLOW_ZSH_NOSPLIT=1` opt out, as
for every split rule.

An assignment value (`x=${p:+a b}`, `a[1]=x x=…`, `export x=…`) is read by
its own check: ADR-0032's command reader does not count an array-element
assignment as one. That reader now also reads a closed `{…}` word before the
argument (`x{1,2}`, find's `{}`) as part of the command, not a boundary: both
rules missed `cmd x{1,2} $v` before.

Left out: `${name:=word}` and `${name=word}`, which the issue did not name,
and a subscripted name (`${arr[1]:+a b}`).
