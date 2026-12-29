#!/bin/zsh
# One voice latency batch on a test Mac (bench/voicelat/README.md): for each clip of a make.js manifest, its own
# service (this checkout, the test account) and a scripted OpenSkydive.app take playing the clip, until the run
# ends; then the app quits and the logs stay in <out>/<scenario>-<rep>/. Run it inside the host's test lease.
#   bench/voicelat/mac-run.sh <manifest.json> <out dir> <account.json> [reps] [scenario ids...]
# Env: VL_APP (default /Applications/OpenSkydive.app), VL_PORT (18897), VL_API (account server), VL_WAIT (150 s),
# Busy is judged by CPU only (host rule), never by load average: a take never starts when CPU reached VL_MAXCPU (95)%
# within the last 30 s (cpu-build-gate status); the batch exits 75 instead, so the test lease is given back and the
# batch can be queued again later. CPU before and after each take is kept in <take>/cpu.
# VL_SOCK: the helper socket to use (default: this batch's own, or the installed app's helper when it runs).
set -u
ROOT=${0:A:h:h:h}; MAN=${1:A}; OUT=${2:A}; ACC=${3:A}; REPS=${4:-1}; shift 4 2>/dev/null; ONLY=($@)
APP=${VL_APP:-/Applications/OpenSkydive.app}; PORT=${VL_PORT:-18897}; WAIT=${VL_WAIT:-150}
export PATH=$HOME/.local/bin:/opt/homebrew/bin:$PATH
mkdir -p $OUT
SOCK=${VL_SOCK:-/tmp/osd-voicelat.sock}; [[ -z ${VL_SOCK:-} ]] && pgrep -x OSDNative >/dev/null && SOCK=$HOME/.local/state/openskydive/native.sock
# Every take starts from the same screen, whichever arm ran before it: the Finder window in front shows the home
# folder and no Finder window shows Downloads, Safari's front tab is not the weather search and System Settings shows Displays (not
# Sound). All open in the background.
prep() { case $1 in
  finder) osascript -e 'tell application "Finder" to repeat with w in (get every Finder window)' -e 'if name of w is in {"Downloads", "下载"} then close w' -e 'end repeat' >/dev/null 2>&1; open -g "$HOME" ;;  # no window left on Downloads
  search) open -g -a Safari "https://example.com/" ;;
  settings) open -g "x-apple.systempreferences:com.apple.Displays-Settings.extension" ;;
esac; sleep 1; }
# cpu30: "<30 s maximum %> <30 s average %>" from cpu-build-gate, or "? ?" when the gate is not running.
cpu30() { cpu-build-gate status 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(Math.round(j.maximum),Math.round(j.average))}catch{console.log("? ?")}})'; }
MAXCPU=${VL_MAXCPU:-95}
echo "app $(defaults read $APP/Contents/Info CFBundleShortVersionString) build $(defaults read $APP/Contents/Info CFBundleVersion), service $(node -p "require('$ROOT/package.json').version")" > $OUT/preflight.txt
ids=($(node -e 'const m=require(process.argv[1]);console.log(m.scenarios.map(s=>s.id).join(" "))' $MAN))
. "$ROOT/test/desk/steps.sh"
_steps=()
for rep in $(seq 1 $REPS); do for id in $ids; do
  (( ${#ONLY} )) && [[ ${ONLY[(Ie)$id]} -eq 0 ]] && continue
  _steps+=("$id-$rep")
done; done
desk_plan voicelat-mac "${_steps[@]}"
_step=0
for rep in $(seq 1 $REPS); do for id in $ids; do
  (( ${#ONLY} )) && [[ ${ONLY[(Ie)$id]} -eq 0 ]] && continue
  (( _step++ )); desk_step $_step
  D=$OUT/$id-$rep; rm -rf $D; mkdir -p $D
  wav=$(node -e 'const m=require(process.argv[1]);console.log(m.scenarios.find(s=>s.id===process.argv[2]).file)' $MAN $id)
  # A busy CPU skews every stretch: stop the batch (exit 75) rather than wait inside the lease.
  c=($(cpu30))
  [[ $c[1] == "?" ]] || (( c[1] < MAXCPU )) || { echo "cpu $c[1]% >= $MAXCPU% in the last 30 s before $id-$rep: stopping, queue again later"; desk_result void "cpu busy"; desk_done; rm -rf $D; exit 75; }
  echo "before max $c[1] avg $c[2]" > $D/cpu
  sysctl -n vm.loadavg > $D/load  # kept for the record only; the gate is CPU
  prep $id
  cp $ACC $D/account.json; chmod 600 $D/account.json
  echo '{"agent":{"decider":"local","provider":"openskydive-cloud"}}' > $D/config.json
  E=(OPENSKYDIVE_LOG_DIR=$D OPENSKYDIVE_CONFIG=$D/config.json OPENSKYDIVE_ACCOUNT_FILE=$D/account.json
     OPENSKYDIVE_NATIVE_APP=$APP/Contents/Helpers/OpenSkydiveNative.app OPENSKYDIVE_NATIVE_SOCKET=$SOCK)
  [[ -n ${VL_API:-} ]] && E+=(OPENSKYDIVE_ACCOUNT_API=$VL_API)
  env $E node $ROOT/bin/openskydive.js serve --port $PORT > $D/serve.out 2>&1 &
  SVC=$!
  for i in {1..80}; do curl -sf -m 1 127.0.0.1:$PORT/health >/dev/null && break; sleep 0.25; done
  # Preflight: the service is up with Accessibility, and signed in (only the plan is kept, never the token).
  curl -sf -m 2 127.0.0.1:$PORT/health > $D/health.json || { echo "$id-$rep: service did not start (serve.out)"; desk_result void "service did not start"; kill $SVC 2>/dev/null; rm -f $D/account.json; continue; }
  grep -q '"ax_trusted":true' $D/health.json || echo "$id-$rep: warning: service without Accessibility"
  curl -sf -m 5 127.0.0.1:$PORT/account | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s||"{}");console.log(JSON.stringify({signed_in:!!(a.signed_in??a.account),email:a.account?.email??a.email??null,plan:a.account?.plan??a.plan??null}))})' > $D/account-status.json 2>/dev/null
  before=($(pgrep -x OpenSkydive))
  date -u +%Y-%m-%dT%H:%M:%S.000Z > $D/launched
  open -n -g --env OPENSKYDIVE_PORT=$PORT --env OPENSKYDIVE_VOICE_LOG=$D/voice.log --env OPENSKYDIVE_VOICE_FILE=$wav $APP --args --voice
  sleep 2; mine=""; for p in $(pgrep -x OpenSkydive); do [[ ${before[(Ie)$p]} -eq 0 ]] && mine=$p; done
  # Done: a run ended, the clip has played and the service logged nothing about runs or voice for 15 s.
  len=$(node -e 'const m=require(process.argv[1]);console.log(Math.ceil(m.scenarios.find(s=>s.id===process.argv[2]).length))' $MAN $id)
  t0=$SECONDS
  while (( SECONDS - t0 < WAIT )); do
    sleep 1
    (( SECONDS - t0 < len + 5 )) && continue
    grep -q "agent .* status \\(done\\|failed\\|stopped\\)" $D/openskydive.log 2>/dev/null || continue
    last=$(grep -E " (agent|voice:|tts:) " $D/openskydive.log | tail -1 | cut -c1-24)
    age=$(node -e 'console.log(Math.round((Date.now()-Date.parse(process.argv[1]))/1000))' "$last")
    (( age >= 15 )) && break
  done
  [[ -n $mine ]] && kill $mine 2>/dev/null; sleep 1; kill $SVC 2>/dev/null; wait $SVC 2>/dev/null
  c=($(cpu30)); echo "after max $c[1] avg $c[2]" >> $D/cpu  # the last 30 s of the take
  rm -f $D/account.json
  echo "$id-$rep: $(( SECONDS - t0 )) s, $(ls $D/traces 2>/dev/null | wc -l | tr -d ' ') trace(s), cpu $(tr "\n" " " < $D/cpu)"
done; done
desk_done
