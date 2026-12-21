import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentRun } from '../src/agent/loop.js';
import { encodePng } from '../src/executor/native/png.js';
import { TurnProgress, maxTurnsFor } from './turn-budget.mjs';
import { attachRollingContext } from './rolling-context.mjs';


const maxTurns=maxTurnsFor({safety:{maxTurns:'unlimited'}});

function checkPairs(messages) {
  let outstanding=[];
  for (const m of messages) {
    if (m.role==='tool') assert.equal(m.tool_call_id,outstanding.shift());
    else {
      assert.equal(outstanding.length,0);
      outstanding=(m.tool_calls??[]).map(c=>c.id);
    }
  }
  assert.equal(outstanding.length,0);
}

async function drive({stopAt, steerAt, finishAt=10001, stallAfter, images=false, multi=false, context=1048576, failAfter}={}) {
  let count=0, calls=0, peak=0, reports=0;
  const progress=new TurnProgress(maxTurns);
  const compactions=[];
  const shot=encodePng({width:1,height:1,data:Buffer.from([0,0,0,255])});
  const brain={async turn({messages, onToolCall, toolChoice}){
    if (toolChoice==='none') {reports++;return {text:'report',ms:0};}
    count++;
    peak=Math.max(peak,messages.length);
    checkPairs(messages);
    assert.ok(messages.some(m=>m.content==='original goal'));
    if (count>steerAt) assert.ok(messages.some(m=>m.content==='corrected goal'));
    if (count===finishAt) return {text:'done',ms:0};
    for (let j=0; j<(multi?2:1);j++) {
      onToolCall({type:'function',id:'call-'+count+'-'+j,function:{
        name:'observe',arguments:JSON.stringify({app:'Meter',screenshot:images})}});
    }
    return {text:'',ms:0};
  }};
  const run=new AgentRun({id:'rolling',instruction:'original goal',brain,maxTurns,
    rt:{run:async fn=>fn()},emit(e) {
      if(e.type==='status' && e.state==='planning') progress.planning(e.message);
      if(e.type==='turn' && e.n===steerAt) run.steer('corrected goal');
      if(e.type==='turn' && e.n===stopAt) run.stop();
      if(e.type==='final') progress.finish(run,e,false);
    }
  });
  run.limits.context=context;
  run.exec=async call=>{
    calls++;
    const state=count===1?'batch ABCD-1234':count>=stallAfter?'static':'reading '+count;
    return {call,app:'Meter',text:count>=failAfter?'failed: read':'ok: meter',state,
      ...(images?{image:shot}:{})};
  };
  attachRollingContext(run,info=>{
    progress.compactions++;
    compactions.push(info);
    if (images && count>3) {
      const pictures=run.thread.log.filter(m=>Array.isArray(m.content));
      assert.ok(pictures.length>=2);
    }
  });
  const result=await run.start();
  const notes=run.thread.log.filter(m=>m.meta?.kind==='live_summary');
  assert.equal(notes.length,1);
  assert.equal(notes[0].role,'assistant');
  assert.ok(notes[0].content.includes('ABCD-1234'));
  assert.ok(notes[0].content.length<6000);
  checkPairs(run.thread.log);
  return {peak, count, calls, reports, compactions, result, progress};
}

test('10,000 tool rounds in one Mars run retain the original goal and a bounded window',async()=>{
  const r=await drive();
  assert.equal(r.count,10001);
  assert.equal(r.calls,10000);
  assert.equal(r.reports,0);
  assert.equal(r.result.ok,true);
  assert.equal(r.progress.turn,10001);
  assert.ok(r.peak<=100);
  assert.ok(r.compactions.length>250);
  assert.ok(r.compactions.every(c=>c.afterTokens<c.beforeTokens));
  assert.match(r.progress.detail('working'),/第 10001 轮 · 已压缩/);
  console.log(JSON.stringify({turns:r.count,compactions:r.compactions.length,peakMessages:r.peak}));
});

test('multi-tool screenshot groups survive early token pruning and a steer',async()=>{
  const r=await drive({finishAt:252,steerAt:131,images:true,multi:true,context:32768});
  assert.equal(r.calls,502);
  assert.equal(r.progress.turn,121);
  assert.equal(r.result.ok,true);
  assert.ok(r.compactions[0].summarizedRounds<48);
  assert.ok(r.peak<70);
});

test('no extra action or summary on stop beyond the old limit',async()=>{
  const r=await drive({stopAt:222,finishAt:240});
  assert.equal(r.calls,222);
  assert.equal(r.reports,0);
  assert.equal(r.progress.stopReason,'stopped');
});

test('loop and repeated failures still pause across a compaction boundary',async()=>{
  const loop=await drive({stallAfter:46,finishAt:65});
  assert.equal(loop.calls,51);
  assert.equal(loop.progress.stopReason,'repeated_actions');
  const failure=await drive({failAfter:46,finishAt:65});
  assert.equal(failure.calls,50);
  assert.equal(failure.progress.stopReason,'failed_actions');
});
