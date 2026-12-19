#!/usr/bin/env node
// Self-check for expansion.js. Run: node expansion.test.js
// The cases a new rule needs: CODING_STANDARDS.md § Guard rules.
// The denied and rewritten commands fail or give a wrong result under zsh 5.9;
// the allowed ones are the nearby forms that run as written, including the
// correct rewrite of each denied one.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run, bash, denied, allowed, rewritten, assignmentContexts } = require('./testing').harness('expansion.js');
const rewrites = (command, want) => assert.strictEqual(rewritten(command), want);

// --- equals expansion ---------------------------------------------------------
for (const delimiter of ['=ls', '--x=*.md', '${!t}', '${v@Q}']) {
  allowed('N=world; cat << ' + delimiter + '\nhello $N\n' + delimiter);
}
rewrites('N=world; cat << =ls\n$(echo =ls) $N\n=ls', 'N=world; cat << =ls\n$(echo \\=ls) $N\n=ls');
denied('cat << =ls\n${!t}\n=ls');
rewrites('echo =====', 'echo \\=====');
rewrites('echo =ls', 'echo \\=ls');           // silently prints /usr/bin/ls
rewrites('echo foo =bar', 'echo foo \\=bar');
rewrites('[ "$a" == "$b" ] && echo same', '[ "$a" \\== "$b" ] && echo same'); // `==` is a word to `[`
rewrites('test a == b', 'test a \\== b');
rewrites('echo ok; echo ==', 'echo ok; echo \\==');
rewrites('case $v in =ab) echo y;; esac', 'case $v in \\=ab) echo y;; esac'); // patterns expand it too
rewrites('v==ls; echo $v', 'v=\\=ls; echo $v'); // an assignment value expands
assignmentContexts((c) => rewrites(c, c.replace('v==ls', 'v=\\=ls')), 'v==ls');
rewrites('while v==ls; do break; done', 'while v=\\=ls; do break; done'); // a keyword opens the command
let reason = denied('x=ls; echo =$x');      // an expansion: single quotes would kill it
assert.ok(/Escape the `=`: `\\=\$x`/.test(reason), 'names the escaped form');
assert.ok(/\$\{commands\[name\]\}/.test(reason), 'names the command-path form');
assert.ok(!/run the command again/.test(reason), 'no closing line restating the rewrite');
reason = denied('case $v in =*) echo y;; esac'); // a glob: `'=*'` would match only itself
assert.ok(/`\\=\*`/.test(reason) && /`'=\*'`/.test(reason), 'names the pattern and the literal form');
denied("echo =a'b'");                      // a quote glued on: not plain text

allowed("echo '====='");
allowed('echo "====="');
allowed('echo \\=====');
allowed('X=1 cmd');
allowed('echo a==b --x=y');
allowed('echo v==ls');                     // an argument, not an assignment
allowed('[[ $a == $b ]] && echo same');
allowed('[[ $a == b && $c == d ]]');
allowed('[ "$a" = "$b" ]');
allowed('(( a == b ))');
allowed('echo $(( 1 == 1 ))');
allowed('echo =');                        // a lone `=` is literal
allowed('diff =(sort a) =(sort b)');      // process substitution
allowed('a=(x y)');
allowed('echo hi # ===== a comment');

// --- glob in a flag value ------------------------------------------------------
rewrites('grep -rn --include=*.md pattern .', "grep -rn --include='*.md' pattern .");
rewrites('grep -r --exclude-dir=node_* x .', "grep -r --exclude-dir='node_*' x .");
rewrites('rg --glob=*.ts foo', "rg --glob='*.ts' foo");
rewrites('git log --format=[%h] -1', "git log --format='[%h]' -1");
rewrites('ls --x=?', "ls --x='?'");
// A backslash escape before the word must not shift where the word is found.
rewrites('grep "a\\|b\\|c" --include=*.md .', "grep \"a\\|b\\|c\" --include='*.md' .");
rewrites('x a\\ b --include=*.md', "x a\\ b --include='*.md'");
rewrites('echo $(echo a\\ b) --x=*.md', "echo $(echo a\\ b) --x='*.md'");
rewrites('cat <<EOF\na\\b\nEOF\ngrep --include=*.md x .', "cat <<EOF\na\\b\nEOF\ngrep --include='*.md' x .");
rewrites('echo --x=*.md;echo ok', "echo --x='*.md';echo ok"); // the value stops at an operator
reason = denied('e=md; grep -rn --include=*.$e pattern .');
assert.ok(/--include=\\\*\.\$e`/.test(reason), 'names the escaped glob');
assert.ok(/no matches found/.test(reason), 'names the failure');
assert.ok(/`--x=\\\*\.\{md,txt\}`/.test(denied('echo --x=*.{md,txt}')), 'bash brace-expands it: escape, keep the braces');
rewrites('echo --x=~/*.md', "echo --x='~/*.md'"); // neither shell expands `~` after `=` here
denied('echo --x=*\\ y');                  // an escape glued on
denied('echo --x=`pwd`*');                  // a backtick substitution in the value
allowed('case $v in --x=* | y) echo;; esac'); // a `case` pattern generates no file names

allowed("grep -rn --include='*.md' pattern .");
allowed('grep -rn --include="*.md" pattern .');
allowed('grep -rn --include=\\*.md pattern .');
allowed('grep -rn --include=README.md pattern .');
allowed('ls *.md');                       // a plain glob is what the author wants
allowed('cmd --x=${a[1]}');               // subscript, not a glob
allowed('echo --x=$a[1]');                // zsh array subscript, prints --x=p
allowed("bash -c 'grep --include=*.md x .'");

// --- glob in a URL query string -------------------------------------------------
rewrites('gh api repos/o/r/git/trees/HEAD?recursive=1 -q .tree', "gh api 'repos/o/r/git/trees/HEAD?recursive=1' -q .tree");
rewrites('curl https://h/x?a=1', "curl 'https://h/x?a=1'");
rewrites('echo --x=*.md a?b=1', "echo --x='*.md' 'a?b=1'");
rewrites('curl h/x?a[]=1', "curl 'h/x?a[]=1'");          // PHP and Rails array keys
rewrites('curl h/x?ids[0]=1', "curl 'h/x?ids[0]=1'");
rewrites('curl h/x?a-b=1 h/y?1a=1', "curl 'h/x?a-b=1' 'h/y?1a=1'");
rewrites('curl h/x?a=1#f', "curl 'h/x?a=1#f'");          // a fragment's `#` is literal mid-word
rewrites('echo u=h/x?a=1', "echo 'u=h/x?a=1'");          // an argument, not an assignment
rewrites('curl h/x?a=1 && echo ok', "curl 'h/x?a=1' && echo ok");
rewrites('echo done h/x?a=1', "echo done 'h/x?a=1'");    // a keyword as an argument
rewrites('x=$(curl h/x?a=1)', "x=$(curl 'h/x?a=1')");
rewrites('echo "$(curl h/x?a=1)"', "echo \"$(curl 'h/x?a=1')\"");
rewrites('echo `curl h/x?a=1`', "echo `curl 'h/x?a=1'`");
rewrites('cat <<EOF\n$(curl h/x?a=1)\nEOF', "cat <<EOF\n$(curl 'h/x?a=1')\nEOF");
reason = denied('gh api "repos/$r/pulls"?per_page=100');
assert.ok(/per_page/.test(reason) && /`"repos\/\$r\/pulls"\\\?per_page=100`/.test(reason), 'names the escaped `?`');
assert.ok(/`h\/x\\\?a\\\[\]=\$n`/.test(denied('n=2; curl h/x?a[]=$n')), 'escapes the `[` too');
denied('n=2; echo x?page=$n');             // an expansion: quoting would kill it
denied('ls ~/x?a=1');                      // quoting would stop the `~` expansion
reason = denied('gh api repos/o/r/pulls?per_page=100&page=2');
assert.ok(/`'repos\/o\/r\/pulls\?per_page=100&page=2'`/.test(reason), 'quotes the whole URL');
assert.ok(/background/.test(reason), 'names the failure');
denied('u=h/x?a=1&b=2');                   // an assignment cut short is broken in both shells
reason = denied('curl h/x?a=1&b=$n');       // an expansion: single quotes would kill it
assert.ok(/`h\/x\\\?a=1\\&b=\$n`/.test(reason), 'escapes the `&`, keeps the expansion');
assert.ok(/`"h\/x"\\\?a=1\\&b=2`/.test(denied('curl "h/x"?a=1&b=2')), 'keeps the quotes as written');
rewrites('curl x?a+b=1 y?a:b=1', "curl 'x?a+b=1' 'y?a:b=1'");
rewrites('echo x >o?a=1', "echo x >'o?a=1'");            // a redirection target globs too
rewrites('cat <h?a=1 >>o?b=2', "cat <'h?a=1' >>'o?b=2'");
rewrites('echo $(date) u=h/x?a=1', "echo $(date) 'u=h/x?a=1'"); // an argument after a substitution

allowed("gh api 'repos/o/r/trees/HEAD?recursive=1'");
allowed('gh api "repos/o/r/trees/HEAD?recursive=1"');
allowed('gh api repos/o/r/trees/HEAD\\?recursive=1');
allowed('ls a?b');                         // a plain glob is what the author wants
allowed('ls a?b && echo c=1');
allowed('echo ${v/?a=/x}');                // a parameter pattern, not a word
allowed('[[ $u == a?b=c ]]');
allowed('(( a?b=1:2 ))');
allowed('case $u in *?a=1) echo;; esac'); // a `case` pattern generates no file names
// An assignment value generates no file names.
allowed('u=https://h/x?a=1; curl $u');
assignmentContexts(allowed, 'u=h/x?a=1');
assignmentContexts(allowed, 'a[2]=h/x?a=1');
allowed('cat <<<h?a=1');                   // a here-string generates no file names

// --- an index subscript in a kubectl/jq output word (#1089) ---------------------
rewrites('kubectl get pod -o custom-columns=NAME:.metadata.name,IMG:.spec.containers[0].image',
  "kubectl get pod -o 'custom-columns=NAME:.metadata.name,IMG:.spec.containers[0].image'");
rewrites('kubectl get pod -o jsonpath={.items[0].metadata.name}',
  "kubectl get pod -o 'jsonpath={.items[0].metadata.name}'");
rewrites('kubectl get pod -o {.items[0].metadata.name}', "kubectl get pod -o '{.items[0].metadata.name}'");
rewrites('kubectl get pod -ojsonpath={.items[12].x} | wc -l', "kubectl get pod '-ojsonpath={.items[12].x}' | wc -l");
rewrites('echo a:b[0]', "echo 'a:b[0]'");
rewrites('kubectl get pod -o jsonpath={range.items[0]}{.x}{end}',
  "kubectl get pod -o 'jsonpath={range.items[0]}{.x}{end}'");
// bash brace-expands a comma inside `{…}`: quoting would change its reading.
assert.ok(/`\{\.a\\\[0\],\.b\}`/.test(denied('echo {.a[0],.b}')), 'escapes the glob, keeps the braces');
denied('f=x; kubectl get pod -o jsonpath={.items[0].$f}'); // an expansion: quoting would kill it
allowed('ls a[0]');                        // a plain glob is what the author wants
allowed('ls a[0-9]:x');                     // a range, not an index
allowed("kubectl get pod -o 'jsonpath={.items[0].metadata.name}'");
assignmentContexts(allowed, 'j=a:b[0]');   // an assignment value generates no file names
rewrites('echo done a:b[0]', "echo done 'a:b[0]'");   // a keyword as an argument
rewrites('x=$(kubectl get -o jsonpath={.a[0]})', "x=$(kubectl get -o 'jsonpath={.a[0]}')");
rewrites('echo "$(cmd a:b[0])"', "echo \"$(cmd 'a:b[0]')\"");
rewrites('cat <<EOF\n$(cmd a:b[0])\nEOF', "cat <<EOF\n$(cmd 'a:b[0]')\nEOF");
allowed('echo "a:b[0]"; cat <<EOF\na:b[0]\nEOF');
allowed('[[ $x == a:b[0] ]]; case $x in a:b[0]) :;; esac; cat <<<a:b[0]');

// --- parentheses in a parameter pattern ---------------------------------------
reason = denied('b="see (issue tracker, domain docs)"; echo "${b/(issue tracker, domain docs)/X}"');
assert.ok(/python or sed/.test(reason), 'names the out-of-shell replacement');
assert.ok(/\\\(/.test(reason), 'names the escape');
denied('echo ${b//(x)/y}');
denied('echo ${b%(z)}');
denied('echo ${b#x(}');
denied('echo ${x:/(a)/b}');               // whole-match form
denied('echo ${x/${y}(a)/b}');            // a nested expansion before the group
denied('cat <<EOF\n${b/(x)/y}\nEOF');      // an unquoted heredoc body expands
rewrites('cat <<EOF\nnow $(echo =ls)\nEOF', 'cat <<EOF\nnow $(echo \\=ls)\nEOF'); // a substitution in the body is zsh
rewrites('cat <<EOF\n`grep --include=*.md x .`\nEOF', "cat <<EOF\n`grep --include='*.md' x .`\nEOF");
allowed("cat <<'EOF'\n$(echo =ls)\nEOF");   // a quoted delimiter: literal body
allowed('cat <<EOF\n"=ls" --include=*.md\nEOF'); // body text is not a word

allowed('echo ${b/\\(x\\)/y}');            // escaped
allowed('echo ${b/(a|b)/Q}');             // alternation, on purpose
allowed('echo ${b/(#b)(foo)/$match[1]}'); // pattern flags, on purpose
allowed('echo ${b/$(date)/now}');         // command substitution in the pattern
allowed('print -r -- ${x/[(]/b}');        // bracket class: a literal parenthesis
allowed('echo ${b/x/(y)}');               // parentheses in the replacement
allowed('echo ${b//[^a-z]/}');            // a glob class: same meaning as in bash
allowed('echo ${(f)b} ${#b} ${=b}');
allowed("echo '${b/(x)/y}'");             // single quotes: not expanded

// --- indirect expansion -------------------------------------------------------
reason = denied('for n in 0 1 2; do t="T$n"; gh issue create -f title="${!t}"; done');
assert.ok(/^- Indirect expansion: `\$\{!t\}`\./m.test(reason), 'quotes the form');
assert.ok(/bad substitution/.test(reason), 'names the failure');
assert.ok(/Write `\$\{\(P\)t\}`\.$/.test(reason), 'names the exact rewrite');
reason = denied('echo ${!t:-default}');
assert.ok(/`\$\{\(P\)t:-default\}`/.test(reason), 'the rewrite keeps the modifier');
reason = denied('set -- HOME; echo ${!1}');  // positional indirection
assert.ok(/`\$\{\(P\)1\}`/.test(reason), 'positional rewrite');
reason = denied('echo ${!T*}');
assert.ok(/^- Name list: /m.test(reason), 'labels the name list');
assert.ok(/`\$\{\(ok\)parameters\[\(I\)T\*\]\}`/.test(reason), '`*` joins: no `@` flag');
reason = denied('echo "${!GIT_@}"');
assert.ok(/`\$\{\(@ok\)parameters\[\(I\)GIT_\*\]\}`/.test(reason), '`@` keeps words: `@` flag');
reason = denied('for k in "${!h[@]}"; do echo $k; done');
assert.ok(/^- Key list: /m.test(reason), 'labels the key list');
assert.ok(/`\$\{\(@k\)h\}`/.test(reason), 'keys: one word each, quoted or not');
assert.ok(/`for \(\(i = 1; i <= \$#h; i\+\+\)\)`/.test(reason), 'indices: an arithmetic loop');
reason = denied('echo "${!#}"');
assert.ok(/^- Last argument: `\$\{!#\}`\./m.test(reason), 'labelled like the other reasons');
assert.ok(/\$\{argv\[-1\]\}/.test(reason) && /no error/.test(reason), 'last argument: silent');
reason = denied('echo ${!@}');            // zsh aborts; bash rejects it too
assert.ok(/"\$@"/.test(reason), 'names the arguments');
denied('echo ${!*}');
reason = denied('echo ${!$}');
assert.ok(/`\$\$`/.test(reason), 'names the shell PID');
reason = denied('echo ${!t');              // unterminated: the rewrite is closed
assert.ok(/`\$\{!t\}`/.test(reason) && /Write `\$\{\(P\)t\}`\.$/.test(reason), 'quoted closed');
denied('cat <<EOF\ntitle: ${!t}\nEOF');    // an unquoted heredoc body expands
denied('cat <<-EOF\n\t${!t}\n\tEOF');

allowed('sleep 1 & echo ${!} $!');        // `${!}` is `$!` in both shells
allowed('echo ${!-none} ${!:-none}');
allowed('echo ${(P)t} ${#t} ${(k)h}');
allowed("echo '${!t}'");                  // single quotes: not expanded
allowed('echo \\${!t}');
allowed("bash -c 'echo ${!t}'");
allowed("cat <<'EOF'\n${!t}\nEOF");      // a quoted delimiter: literal body
allowed('cat <<"EOF"\n${!t}\nEOF');
allowed('cat <<\\EOF\n${!t}\nEOF');
allowed('cat <<EOF\n\\${!t}\nEOF');       // escaped in the body
allowed("cat <<EOF\nit's fine\nEOF");     // a quote in an expanding body is literal

// --- parameter transformation -------------------------------------------------
reason = denied('cat > out.txt <<EOF\nx\nEOF\necho ${v@Q}');
assert.ok(/^- Parameter transformation: `\$\{v@Q\}`\./m.test(reason), 'quotes the form');
assert.ok(/bad substitution/.test(reason), 'names the failure');
assert.ok(/Write `\$\{v\+\$\{\(qq\)v\}\}`\.$/.test(reason), 'names the exact rewrite, unset included');
assert.ok(/`\$\{\(@qq\)a\}`/.test(denied('printf "%s\\n" "${a[@]@Q}"')), '`[@]` keeps words: `@` flag');
assert.ok(/`\$\{\(j: :\)\$\{\(@qq\)a\}\}`/.test(denied('echo "${a[*]@Q}"')), '`[*]`: quote each, then join');
assert.ok(/`\$\{\(@qq\)argv\}`/.test(denied('echo "${@@Q}"')), 'the arguments');
assert.ok(/`\$\{1\+\$\{\(qq\)1\}\}`/.test(denied('echo ${1@Q}')), 'a positional parameter');
assert.ok(/`\$\{\(g:o:\)v\}`/.test(denied('echo "${v@E}"')), 'escapes, octal included');
reason = denied('echo ${a[2]@Q}');
assert.ok(/`\$\{a\[3\]\+\$\{\(qq\)a\[3\]\}\}`/.test(reason), 'a literal index moves up by one');
assert.ok(/associative array's key stays as written/.test(reason), 'says what the shift assumes');
assert.ok(/`\$\{a\[\$i\]\+\$\{\(qq\)a\[\$i\]\}\}`/.test(denied('echo ${a[$i]@Q}')), 'any other subscript is kept');
assert.ok(/`\$\{h\[a b\]@Q\}`/.test(denied('echo "${h[a b]@Q}"')), 'quotes the whole form');
assert.ok(/`\$\{\(U\)v\}`/.test(denied('echo ${v@U}')), 'upper case');
assert.ok(/`\$\{\(L\)v\}`/.test(denied('echo ${v@L}')), 'lower case');
assert.ok(/`\$\{\(U\)v\[1\]\}\$\{v\[2,-1\]\}`/.test(denied('echo ${v@u}')), 'first letter only, not `(C)`');
reason = denied('echo "${PS@P}"');
assert.ok(/`\$\{\(%\)PS\}`/.test(reason) && /`%n`/.test(reason), 'prompt: names the escapes that differ');
for (const op of ['A', 'a', 'K', 'k']) {
  assert.ok(/python or sed/.test(denied('echo ${v@' + op + '}')), op + ': no zsh flag');
}
assert.ok(/python or sed/.test(denied('echo ${a[@]@u}')), 'u on an array: no single flag');
reason = denied('echo ${v@x} ${v@}');
assert.ok(/^- Not a transformation: `\$\{v@x\}`\./m.test(reason), 'an unknown letter fails in bash too');
assert.ok(/Not a transformation/.test(denied('echo ${#v@Q}')), 'a length is no transformation');
denied('cat <<EOF\n${v@Q}\nEOF');          // an unquoted heredoc body expands
denied('x=$(echo ${v@Q})');
denied('echo "$(echo ${v@Q})"');
denied('[[ -n ${v@Q} ]]');
denied('x=${v@Q}');                         // an assignment value aborts too
denied('case ${v@Q} in x) ;; esac');       // and a case word

allowed("echo '${v@Q}'");
allowed('echo \\${v@Q}');
allowed("cat <<'EOF'\n${v@Q}\nEOF");
allowed('echo ${(qq)v} "${a[@]}" "${@}" ${#@} $v@Q user@host ${v}@x');

// --- echo reads backslash escapes (ADR-0052) ----------------------------------
// Its output reaches a consumer and an argument hands it `$` or a backslash.
rewrites('echo "$out" | jq .', 'print -r -- "$out" | jq .');
rewrites('echo "$v" 2>err | wc -c', 'print -r -- "$v" 2>err | wc -c'); // stdout still piped
rewrites('echo "$v" 2>&1 | cat', 'print -r -- "$v" 2>&1 | cat');
rewrites('echo "$v" > f', 'print -r -- "$v" > f');
rewrites('echo "$v" &>f', 'print -r -- "$v" &>f');
rewrites('echo "$v" >| f', 'print -r -- "$v" >| f');
rewrites('x=$(echo "$v")', 'x=$(print -r -- "$v")');
rewrites('x=`echo "$v"`', 'x=`print -r -- "$v"`');
rewrites('x="$(echo "$v")"', 'x="$(print -r -- "$v")"');   // a substitution inside quotes
rewrites('cat <<EOF\n$(echo "$v")\nEOF', 'cat <<EOF\n$(print -r -- "$v")\nEOF'); // and in an unquoted heredoc body
rewrites('if true; then echo "$v"; fi > f', 'if true; then print -r -- "$v"; fi > f');
rewrites("echo 'a\\nb' | cat", "print -r -- 'a\\nb' | cat");
rewrites('echo a\\\\nb | cat', 'print -r -- a\\\\nb | cat');   // `\\` reaches echo as `\`
rewrites('echo -n "$v" | cat', 'print -rn -- "$v" | cat');
// `--` keeps a value starting with `-` as data (ADR-0052).
rewrites('v=-n; echo "$v" | cat', 'v=-n; print -r -- "$v" | cat');
// Inside `[[ … ]]` and `(( … ))`, which the other rules' view blanks, a
// substitution is a shell of its own.
rewrites('[[ $(echo "$v" | tr a b) == x ]]', '[[ $(print -r -- "$v" | tr a b) == x ]]');
rewrites('(( $(echo "$v" | wc -c) > 1 ))', '(( $(print -r -- "$v" | wc -c) > 1 ))');
allowed('[[ echo == "$v" ]] > f');
// Wherever an assignment stands, its substitution's `echo` feeds the value.
assignmentContexts((c) => rewrites(c, c.replace('echo', 'print -r --')), 'x=$(echo "$v")');
rewrites('case $(echo "$v") in x) true ;; esac', 'case $(print -r -- "$v") in x) true ;; esac');
allowed('case echo in "$v") true ;; esac | cat');  // a `case` word, not a command
rewrites('echo done "$v" | cat', 'print -r -- done "$v" | cat'); // a keyword as an argument
rewrites('if echo "$v" | grep -q x; then true; fi', 'if print -r -- "$v" | grep -q x; then true; fi');
rewrites('echo ${v} | cat', 'print -r -- ${v} | cat');
rewrites('builtin echo "$v" | cat', 'builtin print -r -- "$v" | cat');
rewrites('X=1 echo "$v" | cat', 'X=1 print -r -- "$v" | cat');
rewrites('echo "$(date) $v" $(pwd | tr a b) | cat', 'print -r -- "$(date) $v" $(pwd | tr a b) | cat');
rewrites('echo "$a" | cat; echo "$b" > f', 'print -r -- "$a" | cat; print -r -- "$b" > f');
rewrites('echo "$v" --x=*.md | cat', "print -r -- \"$v\" --x='*.md' | cat");
// Left alone: no consumer, a flag other than a sole `-n`, nothing for echo to read.
allowed('echo "$v"');
allowed('echo "$v" 2>&1');
allowed('echo "$v" >&2');
// `>&2` on the `echo` itself replaces the stdout it inherits from a substitution
// or group. Beside a pipe or a file, zsh's MULTIOS writes to both (ADR-0035).
allowed('x=$(echo "$v" >&2)');
allowed('x=`echo "$v" 1>&2`');
allowed('{ echo "$v" >&2; } | cat');
allowed('if true; then echo "$v" >&2; fi > f');
allowed('{ { echo "$v"; } >&2; } | cat');
rewrites('echo "$v" >&2 | cat', 'print -r -- "$v" >&2 | cat');
rewrites('echo "$v" 1>&2 | cat', 'print -r -- "$v" 1>&2 | cat');
rewrites('{ echo "$v"; } >&2 | cat', '{ print -r -- "$v"; } >&2 | cat');
rewrites('echo "$v" >&2 > f', 'print -r -- "$v" >&2 > f');
allowed('echo "$v" 2>err');
allowed('echo "$v" || exit 1');
allowed('echo "$v"; x | y');
allowed('f() { echo "$v"; }; x=$(f)');      // a function body is judged on its own
for (const flags of ['-e', '-E', '-ne', '-en', '-x', '-', '"-n"']) allowed('echo ' + flags + ' "$v" | cat');
// Both shells print a leading `--` as data: it stays an argument.
rewrites('echo -- "$v" | cat', 'print -r -- -- "$v" | cat');
rewrites('echo "--" -n "$v" | cat', 'print -r -- "--" -n "$v" | cat');
rewrites('echo -n -- "$v" | cat', 'print -rn -- -- "$v" | cat');
// bash reads every leading `-[neE]+` word as flags (`-n -e` interprets escapes),
// and zsh ends its flags at `-`: after `-n`, any `-…` word is left alone.
for (const flags of ['-n -e', '-n -E', '-n -n', '-n "-e"', '-n -', '-n -x']) allowed('echo ' + flags + ' "$v" | cat');
allowed('echo hello | cat');
// A number never holds a backslash: arithmetic and `$#`, `$?`, `$$`, `$!`.
allowed('echo "exit=$?" >> log');
allowed('echo $$ $! $# $#v | cat');
allowed('echo "$((n + 1))" $(( $(wc -l < f) * 2 )) | cat');
rewrites('echo "$? $v" | cat', 'print -r -- "$? $v" | cat');
rewrites('echo "$((1))${v}" | cat', 'print -r -- "$((1))${v}" | cat');
rewrites('echo $(( 1 )) $(pwd) | cat', 'print -r -- $(( 1 )) $(pwd) | cat');
rewrites('echo "$#$1" | cat', 'print -r -- "$#$1" | cat');
allowed("echo '$v' | cat");               // no backslash reaches echo: same bytes
allowed('echo a\\ b \\$x "\\$y" | cat');      // escapes the shell removes
allowed('echo hi > "$f"');                   // a redirection target is no argument
allowed('echo hi > ${f} 2>$(mktemp)');
allowed('command echo "$v" | cat');          // the external echo reads no escapes
allowed('git commit -m "echo \\"$v\\" | jq"');
allowed("cat <<'EOF' | cat\necho \"$v\"\nEOF");
allowed('cat <<EOF | cat\necho "$v"\nEOF');
allowed('true # echo "$v" | jq');
allowed('grep echo "$v" | cat');
allowed('print -r -- "$v" | cat');
// A deny wins: the echo rewrite waits for the retry.
reason = denied('echo "$v" | jq . && echo ${!t}');
assert.ok(/Indirect expansion/.test(reason) && !/print -r/.test(reason), 'the deny holds no echo rewrite');
assert.strictEqual(run(bash('echo "$v" | jq . && echo ${!t}')).hookSpecificOutput.updatedInput, undefined,
  'a deny carries no updatedInput');
assert.ok(/backslash escapes/.test(run(bash('echo "$v" | cat')).hookSpecificOutput.additionalContext),
  'tells the model why');

// --- several rules, heredoc, unrelated calls -----------------------------------
rewrites('echo ===== && grep --include=*.md x . && echo =ls',
  "echo \\===== && grep --include='*.md' x . && echo \\=ls"); // every hit of every rule
reason = denied('echo ===== && grep --include=*.$e x . && echo ${!t}');
assert.ok(/Glob in a flag value/.test(reason) && /Indirect expansion/.test(reason), 'reports every rule hit');
assert.ok(!/Equals expansion/.test(reason), 'a rewritable hit is not a deny reason');

allowed('cat <<EOF\necho =====\ngrep --include=*.md x .\nEOF');
rewrites('cat <<EOF\nx\nEOF\necho =ls', 'cat <<EOF\nx\nEOF\necho \\=ls'); // zsh again after the terminator
rewrites('echo "$(echo =ls)"', 'echo "$(echo \\=ls)"'); // a substitution inside quotes is zsh
rewrites('echo =====\ncat <<EOF\ntext\nEOF', 'echo \\=====\ncat <<EOF\ntext\nEOF');
rewrites('echo ===== <<<"seed"', 'echo \\===== <<<"seed"');

assert.strictEqual(run({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: {} }), null,
  'another tool is not this hook business');
assert.strictEqual(run(bash('')), null, 'no command, nothing to check');
assert.strictEqual(run({}), null, 'empty payload is silent');

reason = denied('N=abc.def; print -r -- "$N:refs/x"');
assert.ok(reason.includes('${N}:') && /modifier/i.test(reason), 'braces prevent history modifiers');
for (const modifier of 'aAcehlpqQrstux&') denied('cmd "$name:' + modifier + 'suffix"');
denied('cmd $HOST:path');
denied('N=aba; printf "%s" "$N:gs/a/b/"');
denied('cmd "$N:fr"');
denied('cmd "$N:wr"');
allowed('cmd "$N:foo"');
allowed('cmd "$N:world"');
denied('cat <<EOF\n$N:refs/x\nEOF');
denied('echo "$(print -r -- $N:refs/x)"');
allowed('cmd "${N}:refs/x"');
allowed('cmd "$N:123"');
allowed('cmd "$$N:refs/x"');
allowed('cmd "${N:r}"');
assert.ok(run(bash('cmd "$N:refs/x"'), { ALLOW_ZSH_NOSPLIT: '1' }), 'session opt-out does not hide modifiers');
allowed("cmd '$N:refs/x'");
allowed('cmd "\\$N:refs/x"');
allowed('cmd ok # $N:refs/x');
allowed("cat <<'EOF'\n$N:refs/x\nEOF");
denied('cmd "$N:refs/x"', { description: '[nosplit]' });

// --- special parameter clobber ---------------------------------------------------
// `path` is tied to `PATH`: assigning it makes every later command `command
// not found`. `status` is read-only. Measured in zsh 5.9 (ADR-0042).
reason = denied('while read pid path br; do glab api x; done < projects.txt');
assert.ok(/`path` is tied to `PATH`/.test(reason), 'names the tie');
denied('read a path b');
denied('for path in a b; do ls $path; done');
denied('for path (a b); do ls; done');
denied('select path in a b; do ls; done');
denied('IFS=: read -r a path <<< "1:2"');
denied('echo x | read -A path');
denied('printf -v path %s x');
denied('path=x');
denied('path=/nonexistent ls');            // a prefix assignment hides ls too
denied('f() { local path; ls; }');          // a bare `local path` empties PATH
denied('local -a path');
assignmentContexts((c) => denied(c), 'path=x');
denied('echo "$(read a path)"');
denied('cat <<EOF\n$(for path in a; do :; done)\nEOF');
denied('if true; then for path in a; do :; done; fi');
reason = denied('local status=1');
assert.ok(/`status` is read-only in zsh/.test(reason), 'names read-only');
denied('for status in a; do :; done');
denied('echo a | read status');
denied('status=0');

allowed('path+=(/x)');
allowed('path=(/x $path)');
allowed('path=(/x "${path[@]}")');
allowed('path=(/x ${(s.:.)PATH})');
allowed('path[1]=/x');
allowed('echo $path ${path} ${#path} "$path"');
allowed('file_path=x; path_list=y; my_status=1');
allowed('local status');                  // assigns nothing; `status=…` after it is denied
allowed('typeset status');
allowed('cd path; ls path/to; git add -- path');
allowed('echo path=x status=1');           // arguments, not assignments
allowed('read a < path');
allowed('read -r a <<< path');
allowed('for p in path status; do :; done');
allowed('echo "read a path"');
allowed("echo 'for path in a'");
allowed("cat <<'EOF'\nfor path in a\nEOF");
allowed('PATH=/x:$PATH ls');
// Only an array value keeps the search path: a scalar joins it into one entry.
denied('path=$path; ls');
denied('path=x$PATH');
denied('f() { local path=$PATH; ls; }');
denied('path=(${foo:-path})');            // a default value, not the search path
allowed('f() { local path=(/x $path); }');
denied('read "path?p> "');                 // zsh's prompt form
denied('read path?p');
denied('noglob read path');
denied('exec read path');
denied('nohup read path');
allowed('printf %s -v path');              // `-v` after the format is data
allowed('[[ $x == path ]]');
allowed('case path in a) ;; esac');
allowed('echo done path');
allowed('echo "status?"');
denied('while getopts ab path; do :; done');
denied('getopts ab status');
allowed('getopts ab opt path');            // an argument after the name
// A clobber expands nothing: its header says so, unless an expansion joins it.
assert.ok(/which reads this differently/.test(denied('read a path')), 'clobber header');
assert.ok(/which expands this differently/.test(denied('read a path; echo ${!t}')), 'mixed header');

// --- path glob with no match ------------------------------------------------------
// zsh's nomatch aborts the whole command line; bash passes the word on. The hook
// asks zsh in the call's cwd and escapes a glob that matches nothing (ADR-0043).
const globDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zsh-nomatch-'));
fs.writeFileSync(path.join(globDir, 'a.md'), '');
const inDir = require('./testing').harness('expansion.js', { cwd: globDir });
assert.strictEqual(inDir.rewritten('grep -n x a.md *.zz'), 'grep -n x a.md \\*.zz');
// The path-glob rule's escape wins on a word both rules match: one edit per word.
assert.strictEqual(inDir.rewritten('scp host:dir/f[1] .'), 'scp host:dir/f\\[1] .');
assert.strictEqual(inDir.rewritten('echo a:b[0]*'), 'echo a:b\\[0]\\*');
assert.strictEqual(inDir.rewritten('cat a.md *.zz ?.yy'), 'cat a.md \\*.zz \\?.yy');
assert.strictEqual(inDir.rewritten('grep zsh ~/no-such-dir-zz/*.md'), 'grep zsh ~/no-such-dir-zz/\\*.md'); // `~` still expands
assert.strictEqual(inDir.rewritten('for f in *.zz; do echo $f; done'), 'for f in \\*.zz; do echo $f; done');
assert.strictEqual(inDir.rewritten('find . -name *.zz'), 'find . -name \\*.zz');
assert.strictEqual(inDir.rewritten('echo done *.zz'), 'echo done \\*.zz'); // a keyword as an argument
assert.strictEqual(inDir.rewritten('grep --include=*.zz x .'), "grep --include='*.zz' x ."); // the flag-value rule's
assert.strictEqual(inDir.rewritten('ls ~no-such-user-zz/* *.zz'), 'ls ~no-such-user-zz/* \\*.zz'); // one word zsh fails on
assert.strictEqual(inDir.rewritten('ls 2>&1 *.zz'), 'ls 2>&1 \\*.zz');       // `&` of a redirection ends no command
assert.strictEqual(inDir.rewritten('ls &>/dev/null *.zz'), 'ls &>/dev/null \\*.zz');
assert.strictEqual(inDir.rewritten('ls >*.zz'), 'ls >\\*.zz');               // bash creates the literal file
assert.strictEqual(inDir.rewritten('echo $(ls *.zz)'), 'echo $(ls \\*.zz)');
assert.strictEqual(inDir.rewritten('echo "$(ls *.zz)"'), 'echo "$(ls \\*.zz)"');
inDir.allowed('cat <<< *.zz');            // a here-string word generates no file names
inDir.allowed('cat <<EOF\n*.zz\nEOF');
inDir.allowed('cat <<EOF\n$(ls *.zz)\nEOF'); // the body is past the first command
inDir.allowed('ls ~-/*.zz ~+/*.zz ~1/*.zz'); // directory-stack forms: the hook's shell is not the call's
inDir.allowed('case *.zz in x) ;; esac'); // a case word generates no file names
assignmentContexts((c) => inDir.allowed(c), 'x=*.zz');
inDir.allowed('ls *.md');                 // matches: the author's glob
inDir.allowed('ls [ab].md');
inDir.allowed('touch b.zz; ls *.zz');     // a later command: earlier ones may create files
inDir.allowed('cd /tmp && ls *.zz');
inDir.allowed('true | ls *.zz');
inDir.allowed("ls '*.zz' \"*.zz\" \\*.zz");
inDir.allowed('ls $D/*.zz');              // not literal: zsh would have to expand it
inDir.allowed('ls *.zz(N)');              // zsh's own null glob
inDir.allowed('[[ x == *.zz ]]');
inDir.allowed('case x in *.zz) ;; esac');
inDir.allowed('a[1]=x cmd');
allowed('ls *.zz');                       // no cwd to ask in: left alone
fs.rmSync(globDir, { recursive: true, force: true });

console.log('zsh-wordsplit-guard expansion rules: all checks passed');
