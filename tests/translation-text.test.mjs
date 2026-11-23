import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanTranslation,repairCachedJob} from '../translation-text.js';
import {recoverSegments,recoverFixedTranslations} from '../recovery.js';
import {srt} from '../core.js';
const zh='右键单击任意控制器，即可更改旋转枢轴点。';
// Transport format from the feedback screenshot, with original sample text.
const packet=JSON.stringify({consumed_through:9,segments:[{first_word_id:1,last_word_id:9,en:'Right click to change the pivot.',zh,notes:[]}]});
test('plain fallback JSON, fenced JSON and serialized JSON strings expose only Chinese',()=>{
  for(const value of [packet,packet+'。','```json\n'+packet+'\n```',JSON.stringify(packet),JSON.stringify({translations:[{chunk_id:1,zh}]}),JSON.stringify({zh})])assert.equal(cleanTranslation(value),zh);
});
test('ordinary punctuation, mathematical text and quoted JSON terminology remain readable',()=>{
  for(const value of ['保持原文。','这里的 JSON 用于保存数据。','设置 {x} 为 1。','他说：“向右转。”'])assert.equal(cleanTranslation(value),value);
});
test('truncated or unexpected schemas cannot leak as subtitles',()=>{
  for(const value of ['{"segments":[',JSON.stringify({notes:[]}),'{"zh":"未完成', '```json\n{}\n```'])assert.throws(()=>cleanTranslation(value));
});
test('both regular and fixed translation paths unwrap nested transport text',()=>{
  const words=[{id:1,text:'Right-click.',start_ms:185000,end_ms:190000}];
  const result=recoverSegments({consumed_through:1,segments:[{first_word_id:1,last_word_id:1,en:'Right-click.',zh:packet}]},words,true);
  assert.equal(result.cues[0].zh,zh);assert(!srt(result.cues,false).includes('consumed_through'));
  const fixed=recoverFixedTranslations({translations:[{chunk_id:1,zh:packet}]},[{chunk_id:1,first_word_id:1,last_word_id:1,source:'Right-click.',start_ms:185000,end_ms:190000}]);
  assert.equal(fixed.cues[0].zh,zh);
});
test('already completed cached jobs are repaired without losing timestamps or progress',()=>{
  const job={status:'complete',consumed:9,progress:100,cues:[{first_word_id:1,last_word_id:9,start_ms:185000,end_ms:190000,zh:packet+'。'}]};
  const fixed=repairCachedJob(job);assert.equal(fixed.status,'complete');assert.equal(fixed.progress,100);assert.equal(fixed.cues[0].zh,zh);assert.equal(fixed.cues[0].start_ms,185000);assert.equal(job.cues[0].zh,packet+'。');
  assert.equal(repairCachedJob(fixed),fixed);
});
test('unrecoverable cached structures resume from the first affected cue',()=>{
  const job={status:'complete',consumed:12,progress:100,pendingDraft:{},quality:{complete:true},cues:[{last_word_id:6,zh:'前面的译文。'},{first_word_id:7,last_word_id:12,zh:'{"segments":['}]};
  const fixed=repairCachedJob(job);assert.equal(fixed.status,'paused');assert.equal(fixed.consumed,6);assert.equal(fixed.cues.length,1);assert.equal(fixed.pendingDraft,undefined);
});
