# Step reports for any desktop script, in two lines (source it, then name each step). For scripts that do not use
# the runner (run.js): one-off checks, recordings, before/after takes on a shared test desktop.
#
#   . "${OSD_REPO:-$HOME/OpenSkydive}/test/desk/steps.sh"
#   desk_plan my-suite "open settings" "type the note" "check the reply"   # registers the steps, once
#   desk_step 1 ... desk_step 2 ... desk_step 3                            # each step as it starts
#   desk_result fail "no reply after 60 s"                                 # optional: the open step's result
#   desk_done                                                              # at the end
#
# A step without desk_result ends as `done` (跑完待判): the script ran it, nobody judged it; a 0 exit is never a pass.
# No trap is set (it would replace the script's own): without desk_done the queue settles the run when its hold ends.
# Every call prints `第 n/N 步 <name>`, which `hostq test wrap -- <command>` also reads, so a script that cannot
# source this file can print the same lines. hostq missing, an old hostq, the database down: the calls print nothing
# else and return 0; the script never stops or waits because of them (hostq test gives up after 2 s and keeps the
# report in its spool). The hostq contract: crates/hostq/TEST-STEPS.md in the automation repository.

_desk_hostq() {
  command -v "${DESK_HOSTQ:-hostq}" >/dev/null 2>&1 || return 0
  "${DESK_HOSTQ:-hostq}" test "$@" 2>/dev/null || true
}

_desk_n=0
_desk_total=0
_desk_open=0
_desk_names=()
_desk_judged=0

desk_plan() {
  local suite="${1:-}"
  [ $# -gt 0 ] && shift
  [ $# -gt 0 ] || return 0
  _desk_n=0
  _desk_open=0
  _desk_judged=0
  _desk_total=$#
  _desk_names=("$@")
  local args=() s
  for s in "$@"; do args+=(--step "$s"); done
  if [ -z "${HOSTQ_TEST_JOB:-}" ] && command -v "${DESK_HOSTQ:-hostq}" >/dev/null 2>&1; then
    local out id
    if out="$("${DESK_HOSTQ:-hostq}" test plan --suite "$suite" "${args[@]}" 2>/dev/null)"; then
      id="$(printf '%s\n' "$out" | tail -n 1)"
      [ -n "$id" ] && export HOSTQ_TEST_JOB="$id"
    fi
  fi
  return 0
}

desk_step() {
  local n="${1:-0}"
  if [ "$_desk_open" -gt 0 ]; then
    _desk_hostq end "$_desk_open" --result done >/dev/null
  fi
  _desk_open="$n"
  _desk_n="$n"
  local name=""
  if [ "$n" -ge 1 ] 2>/dev/null; then
    if [ -n "${BASH_VERSION:-}" ]; then name="${_desk_names[$((n - 1))]:-}"
    else name="${_desk_names[$n]:-}"; fi
  fi
  echo "第 $n/$_desk_total 步 $name"
  _desk_hostq start "$n" >/dev/null
  return 0
}

desk_result() {
  local result="${1:-}" note="${2:-}"
  [ -n "$result" ] && [ "$_desk_open" -gt 0 ] || return 0
  if [ -n "$note" ]; then _desk_hostq end "$_desk_open" --result "$result" --note "$note" >/dev/null
  else _desk_hostq end "$_desk_open" --result "$result" >/dev/null; fi
  _desk_judged=1
  _desk_open=0
  return 0
}

desk_done() {
  [ "$_desk_total" -gt 0 ] || return 0
  if [ "$_desk_open" -gt 0 ]; then
    _desk_hostq end "$_desk_open" --result done >/dev/null
  fi
  _desk_open=0
  _desk_total=0
  # Results given: the run's state follows them; none: 跑完待判, never a pass.
  if [ -n "${HOSTQ_TEST_JOB:-}" ]; then
    if [ "$_desk_judged" -gt 0 ]; then _desk_hostq finish >/dev/null; else _desk_hostq finish --result unjudged >/dev/null; fi
  fi
  return 0
}
