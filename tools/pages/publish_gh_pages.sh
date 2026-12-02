#!/usr/bin/env bash
# Publish onto origin/gh-pages without touching the other roots.
#   publish_gh_pages.sh site <site-dir>
#   publish_gh_pages.sh preview <pr> <dir>
#   publish_gh_pages.sh preview <pr> <dir> docs
#   publish_gh_pages.sh delete <pr>
#   publish_gh_pages.sh sweep
# site replaces the branch root except pr/ and dashboard/.
# preview replaces pr/<n>/ except docs/. preview docs replaces only pr/<n>/docs/.
# delete and sweep remove pr/<n>/.
# Retries the whole fetch/commit/push so a concurrent writer does not drop files.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REPO="${GITHUB_REPOSITORY:-ckmah/milume}"

# OPEN, CLOSED, or MERGED from a 200 body. MISSING on HTTP 404.
# Returns 1 for any other response after logging it. Never treats a failure as missing.
pr_sweep_state() {
  local n="$1" raw state err
  err="$(mktemp)"
  # Keep the header/body break. gh prints the status line with LF and the rest with CRLF.
  raw="$(gh api -i "repos/${REPO}/pulls/${n}" 2>"$err" || true)"
  state="$(printf '%s' "$raw" | python3 -c 'import json, sys
raw = sys.stdin.buffer.read()
sep = b"\r\n\r\n"
if sep not in raw:
    print("ERROR no-http-response")
    sys.exit(0)
head, body = raw.split(sep, 1)
status = ""
for line in head.splitlines():
    if line.startswith(b"HTTP/"):
        parts = line.split()
        if len(parts) > 1:
            status = parts[1].decode()
if status == "404":
    print("MISSING")
elif status == "200":
    try:
        data = json.loads(body.decode())
    except json.JSONDecodeError:
        print("ERROR bad-json")
    else:
        if data.get("merged") is True:
            print("MERGED")
        elif data.get("state") == "closed":
            print("CLOSED")
        elif data.get("state") == "open":
            print("OPEN")
        else:
            print("ERROR unrecognized")
elif status:
    print("ERROR http-" + status)
else:
    print("ERROR no-status")
')"
  case "$state" in
    OPEN | CLOSED | MERGED | MISSING)
      rm -f "$err"
      printf '%s' "$state"
      ;;
    *)
      echo "publish_gh_pages.sh: skip pr/$n (${state:-empty}; $(tr '\n' ' ' < "$err"))" >&2
      rm -f "$err"
      return 1
      ;;
  esac
}

apply_changes() {
  local work="$1" slot="${4:-}"
  if [[ -n "$slot" && "$slot" != "docs" ]]; then
    echo "publish_gh_pages.sh: unknown argument: $slot" >&2
    return 1
  fi
  if [[ "$slot" == "docs" && "$MODE" != "preview" ]]; then
    echo "publish_gh_pages.sh: unknown argument: $slot" >&2
    return 1
  fi
  touch "$work/.nojekyll"
  case "$MODE" in
    site)
      local src="$2"
      if [[ ! -f "$src/index.html" ]]; then
        echo "publish_gh_pages.sh: site dir has no index.html ($src)" >&2
        return 1
      fi
      shopt -s dotglob nullglob
      local entry base
      for entry in "$work"/*; do
        base="$(basename "$entry")"
        if [[ "$base" == ".git" || "$base" == "pr" || "$base" == "dashboard" ]]; then
          continue
        fi
        rm -rf "$entry"
      done
      shopt -u dotglob nullglob
      tar -C "$src" --exclude=./pr --exclude=./dashboard --exclude=pr --exclude=dashboard -cf - . | tar -C "$work" -xf -
      touch "$work/.nojekyll"
      ;;
    preview)
      local pr="$2" src="$3" entry base
      if [[ ! "$pr" =~ ^[0-9]+$ ]]; then
        echo "publish_gh_pages.sh: bad PR number: $pr" >&2
        return 1
      fi
      if [[ ! -f "$src/index.html" ]]; then
        echo "publish_gh_pages.sh: preview dir needs index.html" >&2
        return 1
      fi
      mkdir -p "$work/pr/$pr"
      if [[ "$slot" == "docs" ]]; then
        rm -rf "$work/pr/$pr/docs"
        mkdir -p "$work/pr/$pr/docs"
        cp -a "$src"/. "$work/pr/$pr/docs/"
        python3 "$REPO_ROOT/tools/pages/preview_docs.py" "$work/pr/$pr/docs" "$REPO" "$pr"
      else
        shopt -s dotglob nullglob
        for entry in "$work/pr/$pr"/*; do
          base="$(basename "$entry")"
          [[ "$base" == "docs" ]] && continue
          rm -rf "$entry"
        done
        for entry in "$src"/*; do
          base="$(basename "$entry")"
          [[ "$base" == "docs" ]] && continue
          cp -a "$entry" "$work/pr/$pr/"
        done
        shopt -u dotglob nullglob
      fi
      ;;
    delete)
      local pr="$2"
      if [[ ! "$pr" =~ ^[0-9]+$ ]]; then
        echo "publish_gh_pages.sh: bad PR number: $pr" >&2
        return 1
      fi
      rm -rf "$work/pr/$pr"
      rmdir "$work/pr" 2>/dev/null || true
      ;;
    sweep)
      local dir n state
      : > "$SWEEP_LIST"
      if [[ -d "$work/pr" ]]; then
        for dir in "$work"/pr/*; do
          [[ -d "$dir" ]] || continue
          n="$(basename "$dir")"
          [[ "$n" =~ ^[0-9]+$ ]] || continue
          # Delete only on a positive CLOSED/MERGED payload, or HTTP 404.
          # Any other failure leaves the directory and is logged.
          if ! state="$(pr_sweep_state "$n")"; then
            continue
          fi
          if [[ "$state" == "CLOSED" || "$state" == "MERGED" || "$state" == "MISSING" ]]; then
            rm -rf "$dir"
            printf '%s\n' "$n" >> "$SWEEP_LIST"
          fi
        done
        rmdir "$work/pr" 2>/dev/null || true
      fi
      ;;
    *)
      echo "publish_gh_pages.sh: unknown mode $MODE" >&2
      return 1
      ;;
  esac
}

message_for() {
  # $1 is the PR number for preview/delete. $2 is the preview slot, if any.
  local pr="${1:-}" slot="${2:-}"
  case "$MODE" in
    site) echo "chore(pages): publish site" ;;
    preview)
      if [[ "$slot" == "docs" ]]; then
        echo "chore(pages): preview pr ${pr} docs"
      elif [[ -n "$slot" ]]; then
        echo "publish_gh_pages.sh: unknown argument: $slot" >&2
        return 1
      else
        echo "chore(pages): preview pr ${pr}"
      fi
      ;;
    delete) echo "chore(pages): remove preview pr ${pr}" ;;
    sweep) echo "chore(pages): sweep closed PR previews" ;;
  esac
}

WORK=""
SWEEP_LIST=""
cleanup() {
  if [[ -n "${WORK}" ]]; then
    git worktree remove --force "$WORK" >/dev/null 2>&1 || rm -rf "$WORK"
    git worktree prune >/dev/null 2>&1 || true
  fi
  if [[ -n "${SWEEP_LIST}" ]]; then
    rm -f "$SWEEP_LIST"
  fi
}

# Called immediately before git push, while the Actions job holds the shared
# gh-pages concurrency group. A close that arrived after the job started must
# not recreate pr/<n>/.
preview_still_open() {
  [[ "$MODE" == "preview" ]] || return 0
  local pr="$1" state
  if ! state="$(gh pr view "$pr" --repo "$REPO" --json state --jq .state)"; then
    echo "publish_gh_pages.sh: could not read state of PR $pr" >&2
    exit 1
  fi
  if [[ "$state" != "OPEN" ]]; then
    echo "publish_gh_pages.sh: PR $pr is ${state}; skip publish"
    if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
      echo "published=false" >> "$GITHUB_OUTPUT"
    fi
    exit 0
  fi
}

main() {
  set -euo pipefail
  MODE="${1:?mode required: site|preview|delete|sweep}"
  cd "$REPO_ROOT"

  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    GIT_AUTHOR=(-c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com")
  else
    GIT_AUTHOR=()
  fi

  SWEEP_LIST="$(mktemp)"
  WORK=""
  trap cleanup EXIT

  attempt=1
  while [[ "$attempt" -le 5 ]]; do
    cleanup
    WORK="$(mktemp -d)"
    if ! git fetch --depth 1 origin gh-pages; then
      echo "publish_gh_pages.sh: origin/gh-pages is missing" >&2
      exit 1
    fi
    git worktree add --detach "$WORK" origin/gh-pages
    apply_changes "$WORK" "${2:-}" "${3:-}" "${4:-}"
    msg="$(message_for "${2:-}" "${4:-}")"
    if git -C "$WORK" add -A && git -C "$WORK" diff --cached --quiet; then
      echo "gh-pages: no file changes"
      break
    fi
    git -C "$WORK" "${GIT_AUTHOR[@]}" commit -m "$msg"
    preview_still_open "${2:-}"
    if git -C "$WORK" push origin HEAD:gh-pages; then
      echo "gh-pages: pushed ($msg)"
      break
    fi
    echo "gh-pages: push rejected, retry $attempt" >&2
    attempt=$((attempt + 1))
    sleep $((attempt * 2))
  done
  if [[ "$attempt" -gt 5 ]]; then
    echo "publish_gh_pages.sh: push failed after retries" >&2
    exit 1
  fi

  if [[ "$MODE" == "preview" && -n "${GITHUB_OUTPUT:-}" ]]; then
    echo "published=true" >> "$GITHUB_OUTPUT"
  fi

  if [[ "$MODE" == "sweep" && -s "$SWEEP_LIST" ]]; then
    while IFS= read -r n; do
      [[ -n "$n" ]] || continue
      sha="$(gh pr view "$n" --repo "$REPO" --json headRefOid --jq .headRefOid 2>/dev/null || echo unknown)"
      python3 "$REPO_ROOT/tools/pages/pr_preview_comment.py" --removed --pr "$n" --sha "$sha" || true
    done < "$SWEEP_LIST"
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
