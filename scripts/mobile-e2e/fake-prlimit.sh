#!/bin/sh
# The image of the server has no prlimit, but voice notes need it: prlimit --fsize=.. --cpu=.. -- command
# Only for the local test server: start the command without the limits.
while [ $# -gt 0 ]; do
  if [ "$1" = "--" ]; then
    shift
    break
  fi
  shift
done
[ $# -gt 0 ] || { echo "fake prlimit: no command after --" >&2; exit 2; }
exec "$@"
