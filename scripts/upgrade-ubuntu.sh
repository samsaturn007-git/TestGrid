#!/bin/sh
# Discard stale indexes between attempts when a mirror is mid-publication.
set -eu
export DEBIAN_FRONTEND=noninteractive
for attempt in 1 2 3 4; do
  rm -rf /var/lib/apt/lists/*
  if apt-get -o Acquire::Retries=3 -o Acquire::http::No-Cache=true -o APT::Update::Error-Mode=any update &&
    apt-get -o Acquire::Retries=3 upgrade -y --no-install-recommends; then
    rm -rf /var/lib/apt/lists/*
    # Ubuntu's Noble fix for CVE-2026-150246 predates Trivy's database update.
    for package in login passwd; do
      version=$(dpkg-query -W -f='${Version}' "$package")
      if ! dpkg --compare-versions "$version" ge '1:4.13+dfsg1-4ubuntu3.4'; then
        echo "$package $version lacks the Noble fix for CVE-2026-150246" >&2
        exit 1
      fi
    done
    exit 0
  fi
  if [ "$attempt" -eq 4 ]; then exit 1; fi
  sleep "$((attempt * 20))"
done
