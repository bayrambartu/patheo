# Source this (". scripts/env.sh") at the start of a shell session or of every Bash call.
# It puts a working Node first on PATH. The Homebrew Node on this machine is broken
# (missing libllhttp), so a plain `npm` or `node` fails; the user-level install under
# ~/.local/node is the one that works.
if ! node -v >/dev/null 2>&1; then
  for _d in "$HOME"/.local/node/node-*/bin; do
    [ -x "$_d/node" ] && PATH="$_d:$PATH"
  done
  export PATH
  unset _d
fi
