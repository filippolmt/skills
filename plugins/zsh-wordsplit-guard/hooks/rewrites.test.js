#!/usr/bin/env node
// Differential check of every rewrite a deny message names, and of every
// rewrite the hook applies itself. Run: node rewrites.test.js
// Each case runs the bash form under bash and the rewrite under zsh, and wants
// the same output: the rewrite is the opt-out of the expansion rules
// (ADR-0022), so a wrong one turns a loud failure into a silent wrong result.
// A deny case also asserts the hook still names that rewrite, so a changed
// message fails here until its case changes with it; an applied case runs the
// hook's own output, so it cannot drift from it. Double quotes and empty
// arrays get their own cases: they are where a rewrite that looks right goes
// wrong (`"{1..$#h}"` stays literal).
//
// Coverage: every deny reason that guard.test.js and expansion.test.js produce
// is reduced to its shape (its backticked spans blanked), and each shape needs
// a case here. A new message branch thus fails this test until it has one. Two
// rewrites inside one shape (`$$` or `"$@"`) are told apart by their cases only.
const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { harness } = require('./testing');
const { FAMILIES } = require('./families');

const hooks = { guard: harness('guard.js'), expansion: harness('expansion.js'), command: harness('command.js') };

// `hook` and `named`: the script that denies `bash`, and a text its reason
// carries. `applied`: the hook rewrites `bash` itself, and that output is what
// runs under zsh. `sort`: compare lines sorted, where only the order is
// unspecified (an associative array's keys). `invalid`: bash rejects the form too, so there
// is no output to match; the rewrite must still run under zsh. `intended`: the
// denied form is broken in bash too, so bash runs this instead. `none`: the
// message names no zsh form, so only `named` is checked; `why` says so, and a
// message that does name one (`Write`, `Quote`, `Escape`, `Brace` before a
// backticked form) fails: run it with a `zsh` case or `intended` instead.
const CASES = [
  // --- for rule (guard.js) ---
  { hook: 'guard', named: '${=v}', setup: 'v="a b c"',
    bash: 'for x in $v; do echo "<$x>"; done', zsh: 'for x in ${=v}; do echo "<$x>"; done' },
  { hook: 'guard', named: '${(f)v}', setup: 'v=$(printf "a b\\nc")',
    bash: 'IFS=$\'\\n\'; for x in $v; do echo "<$x>"; done', zsh: 'for x in ${(f)v}; do echo "<$x>"; done' },
  // One element (docs/adr/0048): zsh counts from 1, bash from 0.
  { hook: 'guard', named: '${=arr[$i]}', setup: { bash: 'arr=(a "2 3"); i=1', zsh: 'arr=(a "2 3"); i=2' },
    bash: 'for x in ${arr[$i]}; do echo "<$x>"; done', zsh: 'for x in ${=arr[$i]}; do echo "<$x>"; done' },
  { hook: 'guard', allowed: true, setup: { bash: 'arr=(a "2 3")', zsh: 'arr=(a "2 3")' },
    bash: 'for x in "${arr[@]}"; do echo "<$x>"; done', zsh: 'for x in $arr[*]; do echo "<$x>"; done' },
  { hook: 'guard', allowed: true, setup: { bash: 'arr=(a "2 3" b)', zsh: 'arr=(a "2 3" b)' },
    bash: 'for x in "${arr[@]:0:2}"; do echo "<$x>"; done', zsh: 'for x in ${arr[1,2]}; do echo "<$x>"; done' },
  { hook: 'guard', named: '${=c}',
    bash: 'for c in "a x" "b x y"; do printf "<%s>" $c; echo; done',
    zsh: 'for c in "a x" "b x y"; do printf "<%s>" ${=c}; echo; done' },
  { hook: 'guard', named: 'for c in a b; do cmd "$c" arg; done',
    bash: 'for c in "a x" "b x"; do printf "<%s>" $c; echo; done',
    zsh: 'for c in a b; do printf "<%s>" "$c" x; echo; done' },
  { hook: 'guard', named: 'for c arg in a x b y; do cmd "$c" "$arg"; done',
    bash: 'for c in "a x" "b y"; do printf "<%s>" $c; echo; done',
    zsh: 'for c arg in a x b y; do printf "<%s>" "$c" "$arg"; echo; done' },

  // --- stored command (command.js) ---
  { hook: 'command', named: 'run_dc() { echo -n hi "$@"; }',
    bash: 'DC="echo -n hi"; $DC "a  b" c; echo', zsh: 'run_dc() { echo -n hi "$@"; }; run_dc "a  b" c; echo' },
  { hook: 'command', named: 'DC=(echo -n hi)',
    bash: 'DC="echo -n hi"; $DC "a  b" c; echo', zsh: 'DC=(echo -n hi); "${DC[@]}" "a  b" c; echo' },
  { hook: 'command', named: 'run_ls() { ls -d "$@"; }',
    bash: 'LS="ls -d"; $LS /', zsh: 'run_ls() { ls -d "$@"; }; run_ls /' },
  { hook: 'command', named: '${=DC}',
    bash: 'DC="printf <%s>"; $DC "a b" c; echo', zsh: 'DC="printf <%s>"; ${=DC} "a b" c; echo' },

  // --- stored arguments and unbraced history modifiers ---
  { hook: 'command', named: '${=files}',
    bash: 'files="a b"; printf "<%s>" $files', zsh: 'files="a b"; printf "<%s>" ${=files}' },
  { hook: 'command', named: '${(f)files}',
    bash: 'files=$(printf "a b\\nc"); IFS=$\'\\n\'; printf "<%s>" $files',
    zsh: 'files=$(printf "a b\\nc"); printf "<%s>" ${(f)files}' },
  { hook: 'command', named: '"${files[@]}"',
    bash: 'files="a b"; printf "<%s>" $files', zsh: 'files=(a b); printf "<%s>" "${files[@]}"' },
  // An alternate word with whitespace (#1076).
  { hook: 'command', named: '${=p:+--pin v$p}',
    bash: 'p=2; printf "<%s>" ${p:+--pin v$p}', zsh: 'p=2; printf "<%s>" ${=p:+--pin v$p}' },
  { hook: 'command', named: 'pin=(--pin "v$p"); cmd "${pin[@]}"',
    bash: 'p=2; printf "<%s>" ${p:+--pin v$p}', zsh: 'p=2; pin=(--pin "v$p"); printf "<%s>" "${pin[@]}"' },
  { hook: 'command', allowed: true, setup: 'p=2',
    bash: 'printf "<%s>" ${p:+"a b"} ${p:+--pin}; x=${p:+a b}; printf "<%s>" "$x"' },
  // An echo to the tool output differs in whitespace only (ADR-0035); `> f` is denied above.
  { hook: 'command', allowed: true, bash: 'echo ${p:-no value}; cat <<<${p:-a b}' },
  { hook: 'expansion', named: '${N}:',
    bash: 'N=abc.def; printf "%s" "$N:refs/x"', zsh: 'N=abc.def; printf "%s" "${N}:refs/x"' },

  { hook: 'expansion', named: '${N}:',
    bash: 'N=aba; printf "%s" "$N:gs/a/b/"', zsh: 'N=aba; printf "%s" "${N}:gs/a/b/"' },

  ...['echo $HOME', 'echo ${HOME}', 'echo $(pwd)', 'echo `pwd`'].map(value => ({
    hook: 'command', named: '${=DC}',
    bash: "DC='" + value + "'; $DC", zsh: "DC='" + value + "'; ${=DC}",
  })),
  { hook: 'guard', named: '${=a}',
    bash: 'a=(x y); unset a; a="x y"; for x in $a; do printf "<%s>" "$x"; done',
    zsh: 'a=(x y); unset a; a="x y"; for x in ${=a}; do printf "<%s>" "$x"; done' },
  ...[s => 'out=$(' + s + '); printf "%s\\n" "$out"',
    s => 'echo "$(' + s + ')"', s => 'cat <<EOF\n$(' + s + ')\nEOF',
    s => 'echo "$(echo "$(' + s + ')")"'].map(wrap => ({
    hook: 'guard', named: '${=a}',
    bash: wrap('a=(x y); unset a; a="x y"; for x in $a; do printf "<%s>" "$x"; done'),
    zsh: wrap('a=(x y); unset a; a="x y"; for x in ${=a}; do printf "<%s>" "$x"; done'),
  })),
  { hook: 'guard', allowed: true, setup: 'v="a b"',
    bash: 'echo "$(for x in $(echo $(echo $(printf "%s\\n" $v))); do printf "<%s>" "$x"; done)"' },
  ...['a=(x y); out=$(a="x y"); for x in $a; do printf "<%s>" "$x"; done',
    'v="a b"; echo "$(echo for x in $v)"',
    'a=(x y); out=$(for x in $a; do printf "<%s>" "$x"; done); printf "%s" "$out"',
    'a=(x y); echo "$(out=$(a="x y"); for x in $a; do printf "<%s>" "$x"; done)"',
  // Bash's bare $a reads only element zero; use its full array for comparison.
  ].map(zsh => ({ hook: 'guard', allowed: true, zsh,
    bash: zsh.replace('in $a;', 'in "${a[@]}";') })),
  { hook: 'guard', allowed: true,
    bash: 'for c in "1 + 2"; do (( n = $c )); printf "%s\\n" "$n"; done' },

  // --- equals expansion ---
  { hook: 'expansion', allowed: true,
    bash: 'N=world; cat << =ls\nhello $N\n=ls' },
  { hook: 'expansion', applied: true,
    bash: 'N=world; cat << --x=*.md\nhello $N\n--x=*.md\necho =ls' },
  { hook: 'expansion', applied: true,
    bash: "N=world; cat << '=ls'\nhello $N\n=ls\necho =ls" },
  { hook: 'expansion', applied: true,
    bash: 'N=world; cat << =ls\nhello $N\n=ls\necho =ls' },
  { hook: 'expansion', applied: true,
    bash: 'N=world; cat <<- =ls\n\thello $N\n\t=ls\necho =ls' },
  { hook: 'expansion', applied: true,
    bash: 'N=world; cat << =ls\n$(echo =ls) $N\n=ls' },
  { hook: 'expansion', applied: true, bash: 'echo ===== =ls' },
  { hook: 'expansion', applied: true, bash: '[ a == a ] && echo same; [ a == b ] || echo differ' },
  { hook: 'expansion', applied: true, bash: 'echo "$(echo =ls)"' },
  { hook: 'expansion', applied: true, setup: 'v="=ab"',
    bash: 'case $v in =ab) echo match;; *) echo no;; esac; w==ab; echo "<$w>"' },
  { hook: 'expansion', named: '\\=$x', setup: 'x=ls', bash: 'echo =$x', zsh: 'echo \\=$x' },
  { hook: 'expansion', named: '\\=*', setup: 'v="=x"',
    bash: 'case $v in =*) echo glob;; *) echo no;; esac', zsh: 'case $v in \\=*) echo glob;; *) echo no;; esac' },
  { hook: 'expansion', named: "'=*'", bash: 'echo =*', zsh: "echo '=*'" },

  // --- glob in a flag value: `a.md` exists, so bash leaves no-match words alone ---
  { hook: 'expansion', applied: true, bash: 'echo --include=*.md --format=[%h] --x=?' },
  { hook: 'expansion', applied: true, bash: 'echo --x=*.md;echo ok' },
  // A backslash escape before the word must not shift where it is found.
  { hook: 'expansion', applied: true, bash: 'echo "a\\|b" a\\ b --include=*.md' },
  { hook: 'expansion', named: '--include=\\*.$e', setup: 'e=md',
    bash: 'echo --include=*.$e', zsh: 'echo --include=\\*.$e' },
  { hook: 'expansion', named: '--x=\\*.{md,txt}', bash: 'echo --x=*.{md,txt}', zsh: 'echo --x=\\*.{md,txt}' },
  { hook: 'expansion', applied: true, bash: 'echo --x=~/*.md' },
  { hook: 'expansion', named: '`pwd`\\*', bash: 'echo --x=`pwd`*', zsh: 'echo --x=`pwd`\\*' },

  // --- glob in a URL query string ---
  { hook: 'expansion', applied: true,
    bash: 'echo HEAD?recursive=1 https://h/x?a=1 h/x?a[]=1 h/x?a-b=1 h/x?a=1#f u=h/x?a=1' },
  { hook: 'expansion', applied: true, bash: 'x=$(echo h/x?a=1); echo "$x"; echo "$(echo h/y?b=2)"' },
  { hook: 'expansion', allowed: true, bash: 'u=h/x?a=1; X=h/y?b=2 printenv X; echo "$u"' },
  { hook: 'expansion', named: '"repos/$r"\\?page=2', setup: 'r=o',
    bash: 'echo "repos/$r"?page=2', zsh: 'echo "repos/$r"\\?page=2' },
  { hook: 'expansion', named: '~/x\\?a=1', bash: 'echo ~/x?a=1', zsh: 'echo ~/x\\?a=1' },
  // `&` ends the command in both shells: bash runs the URL the author meant.
  { hook: 'expansion', named: "'h/x?a=1&b=2'", bash: 'echo h/x?a=1&b=2',
    intended: 'echo "h/x?a=1&b=2"', zsh: "echo 'h/x?a=1&b=2'" },
  { hook: 'expansion', named: 'h/x\\?a=1\\&b=$n', setup: 'n=2', bash: 'echo h/x?a=1&b=$n',
    intended: 'echo "h/x?a=1&b=$n"', zsh: 'echo h/x\\?a=1\\&b=$n' },
  { hook: 'expansion', named: '"h/x"\\?a=1\\&b=2', bash: 'echo "h/x"?a=1&b=2',
    intended: 'echo "h/x?a=1&b=2"', zsh: 'echo "h/x"\\?a=1\\&b=2' },
  { hook: 'expansion', allowed: true,
    bash: 'x=$(echo d) u=h/x?a=1 printenv u; case x in x ) u=h/y?b=2 ;; esac; echo "$u"' },
  { hook: 'expansion', applied: true, bash: 'echo x >o?a=1; cat <o?a=1; echo x?a+b=1' },

  // --- an index in a kubectl output word (#1089) ---
  { hook: 'expansion', applied: true,
    bash: 'echo custom-columns=N:.a,I:.c[0].i jsonpath={.items[0].x} {.items[1].x} a:b[0]' },
  { hook: 'expansion', named: '{.a\\[0],.b}', bash: 'echo {.a[0],.b}', zsh: 'echo {.a\\[0],.b}' },
  { hook: 'expansion', named: 'jsonpath={.a\\[0].$f}', setup: 'f=x',
    bash: 'echo jsonpath={.a[0].$f}', zsh: 'echo jsonpath={.a\\[0].$f}' },
  { hook: 'expansion', allowed: true, bash: 'j=a:b[0]; echo "$j" "a:b[0]"' },

  // --- parentheses in a parameter pattern ---
  { hook: 'expansion', named: '`\\(`', setup: 'b="see (x, y)"',
    bash: 'echo "${b/(x, y)/X}"', zsh: 'echo "${b/\\(x, y\\)/X}"' },

  // --- bash's ${!…} ---
  { hook: 'expansion', named: '${(P)t}', setup: 'T0=zero; t=T0',
    bash: 'echo ${!t}', zsh: 'echo ${(P)t}' },
  { hook: 'expansion', named: '${(P)t}', setup: 'T0="a  b"; t=T0',
    bash: 'echo "${!t}"', zsh: 'echo "${(P)t}"' },
  { hook: 'expansion', named: '${(P)u:-d}', setup: 'u=UNSET_ZZQ',
    bash: 'echo "${!u:-d}"', zsh: 'echo "${(P)u:-d}"' },
  { hook: 'expansion', named: '${(P)1}', setup: 'T0=zero; set -- T0',
    bash: 'echo ${!1}', zsh: 'echo ${(P)1}' },
  { hook: 'expansion', named: '${(@ok)parameters[(I)ZZQ_*]}', setup: 'ZZQ_B=1; ZZQ_A=2',
    bash: 'for n in "${!ZZQ_@}"; do echo "<$n>"; done',
    zsh: 'for n in "${(@ok)parameters[(I)ZZQ_*]}"; do echo "<$n>"; done' },
  { hook: 'expansion', named: '${(ok)parameters[(I)ZZQ_*]}', setup: 'ZZQ_B=1; ZZQ_A=2',
    bash: 'for n in "${!ZZQ_*}"; do echo "<$n>"; done',
    zsh: 'for n in "${(ok)parameters[(I)ZZQ_*]}"; do echo "<$n>"; done' },
  { hook: 'expansion', named: '${(ok)parameters[(I)ZZQ_*]}', setup: 'ZZQ_B=1; ZZQ_A=2',
    bash: 'echo ${!ZZQ_*}', zsh: 'echo ${(ok)parameters[(I)ZZQ_*]}' },
  { hook: 'expansion', named: '${(@k)h}', sort: true,
    setup: { bash: 'declare -A h=([k 1]=a [k2]=b)', zsh: 'typeset -A h; h=("k 1" a k2 b)' },
    bash: 'for k in "${!h[@]}"; do echo "<$k>"; done', zsh: 'for k in "${(@k)h}"; do echo "<$k>"; done' },
  { hook: 'expansion', named: '${(@k)h}',
    setup: { bash: 'declare -A h=()', zsh: 'typeset -A h' },
    bash: 'for k in "${!h[@]}"; do echo "<$k>"; done; echo end', zsh: 'for k in "${(@k)h}"; do echo "<$k>"; done; echo end' },
  // Indices differ in base (bash 0, zsh 1), so the case compares what they index.
  { hook: 'expansion', named: '${(k)h}', setup: { bash: 'declare -A h=([k 1]=a)', zsh: 'typeset -A h; h=("k 1" a)' },
    bash: 'for k in "${!h[*]}"; do echo "<$k>"; done', zsh: 'for k in "${(k)h}"; do echo "<$k>"; done' },
  { hook: 'expansion', named: 'for ((i = 1; i <= $#a; i++))', setup: 'a=(x "y z" w)',
    bash: 'for i in "${!a[@]}"; do echo "<${a[$i]}>"; done',
    zsh: 'for ((i = 1; i <= $#a; i++)); do echo "<${a[$i]}>"; done' },
  { hook: 'expansion', named: 'for ((i = 1; i <= $#a; i++))', setup: 'a=()',
    bash: 'for i in "${!a[@]}"; do echo "<${a[$i]}>"; done; echo end',
    zsh: 'for ((i = 1; i <= $#a; i++)); do echo "<${a[$i]}>"; done; echo end' },
  { hook: 'expansion', named: '${argv[-1]}', setup: 'set -- a "b c"',
    bash: 'echo "${!#}"', zsh: 'echo "${argv[-1]}"' },
  { hook: 'expansion', named: '"$@"', invalid: true, setup: 'set -- a "b c"',
    bash: 'for x in "${!@}"; do echo "<$x>"; done', zsh: 'for x in "$@"; do echo "<$x>"; done' },
  { hook: 'expansion', named: '`$$`', invalid: true,
    bash: 'echo ${!$}', zsh: 'echo $$' },

  // --- bash's ${v@…} ---
  { hook: 'expansion', named: '${v+${(qq)v}}', setup: 'v="it\'s a  b"',
    bash: 'echo "${v@Q}"', zsh: 'echo "${v+${(qq)v}}"' },
  { hook: 'expansion', named: '${v+${(qq)v}}', setup: 'v=""',
    bash: 'echo "<${v@Q}>"', zsh: 'echo "<${v+${(qq)v}}>"' },
  { hook: 'expansion', named: '${v+${(qq)v}}', setup: 'unset v',
    bash: 'echo "<${v@Q}>"', zsh: 'echo "<${v+${(qq)v}}>"' },
  { hook: 'expansion', named: '${(@qq)a}', setup: 'a=("a b" c)',
    bash: 'printf "<%s>" "${a[@]@Q}"; echo', zsh: 'printf "<%s>" "${(@qq)a}"; echo' },
  { hook: 'expansion', named: '${(@qq)a}', setup: 'a=()',
    bash: 'printf "<%s>" "${a[@]@Q}"; echo', zsh: 'printf "<%s>" "${(@qq)a}"; echo' },
  { hook: 'expansion', named: '${(j: :)${(@qq)a}}', setup: 'a=("a b" c)',
    bash: 'printf "<%s>" "${a[*]@Q}"; echo', zsh: 'printf "<%s>" "${(j: :)${(@qq)a}}"; echo' },
  { hook: 'expansion', named: '${(@qq)argv}', setup: 'set -- "a b" c',
    bash: 'printf "<%s>" "${@@Q}"; echo', zsh: 'printf "<%s>" "${(@qq)argv}"; echo' },
  { hook: 'expansion', named: '${1+${(qq)1}}', setup: 'set -- "a b"',
    bash: 'echo ${1@Q}', zsh: 'echo ${1+${(qq)1}}' },
  { hook: 'expansion', named: '${(g:o:)v}', setup: "v='a\\tb\\\\n \\101 \\x41 \\e'",
    bash: 'printf %s "${v@E}" | od -c', zsh: 'printf %s "${(g:o:)v}" | od -c' },
  { hook: 'expansion', named: '${a[2]+${(qq)a[2]}}', setup: 'a=(x "y z" w)',
    bash: 'echo ${a[1]@Q}', zsh: 'echo ${a[2]+${(qq)a[2]}}' },
  { hook: 'expansion', named: '${(U)v}', setup: 'v="ab cd"',
    bash: 'echo "${v@U}"', zsh: 'echo "${(U)v}"' },
  { hook: 'expansion', named: '${(@L)a}', setup: 'a=("A B" C)',
    bash: 'printf "<%s>" "${a[@]@L}"; echo', zsh: 'printf "<%s>" "${(@L)a}"; echo' },
  { hook: 'expansion', named: '${(U)v[1]}${v[2,-1]}', setup: 'v="ab cd"',
    bash: 'echo "${v@u}"', zsh: 'echo "${(U)v[1]}${v[2,-1]}"' },
  // Prompt escapes differ by design, so the case compares plain text.
  { hook: 'expansion', named: '${(%)v}', setup: 'v="plain text"',
    bash: 'echo "${v@P}"', zsh: 'echo "${(%)v}"' },
  // No zsh form to run: the message names python or sed, or that bash fails too.
  { hook: 'expansion', named: 'python or sed', none: true, why: 'no zsh form exists',
    bash: 'echo ${v@a}' },
  { hook: 'expansion', named: 'both abort', none: true, why: 'bash fails too',
    bash: 'echo ${v@x}' },
  // --- path glob with no match (expansion.js, asked in this test's cwd) ---
  { hook: 'expansionInCwd', applied: true, bash: 'cat a.md *.zz 2>&1; echo "rc=$?"' },
  { hook: 'expansionInCwd', applied: true, bash: 'for f in *.zz; do echo "<$f>"; done' },
  // Its edges: a glob that matches, and one after a command that creates the match.
  { hook: 'expansionInCwd', allowed: true, bash: 'cat a.md *.md' },
  { hook: 'expansionInCwd', allowed: true, bash: 'touch b.yy; ls *.yy; rm b.yy' },
  // Each exemption beside the nearest form the rule does rewrite.
  { hook: 'expansionInCwd', allowed: true, bash: 'cat <<< *.zz' },
  { hook: 'expansionInCwd', applied: true, bash: 'echo x >*.zz; ls; rm \\*.zz' },
  { hook: 'expansionInCwd', allowed: true, bash: 'case *.zz in x) echo y;; *) echo n;; esac' },
  { hook: 'expansionInCwd', applied: true, bash: 'echo done *.zz' },
  { hook: 'expansionInCwd', applied: true, bash: 'echo ~/no-such-zz/*.zz' },
  // `~-/*.zz` has no case here: the hook leaves it alone because it cannot see
  // the call's directory stack, and zsh still aborts where bash prints the word.
  // A `--include=*.zz` word is the flag-value rule's, whose cases are above.
  // --- echo reads backslash escapes (expansion.js) ---
  { hook: 'expansion', applied: true, setup: 'out=\'[{"t":"a\\nb","p":"C:\\\\x"}]\'',
    bash: 'echo "$out" | od -c' },
  { hook: 'expansion', applied: true, setup: 'out=\'a\\nb\\\\c\'',
    bash: 'echo "$out" > f.out; echo "$out" >> f.out; od -c f.out; rm f.out' },
  { hook: 'expansion', applied: true, setup: 'out=\'a\\tb\'',
    bash: 'x=$(echo "$out"); y=`echo "$out"`; printf "%s|%s" "$x" "$y" | od -c' },
  { hook: 'expansion', applied: true, setup: 'a=\'x\\ty\'; b=\'1\\\\2\'',
    bash: '{ echo "$a"; echo "$b"; } | od -c; for x in "$a" "$b"; do echo "$x"; done | od -c' },
  { hook: 'expansion', applied: true, bash: "echo 'a\\nb' |& od -c; cat <(echo 'c\\td') | od -c" },
  // `$` in single quotes and backslashes the shell removes reach `echo` as plain text.
  { hook: 'expansion', allowed: true, bash: "echo '$v' | od -c" },
  // A number holds no backslash: arithmetic and the numeric special parameters.
  { hook: 'expansion', allowed: true, bash: 'true; echo "$? $((1 + 2)) $#" | od -c' }, // `$!` differs unset: empty in bash, 0 in zsh
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'', bash: 'true; echo "$? $v" | od -c' },
  { hook: 'expansion', allowed: true, bash: 'echo a\\ b \\$x "\\$y" | od -c' },
  // A `$` only in a redirection target hands `echo` nothing to read.
  { hook: 'expansion', allowed: true, setup: 'f=f.out', bash: 'echo hi > "$f"; od -c "$f"; rm "$f"' },
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'; f=f.out', bash: 'echo "$v" > "$f"; od -c "$f"; rm "$f"' },
  // Exempt: output only to the tool output (no backslash here: the exemption
  // accepts the cosmetic difference), the external `echo`, flags other than a
  // sole `-n`. Each beside the nearest form the hook rewrites.
  { hook: 'expansion', allowed: true, setup: 'v=\'a b\'', bash: 'echo "$v"' },
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'', bash: 'echo "$v" | od -c' },
  // Redirections that leave stdout on the tool output: the nearest rewritten
  // form pipes stdout after the same redirection.
  { hook: 'expansion', allowed: true, setup: 'v=\'a b\'', bash: 'echo "$v" 2>err.out; rm err.out' },
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'', bash: 'echo "$v" 2>err.out | od -c; rm err.out' },
  { hook: 'expansion', allowed: true, setup: 'v=\'a\\nb\'', bash: 'echo "$v" >&2' },
  // `>&2` on the `echo` itself replaces the stdout a substitution or group reads.
  { hook: 'expansion', allowed: true, setup: 'v=\'a\\nb\'',
    bash: 'x=$(echo "$v" >&2); echo "[$x]"; { echo "$v" >&2; } | od -c' },
  { hook: 'expansion', allowed: true, setup: 'v=\'a\\nb\'', bash: 'command echo "$v" | od -c' },
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'', bash: 'builtin echo "$v" | od -c' },
  { hook: 'expansion', allowed: true, setup: 'v=\'a\\nb\'',
    bash: 'echo -e "$v" | od -c; echo -ne "$v" | od -c; echo -n -e "$v" | od -c' },
  { hook: 'expansion', applied: true, setup: 'out=\'a\\nb\'', bash: 'echo -n "$out" | od -c' },
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'',
    bash: 'echo -- "$v" | od -c; echo "--" -n "$v" | od -c; echo -n -- "$v" | od -c' },
  // A substitution inside `[[ … ]]` or an assignment, and a keyword as an argument.
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'',
    bash: '[[ $(echo "$v" | wc -c) -eq 5 ]] && echo five || echo other; x=$(echo "$v"); export y=$(echo "$v"); printf "%s|%s" "$x" "$y" | od -c' },
  { hook: 'expansion', applied: true, setup: 'v=\'a\\nb\'', bash: 'echo done "$v" | od -c' },
  { hook: 'expansion', allowed: true, setup: 'v=\'a\\nb\'', bash: 'case echo in "$v") echo no;; *) echo yes;; esac | od -c' },
  // bash's `echo` takes `-n` from a value as its flag, so the value here is not one.
  { hook: 'expansion', applied: true, setup: 'v=\'-x\\n1\'', bash: 'echo "$v" | od -c' },
  { hook: 'expansion', applied: true, setup: 'a=\'1\\n2\'; b=\'3\\c4\'',
    bash: 'echo "$a" | od -c; echo "$b" > f.out; od -c f.out; rm f.out' },
  { hook: 'expansion', applied: true, setup: 'out=\'a\\nb\'', bash: 'echo "$out" --x=*.md | od -c' },
  // --- special parameter clobber (expansion.js) ---
  { hook: 'expansion', named: '`file_path`',
    bash: 'while read pid path br; do echo "$path"; ls >/dev/null && echo ok; done <<< "1 x b"',
    zsh: 'while read pid file_path br; do echo "$file_path"; ls >/dev/null && echo ok; done <<< "1 x b"' },
  { hook: 'expansion', named: '`rc`',
    bash: 'for status in 0 1; do echo "$status"; done', zsh: 'for rc in 0 1; do echo "$rc"; done' },
];

// A reason's shape: per rule line (`- …`) in a multi-rule reason, else whole,
// with every backticked span blanked.
const shapes = (reason) => (reason.match(/^- .*$/gm) || [reason])
  .map((line) => line.replace(/`[^`]*`/g, '`…`'));

function shell(argv, script, cwd) {
  const r = spawnSync(argv[0], argv.slice(1).concat(script), { cwd: cwd, encoding: 'utf8' });
  assert.ok(!r.error, argv[0] + ' is required for this test: ' + (r.error && r.error.message));
  return r;
}

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'zsh-rewrites-'));
fs.writeFileSync(path.join(cwd, 'a.md'), '');
hooks.expansionInCwd = harness('expansion.js', { cwd: cwd });
const lines = (out, sort) => (sort ? out.split('\n').sort().join('\n') : out);

try {
  const covered = new Set();
  for (const c of CASES) {
    let zsh = c.zsh;
    if (c.allowed) {
      zsh = c.zsh || c.bash;
      hooks[c.hook].allowed(zsh);
    } else if (c.applied) {
      zsh = hooks[c.hook].rewritten(c.bash);
    } else {
      const reason = hooks[c.hook].denied(c.bash);
      assert.ok(reason.includes(c.named), 'the deny for `' + c.bash + '` no longer names ' + c.named);
      shapes(reason).forEach((shape) => covered.add(shape));
      if (c.none) {
        assert.ok(c.why, '`none` without `why` for `' + c.bash + '`');
        assert.ok(!/\b(?:Write|Quote|Escape|Brace)\b[^.`]*`/.test(reason),
          '`none` skips a form the deny for `' + c.bash + '` names: run it instead');
      }
    }
    if (c.none) continue;
    const setup = typeof c.setup === 'object' ? c.setup : { bash: c.setup, zsh: c.setup };
    const prefix = (s) => (s ? s + '\n' : '');
    const want = shell(['bash', '--norc', '--noprofile', '-c'], prefix(setup.bash) + (c.intended || c.bash), cwd);
    const got = shell(['zsh', '-f', '-c'], prefix(setup.zsh) + zsh, cwd);
    const label = '`' + c.bash + '` -> `' + zsh + '`';
    if (c.invalid) {
      assert.notStrictEqual(want.status, 0, 'bash accepts ' + label + ': drop `invalid`');
      assert.strictEqual(got.status, 0, 'zsh fails on ' + label + ': ' + got.stderr);
      continue;
    }
    assert.strictEqual(want.status, 0, 'bash fails on ' + label + ': ' + want.stderr);
    assert.strictEqual(got.status, 0, 'zsh fails on ' + label + ': ' + got.stderr);
    assert.strictEqual(lines(got.stdout, c.sort), lines(want.stdout, c.sort), label);
  }

  const log = path.join(cwd, 'reasons.jsonl');
  const familyLog = path.join(cwd, 'families.jsonl');
  for (const suite of ['guard.test.js', 'expansion.test.js', 'command.test.js']) {
    const r = spawnSync(process.execPath, [path.join(__dirname, suite)],
      { encoding: 'utf8', env: Object.assign({}, process.env, { ZSH_GUARD_REASONS: log, ZSH_GUARD_FAMILIES: familyLog }) });
    assert.strictEqual(r.status, 0, suite + ' failed: ' + r.stderr);
  }
  const missing = new Set();
  for (const line of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) {
    shapes(JSON.parse(line)).filter((shape) => !covered.has(shape)).forEach((shape) => missing.add(shape));
  }
  assert.ok(!missing.size, 'deny shapes with no rewrite case:\n' +
    [...missing].map((shape) => '  ' + shape.slice(0, 160)).join('\n'));

  // Every verdict names its rule families, and every family has a verdict: the
  // session summary (families.js) cannot miss a rule or keep a dead line.
  const used = new Set();
  for (const line of fs.readFileSync(familyLog, 'utf8').split('\n').filter(Boolean)) {
    const families = JSON.parse(line);
    assert.ok(families.length && families.every((f) => FAMILIES[f]),
      'a verdict without a known family: ' + line);
    families.forEach((f) => used.add(f));
  }
  assert.deepStrictEqual([...used].sort(), Object.keys(FAMILIES).sort(), 'families with no verdict');
} finally {
  fs.rmSync(cwd, { recursive: true, force: true });
}

console.log('zsh-wordsplit-guard rewrites: ' + CASES.length + ' match bash');
