#!/bin/zsh
# One voice latency batch on a test Mac (bench/voicelat/README.md): for each clip of a make.js manifest, its own
# service (this checkout, the test account) and a scripted OpenSkydive.app take playing the clip, until the run
# ends; then the app quits and the logs stay in <out>/<scenario>-<rep>/. Run it inside the host's test lease.
#   bench/voicelat/mac-run.sh <manifest.json> <out dir> <account.json> [reps] [scenario ids...]
# Env: VL_APP (default /Applications/OpenSkydive.app), VL_PORT (18897), VL_API (account server), VL_WAIT (150 s),
# VL_MAXLOAD (default the core count): a take never starts at a higher 1-minute load; the batch exits 75 instead, so
# the test lease is given back and the batch can be queued again later (nobody waits behind a busy machine).
# VL_SOCK: the helper socket to use (default: this batch's own, or the installed app's helper when it runs).
set -u
ROOT=${0:A:h:h:h}; MAN=${1:A}; OUT=${2:A}; ACC=${3:A}; REPS=${4:-1}; shift 4 2>/dev/null; ONLY=($@)
APP=${VL_APP:-/Applications/OpenSkydive.app}; PORT=${VL_PORT:-18897}; WAIT=${VL_WAIT:-150}
export PATH=$HOME/.local/bin:/opt/homebrew/bin:$PATH
mkdir -p $OUT
SOCK=${VL_SOCK:-/tmp/osd-voicelat.sock}; [[ -z ${VL_SOCK:-} ]] && pgrep -x OSDNative >/dev/null && SOCK=$HOME/.local/state/openskydive/native.sock
# Every take starts from the same screen, whichever arm ran before it: the Finder window in front shows the home
# folder (not Downloads), Safari's front tab is not the weather search and System Settings shows Displays (not
# Sound). All open in the background.
prep() { case $1 in
  finder) open -g "$HOME" ;;
  search) open -g -a Safari "https://example.com/" ;;
  settings) open -g "x-apple.systempreferences:com.apple.Displays-Settings.extension" ;;
esac; sleep 1; }
load1() { sysctl -n vm.loadavg | awk '{printf "%d", $2}'; }
MAXLOAD=${VL_MAXLOAD:-$(sysctl -n hw.ncpu)}
echo "app $(defaults read $APP/Contents/Info CFBundleShortVersionString) build $(defaults read $APP/Contents/Info CFBundleVersion), service $(node -p "require('$ROOT/package.json').version")" > $OUT/preflight.txt
ids=($(node -e 'const m=require(process.argv[1]);console.log(m.scenarios.map(s=>s.id).join(" "))' $MAN))
for rep in $(seq 1 $REPS); do for id in $ids; do
  (( ${#ONLY} )) && [[ ${ONLY[(Ie)$id]} -eq 0 ]] && continue
  D=$OUT/$id-$rep; rm -rf $D; mkdir -p $D
  wav=$(node -e 'const m=require(process.argv[1]);console.log(m.scenarios.find(s=>s.id===process.argv[2]).file)' $MAN $id)
  # A loaded machine skews every stretch: stop the batch (exit 75) rather than wait inside the lease.
  (( $(load1) < MAXLOAD )) || { echo "load $(load1) >= $MAXLOAD before $id-$rep: stopping, queue again later"; rm -rf $D; exit 75; }
  sysctl -n vm.loadavg > $D/load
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
  curl -sf -m 2 127.0.0.1:$PORT/health > $D/health.json || { echo "$id-$rep: service did not start (serve.out)"; kill $SVC 2>/dev/null; rm -f $D/account.json; continue; }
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
  rm -f $D/account.json
  echo "$id-$rep: $(( SECONDS - t0 )) s, $(ls $D/traces 2>/dev/null | wc -l | tr -d ' ') trace(s)"
done; done
