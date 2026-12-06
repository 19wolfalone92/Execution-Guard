#!/bin/bash
set -euo pipefail
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
cc -O2 -Wall -Wextra -static sandbox_probe.c -o "$base/probe"
mkdir -p "$base/A/output" "$base/B/output"
printf 'Engineer-A' > "$base/A/input"; printf 'Reviewer-B' > "$base/B/input"
cp "$base/probe" "$base/A/probe"; cp "$base/probe" "$base/B/probe"
printf 'host-marker' > "$base/outside-witness"
run(){ unshare --user --map-root-user --mount --net --pid --fork bash -eu -c '
  root=$1; mode=$2
  mount --make-rprivate /
  mount --bind "$root" "$root"
  mount --bind "$root/output" "$root/output"
  mount -o remount,bind,ro "$root"
  printf "user=%s net=%s pid=%s mount=%s\n" "$(readlink /proc/self/ns/user)" "$(readlink /proc/self/ns/net)" "$(readlink /proc/self/ns/pid)" "$(readlink /proc/self/ns/mnt)"
  exec chroot "$root" /probe "$mode"
' bash "$1" "$2"; }
run "$base/A" normal & a=$!; run "$base/B" normal & b=$!; wait "$a"; wait "$b"
test "$(cat "$base/A/output/result")" = Engineer-A; test "$(cat "$base/B/output/result")" = Reviewer-B
test "$(cat "$base/A/input")" = Engineer-A; test "$(cat "$base/B/input")" = Reviewer-B
run "$base/A" memory
set +e; run "$base/A" cpu; rc=$?; set -e; echo "cpu_exit=$rc"; test "$rc" = 137
echo 'PASS: two separate local process namespaces and bounded trusted probe; not arbitrary-agent qualification'
