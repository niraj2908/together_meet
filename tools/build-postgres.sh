#!/bin/sh
# Local trial only. No system installation or global toolchain changes.
set -eu
umask 077
test -f pnpm-workspace.yaml
base="$PWD/.cache/postgres"
version=18.7
archive="postgresql-$version.tar.bz2"
digest=441dfae4280cae3e0425e5f876f80559fb0731c140f1aae22b3e5a54d0411bfd
case "$PWD" in *" "*) echo "Build requires a checkout path without spaces." >&2; exit 1;; esac
minimum=16777216
if [ "$(uname -s)" = Linux ] && [ "${GITHUB_ACTIONS:-}" = true ] &&
   [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] && [ "${GITHUB_WORKSPACE:-}" = "$PWD" ]; then
  minimum=3145728
fi
test "$(df -Pk . | awk 'END {print $4}')" -gt "$minimum" || {
  echo "Insufficient disk for local build and reserve." >&2
  exit 1
}
mkdir -p "$base"
cd "$base"
if [ ! -f "$archive" ]; then
  curl -qfsS --max-time 120 "https://ftp.postgresql.org/pub/source/v$version/$archive" -o "$archive.part"
  mv "$archive.part" "$archive"
fi
printf '%s  %s\n' "$digest" "$archive" | shasum -a 256 -c -
if [ -x native/bin/postgres ]; then
  for tool in postgres psql pg_ctl initdb pg_dump pg_restore; do
    test "$(native/bin/"$tool" --version)" = "$tool (PostgreSQL) $version" || {
      echo "Unexpected or incomplete local installation." >&2
      exit 1
    }
  done
  native/bin/postgres --version
  exit 0
fi
tar -xjf "$archive"
cd "postgresql-$version"
export LC_ALL=C
./configure --prefix="$base/native" --without-icu --without-readline > ../configure.log
make -s -j2 > ../build.log
make -s install > ../install.log
"$base/native/bin/postgres" --version
