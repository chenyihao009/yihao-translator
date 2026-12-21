import test from 'node:test';
import assert from 'node:assert/strict';
import {rankTracks,inspectScript,acquire} from '../source.js';

const track=(languageCode,kind)=>({languageCode,kind,baseUrl:'https://www.youtube.com/api/timedtext?lang='+languageCode});
const en=track('en'),ja=track('ja'),hi=track('hi'),asr=lang=>track(lang,'asr');
const choice=(tracks,meta={},language='auto')=>rankTracks({tracks,...meta},language)[0];
test('unique Japanese ASR beats an unrelated English manual caption or dubbed default',()=>{
  const original=asr('ja');
  assert.equal(choice([en,original],{defaultLanguage:'en'}),original);
  assert.equal(choice([en,original,ja]),ja);
});
test('Hindi manual wins for Hindi speech, while English speech from an Indian creator stays English',()=>{
  assert.equal(choice([en,asr('hi'),hi]),hi);
  assert.equal(choice([hi,en,asr('en')],{title:'हिन्दी',uploader:'India'}),en);
});
test('an indicated original audio language beats competing dub tracks',()=>{
  assert.equal(choice([en,hi,ja,asr('en'),asr('ja')],{originalLanguage:'ja-JP',defaultLanguage:'en'}),ja);
  assert.equal(choice([en,hi,ja,asr('en'),asr('ja')],{defaultLanguage:'hi-IN'}),hi);
});
test('manual selection never silently switches language, even when a language is absent',()=>{
  assert.equal(choice([en,ja,asr('ja')],{},'en'),en);
  assert.equal(choice([en,asr('en')],{},'ja'),undefined);
  assert.equal(choice([en],{originalLanguage:'ja'}),en);
  assert.equal(choice([en,ja],{title:'日本語の動画です'}),en);
  assert.equal(choice([en,track('en-US')],{},'en-US').languageCode,'en-US');
});
test('translation targets, offsite and malformed URLs cannot be chosen as source tracks',()=>{
  const bad=[{...en,baseUrl:en.baseUrl+'&tlang=ja'},{...en,baseUrl:'https://example.org/api/timedtext'},{...en,baseUrl:'bad'}];
  assert.deepEqual(rankTracks({tracks:[...bad,ja]}),[ja]);
});
test('script checks are local and do not guess a language from Latin or Devanagari alone',()=>{
  const sample=utf8=>inspectScript({events:[{segs:[{utf8}]}]});
  assert.equal(sample('まず選択します。次に再生します。'),'ja');
  assert.equal(sample('पहले परत चुनें। फिर चलाएँ।'),'Deva');
  assert.equal(sample('Select a layer then click Play.'),'Latn');assert.equal(sample('Hi!'),undefined);
});
async function mockedAcquire(t,tracks,contents,meta={}){
  const calls=[];
  const restore=(name,value)=>{const original=globalThis[name];globalThis[name]=value;t.after(()=>{globalThis[name]=original;});};
  restore('chrome',{scripting:{executeScript:async()=>[{result:{id:'video',tracks,...meta}}]}});
  restore('fetch',async url=>{
    calls.push(url.searchParams.get('lang'));
    const utf8=contents[calls.length-1];if(utf8===null)throw new Error('unavailable');
    return {status:200,text:async()=>JSON.stringify({events:[{segs:[{utf8}]}]})};
  });
  return {calls,result:await acquire(1,'auto','video')};
}
test('mislabeled Japanese text is detected without replacing the usable source or requesting a translation',async t=>{
  const {calls,result}=await mockedAcquire(t,[en],['まず選択します。次に再生します。']);
  assert.deepEqual(calls,['en']);assert.equal(result.metadata.language,'en');assert.equal(result.metadata.detectedLanguage,'ja');
  assert(!('tracks'in result.metadata));
});
test('Latin-only Japanese manual track falls back to a matching Japanese ASR before translation',async t=>{
  const {calls,result}=await mockedAcquire(t,[en,ja,asr('ja')],['This is actually an English translation.','ここから動画の再生を始めます。']);
  assert.deepEqual(calls,['ja','ja']);assert.equal(result.metadata.subtitle_type,'automatic');assert.equal(result.metadata.detectedLanguage,'ja');
});
test('unavailable preferred track can fall back to a usable alternate',async t=>{
  const {calls,result}=await mockedAcquire(t,[en,asr('ja')],[null,'An English source is available.']);
  assert.deepEqual(calls,['ja','en']);assert.equal(result.metadata.fallback,true);assert.equal(result.metadata.language,'en');
});
