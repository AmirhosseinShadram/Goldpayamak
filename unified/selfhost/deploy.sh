#!/usr/bin/env bash
# Update the existing VPS installation from its tracked GitHub branch.
# Run with bash unified/selfhost/deploy.sh from a root shell.
set -Eeuo pipefail

deploy() {
  local repo branch before after backup_dir backup_name container_backup attempt
  repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
  cd "$repo"
  if [[ -n "$(git status --porcelain)" ]]; then
    echo 'Deployment stopped: working tree is not clean.' >&2
    git status --short
    return 1
  fi
  branch="$(git symbolic-ref --quiet --short HEAD)"
  before="$(git rev-parse HEAD)"
  echo "Updating $branch from $before"
  git pull --ff-only
  after="$(git rev-parse HEAD)"
  if [[ "$after" != "$(git rev-parse '@{upstream}')" ]]; then
    echo 'Deployment stopped: local HEAD differs from upstream.' >&2
    return 1
  fi

  cd "$repo/unified/selfhost"
  docker compose config --quiet
  # This script updates an existing installation; never start on a new/empty DB.
  if [[ -z "$(docker compose ps --status running -q app)" ]]; then
    echo 'Deployment stopped: app must be running to create a database backup.' >&2
    return 1
  fi

  # Build and check the new release while the existing app is still running.
  docker compose build app
  docker compose run --rm --no-deps app node selfhost/cli.mjs check-migration

  umask 077
  install -d -m 700 /var/backups/goldpayamak
  backup_dir="$(mktemp -d "/var/backups/goldpayamak/deploy-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")"
  backup_name="backup-$(basename "$backup_dir").sqlite"
  container_backup="/app/state/$backup_name"
  docker compose exec -T app node selfhost/cli.mjs backup "$container_backup"
  docker compose cp "app:$container_backup" "$backup_dir/database.sqlite"
  chmod 600 "$backup_dir/database.sqlite"
  test -s "$backup_dir/database.sqlite"
  docker compose exec -T app rm -- "$container_backup"
  printf '%s\n' "$before" > "$backup_dir/previous-source-commit.txt"
  echo "Database backup: $backup_dir/database.sqlite"

  # The new app applies any required migration transactionally on startup.
  docker compose up -d --no-deps --force-recreate app
  for attempt in {1..20}; do
    if docker compose exec -T app node -e 'fetch("http://127.0.0.1:8080/",{signal:AbortSignal.timeout(3000)}).then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})' 2>/dev/null; then
      echo "Application responded successfully. Deployed commit: $after"
      docker compose ps
      return 0
    fi
    sleep 2
  done
  echo 'Deployment health check failed. Inspect logs and retain the database backup.' >&2
  docker compose ps
  docker compose logs --tail=50 app >&2
  return 1
}

# Load the whole function before pulling, so updating this script is safe.
deploy "$@"
