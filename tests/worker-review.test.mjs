import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import * as core from '../core.js';
import * as translationText from '../translation-text.js';
import * as review from '../review.js';
import * as recovery from '../recovery.js';

// The real worker and validators run with synthetic subtitles, isolated memory
// storage and manually resolved API responses. No key or network is used.
const workerUrl=new URL('../worker.js',import.meta.url);
const source=(await readFile(workerUrl,'utf8'))
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/translation-text\.js['"];?/m,'const {$1}=__deps.translationText;')
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/core\.js['"];?/m,'const {$1}=__deps.core;')
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/review\.js['"];?/m,'const {$1}=__deps.review;')
  .replace(/^import\s*\*\s*as\s+store\s+from\s*['"]\.\/store\.js['"];?/m,'const store=__deps.store;')
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/recovery\.js['"];?/m,'const {$1}=__deps.recovery;')
  .replaceAll('import.meta.url',JSON.stringify(workerUrl.href));
const JOB='review-test-job';
const PLAN={topic:'Synthetic review test',outline:[],glossary:[],translation_rules:[],ambiguities:[]};
async function until(predicate,label){
  for(let i=0;i<1000;i++){const result=predicate();if(result)return result;await new Promise(resolve=>setImmediate(resolve));}
  assert.fail('Worker did not reach: '+label);
}
function harness(text='alpha alpha'){
  const copy=value=>value===undefined?undefined:structuredClone(value);
  const records=new Map(),messages=[],requests=[],errors=[];
  let control={enabled:true,epoch:1},runStart=0;
  const store={get:async key=>copy(records.get(key)),set:async(key,value)=>records.set(key,copy(value)),
    remove:async key=>records.delete(key),translationControl:async()=>copy(control)};
  const self={postMessage:message=>messages.push(copy(message))};
  const fetch=(url,options)=>{
    if(/\/(?:sentence-prompt|review-prompt|subtitle-rules)\.txt$/.test(String(url))){
      return Promise.resolve({text:async()=>String(url).endsWith('/subtitle-rules.txt')?'SHARED_QUALITY_RULES':'Role prompt.'});
    }
    assert.equal(String(url),'https://api.deepseek.com/chat/completions');
    let complete;const pending=new Promise(resolve=>complete=resolve);
    const body=JSON.parse(options.body);
    const request={body,data:JSON.parse(body.messages[1].content),
      finish(output,{reason='stop',content,status=200}={}){
        assert(!request.finished,'Mock response completed twice');request.finished=true;
        complete({ok:status===200,status,json:async()=>({choices:[{finish_reason:reason,message:{content:content??JSON.stringify(output)}}],usage:{total_tokens:7}})});
      }};
    requests.push(request);return pending;
  };
  vm.runInNewContext(source,{__deps:{translationText,core,review,recovery,store},self,fetch,URL,AbortSignal,AbortController},{filename:workerUrl.pathname});
  const send=message=>{try{self.onmessage({data:copy(message)})?.catch?.(error=>errors.push(error));}catch(error){errors.push(error);}};
  function start(optimize=false,quick=false,force=false){
    runStart=messages.length;
    send({type:'start',requestId:'start-'+runStart,enabledEpoch:control.epoch,jobId:JOB,force,
      raw:{events:[{tStartMs:0,dDurationMs:text.split(' ').length*1000,segs:[{utf8:text}]}]},
      metadata:{id:'reviewVid01',duration:text.split(' ').length+1,title:'Synthetic subtitle review'},key:'test-placeholder',quick,optimize});
  }
  const request=index=>until(()=>requests[index],'request '+index);
  const terminal=()=>until(()=>messages.slice(runStart).findLast(item=>item.type==='progress'&&['failed','complete','cancelled','paused'].includes(item.state.status))?.state,'terminal state');
  async function disable(){
    control={enabled:false,epoch:control.epoch+1};const requestId='disable-'+control.epoch;
    send({type:'cancelAll',requestId});assert((await until(()=>messages.find(item=>item.type==='ack'&&item.requestId===requestId),'cancel ACK')).ok);
  }
  async function settle(){for(let i=0;i<15;i++)await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(errors,[]);}
  return{records,messages,requests,start,request,terminal,disable,settle,enable:()=>control={enabled:true,epoch:control.epoch+1}};
}
function translated(request,zh='这是完整的测试句子。'){
  const words=request.data.words;
  return{consumed_through:words.at(-1).id,segments:[{first_word_id:words[0].id,last_word_id:words.at(-1).id,
    en:words.map(word=>word.text).join(' ')+'.',zh}]};
}
async function reachReview(h,zh){
  h.start();(await h.request(0)).finish(PLAN);
  const draft=await h.request(1);draft.finish(translated(draft,zh));
  return h.request(2);
}
const keep={action:'keep',notes:[]};

const slotSource="One of the biggest problems with AI videos, especially if you're working with clients, is that sometimes it can feel like a slot machine where you have an idea in your head, but you can't really get the AI to understand what that idea should look like.";
const slotDraft='AI 视频最大的问题之一，尤其是在与客户合作时，是有时会像老虎机一样：你脑子里有个想法，却很难让 AI 真正理解这个想法应该是什么样子。';
const concise=[{last_word_id:24,zh:'给客户做 AI 视频，有时就像玩老虎机。'},
  {last_word_id:47,zh:'你脑海里的画面，AI 却很难理解。'}];
function assertSlotCues(state){
  assert.equal(state.status,'complete');
  assert.deepEqual(state.cues.map(c=>[c.first_word_id,c.last_word_id,c.start_ms,c.end_ms]),[[1,24,0,24000],[25,47,24000,47000]]);
  assert(!state.cues.some(c=>core.tooLong(c)||c.missing));
  assert.equal(state.cues.map(c=>c.source).join(' '),slotSource);
  assert.equal(core.cueAt(state.cues,23.999).id,1);
  assert.equal(core.cueAt(state.cues,24).id,2);
  for(const bilingual of [false,true]){
    const blocks=core.srt(state.cues,bilingual).trim().split('\n\n');
    assert.equal(blocks.length,2);
    for(const [i,block] of blocks.entries()){
      const lines=block.split('\n');
      assert.equal(lines.length,bilingual?4:3);assert.equal(lines[2],state.cues[i].zh);
      if(bilingual)assert.equal(lines[3],state.cues[i].source);
    }
  }
}
test('the 56-Han slot-machine example is planned around source meanings on the first quick pass',async()=>{
  assert.equal(core.hanCount(slotDraft),56);
  const h=harness(slotSource);h.start(false,true);
  const first=await h.request(0);
  assert.equal(first.data.max_han_per_cue,30);assert.match(first.body.messages[0].content,/30个汉字/);
  first.finish({segments:concise});
  assertSlotCues(await h.terminal());assert.equal(h.requests.length,1);
});
test('forced translation finds the explanation instead of stopping in the middle of the main clause',async()=>{
  const h=harness(slotSource);h.start(false,false,true);
  const request=await h.request(0);
  assert.equal(request.data.chunks.map(c=>c.source).join(' '),slotSource);
  assert.match(request.data.chunks[0].source,/slot machine$/);
  assert.match(request.data.chunks[1].source,/^where you/);
  request.finish({translations:[{chunk_id:1,zh:concise[0].zh},{chunk_id:2,zh:'你脑海里有个画面。'},{chunk_id:3,zh:'可你很难让 AI 理解你的想法。'}]});
  const done=await h.terminal();assert.equal(done.status,'complete');
  assert.equal(done.cues.length,3);assert.equal(done.cues[1].start_ms,24000);assert.equal(h.requests.length,1);
});
test('a long draft cannot pass review as keep or be published during a targeted rewrite',async()=>{
  const h=harness(slotSource),review=await reachReview(h,slotDraft);
  assert.equal(review.data.max_han_per_cue,30);
  assert.match(review.data.readability_issues[0].reasons.join(''),/56个汉字/);
  review.finish(keep);
  const targeted=await h.request(3);assert.equal(targeted.data.task,'subtitle_resegment');
  targeted.finish({segments:concise});
  const done=await h.terminal();assertSlotCues(done);
  assert.deepEqual(done.cues.map(c=>c.zh),concise.map(c=>c.zh));
  assert(!h.messages.some(m=>m.state?.cues?.some(core.tooLong)));
});
test('two separated long cues can each be condensed without resending or changing the middle caption',async()=>{
  const h=harness('Save the project. Hello. Check the settings.');
  h.start(false,true);
  const first=await h.request(0);
  const long='在进行接下来的这一步操作之前请大家务必要记得先把当前的这个项目保存好。';
  first.finish({segments:[{last_word_id:3,zh:long},{last_word_id:4,zh:'你好。'},
    {last_word_id:7,zh:'接下来请大家仔细地从头到尾检查一次我们刚才在这里设置过的所有参数。'}]});
  const review=await h.request(1);review.finish(keep);
  const retry=await h.request(2);
  assert.deepEqual(retry.data.words.map(w=>w.id),[1,2,3,5,6,7]);
  retry.finish({segments:[{last_word_id:3,zh:'保存项目。'},{last_word_id:7,zh:'检查设置。'}]});
  const result=await h.terminal();
  assert.equal(result.status,'complete');
  assert.deepEqual(result.cues.map(c=>[c.id,c.zh,c.start_ms,c.end_ms]),
    [[1,'保存项目。',0,3000],[2,'你好。',3000,4000],[3,'检查设置。',4000,7000]]);
});
test('two failed rewrites of the screenshot use matching clause boundaries and retain every Han character',async()=>{
  const h=harness(slotSource);(await reachReview(h,slotDraft)).finish(keep);
  (await h.request(3)).finish({segments:[{last_word_id:47,zh:slotDraft}]});
  const done=await h.terminal();assertSlotCues(done);
  assert.equal(done.cues.map(c=>c.zh).join(''),slotDraft.replace('：','。'));
  assert.equal(h.requests.length,4);
});
test('a clipped prefix with an added period cannot replace the whole original even when it fits',async()=>{
  const h=harness(slotSource),check=await reachReview(h,slotDraft);
  const zh=slotDraft.split('：')[0]+'。';
  check.finish({action:'revise',consumed_through:47,segments:[{first_word_id:1,last_word_id:47,en:slotSource,zh}]});
  (await h.request(3)).finish({segments:[{last_word_id:47,zh}]});
  const done=await h.terminal();assertSlotCues(done);
  assert.match(done.cues[1].zh,/真正理解/);
});
test('quick 31-Han draft triggers review, and stopping the rewrite cannot publish a fragment',async()=>{
  const h=harness('A complete sentence');h.start(false,true);
  (await h.request(0)).finish({segments:[{last_word_id:3,zh:'字'.repeat(31)+'。'}]});
  const check=await h.request(1);assert.equal(check.data.task,'subtitle_review');check.finish(keep);
  const fix=await h.request(2);await h.disable();fix.finish({segments:[{last_word_id:3,zh:'这是完整的一句话。'}]});
  assert.equal((await h.terminal()).status,'cancelled');assert(!h.records.get(JOB).cues.length);await h.settle();
  h.enable();h.start();
  const done=await h.terminal();assert.equal(done.status,'complete');assert.equal(done.cues[0].zh,'这是完整的一句话。');
  assert.equal(h.requests.length,3);
});
test('a review cannot merge short captions back into an oversized one',async()=>{
  const h=harness(slotSource);h.start();(await h.request(0)).finish(PLAN);
  const r=await h.request(1);
  r.finish({consumed_through:47,segments:concise.map((s,i)=>({...s,first_word_id:i?25:1,
    en:r.data.words.slice(i?24:0,s.last_word_id).map(w=>w.text).join(' ')}))});
  (await h.request(2)).finish({action:'revise',segments:[{first_word_id:1,last_word_id:47,en:slotSource,zh:slotDraft}],consumed_through:47});
  assertSlotCues(await h.terminal());assert.equal(h.requests.length,3);
});
test('an unsplittable 31-Han forced cue does not block later batches and can be refilled without clipping',async()=>{
  const h=harness(Array(66).fill('test').join(' ')),invalid='字'.repeat(31)+'。';
  h.start(false,false,true);
  const first=await h.request(0);assert.match(first.body.messages[0].content,/30个汉字/);
  first.finish({translations:first.data.chunks.map(({chunk_id})=>({chunk_id,zh:chunk_id===2?invalid:'测试正常。'}))});
  const fix=await h.request(1);assert.deepEqual(fix.data.words.map(w=>w.id),Array.from({length:16},(_,i)=>17+i));
  fix.finish({segments:[{last_word_id:32,zh:invalid}]});
  const tail=await h.request(2);tail.finish({translations:[{chunk_id:1,zh:'片尾。'}]});
  const partial=await h.terminal();assert.equal(partial.status,'paused');assert.equal(partial.consumed,66);
  assert.equal(partial.cues.at(-1).zh,'片尾。');assert.equal(partial.cues[1].missing,true);
  assert.equal(partial.cues[1].longDraft,invalid);assert(!partial.cues.some(core.tooLong));await h.settle();
  h.start();const refill=await h.request(3);assert.match(refill.body.messages[0].content,/30个汉字/);
  refill.finish(null,{content:invalid});
  (await h.request(4)).finish({segments:[{last_word_id:24,zh:'第一步完成。'},{last_word_id:32,zh:'接下来进行测试。'}]});
  const done=await h.terminal();assert.equal(done.status,'complete');
  assert.deepEqual(done.cues.map(c=>c.id),[1,2,3,4,5,6]);assert.equal(done.cues.at(-1).zh,'片尾。');
  assert(!done.cues.some(c=>core.tooLong(c)||c.longDraft||c.missing));
});

const joinedSource='fortunately the blender devs got us covered before we start this tutorial though let us congratulate the artist';
const joinedChinese='幸运的是，Blender的开发者们已经为我们解决了这个问题。不过在开始本教程之前，让我们先祝贺这位艺术家。';
function splitJoined(input){
  const words=input.words;
  return {action:'revise',consumed_through:words.at(-1).id,notes:[],segments:[
    {first_word_id:words[0].id,last_word_id:words[7].id,en:words.slice(0,8).map(w=>w.text).join(' '),zh:'幸运的是，Blender开发者已经解决了这个问题。',notes:[]},
    {first_word_id:words[8].id,last_word_id:words.at(-1).id,en:words.slice(8).map(w=>w.text).join(' '),zh:'不过在开始本教程之前，让我们先祝贺这位艺术家。',notes:[]}]};
}
test('joined sentences flagged for review can split at an actual word boundary without guessed timestamps',async()=>{
  const h=harness(joinedSource),check=await reachReview(h,joinedChinese);
  assert.equal(check.data.readability_issues.length,1);check.finish(splitJoined(check.data));
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues.length,2);
  assert.equal(state.cues[0].last_word_id,8);assert.equal(state.cues[1].first_word_id,9);
  assert.equal(state.cues[0].end_ms,state.cues[1].start_ms);assert.equal(h.requests.length,3);await h.settle();
});
test('keep on joined sentences gets only one targeted resegmentation then publishes improved cues',async()=>{
  const h=harness(joinedSource);(await reachReview(h,joinedChinese)).finish(keep);
  const targeted=await h.request(3);assert.equal(targeted.data.task,'subtitle_resegment');targeted.finish(splitJoined(targeted.data));
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues.length,2);assert.equal(h.requests.length,4);await h.settle();
});
test('failed resegmentation keeps the entire translation across two readable captions without repeated requests',async()=>{
  const h=harness(joinedSource);(await reachReview(h,joinedChinese)).finish(keep);
  (await h.request(3)).finish(null,{status:503});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues.length,2);
  assert.equal(state.cues.map(c=>c.zh).join(''),joinedChinese);
  assert.equal(state.cues.map(c=>c.source).join(' '),joinedSource);
  assert.equal(state.cues[0].last_word_id,7);assert.equal(h.requests.length,4);await h.settle();
});
test('automatic optimization processes cached joined captions without analyzing or translating again',async()=>{
  const h=harness(joinedSource),count=joinedSource.split(' ').length;
  h.records.set(JOB,{ruleVersion:core.RULE_VERSION,consumed:count,status:'complete',plan:PLAN,cues:[{id:1,first_word_id:1,last_word_id:count,start_ms:0,end_ms:count*1000,source:joinedSource,zh:joinedChinese,notes:[]}]});
  h.start(true);const check=await h.request(0);assert.equal(check.data.task,'subtitle_review');check.finish(splitJoined(check.data));
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues.length,2);assert.equal(state.consumed,count);assert.equal(h.requests.length,1);await h.settle();
});
test('disable during review prevents the targeted resegmentation request',async()=>{
  const h=harness(joinedSource),check=await reachReview(h,joinedChinese);await h.disable();check.finish(keep);
  assert.equal((await h.terminal()).status,'cancelled');assert.equal(h.requests.length,3);await h.settle();
});

test('rewritten model English no longer stops a usable translation or charges for a repair',async()=>{
  const h=harness('Do not delete the keyframe');h.start();(await h.request(0)).finish(PLAN);
  const initial=await h.request(1);initial.finish({...translated(initial,'不要删除这个关键帧。'),segments:[{first_word_id:1,last_word_id:5,en:'Do not remove the keyframe.',zh:'不要删除这个关键帧。'}]});
  const check=await h.request(2);assert.equal(check.data.task,'subtitle_review');
  assert.equal(check.data.draft_subtitles[0].en,'Do not delete the keyframe');check.finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.consumed,5);
  assert.equal(state.cues[0].source,'Do not delete the keyframe');assert.equal(h.requests.length,3);await h.settle();
});

test('a numerical doubt is available for AI review without blocking the draft',async()=>{
  const h=harness('The distance is 35 meters');const check=await reachReview(h,'距离是36米。');
  const first=check.data.draft_subtitles[0];assert.equal(first.zh,'距离是36米。');
  check.finish({action:'revise',consumed_through:5,segments:[{...first,zh:'距离是35米。'}],notes:[]});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues[0].zh,'距离是35米。');await h.settle();
});

test('two unusable word-index outputs automatically switch to fixed spans and finish',async()=>{
  const h=harness(Array(50).fill('alpha').join(' '));h.start();(await h.request(0)).finish(PLAN);
  (await h.request(1)).finish({segments:[]});(await h.request(2)).finish({segments:[]});
  const fixed=await h.request(3);assert.equal(fixed.data.task,'fixed_translation');assert.equal(fixed.data.chunks.length,2);
  fixed.finish({translations:fixed.data.chunks.map(c=>({chunk_id:c.chunk_id,zh:'这是分块翻译的结果。'}))});
  (await h.request(4)).finish(keep);const state=await h.terminal();assert.equal(state.status,'complete');
  assert.deepEqual(state.cues.map(c=>[c.first_word_id,c.last_word_id]),[[1,36],[37,50]]);assert.equal(state.consumed,50);await h.settle();
});

test('malformed grouped fallback uses cached short plain translations and still completes',async()=>{
  const h=harness(Array(50).fill('alpha').join(' '));h.start();(await h.request(0)).finish(PLAN);
  (await h.request(1)).finish({segments:[]});(await h.request(2)).finish({segments:[]});(await h.request(3)).finish({translations:[]});
  const single=await h.request(4);assert.equal(single.body.response_format,undefined);assert.equal(single.data.source.split(' ').length,36);
  single.finish(null,{content:JSON.stringify({consumed_through:36,segments:[{first_word_id:1,last_word_id:36,en:'alpha',zh:'这是第一部分的译文。',notes:[]}]})});
  const next=await h.request(5);assert.equal(next.data.source.split(' ').length,14);next.finish(null,{content:'这是剩余部分的译文。'});
  (await h.request(6)).finish(keep);const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues.length,2);assert.equal(state.consumed,50);
  assert.equal(state.cues[0].zh,'这是第一部分的译文。');assert(!JSON.stringify(state.cues.map(c=>c.zh)).includes('consumed_through'));await h.settle();
});

test('stopping the grouped fallback prevents paid individual fallbacks and preserves its mode',async()=>{
  const h=harness();h.start();(await h.request(0)).finish(PLAN);(await h.request(1)).finish({segments:[]});(await h.request(2)).finish({segments:[]});
  const fixed=await h.request(3);await h.disable();fixed.finish({translations:[]});
  const state=await h.terminal();assert.equal(state.status,'cancelled');assert.equal(state.simpleCursor,0);
  assert.equal(h.requests.length,4);await h.settle();h.enable();h.start();
  const single=await h.request(4);assert(single.data.source);assert.equal(single.data.words,undefined);single.finish(null,{content:'恢复后的译文。'});
  (await h.request(5)).finish(keep);assert.equal((await h.terminal()).status,'complete');await h.settle();
});

test('each batch gets one separate review using the same rules, with no forced rewrite',async()=>{
  const h=harness();const check=await reachReview(h);
  assert.equal(check.data.task,'subtitle_review');assert.equal(check.body.thinking.type,'disabled');
  assert(!('reasoning_effort'in check.body));
  assert.equal(check.data.draft_subtitles[0].zh,'这是完整的测试句子。');
  assert(check.body.messages[0].content.includes('SHARED_QUALITY_RULES'));
  assert(h.requests[1].body.messages[0].content.includes('SHARED_QUALITY_RULES'));
  assert(h.records.get(JOB).pendingDraft,'A valid draft is cached before the review request');
  assert.equal(h.records.get(JOB).cues.length,0,'Unreviewed drafts are not published as completed captions');
  assert.equal(h.records.get(JOB).status,'reviewing');
  check.finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');
  assert.equal(state.cues[0].zh,'这是完整的测试句子。');assert.equal(state.pendingDraft,undefined);
  assert.deepEqual(state.quality.review,{batches:1,passed:1,changed:0,needsCheck:0});
  assert.equal(h.requests.length,3);await h.settle();
});

test('a model correction can restore a missing negation while the source and timing stay fixed',async()=>{
  const h=harness('Do not delete the keyframe');const check=await reachReview(h,'删除这个关键帧。');
  const draft=h.records.get(JOB).pendingDraft.draft;
  const first=check.data.draft_subtitles[0];
  check.finish({action:'revise',consumed_through:check.data.consumed_through,segments:[{
    first_word_id:first.first_word_id,last_word_id:first.last_word_id,en:first.en,zh:'不要删除这个关键帧。',start_ms:999999,end_ms:999999,notes:[]}],notes:[]});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues[0].zh,'不要删除这个关键帧。');
  assert.equal(state.cues[0].source,draft.cues[0].source);
  assert.equal(state.cues[0].start_ms,draft.cues[0].start_ms);assert.equal(state.cues[0].end_ms,draft.cues[0].end_ms);
  assert.equal(state.quality.review.changed,1);assert.equal(state.quality.review.needsCheck,0);await h.settle();
});

test('a harmful review proposal keeps the valid draft and explicitly marks it for checking',async()=>{
  const h=harness('It is 35 meters');const check=await reachReview(h,'距离为35米。');
  const first=check.data.draft_subtitles[0];
  check.finish({action:'revise',consumed_through:check.data.consumed_through,segments:[{
    first_word_id:first.first_word_id,last_word_id:first.last_word_id,en:first.en,zh:'距离为35秒。',notes:[]}],notes:[]});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues[0].zh,'距离为35米。');
  assert.equal(state.cues[0].reviewed,false);assert.equal(state.quality.review.passed,0);assert.equal(state.quality.review.needsCheck,1);
  assert(state.quality.notes.some(item=>item.note.includes('保留初译')));assert.equal(h.requests.length,3);await h.settle();
});

test('invalid review JSON does not trigger another paid repair or claim review success',async()=>{
  const h=harness();(await reachReview(h)).finish(null,{content:'{"action":'});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.quality.review.needsCheck,1);
  assert.equal(state.cues[0].zh,'这是完整的测试句子。');assert.equal(h.requests.length,3);await h.settle();
});

test('uncertainties returned with keep survive in captions and the quality summary',async()=>{
  const h=harness();(await reachReview(h)).finish({action:'keep',notes:['原字幕术语不清，需要核对音频。']});
  const state=await h.terminal();assert.equal(state.quality.review.needsCheck,1);assert.equal(state.quality.review.passed,0);
  assert(state.cues[0].notes.includes('原字幕术语不清，需要核对音频。'));
  assert(state.quality.notes.some(item=>item.note==='原字幕术语不清，需要核对音频。'));await h.settle();
});

test('a review API failure retains the draft and completes without a paid review retry',async()=>{
  const h=harness();(await reachReview(h)).finish(null,{status:503});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues.length,1);
  assert.equal(state.quality.review.needsCheck,1);assert.equal(h.requests.length,3);await h.settle();
});

test('disable after draft starts prevents review and explicit resume reviews the cached draft',async()=>{
  const h=harness();h.start();(await h.request(0)).finish(PLAN);const draft=await h.request(1);
  await h.disable();draft.finish(translated(draft));
  const stopped=await h.terminal();assert.equal(stopped.status,'cancelled');assert(stopped.pendingDraft);await h.settle();
  assert.equal(h.requests.length,2,'Disable cannot start a paid review');
  h.enable();h.start();const resumed=await h.request(2);assert.equal(resumed.data.task,'subtitle_review');
  resumed.finish(keep);assert.equal((await h.terminal()).status,'complete');assert.equal(h.requests.length,3);await h.settle();
});

test('an in-flight review is cached after disable, then reused for free before the next batch',async()=>{
  const h=harness(Array(200).fill('alpha').join(' '));const check=await reachReview(h);
  await h.disable();check.finish(keep);
  const stopped=await h.terminal();assert.equal(stopped.status,'cancelled');assert.equal(stopped.cues.length,0);
  assert(stopped.pendingDraft);await h.settle();assert.equal(h.requests.length,3);
  assert([...h.records.values()].some(value=>value?.phase==='review'&&value.output.action==='keep'));
  h.enable();h.start();const next=await h.request(3);
  assert.equal(next.data.task,undefined,'The cached review must not be sent again');
  assert.equal(next.data.words[0].id,161);assert.equal(h.records.get(JOB).consumed,160);
  next.finish(translated(next));(await h.request(4)).finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.quality.review.batches,2);
  assert.equal(h.requests.length,5);await h.settle();
});

test('review output length immediately retains usable draft rather than blocking the video',async()=>{
  const h=harness();const first=await reachReview(h);first.finish(null,{reason:'length'});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues.length,1);
  assert.equal(state.quality.review.needsCheck,1);assert.equal(h.requests.length,3);await h.settle();
});

test('a failed review on an early batch does not prevent the next translation batch',async()=>{
  const h=harness(Array(200).fill('alpha').join(' '));(await reachReview(h)).finish(null,{status:503});
  const next=await h.request(3);assert.equal(next.data.words[0].id,161);next.finish(translated(next));
  (await h.request(4)).finish(keep);const state=await h.terminal();assert.equal(state.status,'complete');
  assert.equal(state.quality.review.batches,2);assert.equal(state.quality.review.needsCheck,1);await h.settle();
});

test('review caches with a different input identity or review version are never reused',async()=>{
  const h=harness();const check=await reachReview(h);await h.disable();check.finish(keep);
  assert.equal((await h.terminal()).status,'cancelled');await h.settle();
  const [key,entry]=[...h.records.entries()].find(([,value])=>value?.phase==='review'&&value.output);
  h.records.delete(key);
  h.records.set(key.replace(review.REVIEW_VERSION,'review-old'),entry);
  h.records.set(key,{...entry,identity:entry.identity+'different-draft'});
  h.enable();h.start();const resumed=await h.request(3);assert.equal(resumed.data.task,'subtitle_review');
  resumed.finish(keep);assert.equal((await h.terminal()).status,'complete');assert.equal(h.requests.length,4);await h.settle();
});

test('an old review block cannot prevent using a same-rule cached draft',async()=>{
  const h=harness();const check=await reachReview(h);await h.disable();check.finish(keep);
  assert.equal((await h.terminal()).status,'cancelled');await h.settle();
  const state=h.records.get(JOB);state.pendingDraft.reviewVersion='review-old';state.pendingDraft.reviewBlocked='old-block';
  h.records.set(JOB,state);h.enable();h.start();
  assert.equal((await h.terminal()).status,'complete');assert.equal(h.requests.length,3);await h.settle();
});

test('a dangling modifier can move to the next caption while retaining exact word timing and unrelated cues',async()=>{
  const h=harness('Welcome fortunately it works before we start look at this amazing animation Goodbye');
  const cue=(id,first,last,source,zh)=>({id,first_word_id:first,last_word_id:last,start_ms:(first-1)*1000,end_ms:last*1000,source,zh,notes:[]});
  const cues=[cue(1,1,1,'Welcome','欢迎。'),cue(2,2,11,'fortunately it works before we start look at this amazing','幸好能用了。开始前，来看看这个令人惊叹的。'),
    cue(3,12,12,'animation','动画。'),cue(4,13,13,'Goodbye','再见。')];
  h.records.set(JOB,{ruleVersion:core.RULE_VERSION,consumed:13,status:'complete',cues});
  h.start(true);
  const check=await h.request(0);
  assert.equal(check.data.task,'subtitle_review');
  assert.equal(check.data.draft_subtitles.length,2);assert.equal(check.data.words[0].id,2);assert.equal(check.data.consumed_through,12);
  check.finish({action:'revise',consumed_through:12,segments:[
    {first_word_id:2,last_word_id:4,en:'fortunately it works',zh:'幸好能用了。'},
    {first_word_id:5,last_word_id:12,en:'before we start look at this amazing animation',zh:'开始前，来看看这段精彩的动画。'}]});
  const state=await h.terminal();
  assert.equal(state.status,'complete');assert.equal(state.cues.length,4);
  assert.deepEqual(state.cues[0],cues[0]);assert.deepEqual(state.cues.at(-1),cues.at(-1));
  assert.equal(state.cues[1].end_ms,4000);assert.equal(state.cues[2].start_ms,4000);
  assert.equal(state.cues[2].end_ms,12000);assert.equal(state.quality.review.changed,1);
  assert.equal(h.requests.length,1);await h.settle();
});
test('turning off an upgrade leaves all prior subtitles complete and prevents a second request',async()=>{
  const h=harness(joinedSource),count=joinedSource.split(' ').length;
  const cues=[{id:1,first_word_id:1,last_word_id:count,start_ms:0,end_ms:count*1000,source:joinedSource,zh:joinedChinese}];
  h.records.set(JOB,{ruleVersion:core.RULE_VERSION,consumed:count,status:'complete',cues});
  h.start(true);const check=await h.request(0);await h.disable();check.finish(keep);
  const state=await h.terminal();
  assert.deepEqual(h.records.get(JOB).cues,cues);assert.equal(state.status,'complete');assert.equal(state.optimizing,false);
  assert.equal(state.cues.map(c=>c.zh).join(''),joinedChinese);assert(!state.cues.some(core.tooLong));
  assert.equal(state.segmentationVersion,core.SEGMENTATION_VERSION);assert.equal(h.requests.length,1);await h.settle();
});
test('a second keep uses paired boundaries and marks the segmentation version',async()=>{
  const h=harness(joinedSource);(await reachReview(h,joinedChinese)).finish(keep);
  (await h.request(3)).finish(keep);
  const state=await h.terminal();
  assert.equal(state.segmentationVersion,core.SEGMENTATION_VERSION);assert(!state.cues.some(core.tooLong));
  assert.equal(state.cues.map(c=>c.zh).join(''),joinedChinese);
  assert.equal(h.requests.length,4);await h.settle();
});

test('quick mode skips analysis and routine review, restoring both bilingual sentences from one compact answer',async()=>{
  const h=harness('Select the layer then click Play');h.start(false,true);
  const first=await h.request(0);
  assert.equal(first.data.task,'quick_translation');assert.equal(first.body.thinking.type,'disabled');
  assert.equal(first.data.full_transcript,undefined);
  first.finish({segments:[{last_word_id:3,zh:'选择图层。'},{last_word_id:6,zh:'然后点击播放。'}]});
  const state=await h.terminal();
  assert.equal(state.status,'complete');assert.equal(state.quick,true);assert.equal(state.quality.review.batches,0);
  assert.deepEqual(state.cues.map(c=>[c.source,c.start_ms,c.end_ms]),[['Select the layer',0,3000],['then click Play',3000,6000]]);
  assert.equal(h.requests.length,1);await h.settle();
});
test('quick mode still sends joined sentences to semantic review',async()=>{
  const h=harness(joinedSource);h.start(false,true);
  const first=await h.request(0);first.finish({segments:[{last_word_id:first.data.words.length,zh:joinedChinese}]});
  const check=await h.request(1);assert.equal(check.data.task,'subtitle_review');check.finish(splitJoined(check.data));
  const state=await h.terminal();assert.equal(state.cues.length,2);assert.equal(h.requests.length,2);await h.settle();
});
test('quick mode still checks numbers rather than publishing a conflicting value without review',async()=>{
  const h=harness('Jump to frame 35');h.start(false,true);
  (await h.request(0)).finish({segments:[{last_word_id:4,zh:'跳到第36帧。'}]});
  const check=await h.request(1);assert.equal(check.data.task,'subtitle_review');
  check.finish({action:'revise',consumed_through:4,segments:[{first_word_id:1,last_word_id:4,en:'Jump to frame 35',zh:'跳到第35帧。'}]});
  const state=await h.terminal();assert.equal(state.cues[0].zh,'跳到第35帧。');assert.equal(h.requests.length,2);await h.settle();
});
test('invalid quick endpoints are repaired before publication, even with missing source coverage',async()=>{
  const h=harness('click play');h.start(false,true);
  (await h.request(0)).finish({segments:[{last_word_id:1,zh:'点击。'}]});
  const repair=await h.request(1);assert(repair.data.validation_error);
  repair.finish({segments:[{last_word_id:2,zh:'点击播放。'}]});
  const state=await h.terminal();assert.equal(state.consumed,2);assert.equal(state.cues[0].source,'click play');await h.settle();
});
test('stopped quick job reuses compact response on resume and does not fall into full analysis',async()=>{
  const h=harness('click play');h.start(false,true);
  const request=await h.request(0);await h.disable();
  request.finish({segments:[{last_word_id:2,zh:'点击播放。'}]});
  assert.equal((await h.terminal()).status,'cancelled');await h.settle();
  h.enable();h.start();const state=await h.terminal();
  assert.equal(state.status,'complete');assert.equal(state.quick,true);assert.equal(h.requests.length,1);await h.settle();
});

async function forceFixed(h,translations=[]){
  h.start();(await h.request(0)).finish(PLAN);
  (await h.request(1)).finish({segments:[]});(await h.request(2)).finish({segments:[]});
  (await h.request(3)).finish({translations});
}

test('a music prefix in plain fallback no longer pauses an entire video',async()=>{
  const h=harness('[music] composite the shot');await forceFixed(h);
  (await h.request(4)).finish(null,{content:'[音乐] 合成画面。'});
  const check=await h.request(5);assert.equal(check.data.task,'subtitle_review');check.finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.consumed,4);
  assert.equal(state.cues[0].source,'[music] composite the shot');assert.equal(state.cues[0].zh,'【音乐】 合成画面。');
  await h.settle();
});

test('pure music can finish locally after malformed grouped output, without plain retries',async()=>{
  const h=harness('[music]');await forceFixed(h);
  const check=await h.request(4);assert.equal(check.data.task,'subtitle_review');check.finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues[0].zh,'【音乐】');
  assert.equal(h.requests.length,5);await h.settle();
});

test('only the missing span is retried in JSON when the single reply was empty',async()=>{
  const h=harness(Array(50).fill('alpha').join(' '));await forceFixed(h,[{chunk_id:1,zh:'保留第一段。'},{chunk_id:2,zh:''}]);
  const single=await h.request(4);assert.equal(single.data.source.split(' ').length,14);
  single.finish(null,{content:' '});
  const fix=await h.request(5);assert.equal(fix.data.source,single.data.source);
  assert.equal(fix.data.task,'recover_translation');assert.equal(fix.body.thinking.type,'disabled');
  assert.equal(fix.body.response_format.type,'json_object');fix.finish({zh:'补上第二段。'});
  (await h.request(6)).finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');
  assert.deepEqual(state.cues.map(c=>[c.first_word_id,c.last_word_id,c.zh]),[[1,36,'保留第一段。'],[37,50,'补上第二段。']]);
  await h.settle();
});

test('a failed final repair never loops or caches garbage, and resume can complete',async()=>{
  const h=harness('Hello again');await forceFixed(h);
  (await h.request(4)).finish(null,{content:'[音乐] {"segments":['});
  (await h.request(5)).finish({zh:'[音乐]'});
  const partial=await h.terminal();assert.equal(partial.status,'paused');assert.equal(partial.cues[0].missing,true);assert.match(partial.message,/00:00–00:02/);
  assert.equal(h.requests.length,6);assert(![...h.records.keys()].some(k=>k.includes(':single:')));
  await h.settle();h.start();
  (await h.request(6)).finish(null,{content:'大家好。'});
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues[0].zh,'大家好。');assert.equal(state.cues[0].missing,undefined);
  await h.settle();
});

test('disabling the extension before an unusable single response blocks extra requests',async()=>{
  const h=harness();await forceFixed(h);const single=await h.request(4);
  await h.disable();single.finish(null,{content:''});
  const state=await h.terminal();assert.equal(state.status,'cancelled');assert.equal(h.requests.length,5);
  await h.settle();
});

test('panting and speaker markers preserve dialogue',async()=>{
  const h=harness('[panting] >> It is coming');await forceFixed(h);
  (await h.request(4)).finish(null,{content:'[喘气声] 马上就到了。'});
  (await h.request(5)).finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues[0].zh,'【喘气声】 马上就到了。');
  assert.equal(state.cues[0].source,'[panting] >> It is coming');await h.settle();
});
test('the last recovery asks for speech alone',async()=>{
  const h=harness('[panting] >> Please listen');await forceFixed(h);
  (await h.request(4)).finish(null,{content:'[喘息]'});
  const repair=await h.request(5);assert.equal(repair.data.source,'Please listen');
  repair.finish({zh:'请听我说。'});(await h.request(6)).finish(keep);
  const state=await h.terminal();assert.equal(state.status,'complete');assert.equal(state.cues[0].source,'[panting] >> Please listen');await h.settle();
});
test('one missing fragment never blocks the next batch and a manual retry only uses its own words',async()=>{
  const h=harness(Array.from({length:165},(_,i)=>'word'+(i+1)).join(' '));
  await forceFixed(h,[1,3,4,5].map(chunk_id=>({chunk_id,zh:'已有译文。'})));
  const missing=await h.request(4);missing.finish(null,{content:''});
  (await h.request(5)).finish({zh:''});
  const tail=await h.request(6);assert.equal(tail.data.words[0].id,161);tail.finish(translated(tail,'最后一段。'));
  (await h.request(7)).finish(keep);
  const partial=await h.terminal();assert.equal(partial.status,'paused');assert.equal(partial.consumed,165);
  assert.equal(partial.cues[1].missing,true);assert.equal(partial.cues.at(-1).zh,'最后一段。');
  assert.equal(partial.quality.complete,false);assert.match(partial.message,/00:36–01:12/);await h.settle();
  h.start();const fill=await h.request(8);assert.equal(fill.data.source,missing.data.source);
  fill.finish(null,{content:'补好的译文。'});
  const done=await h.terminal();assert.equal(done.status,'complete');assert.equal(h.requests.length,9);
  assert.equal(done.cues[1].zh,'补好的译文。');assert.deepEqual(done.cues.slice(2),partial.cues.slice(2));await h.settle();
});

test('forced direct translation skips planning and review, but still uses original word times',async()=>{
  const h=harness('[glass breaking] >> Look up.');h.start(false,false,true);
  const r=await h.request(0);assert.equal(r.data.task,'fixed_translation');
  assert(!r.data.translation_plan);assert.match(r.body.messages[0].content,/消音/);
  r.finish({translations:[{chunk_id:1,zh:'[玻璃碎裂声] 快抬头。'}]});
  const s=await h.terminal();assert.equal(s.status,'complete');
  assert.equal(s.cues[0].zh,'【玻璃碎裂声】 快抬头。');assert.equal(s.cues[0].source,'[glass breaking] >> Look up.');
  assert.equal(s.cues[0].start_ms,0);assert.equal(s.cues[0].end_ms,5000);
  assert.equal(h.requests.length,1);await h.settle();
});

test('force after a failed batch preserves the prefix, skips a bad span and can fill it alone',async()=>{
  const h=harness(Array.from({length:230},(_,i)=>'word'+(i+1)).join(' '));
  h.start();(await h.request(0)).finish(PLAN);
  const first=await h.request(1);first.finish(translated(first,'保留原来的译文。'));
  (await h.request(2)).finish(keep);
  const last=await h.request(3);last.finish(null,{status:503});
  const fail=await h.terminal();assert.equal(fail.status,'failed');assert.equal(fail.consumed,160);await h.settle();
  h.start(false,false,true);
  const group=await h.request(4);assert.equal(group.data.chunks.length,4);
  assert.match(group.data.chunks[0].source,/^word161 /);
  group.finish({translations:group.data.chunks.map(({chunk_id})=>({chunk_id,zh:chunk_id===2?'':'分段翻译成功。'}))});
  (await h.request(5)).finish(null,{reason:'length'});
  (await h.request(6)).finish(null,{content:'{"zh":'});
  const tail=await h.request(7);assert.match(tail.data.chunks[0].source,/^word225 /);
  tail.finish({translations:[{chunk_id:1,zh:'最后一段。'}]});
  const paused=await h.terminal();assert.equal(paused.consumed,230);assert.equal(paused.quality.missing,1);
  assert.deepEqual(paused.cues[0],fail.cues[0]);assert.equal(paused.cues.at(-1).zh,'最后一段。');
  assert.equal(paused.cues[2].missing,true);await h.settle();
  h.start(false,false,true);const gap=await h.request(8);assert.equal(gap.data.source,group.data.chunks[1].source);
  gap.finish(null,{content:'新的译文。'});
  const ok=await h.terminal();assert.equal(ok.status,'complete');assert.equal(ok.cues[2].zh,'新的译文。');
  assert.deepEqual(ok.cues[0],fail.cues[0]);assert.equal(h.requests.length,9);await h.settle();
});

test('a censored expression spanning three tokens cannot split at a 160-word window',async()=>{
  const h=harness([...Array(159).fill('one'),'[','__',']','done'].join(' '));
  h.start();(await h.request(0)).finish(PLAN);
  const r=await h.request(1);assert.equal(r.data.words.length,162);
  r.finish(translated(r,'此处有消音。'));(await h.request(2)).finish(keep);
  const end=await h.request(3);assert.equal(end.data.words[0].id,163);
  end.finish(translated(end,'完成。'));(await h.request(4)).finish(keep);
  const s=await h.terminal();assert.equal(s.status,'complete');assert.match(s.cues[0].source,/\[ __ \]/);
  await h.settle();
});

test('filtered group is left untranslated and does not stop the next group',async()=>{
  const h=harness(Array(65).fill('clip').join(' '));h.start(false,false,true);
  (await h.request(0)).finish(null,{reason:'content_filter'});
  (await h.request(1)).finish({translations:[{chunk_id:1,zh:'片尾。'}]});
  const s=await h.terminal();assert.equal(s.status,'paused');assert.equal(s.consumed,65);
  assert.equal(s.cues[0].missing,true);assert.equal(s.cues.at(-1).zh,'片尾。');
  assert.equal(h.requests.length,2);await h.settle();
});

test('account errors stop after one request with a short inline message, including forced retries',async()=>{
  for(const force of [false,true])for(const [status,message] of [[401,'密钥不可用。'],[402,'余额不足。'],[429,'翻译服务繁忙，已保留进度。']]){
    const h=harness('hello again');h.start(false,false,force);
    (await h.request(0)).finish(null,{status});
    const s=await h.terminal();assert.equal(s.status,'failed');assert.equal(s.connectionFailure,true);
    assert.equal(s.message,message);assert.equal(h.requests.length,1);await h.settle();
  }
});

test('stopping forced mode never starts a follow-up repair',async()=>{
  const h=harness('test line');h.start(false,false,true);
  const r=await h.request(0);await h.disable();r.finish({translations:[]});
  assert.equal((await h.terminal()).status,'cancelled');assert.equal(h.requests.length,1);await h.settle();
});

test('an account warning during review preserves the usable draft and does not send a new batch',async()=>{
  for(const words of [2,170]){
    const h=harness(Array(words).fill('one').join(' '));
    (await reachReview(h,'保留本批。')).finish(null,{status:402});
    const s=await h.terminal();assert.equal(s.cues[0].zh,'保留本批。');
    assert.equal(s.consumed,Math.min(words,160));assert.equal(h.requests.length,3);
    assert.equal(s.status,words===2?'complete':'failed');
    assert.equal(s.accountNotice||s.message,'余额不足。');await h.settle();
  }
});

test('a rejected translation request can move forward through a new direct request',async()=>{
  const h=harness('one two');h.start();
  (await h.request(0)).finish(null,{status:400});
  (await h.request(1)).finish(null,{status:422});
  const failed=await h.terminal();assert.equal(failed.status,'failed');assert(!failed.connectionFailure);
  await h.settle();h.start(false,false,true);
  const forced=await h.request(2);assert.equal(forced.data.task,'fixed_translation');
  forced.finish({translations:[{chunk_id:1,zh:'一、二。'}]});
  assert.equal((await h.terminal()).status,'complete');await h.settle();
});
