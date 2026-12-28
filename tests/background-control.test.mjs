import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import * as recovery from '../recovery.js';
import * as core from '../core.js';
import * as translationText from '../translation-text.js';
import * as review from '../review.js';

// Exercise the registered runtime listener with isolated Chrome/storage mocks.
// The placeholder credential exists only in this test; no real key or API is used.
const backgroundUrl = new URL('../service-worker.js', import.meta.url);
const backgroundSource = (await readFile(backgroundUrl, 'utf8'))
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/recovery\.js['"];?/m,'const {$1}=__deps.recovery;')
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/translation-text\.js['"];?/m,'const {$1}=__deps.translationText;')
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/source\.js['"];?/m, 'const {$1} = __deps.source;')
  .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/core\.js['"];?/m, 'const {$1} = __deps.core;')
  .replace(/^import\s*\*\s*as\s+store\s+from\s*['"]\.\/store\.js['"];?/m, 'const store = __deps.store;');
const placeholderKey = 'test-placeholder-not-a-real-key';
const videoId = 'testVideo01';
const turn = () => new Promise(resolve => setImmediate(resolve));

async function until(predicate, description) {
  for (let i = 0; i < 1000; i++) {
    const value = predicate();
    if (value) return value;
    await turn();
  }
  assert.fail(`Background did not reach: ${description}`);
}

function harness({offscreenExists = true,versionFetch,diskFetch,diskVersion,offscreenStatus={ok:true,busy:false},
  version="0.1.10",initialRecords=[]} = {}) {
  const copy = value => value === undefined ? undefined : structuredClone(value);
  let config = {enabled:true, enabledEpoch:10, apiKey:placeholderKey, fontSize:28};
  const records = new Map(initialRecords), storeWrites = [], settingsWrites = [], tabMessages = [], runtimeMessages = [], acquisitions = [];
  const queries = [], accessLevels = [], createdOffscreens = [], downloads = [],reloadedTabs=[],createdTabs=[],timers=[],events=[],localFetches=[];
  let listener, writing = 0, maxWriting = 0;
  const tabs = [
    {id:1, url:`https://www.youtube.com/watch?v=${videoId}`, title:'Synthetic video one'},
    {id:2, url:'https://www.youtube.com/watch?v=otherVideo2', title:'Synthetic video two'},
    {id:3, url:'https://www.youtube.com/', title:'YouTube home'},
    {id:4, url:'https://example.test/', title:'Unrelated page'}
  ];
  const store = {
    get: async key => copy(records.get(key)),
    set: async (key, value) => { await turn(); records.set(key, copy(value)); storeWrites.push({key, value:copy(value)}); },
    remove: async key => { records.delete(key); }
  };
  const chrome = {
    storage:{local:{
      setAccessLevel: async value => { accessLevels.push(copy(value)); },
      get: async () => ({settings:copy(config)}),
      set: async value => {
        writing++; maxWriting = Math.max(maxWriting, writing);
        try { await turn(); config = copy(value.settings); settingsWrites.push(copy(config)); }
        finally { writing--; }
      }
    }},
    runtime:{
      id:'test-extension-id', getManifest:()=>({version,name:'YIHAO 翻译器 · YouTube 双语字幕',short_name:'YIHAO 翻译器'}), getURL:path => `chrome-extension://test-extension-id/${path}`,
      getContexts: async () => offscreenExists ? [{contextType:'OFFSCREEN_DOCUMENT'}] : [],
      sendMessage: async message => { runtimeMessages.push(copy(message)); return message.type==='updateStatus'?copy(offscreenStatus):{ok:true}; },
      reload:()=>{events.push({type:'runtimeReload'});},
      onMessage:{addListener:value => { listener = value; }}
    },
    offscreen:{createDocument:async options => { createdOffscreens.push(copy(options)); offscreenExists = true; }},
    tabs:{
      query: async query => {
        queries.push(copy(query));
        const prefix = query.url.replace(/\*$/, '');
        return copy(tabs.filter(tab => tab.url.startsWith(prefix)));
      },
      sendMessage: async (tabId, message) => { tabMessages.push({tabId, message:copy(message)}); },
      get: async tabId => copy(tabs.find(tab => tab.id === tabId)),
      create: async options => {createdTabs.push(copy(options));}, reload: async tabId => {reloadedTabs.push(tabId);}
    },
    downloads:{download:async options => {downloads.push(copy(options));return downloads.length+100;}},
    action:{onClicked:{addListener:() => {}}}
  };
  const source = {
    tabMetadata:async () => ({id:videoId, title:'Synthetic control test', duration:2}),
    acquire:(tabId, language, id) => new Promise(resolve => acquisitions.push({tabId, language, id,
      finish:(raw = {events:[{tStartMs:0, dDurationMs:1000, segs:[{utf8:'A complete sentence.'}]}]}) =>
        resolve({metadata:{id, title:'Synthetic control test', duration:2}, raw:copy(raw)})}))
  };
  const fetch=async(url,options)=>{
    if(String(url).startsWith(chrome.runtime.getURL('manifest.json')+'?t=')){
      localFetches.push({url,options});
      if(diskFetch)return diskFetch(url,options);
      return {ok:true,json:async()=>({...chrome.runtime.getManifest(),manifest_version:3,version:diskVersion??version})};
    }
    if(versionFetch)return versionFetch(url,options);
    throw new Error('No external network in tests');
  };
  vm.runInNewContext(backgroundSource, {__deps:{recovery,translationText,source, core, store}, fetch,AbortSignal,chrome, URL, TextEncoder, crypto:webcrypto,
    setTimeout:(callback,delay)=>{timers.push({callback,delay});return timers.length;}}, {filename:backgroundUrl.pathname});
  assert.equal(typeof listener, 'function');
  const sender = {id:chrome.runtime.id, url:tabs[0].url, tab:copy(tabs[0])};
  const request = (message,from=sender) => new Promise(resolve => {
    assert.equal(listener(copy(message), copy(from), response => {events.push({type:'reply',message:message.type,response:copy(response)});resolve(copy(response));}), true);
  });
  const save = settings => request({type:'saveSettings', settings});
  return {records, storeWrites, settingsWrites, tabMessages, runtimeMessages, acquisitions, queries, accessLevels, createdOffscreens, downloads,
    tabs,reloadedTabs,createdTabs,timers,events,localFetches,sender,
    request, save, config:() => copy(config), maxWriting:() => maxWriting,
    acquisition:(index = 0) => until(() => acquisitions[index], `pending caption acquisition ${index + 1}`),
    starts:() => runtimeMessages.filter(message => message.type === 'start')};
}

test('disable while captions are pending prevents dispatching a translation start', {timeout:2000}, async () => {
  const h = harness({offscreenExists:false});
  const starting = h.request({type:'start', videoId});
  const captions = await h.acquisition();
  assert.equal((await h.save({enabled:false})).ok, true);
  captions.finish();
  const result = await starting;
  assert.equal(result.ok, false);
  assert.match(result.error, /关闭|切换/);
  assert.equal(h.starts().length, 0, 'A result from pending acquisition must not start API work after disable');
  assert.equal(h.createdOffscreens.length, 0, 'Disable must not create a translation worker');
  assert.deepEqual(h.records.get('translation-control'), {enabled:false, epoch:11});
});

test('disable then re-enable still rejects captions acquired in an earlier epoch', {timeout:2000}, async () => {
  const h = harness({offscreenExists:false});
  const starting = h.request({type:'start', videoId});
  const captions = await h.acquisition();
  await h.save({enabled:false});
  await h.save({enabled:true});
  captions.finish();
  assert.equal((await starting).ok, false, 'Enabled=true does not authorize an old start operation');
  assert.equal(h.starts().length, 0);
  assert.equal(h.createdOffscreens.length, 0);
  assert.deepEqual(h.records.get('translation-control'), {enabled:true, epoch:12});
  const retry = h.request({type:'start', videoId});
  (await h.acquisition(1)).finish();
  assert.equal((await retry).ok, true, 'A fresh explicit start in the current epoch must remain usable');
  assert.equal(h.starts().length, 1);
  assert.equal(h.starts()[0].enabledEpoch, 12);
});

test('activation broadcasts reach every YouTube tab and expose only activation fields', {timeout:2000}, async () => {
  const h = harness();
  const disabled = await h.save({enabled:false});
  const enabled = await h.save({enabled:true});
  assert.equal(disabled.ok, true); assert.equal(enabled.ok, true);
  assert.equal(h.tabMessages.length, 6, 'Both transitions must reach the two video tabs and the YouTube home tab');
  for (const tabId of [1, 2, 3]) {
    assert.deepEqual(h.tabMessages.filter(item => item.tabId === tabId).map(item => item.message), [
      {type:'activationChanged', enabled:false, enabledEpoch:11},
      {type:'activationChanged', enabled:true, enabledEpoch:12}
    ]);
  }
  assert(!h.tabMessages.some(item => item.tabId === 4), 'Do not message unrelated websites');
  assert(h.queries.every(query => query.url === 'https://www.youtube.com/*'));
  assert(!JSON.stringify(h.tabMessages).includes(placeholderKey), 'Never broadcast the stored credential');
  const publicSettings = await h.request({type:'settings'});
  assert.equal(publicSettings.data.keyConfigured, true);
  assert(!('apiKey' in publicSettings.data));
  assert(!JSON.stringify([disabled, enabled, publicSettings]).includes(placeholderKey));
  assert.deepEqual(h.accessLevels, [{accessLevel:'TRUSTED_CONTEXTS'}]);
  assert.equal(h.runtimeMessages.filter(message => message.type === 'cancelAll').length, 1);
  assert.equal(h.starts().length, 0, 'Enabling translation does not automatically start it');
});

test('concurrent and duplicate switches serialize persisted epochs without losing style changes', {timeout:2000}, async () => {
  const h = harness();
  const results = await Promise.all([
    h.save({enabled:false}), h.save({enabled:false}), h.save({enabled:true}),
    h.save({enabled:false}), h.save({fontSize:37}), h.save({bilingual:false})
  ]);
  assert(results.every(result => result.ok));
  assert.deepEqual(results.map(result => result.data.enabledEpoch), [11, 11, 12, 13, 13, 13], 'Duplicate values must not invent transitions or overwrite a newer epoch');
  assert.deepEqual(h.config(), {enabled:false, enabledEpoch:13, apiKey:placeholderKey, fontSize:37, bilingual:false});
  assert.deepEqual(h.records.get('translation-control'), {enabled:false, epoch:13});
  assert.deepEqual(h.storeWrites.filter(write => write.key === 'translation-control').map(write => write.value), [
    {enabled:true, epoch:10}, {enabled:false, epoch:11}, {enabled:true, epoch:12}, {enabled:false, epoch:13}
  ]);
  assert.equal(h.maxWriting(), 1, 'Concurrent requests must not race chrome.storage writes');
  assert.equal(h.tabMessages.length, 9, 'Only the three actual transitions are broadcast');
  assert.equal(h.runtimeMessages.filter(message => message.type === 'cancelAll').length, 2);
  assert.equal(h.starts().length, 0);
});

test('changed webpage captions do not resume an imported partial task from the same rule version', {timeout:2000}, async () => {
  const h = harness();
  const imported = await h.request({type:'importText', videoId,
    text:'1\n00:00:00,000 --> 00:00:01,000\nbeta beta.\n\n'});
  assert.equal(imported.ok, true);
  const oldJob = {...imported.data, ruleVersion:core.RULE_VERSION, status:'cancelled', consumed:2,
    plan:{topic:'Old imported source', glossary:[], translation_rules:[]},
    cues:[{id:1, first_word_id:1, last_word_id:2, start_ms:0, end_ms:1000, source:'beta beta.', zh:'旧来源译文。', notes:[]}]};
  h.records.set(oldJob.jobId, structuredClone(oldJob));
  // Older releases did not persist the source, so the compatibility fallback
  // may acquire a different webpage track. It must still get a fresh task.
  h.records.delete(oldJob.jobId + ':sourceData');
  const restarting = h.request({type:'start', videoId});
  (await h.acquisition()).finish();
  const result = await restarting;
  assert.equal(result.ok, true);
  assert.notEqual(result.data.jobId, oldJob.jobId, 'A different raw caption source must use a separate job/cache namespace');
  assert.deepEqual(result.data.cues, [], 'Do not attach old translated words to the new source');
  assert.equal(result.data.consumed, undefined, 'A new source must start from its first word');
  assert.equal(result.data.plan, undefined, 'A plan made from the old transcript must not be reused');
  assert.deepEqual(h.records.get(oldJob.jobId), oldJob, 'Keep the old source available for an explicit same-file resume');
  assert.equal(h.records.get(`job:${core.RULE_VERSION}:${videoId}:auto:active`), result.data.jobId);
  assert.equal(h.starts().at(-1).jobId, result.data.jobId);
});

test('an unchanged uncached webpage caption source still resumes its existing partial task', {timeout:2000}, async () => {
  const h = harness();
  const raw = {events:[{tStartMs:0, dDurationMs:1000, segs:[{utf8:'Read this. Continue here.'}]}]};
  const first = h.request({type:'start', videoId});
  (await h.acquisition()).finish(raw);
  const initial = await first;
  assert.equal(initial.ok, true);
  const partial = {...initial.data, ruleVersion:core.RULE_VERSION, status:'cancelled', consumed:2,
    plan:{topic:'Same source plan', glossary:[], translation_rules:[]},
    cues:[{id:1, first_word_id:1, last_word_id:2, start_ms:0, end_ms:500, source:'Read this.', zh:'请阅读。', notes:[]}]};
  h.records.set(partial.jobId, structuredClone(partial));
  h.records.delete(partial.jobId + ':sourceData');
  const restarting = h.request({type:'start', videoId});
  (await h.acquisition(1)).finish(structuredClone(raw));
  const result = await restarting;
  assert.equal(result.ok, true);
  assert.equal(result.data.jobId, partial.jobId);
  assert.deepEqual(result.data.cues, partial.cues);
  assert.equal(result.data.consumed, 2);
  assert.deepEqual(result.data.plan, partial.plan);
  assert.equal(h.acquisitions.length, 2, 'An older task without sourceData may reacquire the identical source');
  assert.equal(h.records.get(`job:${core.RULE_VERSION}:${videoId}:auto:active`), partial.jobId);
  assert.deepEqual(h.starts().map(message => message.jobId), [partial.jobId, partial.jobId]);
});

test('continue reuses an imported partial source without acquiring webpage captions and explicit import can replace it', {timeout:2000}, async () => {
  const h = harness();
  const imported = await h.request({type:'importText', videoId,
    text:'1\n00:00:00,000 --> 00:00:01,000\nRead this.\n\n2\n00:00:01,000 --> 00:00:02,000\nContinue here.\n\n'});
  assert.equal(imported.ok, true);
  const partial = {...imported.data, ruleVersion:core.RULE_VERSION, status:'cancelled', consumed:2,
    plan:{topic:'Imported source', glossary:[], translation_rules:[]},
    cues:[{id:1, first_word_id:1, last_word_id:2, start_ms:0, end_ms:1000, source:'Read this.', zh:'请阅读。', notes:[]}]};
  h.records.set(partial.jobId, structuredClone(partial));
  const sourceData = h.records.get(partial.jobId + ':sourceData');
  assert.deepEqual(Object.keys(sourceData).sort(), ['metadata', 'raw']);
  assert.equal(sourceData.metadata.id, videoId);
  assert.equal(sourceData.raw.events.length, 2);
  assert(!JSON.stringify(sourceData).includes(placeholderKey), 'Never persist API credentials with subtitle sources');
  const resumed = await h.request({type:'start', videoId});
  assert.equal(resumed.ok, true);
  assert.equal(h.acquisitions.length, 0, 'Continuing an imported task must not silently switch to webpage JSON3');
  assert.equal(resumed.data.jobId, partial.jobId);
  assert.equal(resumed.data.consumed, 2);
  assert.deepEqual(resumed.data.cues, partial.cues);
  assert.deepEqual(resumed.data.plan, partial.plan);
  assert.deepEqual(h.starts().at(-1).raw, sourceData.raw);
  const replaced = await h.request({type:'importText', videoId,
    text:'1\n00:00:00,000 --> 00:00:01,000\nA different source.\n\n'});
  assert.equal(replaced.ok, true);
  assert.notEqual(replaced.data.jobId, partial.jobId, 'Explicitly changing the source must create a separate task');
  assert.deepEqual(replaced.data.cues, []);
  assert.equal(replaced.data.consumed, undefined);
  assert.deepEqual(h.records.get(partial.jobId), partial);
  assert.deepEqual(h.records.get(partial.jobId + ':sourceData'), sourceData);
  assert.equal(h.records.get(`job:${core.RULE_VERSION}:${videoId}:auto:active`), replaced.data.jobId);
});

test('a mismatched or malformed persisted source falls back to webpage acquisition', {timeout:2000}, async () => {
  for (const corrupted of [
    {metadata:{id:'otherVideo2'}, raw:{events:[]}},
    {metadata:{id:videoId}, raw:{events:{unexpected:true}}}
  ]) {
    const h = harness();
    const imported = await h.request({type:'importText', videoId,
      text:'1\n00:00:00,000 --> 00:00:01,000\nOld source.\n\n'});
    assert.equal(imported.ok, true);
    h.records.set(imported.data.jobId + ':sourceData', structuredClone(corrupted));
    const restarting = h.request({type:'start', videoId});
    (await h.acquisition()).finish();
    const result = await restarting;
    assert.equal(result.ok, true);
    assert.equal(h.acquisitions.length, 1);
    assert.notEqual(result.data.jobId, imported.data.jobId);
    assert.equal(h.starts().at(-1).metadata.id, videoId);
    assert(Array.isArray(h.starts().at(-1).raw.events));
  }
});

async function legacyJob(h,zh='先选择图层。再点击播放。'){
  const initial=await h.request({type:'importText',videoId,text:'1\n00:00:00,000 --> 00:00:02,000\nSelect the layer then play\n'});
  const job={...initial.data,ruleVersion:core.RULE_VERSION,status:'complete',progress:100,consumed:5,
    cues:[{id:1,first_word_id:1,last_word_id:5,start_ms:0,end_ms:2000,source:'Select the layer then play',zh}]};
  h.records.set(job.jobId,job);
  return {type:'optimize',videoId,jobId:job.jobId,epoch:10};
}
test('two foreground tabs and repeated polling cannot upgrade a cached source twice',async()=>{
  const h=harness(),request=await legacyJob(h);
  const find=()=>h.request({type:'find',videoId});
  assert.equal((await find()).data.canUpgrade,true);
  assert.equal(h.starts().length,1);
  const results=await Promise.all([h.request(request),h.request(request)]);
  assert.deepEqual(results.map(r=>r.data).sort(),[false,true]);
  assert.equal(h.starts().filter(m=>m.optimize).length,1);
  assert.equal((await find()).data.canUpgrade,undefined);
  assert.equal(h.records.get(request.jobId).segmentationVersion,core.SEGMENTATION_VERSION);
  assert.equal((await h.request(request)).data,false);
  assert.equal(h.acquisitions.length,0);
});
test('clean cached captions are marked locally without starting a worker',async()=>{
  const h=harness(),request=await legacyJob(h,'请选择图层。');
  assert.equal((await h.request(request)).data,false);
  assert.equal(h.starts().length,1);
  assert.equal(h.records.get(request.jobId).segmentationVersion,core.SEGMENTATION_VERSION);
});
test('a v1 cache with only preexisting non-length issues does not trigger paid review again',async()=>{
  const h=harness(),request=await legacyJob(h);
  h.records.get(request.jobId).segmentationVersion=1;
  assert.equal((await h.request(request)).data,false);
  assert.equal(h.starts().length,1);assert.equal(h.records.get(request.jobId).segmentationVersion,core.SEGMENTATION_VERSION);
});
test('a v1 cache previews and exports matching short clauses without overwriting the original before upgrade',async()=>{
  const h=harness();
  const zh='先选中时间轴上所有需要调整的关键帧。然后播放动画，检查动作是否自然流畅。';
  const request=await legacyJob(h,zh);
  const job=h.records.get(request.jobId);job.wordFormat=2;job.segmentationVersion=1;
  const view=(await h.request({type:'find',videoId})).data;
  assert.equal(view.canUpgrade,true);assert.equal(view.cues.length,2);assert(!view.cues.some(core.tooLong));
  assert.equal(view.cues.map(c=>c.zh).join(''),zh);
  assert.equal(view.cues[0].end_ms,1200);assert.equal(view.cues[1].start_ms,1200);
  assert.equal((await h.request({type:'download',videoId,bilingual:true})).ok,true);
  assert.equal(decodeURIComponent(h.downloads[0].url.split(',')[1]),core.srt(view.cues,true));
  assert.equal(h.records.get(request.jobId).cues[0].zh,zh);
  assert.equal((await h.request(request)).data,true);
  assert.equal((await h.request(request)).data,false);assert.equal(h.starts().filter(m=>m.optimize).length,1);
});
test('automatic checks ignore stopped tasks, stale epochs, disabled or hidden captions and mismatched jobs',async()=>{
  const h=harness(),request=await legacyJob(h);
  const job=h.records.get(request.jobId);
  for(const status of ['cancelled','paused','failed','translating','reviewing']){
    h.records.set(request.jobId,{...job,status});
    assert.equal((await h.request(request)).data,false);
  }
  h.records.set(request.jobId,job);
  assert.equal((await h.request({...request,jobId:'other'})).data,false);
  await h.save({visible:false});assert.equal((await h.request(request)).data,false);
  await h.save({visible:true,enabled:false});assert.equal((await h.request(request)).data,false);
  await h.save({enabled:true});assert.equal((await h.request(request)).data,false);
  assert.equal(h.starts().length,1);
});
test('missing or changed cached originals never trigger acquisition or full translation',async()=>{
  const h=harness(),request=await legacyJob(h);
  const key=request.jobId+':sourceData';
  h.records.get(key).raw.events[0].segs[0].utf8='Changed words';
  assert.equal((await h.request(request)).data,false);
  h.records.delete(key);
  assert.equal((await h.request(request)).data,false);
  assert.equal(h.starts().length,1);assert.equal(h.acquisitions.length,0);
  assert.equal(h.records.get(request.jobId).status,'complete');
});
test('browser restart during an upgrade keeps the video ready without offering paid resume',async()=>{
  const h=harness({offscreenExists:false}),jobId='job:'+core.RULE_VERSION+':'+videoId+':auto';
  h.records.set(jobId,{jobId,videoId,status:'reviewing',optimizing:true,segmentationVersion:core.SEGMENTATION_VERSION,
    progress:10,cues:[{zh:'保留字幕。'}]});
  const {data}=await h.request({type:'find',videoId});
  assert.equal(data.status,'complete');assert.equal(data.progress,100);assert.equal(data.cues[0].zh,'保留字幕。');
  assert.equal(h.starts().length,0);
});

test('new jobs use quick mode through the chosen duration inclusive, unknown durations stay standard',async()=>{
  for(const [duration,patch,expected]of [[1,{},true],[179,{},true],[180,{},true],[181,{},false],[240,{quickMinutes:4},true],
    [241,{quickMinutes:4},false],[10,{quickEnabled:false},false],[0,{},false],[undefined,{},false],[-1,{},false]]){
    const h=harness();await h.save(patch);
    const source={raw:{events:[{tStartMs:0,dDurationMs:1000,segs:[{utf8:'hello'}]}]},metadata:{id:videoId,duration}};
    assert.equal((await h.request({type:'import',videoId,source})).ok,true);
    assert.equal(h.starts()[0].quick,expected,'duration '+duration);
  }
});
test('quick preferences persist, reject invalid values and leave unfinished tasks in their original mode',async()=>{
  const h=harness(),get=async()=>(await h.request({type:'settings'})).data;
  assert.equal((await get()).quickEnabled,true);assert.equal((await get()).quickMinutes,3);
  await h.save({quickMinutes:99});assert.equal((await get()).quickMinutes,15);
  await h.save({quickMinutes:-1});assert.equal((await get()).quickMinutes,1);
  await h.save({quickMinutes:'9',quickEnabled:'false'});assert.equal((await get()).quickMinutes,1);assert.equal((await get()).quickEnabled,true);
  const result=await h.request({type:'importText',videoId,text:'1\n00:00:00,000 --> 00:00:01,000\nHello.\n'});
  const id=result.data.jobId;h.records.set(id,{...result.data,quick:true,status:'cancelled',ruleVersion:core.RULE_VERSION});
  await h.save({quickEnabled:false});assert.equal((await get()).quickEnabled,false);
  await h.request({type:'start',videoId});assert.equal(h.starts().at(-1).quick,true);
});

test('overriding the source language affects this video only, and survives style edits',async()=>{
  const h=harness();
  await h.request({type:'saveSettings',videoId,settings:{language:'ja'}});
  const config=id=>h.request({type:'settings',videoId:id});
  assert.equal((await config(videoId)).data.language,'ja');
  assert.equal((await config('otherVideo2')).data.language,'auto');
  assert.equal((await h.request({type:'saveSettings',videoId,settings:{fontSize:31}})).data.language,'ja');
  await h.request({type:'saveSettings',videoId,settings:{language:'auto'}});
  assert.equal((await config(videoId)).data.language,'auto');
});

test('version check compares numeric components and validates remote metadata',async()=>{
  for(const [local,remote,expected] of [['0.1.9','0.1.10','0.1.10'],['0.1.10','0.1.9',null],['0.1.10','0.1.10',null],
    ['0.1.10','0.1.10.1','0.1.10.1'],['0.1.10','1.2.3<script>',null],['1','1.0.0',null],['1','99999',null]]){
    const h=harness({version:local,versionFetch:async()=>({ok:true,json:async()=>({version:remote,manifest_version:3,short_name:'YIHAO 翻译器'})})});
    const result=await h.request({type:'checkUpdate',videoId});assert(result.ok);assert.equal(result.data,expected);
  }
});
test('two panels share a single anonymous update check and the 24h cooldown, with an opt-out',async()=>{
  const calls=[];
  const h=harness({versionFetch:async(url,opts)=>{calls.push({url,opts});await turn();return {ok:true,json:async()=>({short_name:'YIHAO 翻译器',manifest_version:3,version:'0.2.0'})};}});
  const check=()=>h.request({type:'checkUpdate',videoId});
  await h.save({updateHints:false});assert.equal((await check()).data,null);assert.equal(calls.length,0);
  await h.save({updateHints:true});
  const results=await Promise.all([check(),check()]);assert(results.every(item=>item.data==='0.2.0'));
  assert.equal((await check()).data,'0.2.0');assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://raw.githubusercontent.com/chenyihao009/yihao-translator/main/manifest.json');
  assert.equal(calls[0].opts.credentials,'omit');assert.equal(calls[0].opts.referrerPolicy,'no-referrer');
  assert(!JSON.stringify(calls).includes(placeholderKey));assert(!JSON.stringify(calls).includes(videoId));
  h.records.get('version-check').at-=86400001;await check();assert.equal(calls.length,2);
  await h.save({enabled:false});assert.equal((await check()).data,null);
});
test('offline update failure stays silent and is not retried on every menu open',async()=>{
  let count=0;const h=harness({versionFetch:async()=>{count++;throw new Error('offline');}});
  for(let i=0;i<3;i++)assert.deepEqual(await h.request({type:'checkUpdate'}),{ok:true,data:null});
  assert.equal(count,1);
});
test('only a requested upgrade downloads the fixed all-in-one ZIP',async()=>{
  const h=harness({version:'0.1.13'});
  const request=()=>h.request({type:'downloadUpdate',url:'https://example.org/anything.exe'});
  await request();assert.equal(h.downloads.length,0);
  h.records.set('version-check',{at:Date.now(),version:'0.1.14'});
  await h.request({type:'checkUpdate'});assert.equal(h.downloads.length,0);
  const result=await request();
  assert.deepEqual(result,{ok:true,data:{downloadId:101,version:'0.1.14'}});
  assert.deepEqual(h.records.get('update-download'),result.data,'Starting a ZIP download persists only its id/version, not an applied state');
  assert.equal(h.records.has('update-apply'),false);
  assert.equal(h.timers.length,0);
  assert.deepEqual(h.downloads,[{url:'https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Translator.zip',conflictAction:'uniquify'}]);
  await h.save({updateHints:false});await request();assert.equal(h.downloads.length,1);
});

test('local update status reports runtime and strictly newer disk versions without any remote check',async()=>{
  for(const [local,disk,expected] of [['0.1.15','0.1.16','0.1.16'],['0.1.9','0.1.10','0.1.10'],
    ['1','1.0.0',null],['0.1.16','0.1.15',null],['0.1.15','0.1.15',null],['0.1.15','65536',null],
    ['0.1.15','01.2',null],['0.1.15','0.1.16<script>',null]]){
    const h=harness({version:local,diskVersion:disk,versionFetch:()=>assert.fail('Local update status must not contact GitHub')});
    assert.deepEqual(await h.request({type:'updateStatus',url:'https://example.test/manifest.json',version:'99.0'}),
      {ok:true,data:{currentVersion:local,readyVersion:expected}});
    assert.equal(h.localFetches.length,1);
    const call=h.localFetches[0];
    assert.match(call.url,/^chrome-extension:\/\/test-extension-id\/manifest\.json\?t=\d+$/);
    assert.equal(call.options.cache,'no-store');assert.equal(call.options.credentials,'omit');assert.equal(call.options.redirect,'error');
    assert(!JSON.stringify(h.localFetches).includes(placeholderKey));assert(!JSON.stringify(h.localFetches).includes(videoId));
    assert.equal(h.timers.length,0);assert.deepEqual(h.reloadedTabs,[]);
  }
});
test('local manifest failures and other brands never claim a ready update or interrupt translation',async()=>{
  for(const diskFetch of [async()=>{throw new Error('missing local file');},async()=>({ok:false}),
    async()=>({ok:true,json:async()=>{throw new SyntaxError('partial copy');}}),
    ...[{manifest_version:2},{short_name:'Other extension'},{name:'Other extension'},{version:'99999'}].map(patch=>async()=>({ok:true,json:async()=>({
      manifest_version:3,short_name:'YIHAO 翻译器',name:'YIHAO 翻译器 · YouTube 双语字幕',version:'0.1.16',...patch})}))]){
    const h=harness({version:'0.1.15',diskFetch});
    assert.deepEqual(await h.request({type:'updateStatus'}),{ok:true,data:{currentVersion:'0.1.15',readyVersion:null}});
    const result=await h.request({type:'importText',videoId,text:'1\n00:00:00,000 --> 00:00:01,000\nHello.\n'});
    assert.equal(result.ok,true);assert.equal(h.starts().length,1);
  }
});
test('download status survives panel reopen without claiming the downloaded ZIP is installed',async()=>{
  const h=harness({version:'0.1.15'});
  h.records.set('version-check',{at:Date.now(),version:'0.1.16'});
  const download=await h.request({type:'downloadUpdate'});
  const status=await h.request({type:'updateStatus'});
  assert.deepEqual(status,{ok:true,data:{currentVersion:'0.1.15',readyVersion:null,download:download.data}});
  const result=await h.request({type:'reloadUpdatedExtension',version:'99',url:'https://example.test/'});
  assert.equal(result.ok,false);assert.match(result.error,/还未替换到原插件目录/);
  assert.equal(h.records.has('update-apply'),false);assert.equal(h.timers.length,0);assert.deepEqual(h.reloadedTabs,[]);
  h.records.set('update-download',{downloadId:101,version:'0.1.16',apiKey:placeholderKey,complete:true});
  assert.deepEqual((await h.request({type:'updateStatus'})).data.download,{downloadId:101,version:'0.1.16'});
});
test('applying an update rejects a busy worker and does not toggle, cancel or mutate existing jobs',async()=>{
  for(const offscreenStatus of [{ok:true,busy:true},{ok:false,error:'Worker unavailable'},{ok:true}]){
    const h=harness({version:'0.1.15',diskVersion:'0.1.16',offscreenStatus});
    const existing={status:'complete',cues:[{zh:'Keep subtitles.'}]};h.records.set('synthetic-job',existing);
    const result=await h.request({type:'reloadUpdatedExtension'});
    assert.equal(result.ok,false);
    if(offscreenStatus.busy)assert.equal(result.error,'请先等待翻译结束或停止后，再应用新版。');
    assert.deepEqual(h.records.get('synthetic-job'),existing);assert.equal(h.settingsWrites.length,0);
    assert.equal(h.records.has('update-apply'),false);assert.equal(h.timers.length,0);
    assert.deepEqual(h.runtimeMessages,[{target:'offscreen',type:'updateStatus'}]);
    assert.equal(h.createdOffscreens.length,0);assert.deepEqual(h.reloadedTabs,[]);
  }
});
test('an explicit apply validates the local disk, persists the originating tab, then replies before runtime reload',async()=>{
  const h=harness({version:'0.1.15',diskVersion:'0.1.16'});
  const result=await h.request({type:'reloadUpdatedExtension',version:'99.0',url:'https://example.test/'});
  assert.deepEqual(result,{ok:true,data:{reloading:true}});
  assert.deepEqual(h.records.get('update-apply'),{tabId:1,url:h.tabs[0].url,expectedVersion:'0.1.16'});
  assert.deepEqual(h.runtimeMessages,[{target:'offscreen',type:'updateStatus'}]);
  assert.equal(h.timers.length,1);assert.equal(h.timers[0].delay,100);
  assert.deepEqual(h.events.map(event=>event.type),['reply']);
  h.timers[0].callback();
  assert.deepEqual(h.events.map(event=>event.type),['reply','runtimeReload']);
  assert.deepEqual(h.reloadedTabs,[]);assert.deepEqual(h.createdTabs,[]);assert.equal(h.settingsWrites.length,0);
});
test('only the same extension on an ordinary YouTube video may explicitly apply an update',async()=>{
  for(const from of [
    {id:'different-extension',url:`https://www.youtube.com/watch?v=${videoId}`,tab:{id:1}},
    {id:'test-extension-id',url:'chrome-extension://test-extension-id/settings.html'},
    {id:'test-extension-id',url:'https://www.youtube.com/',tab:{id:1}},
    {id:'test-extension-id',url:'https://www.youtube.com/shorts/'+videoId,tab:{id:1}},
    {id:'test-extension-id',url:`https://www.youtube.com/watch?v=otherVideo2`,tab:{id:1}},
    {id:'test-extension-id',url:`https://example.test/watch?v=${videoId}`,tab:{id:1}}
  ]){
    const h=harness({version:'0.1.15',diskVersion:'0.1.16'});
    assert.equal((await h.request({type:'reloadUpdatedExtension'},from)).ok,false);
    assert.equal(h.timers.length,0);assert.equal(h.records.has('update-apply'),false);
  }
});
test('applying without an offscreen worker never creates one and blocks duplicate applies and new paid work',async()=>{
  const h=harness({version:'0.1.15',diskVersion:'0.1.16',offscreenExists:false});
  const results=await Promise.all([h.request({type:'reloadUpdatedExtension'}),h.request({type:'reloadUpdatedExtension'})]);
  assert.deepEqual(results.map(result=>result.ok),[true,false]);assert.equal(h.timers.length,1);
  for(const type of ['start','import','importText','optimize','advancedImport']){
    const result=await h.request({type,videoId,text:'Hello',tabId:1});
    assert.equal(result.ok,false);assert.match(result.error,/正在应用新版/);
  }
  assert.equal(h.acquisitions.length,0);assert.equal(h.starts().length,0);assert.equal(h.createdOffscreens.length,0);
  assert.equal(h.runtimeMessages.length,0);assert.deepEqual(h.createdTabs,[]);
});
test('caption acquisition started before applying cannot dispatch after the update is reserved',async()=>{
  const h=harness({version:'0.1.15',diskVersion:'0.1.16',offscreenExists:false});
  const starting=h.request({type:'start',videoId}),caption=await h.acquisition();
  assert.equal((await h.request({type:'reloadUpdatedExtension'})).ok,true);
  caption.finish();
  const result=await starting;assert.equal(result.ok,false);assert.match(result.error,/正在应用新版/);
  assert.equal(h.starts().length,0);assert.equal(h.createdOffscreens.length,0);
});
test('successful reload consumes its marker and refreshes only the original tab still showing the same video',async()=>{
  for(const [current,expected]of [['0.1.16','0.1.16'],['0.1.17','0.1.16'],['1','1.0.0']]){
    const marker={tabId:1,url:`https://www.youtube.com/watch?v=${videoId}`,expectedVersion:expected};
    const h=harness({version:current,initialRecords:[['update-apply',marker]]});
    h.tabs[0].url+='&t=30';
    await h.request({type:'settings'});
    assert.deepEqual(h.reloadedTabs,[1]);assert.equal(h.records.has('update-apply'),false);
    assert.deepEqual(h.createdTabs,[]);assert.deepEqual(h.queries,[]);assert.deepEqual(h.tabMessages,[]);assert.equal(h.timers.length,0);
    const next=harness({version:current,initialRecords:[...h.records]});await next.request({type:'settings'});
    assert.deepEqual(next.reloadedTabs,[],'A later background restart must not reload the tab again');
  }
});
test('failed, stale, malformed or navigated startup markers are cleared without reloading any tab',async()=>{
  const base={tabId:1,url:`https://www.youtube.com/watch?v=${videoId}`,expectedVersion:'0.1.16'};
  for(const [marker,current,tabUrl]of [[base,'0.1.15'],[{...base,tabId:99},'0.1.16'],
    [{...base,expectedVersion:'malformed'},'0.1.16'],[{...base,url:'https://example.test/'},'0.1.16'],
    [base,'0.1.16','https://www.youtube.com/watch?v=otherVideo2'],[base,'0.1.16','https://www.youtube.com/'],
    [base,'0.1.16','https://example.test/'],[{...base,tabId:'1'},'0.1.16']]){
    const h=harness({version:current,initialRecords:[['update-apply',marker]]});
    if(tabUrl)h.tabs[0].url=tabUrl;
    await h.request({type:'settings'});
    assert.equal(h.records.has('update-apply'),false);assert.deepEqual(h.reloadedTabs,[]);assert.equal(h.timers.length,0);
    assert.deepEqual(h.createdTabs,[]);assert.deepEqual(h.queries,[]);
  }
});
test('update help always opens the fixed local update anchor',async()=>{
  const h=harness();assert.equal((await h.request({type:'openUpdateHelp',url:'https://example.test/'})).ok,true);
  assert.deepEqual(h.createdTabs,[{url:'chrome-extension://test-extension-id/help.html#update'}]);
});

test('offscreen forwards the worker busy ACK to the matching background request',async()=>{
  const source=await readFile(new URL('../offscreen.js',import.meta.url),'utf8'),posted=[],timers=[],responses=[];
  let listener;
  const worker={postMessage:message=>posted.push(structuredClone(message))};
  const chrome={runtime:{id:'test-extension-id',onMessage:{addListener:value=>{listener=value;}},sendMessage:async()=>{}}};
  vm.runInNewContext(source,{Worker:function(){return worker;},chrome,setTimeout:(callback)=>{timers.push(callback);return timers.length;},clearTimeout:()=>{}});
  for(const busy of [false,true]){
    assert.equal(listener({target:'offscreen',type:'updateStatus'},{id:chrome.runtime.id},response=>responses.push(structuredClone(response))),true);
    const request=posted.at(-1);assert.equal(request.type,'updateStatus');
    worker.onmessage({data:{type:'ack',requestId:request.requestId,ok:true,busy}});
  }
  assert.deepEqual(responses,[{ok:true,error:undefined,busy:false},{ok:true,error:undefined,busy:true}]);
  assert.equal(listener({target:'offscreen',type:'updateStatus'},{id:'other-extension'},()=>assert.fail('Untrusted sender replied')),undefined);
});
test('real worker status stays busy after cancel until the in-flight task has actually exited',async()=>{
  const workerUrl=new URL('../worker.js',import.meta.url);
  const source=(await readFile(workerUrl,'utf8'))
    .replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/(core|review|recovery|translation-text)\.js['"];?/gm,(_,names,file)=>`const {${names}}=__deps[${JSON.stringify(file)}];`)
    .replace(/^import\s*\*\s*as\s+store\s+from\s*['"]\.\/store\.js['"];?/m,'const store=__deps.store;')
    .replaceAll('import.meta.url',JSON.stringify(workerUrl.href));
  const messages=[],records=new Map();let release;
  const held=new Promise(resolve=>{release=resolve;}),self={postMessage:message=>messages.push(structuredClone(message))};
  const store={get:()=>held,set:async(key,value)=>{records.set(key,structuredClone(value));},remove:async()=>{},translationControl:async()=>({enabled:true,epoch:1})};
  vm.runInNewContext(source,{__deps:{core,review,recovery,'translation-text':translationText,store},self,URL,AbortSignal,AbortController,
    fetch:()=>assert.fail('Status and stopped task must not call a provider')},{filename:workerUrl.pathname});
  const send=message=>self.onmessage({data:message});
  const status=requestId=>{send({type:'updateStatus',requestId});return messages.find(message=>message.requestId===requestId);};
  assert.equal(status('idle').busy,false);
  send({type:'start',requestId:'start',enabledEpoch:1,jobId:'held-job',raw:{events:[]},metadata:{id:videoId}});
  assert.equal(status('running').busy,true);
  send({type:'cancelAll',requestId:'cancel'});
  assert.equal(status('stopping').busy,true,'Cancel acknowledgement does not imply the old API task has exited');
  release(undefined);
  await until(()=>records.get('held-job')?.status==='cancelled','cancelled worker task');await turn();
  assert.equal(status('finished').busy,false);
});

test('permanent reload can refresh the same installed version even when translation and update hints are off',async()=>{
  const h=harness({version:'0.1.16',diskVersion:'0.1.16',offscreenExists:false,
    versionFetch:()=>assert.fail('Permanent reload must not check remote metadata')});
  await h.save({enabled:false,updateHints:false});h.events.length=0;
  const result=await h.request({type:'reloadExtension',version:'99',tabId:2,url:'https://example.test/'});
  assert.deepEqual(result,{ok:true,data:{reloading:true}});
  assert.deepEqual(h.records.get('update-apply'),{tabId:1,url:h.tabs[0].url,expectedVersion:'0.1.16'});
  assert.equal(h.config().enabled,false);assert.equal(h.config().updateHints,false);assert.equal(h.config().apiKey,placeholderKey);
  assert.equal(h.timers.length,1);assert.deepEqual(h.events.map(event=>event.type),['reply']);
  h.timers[0].callback();assert.deepEqual(h.events.map(event=>event.type),['reply','runtimeReload']);
  assert.equal(h.starts().length,0);assert.equal(h.createdOffscreens.length,0);assert.deepEqual(h.createdTabs,[]);
});
test('settings page permanent reload does not require a YouTube tab or refresh a guessed tab',async()=>{
  const settingsSender={id:'test-extension-id',url:'chrome-extension://test-extension-id/settings.html?from=update#refresh'};
  const h=harness({version:'0.1.16',diskVersion:'0.1.17'});
  assert.deepEqual(await h.request({type:'reloadExtension',tabId:2,url:h.tabs[1].url},settingsSender),{ok:true,data:{reloading:true}});
  assert.deepEqual(h.records.get('update-apply'),{expectedVersion:'0.1.17'});
  assert.deepEqual(h.queries,[]);assert.deepEqual(h.reloadedTabs,[]);
  assert.deepEqual(h.runtimeMessages,[{target:'offscreen',type:'updateStatus'}]);
  assert.deepEqual(h.events.map(event=>event.type),['reply']);h.timers[0].callback();
  assert.deepEqual(h.events.map(event=>event.type),['reply','runtimeReload']);
  const restarted=harness({version:'0.1.17',initialRecords:[['update-apply',h.records.get('update-apply')]]});
  await restarted.request({type:'settings'},settingsSender);
  assert.equal(restarted.records.has('update-apply'),false);assert.deepEqual(restarted.reloadedTabs,[]);assert.deepEqual(restarted.queries,[]);
});
test('permanent reload accepts equivalent version notation and rejects a disk downgrade',async()=>{
  for(const sender of [undefined,{id:'test-extension-id',url:'chrome-extension://test-extension-id/settings.html'}]){
    const h=harness({version:'1.0.0',diskVersion:'1'});
    assert.equal((await h.request({type:'reloadExtension'},sender)).ok,true);
    assert.equal(h.records.get('update-apply').expectedVersion,'1');
    const older=harness({version:'0.1.17',diskVersion:'0.1.16'});
    const result=await older.request({type:'reloadExtension',version:'100'},sender);
    assert.equal(result.ok,false);assert.match(result.error,/避免降级/);
    assert.equal(older.timers.length,0);assert.equal(older.records.has('update-apply'),false);
  }
});
test('permanent reload requires a readable matching local manifest rather than trusting the requested version',async()=>{
  for(const diskFetch of [async()=>{throw new Error('no disk manifest');},async()=>({ok:false}),
    async()=>({ok:true,json:async()=>{throw new SyntaxError('partial JSON');}}),
    async()=>({ok:true,json:async()=>({manifest_version:3,short_name:'Other',name:'Other',version:'99'})})]){
    const h=harness({version:'0.1.16',diskFetch});
    const result=await h.request({type:'reloadExtension',version:'99.0'});
    assert.equal(result.ok,false);assert.match(result.error,/无法读取插件文件/);
    assert.equal(h.records.has('update-apply'),false);assert.equal(h.timers.length,0);assert.equal(h.runtimeMessages.length,0);
  }
});
test('permanent reload refuses active or unconfirmed worker state from both allowed surfaces',async()=>{
  for(const sender of [undefined,{id:'test-extension-id',url:'chrome-extension://test-extension-id/settings.html'}]){
    for(const offscreenStatus of [{ok:true,busy:true},{ok:true},{ok:false,error:'Unknown worker state'}]){
      const h=harness({version:'0.1.16',diskVersion:'0.1.16',offscreenStatus});
      const existing={status:'translating',consumed:10,cues:[{zh:'保留字幕。'}]};h.records.set('existing',existing);
      const result=await h.request({type:'reloadExtension'},sender);
      assert.equal(result.ok,false);
      if(offscreenStatus.busy)assert.match(result.error,/等待翻译结束/);
      assert.equal(h.timers.length,0);assert.equal(h.records.has('update-apply'),false);
      assert.deepEqual(h.records.get('existing'),existing);assert.equal(h.settingsWrites.length,0);
      assert.deepEqual(h.runtimeMessages,[{target:'offscreen',type:'updateStatus'}]);
    }
  }
});
test('only this extension settings page or its actual ordinary video sender may use permanent reload',async()=>{
  for(const sender of [
    {id:'other',url:'chrome-extension://test-extension-id/settings.html'},
    {id:'test-extension-id',url:'chrome-extension://test-extension-id/help.html'},
    {id:'test-extension-id',url:'chrome-extension://test-extension-id/settings.html.evil'},
    {id:'test-extension-id',url:'https://www.youtube.com/'},
    {id:'test-extension-id',url:'https://www.youtube.com/shorts/'+videoId,tab:{id:1}},
    {id:'test-extension-id',url:`https://www.youtube.com/watch?v=otherVideo2`,tab:{id:1}},
    {id:'test-extension-id',url:`https://example.test/watch?v=${videoId}`,tab:{id:1}}
  ]){
    const h=harness({version:'0.1.16'});
    assert.equal((await h.request({type:'reloadExtension'},sender)).ok,false);
    assert.equal(h.timers.length,0);assert.equal(h.records.has('update-apply'),false);assert.equal(h.starts().length,0);
  }
});
test('permanent reload shares the apply lock and does not dispatch captions acquired before the reload',async()=>{
  const h=harness({version:'0.1.16',offscreenExists:false});
  const starting=h.request({type:'start',videoId}),caption=await h.acquisition();
  assert.equal((await h.request({type:'reloadExtension'})).ok,true);
  assert.equal((await h.request({type:'reloadExtension'})).ok,false);
  caption.finish();
  const result=await starting;assert.equal(result.ok,false);assert.match(result.error,/正在应用新版/);
  assert.equal(h.timers.length,1);assert.equal(h.starts().length,0);assert.equal(h.createdOffscreens.length,0);
});

test('the force button only targets the same interrupted source and never restarts a completed video',async()=>{
  const h=harness();
  const result=await h.request({type:'importText',videoId,text:'1\n00:00:00,000 --> 00:00:01,000\nHello.\n'});
  const jobId=result.data.jobId,job={...result.data,status:'failed',ruleVersion:core.RULE_VERSION};
  h.records.set(jobId,job);
  const direct={type:'start',videoId,force:true,jobId};
  assert.equal((await h.request({...direct,jobId:'other'})).ok,false);
  assert.equal((await h.request(direct)).ok,true);assert.equal(h.starts().at(-1).force,true);
  h.records.set(jobId,{...job,connectionFailure:true});assert.equal((await h.request(direct)).ok,false);
  h.records.set(jobId,{...job,status:'complete'});await h.request(direct);
  assert.equal(h.starts().length,2);assert.equal(h.acquisitions.length,0);
});
