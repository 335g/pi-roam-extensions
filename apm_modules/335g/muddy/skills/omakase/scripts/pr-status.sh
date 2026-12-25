#!/usr/bin/env bash
# pr-status: PR の状態を 1 つの判定に落とす。判定だけを返し、修正はしない。
#   使い方: pr-status.sh [--pr <n>] [--repo <owner/name>] [--forge github|gitea]
#                        [--from-json <file>] [--json]
#   出力: 1 行の判定。`READY` / `WAITING <理由>` / `BLOCKED <種類>` / `DONE <merged|closed>`
#     理由: checks-running / review-required / merge-queue
#     種類: conflict / review-threads / checks-failed / stale-base / draft / unknown
#   終了コード: 0 READY か DONE、1 WAITING、2 BLOCKED、3 実行不能
#   待つループは持たない。1 回で判定し、繰り返すのは呼び出し側（babysit）の仕事。
set -uo pipefail

PR=""; REPO=""; FORGE=""; FROM_JSON=""; JSON_OUT=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --pr) PR="$2"; shift 2;;
    --repo) REPO="$2"; shift 2;;
    --forge) FORGE="$2"; shift 2;;
    --from-json) FROM_JSON="$2"; shift 2;;
    --json) JSON_OUT=1; shift;;
    *) printf 'usage: pr-status.sh [--pr <n>] [--repo <owner/name>] [--forge github|gitea] [--from-json <file>] [--json]\n' >&2; exit 3;;
  esac
done

# forge は .muddy/config.toml の明示 → git remote のホスト、の順に決める。
if [ -z "$FORGE" ]; then
  if [ -n "${OMAKASE_CONFIG:-}" ]; then
    cfg="$OMAKASE_CONFIG"
  else
    cfg="$(git rev-parse --show-toplevel 2>/dev/null || pwd)/.muddy/config.toml"
  fi
  if [ -f "$cfg" ]; then
    FORGE=$(grep -m1 '^forge[[:space:]]*=' "$cfg" 2>/dev/null | sed 's/^[^=]*=[[:space:]]*//' | tr -d '"' | sed 's/[[:space:]]*#.*$//' | xargs)
  fi
fi
if [ -z "$FORGE" ]; then
  url=$(git remote get-url origin 2>/dev/null || true)
  case "$url" in
    *github.com*) FORGE="github";;
    *gitea*) FORGE="gitea";;
    "") FORGE="github";;
    *) FORGE="gitea";;
  esac
fi

payload=""
if [ -n "$FROM_JSON" ]; then
  payload=$(cat "$FROM_JSON")
else
  case "$FORGE" in
    github)
      command -v gh >/dev/null 2>&1 || { printf 'BLOCKED unknown\n' ; printf 'pr-status: gh が無い\n' >&2; exit 3; }
      repo_args=(); [ -n "$REPO" ] && repo_args=(--repo "$REPO")
      payload=$(gh pr view ${PR:+"$PR"} ${repo_args[@]+"${repo_args[@]}"} \
        --json state,isDraft,mergeable,mergeStateStatus,reviewDecision,headRefOid,headRefName,baseRefName,statusCheckRollup 2>/dev/null) || {
          printf 'BLOCKED unknown\n'; printf 'pr-status: gh pr view が失敗した\n' >&2; exit 3; }
      ;;
    gitea)
      # gt は Gitea の CLI（gitea.com/gitea/cli）。サブコマンドと JSON の形は実機で未検証。
      # 未検証のまま黙って誤判定しないよう、取得できた場合だけ判定し、できなければ unknown に落とす。
      command -v gt >/dev/null 2>&1 || { printf 'BLOCKED unknown\n'; printf 'pr-status: gt が無い（Gitea の CLI）\n' >&2; exit 3; }
      payload=$(gt pr view ${PR:+"$PR"} --output json 2>/dev/null) || {
          printf 'BLOCKED unknown\n'; printf 'pr-status: gt pr view が失敗した（コマンド体系は未検証）\n' >&2; exit 3; }
      ;;
    *) printf 'BLOCKED unknown\n'; printf 'pr-status: 不明な forge: %s\n' "$FORGE" >&2; exit 3;;
  esac
fi

# JSON を bash が読める facts に落とす。判定そのものは bash 側で行う。
facts=$(printf '%s' "$payload" | python3 -c '
import json, sys
try:
    raw = json.load(sys.stdin)
except ValueError:
    sys.exit(4)
def text(key):
    value = raw.get(key)
    return "" if value is None else str(value)
# 判定に要る項目が無い出力は、推測で埋めずに unknown へ落とす（gh の版差・gt の未検証形式を吸収する）。
for key in ("state", "mergeable", "mergeStateStatus", "statusCheckRollup"):
    if key not in raw:
        print("missing=%s" % key)
for key in ("state", "mergeable", "mergeStateStatus", "reviewDecision", "headRefOid", "headRefName", "baseRefName"):
    print("%s=%s" % (key, text(key)))
print("isDraft=%s" % ("true" if raw.get("isDraft") else "false"))
for item in raw.get("statusCheckRollup") or []:
    if not isinstance(item, dict):
        continue
    typename = item.get("__typename")
    if typename == "CheckRun":
        name = item.get("name") or ""
        status = (item.get("status") or "").upper()
        conclusion = (item.get("conclusion") or "").upper()
        if status != "COMPLETED" or not conclusion:
            kind = "pending"
        elif conclusion == "SUCCESS":
            kind = "passed"
        elif conclusion in ("NEUTRAL", "SKIPPED"):
            kind = "skipped"
        else:
            kind = "failed"
    elif typename == "StatusContext":
        name = item.get("context") or ""
        state = (item.get("state") or "").upper()
        kind = "pending" if state in ("PENDING", "EXPECTED") else ("passed" if state == "SUCCESS" else "failed")
    else:
        continue
    print("check\t%s\t%s" % (kind, name))
') || { printf 'BLOCKED unknown\n'; printf 'pr-status: 出力を JSON として読めない\n' >&2; exit 3; }

state=""; mergeable=""; merge_state=""; review=""; draft="false"
missing=""; failed=""; pending=""; passed=""
while IFS= read -r line; do
  case "$line" in
    check*) IFS=$'\t' read -r _ kind name <<< "$line"
      case "$kind" in
        failed) failed="${failed}${name},";;
        pending) pending="${pending}${name},";;
        *) passed="${passed}${name},";;
      esac
      ;;
    state=*) state="${line#state=}";;
    mergeable=*) mergeable="${line#mergeable=}";;
    mergeStateStatus=*) merge_state="${line#mergeStateStatus=}";;
    reviewDecision=*) review="${line#reviewDecision=}";;
    isDraft=*) draft="${line#isDraft=}";;
    missing=*) missing="${missing}${line#missing=},";;
  esac
done <<< "$facts"

verdict=""; reason=""; kind=""; extra=""
if [ -n "$missing" ]; then
  verdict="BLOCKED"; kind="unknown"; extra="出力に項目が無い: ${missing%,}"
fi
if [ -z "$missing" ]; then
case "$state" in
  MERGED) verdict="DONE"; extra="merged";;
  CLOSED) verdict="DONE"; extra="closed";;
  OPEN)
    if [ "$draft" = "true" ]; then
      verdict="BLOCKED"; kind="draft"
    elif [ "$mergeable" = "CONFLICTING" ] || [ "$merge_state" = "DIRTY" ] || [ "$merge_state" = "CONFLICTING" ]; then
      verdict="BLOCKED"; kind="conflict"
    elif [ "$review" = "CHANGES_REQUESTED" ]; then
      verdict="BLOCKED"; kind="review-threads"
    elif [ -n "$failed" ]; then
      verdict="BLOCKED"; kind="checks-failed"; extra="${failed%,}"
    elif [ "$merge_state" = "BEHIND" ]; then
      verdict="BLOCKED"; kind="stale-base"
    elif [ -n "$pending" ]; then
      verdict="WAITING"; reason="checks-running"; extra="${pending%,}"
    elif [ "$mergeable" = "UNKNOWN" ] || [ "$merge_state" = "UNKNOWN" ]; then
      # 開いた直後は GitHub がまだ mergeability を計算していない。待てば決まる。
      verdict="WAITING"; reason="checks-running"; extra="判定待ち（mergeable=${mergeable:-?} mergeStateStatus=${merge_state:-?}）"
    elif [ "$merge_state" = "UNSTABLE" ]; then
      # UNSTABLE は「緑ではない」の意味だけで、失敗を名指しできない。少し待てば確定する。
      verdict="WAITING"; reason="checks-running"; extra="checks 未確定"
    elif [ "$review" = "REVIEW_REQUIRED" ]; then
      verdict="WAITING"; reason="review-required"
    elif [ "$merge_state" = "BLOCKED" ]; then
      verdict="WAITING"; reason="merge-queue"
    elif [ "$merge_state" = "CLEAN" ] && [ "$mergeable" = "MERGEABLE" ]; then
      verdict="READY"
      [ -z "$passed$failed$pending" ] && extra="checks=0"
    else
      verdict="BLOCKED"; kind="unknown"; extra="mergeable=${mergeable:-?} mergeStateStatus=${merge_state:-?}"
    fi
    ;;
  *) verdict="BLOCKED"; kind="unknown"; extra="state=${state:-?}";;
esac
fi

case "$verdict" in
  READY) line="READY";;
  DONE) line="DONE $extra";;
  WAITING) line="WAITING $reason";;
  BLOCKED) line="BLOCKED $kind";;
esac

if [ "$JSON_OUT" -eq 1 ]; then
  printf '{"verdict":"%s","reason":"%s","kind":"%s","detail":"%s","state":"%s","mergeable":"%s","mergeStateStatus":"%s","reviewDecision":"%s","headRefOid":"%s","failed":"%s","pending":"%s"}\n' \
    "$verdict" "$reason" "$kind" "$extra" "$state" "$mergeable" "$merge_state" "$review" \
    "$(printf '%s' "$facts" | grep -m1 '^headRefOid=' | cut -d= -f2-)" "${failed%,}" "${pending%,}"
else
  printf '%s\n' "$line"
  [ -n "$extra" ] && [ "$verdict" != "DONE" ] && printf 'detail: %s\n' "$extra"
fi

case "$verdict" in
  READY|DONE) exit 0;;
  WAITING) exit 1;;
  BLOCKED) exit 2;;
esac
exit 3
