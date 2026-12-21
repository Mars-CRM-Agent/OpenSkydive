import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AgentRun } from '../src/agent/loop.js';
import { encodePng } from '../src/executor/native/png.js';
import { DEFAULT_MAX_TURNS, maxTurnsFor, TurnProgress, trackMotionFrames, browserKey } from './turn-budget.mjs';

const cfg = JSON.parse(readFileSync(new URL('config.example.json', import.meta.url)));


test('unlimited is explicit on the wire and finite overrides still work', () => {
  assert.equal(DEFAULT_MAX_TURNS, Infinity);
  assert.equal(maxTurnsFor({safety:{maxTurns:'unlimited'}}), Infinity);
  assert.equal(JSON.parse(JSON.stringify(new TurnProgress(Infinity))).maxTurns,'unlimited');
  assert.equal(maxTurnsFor({}), DEFAULT_MAX_TURNS);
  assert.equal(maxTurnsFor({safety:{maxTurns:31}}), 31);
  for (const n of [0, -1, NaN, Infinity, 1.5, '200', true, null]) {
    assert.throws(() => maxTurnsFor({safety:{maxTurns:n}}), RangeError);
  }
  assert.ok(maxTurnsFor(cfg) > 20);
});

test('Chromium arrows map to native names without changing shortcuts', () => {
  for (const direction of ['Up','Down','Left','Right']) {
    assert.equal(browserKey('Arrow'+direction),direction.toLowerCase());
  }
  for (const key of ['cmd+ArrowLeft', 'cmd+q','space','return','ArrowLeft+shift']) assert.equal(browserKey(key),key);
});

// Exercise the pinned Mars loop itself. Replace only model responses and
// desktop dispatch. No remote connection and no real mouse or keyboard.
async function simulate({ maxTurns = DEFAULT_MAX_TURNS, mode='changing', steerAt, stopAt, doneAt }={}) {
  const progress = new TurnProgress(maxTurns);
  const noteFrame = trackMotionFrames();
  let requests=0, actions=0, summaries=0, detail;
  const brain = { async turn({onToolCall,toolChoice}) {
    if (toolChoice==='none') {
      summaries++;
      return {text:'progress report',ms:1};
    }
    requests++;
    if(requests === doneAt) return {text:'completed',ms:1};
    const app = 'Google Chrome';
    const motion = mode === 'moving' || mode === 'static';
    const press = motion && requests % 2 === 1;
    const args = press ? {app,key:'ArrowLeft'} : {app,screenshot:motion};
    onToolCall({id:String(requests), type:'function', function:{
      name:press?'press_key':'observe', arguments:JSON.stringify(args)
    }});
    return {text:'',ms:1};
  }};
  const run = new AgentRun({ id:'test', instruction:'test', maxTurns, brain,
    rt:{run:async fn=>fn()}, emit(e) {
      if(e.type==='status' && e.state==='planning') progress.planning(e.message);
      if(e.type==='turn' && e.n===steerAt) run.steer('new goal');
      if(e.type==='turn' && e.n===stopAt) run.stop();
      if(e.type==='final') detail = progress.finish(run,e,false);
    }
  });
  run.exec=async (call)=>{
    actions++;
    const args=JSON.parse(call.function.arguments);
    const result={call,app:args.app,text:mode==='failing'?'failed: test':'ok: observed',
      state:mode==='changing'?'value '+requests:'canvas'};
    if(args.screenshot){
      const gray = mode==='moving'?requests:100;
      result.image=encodePng({width:1,height:1,data:Buffer.from([gray,gray,gray,255])});
    }
    noteFrame(call.function.name,args,result);
    return result;
  };
  const result=await run.start();
  return {...progress, detail, requests, actions, summaries, result};
}

test('200 planner turns plus a single tool-free report', async()=>{
  const r=await simulate({maxTurns:200});
  assert.equal(r.turn,200);
  assert.equal(r.actions,200);
  assert.equal(r.summaries,1);
  assert.equal(r.result.turns,201);
  assert.equal(r.stopReason,'turn_limit');
  assert.match(r.detail,/200 轮.*继续/);
});

test('ordinary success on the last available turn has no extra summary',async()=>{
  const r=await simulate({maxTurns:25,doneAt:25});
  assert.equal(r.stopReason,'completed');
  assert.equal(r.actions,24);
  assert.equal(r.turn,25);
  assert.equal(r.summaries,0);
});

test('user steer gives a fresh budget even though the Mars loop index carries on',async()=>{
  const r=await simulate({maxTurns:23,steerAt:20});
  assert.equal(r.actions,43);
  assert.equal(r.turn,23);
  assert.equal(r.stopReason,'turn_limit');
});

test('stop after 21 turns cannot emit extra actions or a wrap-up',async()=>{
  const r=await simulate({stopAt:21});
  assert.equal(r.actions,21);
  assert.equal(r.summaries,0);
  assert.equal(r.stopReason,'stopped');
});

test('distinct observed frames after a motion key can pass turn 20 with unchanged AX',async()=>{
  const r=await simulate({mode:'moving',maxTurns:24});
  assert.equal(r.actions,24);
  assert.equal(r.stopReason,'turn_limit');
});

test('still canvas keeps Mars cycle guard',async()=>{
  const r=await simulate({mode:'static'});
  assert.equal(r.actions,6);
  assert.equal(r.stopReason,'repeated_actions');
});

test('five failed rounds pause without reaching the limit',async()=>{
  const r=await simulate({mode:'failing'});
  assert.equal(r.actions,5);
  assert.equal(r.stopReason,'failed_actions');
});

test('no frame marker for other apps, unrelated actions, missing images or failed keys',()=>{
  const note=trackMotionFrames();
  const apply=(name,app,extra={},text='ok: good',image=Buffer.from('frame'))=>{
    const res={state:'same',text,image};
    note(name,{app,...extra},res);
    return res.state;
  };
  const observe=(app='A')=>apply('observe',app,{screenshot:true});
  apply('press_key','A',{key:'space'});
  assert.equal(observe('B'),'same');
  assert.match(observe(),/Screenshot ID/);
  assert.equal(observe(),'same');
  apply('press_key','A',{key:'space'},'failed: test');
  assert.equal(observe(),'same');
  apply('press_key','A',{key:'space'});
  assert.equal(apply('observe','A',{screenshot:true},'ok: good',null),'same');
  apply('press_key','A',{key:'return'});
  assert.equal(observe(),'same');
});

test('verification, retries and summaries do not spend planner turns or imply exhaustion',()=>{
  const p=new TurnProgress(200);
  p.planning();
  p.planning('turn 2');
  p.planning('verifying');
  p.planning('model busy, retrying');
  p.planning('wrapping up');
  assert.match(p.detail('planning'),/2\/200/);
  assert.match(p.finish({endMessage:'not verified'},{ok:false,text:'20 turns'},false),/校验未通过/);
  assert.equal(p.stopReason,'not_verified');
});
