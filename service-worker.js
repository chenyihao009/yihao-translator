import {tabMetadata,acquire,rankTracks} from './source.js';
import {readabilityIssues,readableCues} from './recovery.js';
import {SEGMENTATION_VERSION,RULE_VERSION,srt,parseTimedText,wordsFromJson3,alignCachedCaptions,tooLong} from './core.js';
import * as store from './store.js';
import {repairCachedJob} from './translation-text.js';
async function readJob(id){const saved=await store.get(id),job=repairCachedJob(saved);if(job!==saved)await store.set(id,job);return job;}
// A preview is read-only. In particular, never overwrite the old long cue
// before the worker has had a chance to retranslate its complete source.
async function preview(job){
  if(!job?.cues?.some(tooLong))return job;
  const source=await store.get(job.jobId+':sourceData');
  let words=[];
  if(source?.metadata?.id===job.videoId&&source?.raw?.events){
    try{words=wordsFromJson3(source.raw,(source.metadata.duration||86400)*1000,{legacy:job.wordFormat!==2}).words;}
    catch{/* A missing transcript cannot justify guessing the timing. */}
  }
  return {...job,cues:readableCues(job.cues,words)};
}
const ready=(async()=>{
  await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  const config=(await chrome.storage.local.get('settings')).settings||{};
  await store.set('translation-control',{enabled:config.enabled!==false,epoch:config.enabledEpoch||0});
  await completePendingUpdate();
})();
let creating,transitions=Promise.resolve(),applyingUpdate=false;
const transition=action=>{const result=transitions.catch(()=>{}).then(action);transitions=result;return result;};
function assertNotApplying(){if(applyingUpdate)throw new Error('正在应用新版，请稍后再开始翻译。');}
const quickMinutes=value=>Number.isFinite(value)?Math.max(1,Math.min(15,Math.round(value))):3;
const publicSettings=value=>({updateHints:value.updateHints!==false,quickEnabled:value.quickEnabled!==false,quickMinutes:quickMinutes(value.quickMinutes),enabled:value.enabled!==false,enabledEpoch:value.enabledEpoch||0,bilingual:value.bilingual??true,visible:value.visible??true,fontSize:value.fontSize??28,
  sourceScale:value.sourceScale??.6,background:value.background??true,mainColor:value.mainColor||'#ffffff',sourceColor:value.sourceColor||'#c6cbd0',
  mainBold:value.mainBold??true,sourceBold:value.sourceBold??false,mainShadow:value.mainShadow??true,sourceShadow:value.sourceShadow??true,
  language:value.language||'auto',keyConfigured:Boolean(value.apiKey)});
async function settings(){await ready;return (await chrome.storage.local.get('settings')).settings||{};}
async function videoLanguage(videoId){
  return /^[A-Za-z0-9_-]{11}$/.test(videoId||'')?await store.get('language:'+videoId)||'auto':'auto';
}
async function offscreen(){
  if((await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length)return;
  if(!creating)creating=chrome.offscreen.createDocument({url:'offscreen.html',reasons:['WORKERS'],justification:'在浏览器内运行分句翻译工作线程，无需独立程序或额外窗口。'}).finally(()=>creating=null);
  await creating;
}
const jobKey=(videoId,language)=>`job:${RULE_VERSION}:${videoId}:${language}`;
function canUpgrade(job,config){
  return job?.status==='complete'&&job.ruleVersion===RULE_VERSION&&job.segmentationVersion!==SEGMENTATION_VERSION&&
    job.cues?.length>0&&config.enabled!==false&&config.visible!==false&&Boolean(config.apiKey);
}
async function sourceId(baseId,raw){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(raw)));
  const fingerprint=Array.from(new Uint8Array(bytes)).map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,16);
  return baseId+':source:'+fingerprint;
}
async function assertEnabled(epoch){
  const latest=await settings();
  if(latest.enabled===false)throw new Error('翻译已关闭，请先在YouTube面板开启“启用翻译”。');
  if((latest.enabledEpoch||0)!==epoch)throw new Error('翻译开关已切换，请重新点击开始翻译。');
}
// Only public version metadata. No API credentials, video identifiers,
// remote scripts or update URLs are accepted from the returned JSON.
const VERSION_URL='https://raw.githubusercontent.com/chenyihao009/yihao-translator/main/manifest.json';
const PACKAGE_URL='https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Translator.zip';
let versionCheck;
function versionParts(version){
  if(typeof version!=='string'||!/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/.test(version))return null;
  const parts=version.split('.').map(Number);
  return parts.some(n=>n>65535)?null:parts;
}
function newer(version,local){
  const a=versionParts(version),b=versionParts(local);if(!a||!b)return false;
  for(let i=0;i<4;i++)if((a[i]||0)!==(b[i]||0))return (a[i]||0)>(b[i]||0);
  return false;
}
function ordinaryVideo(url){
  try{
    const parsed=new URL(url);
    if(parsed.origin==='https://www.youtube.com'&&parsed.pathname==='/watch'){
      const id=parsed.searchParams.get('v');if(/^[A-Za-z0-9_-]{11}$/.test(id||''))return id;
    }
  }catch{}
  return null;
}
async function completePendingUpdate(){
  try{
    const marker=await store.get('update-apply');if(!marker)return;
    // Consume first, including stale/failed reloads. Never loop on startup.
    await store.remove('update-apply');
    const current=chrome.runtime.getManifest().version;
    if(!Number.isInteger(marker.tabId)||!versionParts(marker.expectedVersion)||!versionParts(current)||
        newer(marker.expectedVersion,current)||!ordinaryVideo(marker.url))return;
    const tab=await chrome.tabs.get(marker.tabId);
    if(tab&&ordinaryVideo(tab.url)===ordinaryVideo(marker.url))await chrome.tabs.reload(marker.tabId);
  }catch{} // A closed/navigated tab must not interfere with initialization.
}
async function localVersion(){
  try{
    const current=chrome.runtime.getManifest();
    const response=await fetch(chrome.runtime.getURL('manifest.json')+'?t='+Date.now(),{
      cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(3000)});
    if(!response.ok)return null;
    const manifest=await response.json();
    if(manifest?.manifest_version!==3||manifest.short_name!==current.short_name||
        manifest.name!==current.name||!versionParts(manifest.version))return null;
    return manifest.version;
  }catch{return null;} // This checks local extension files only; an error is silent.
}
async function readyVersion(){
  const version=await localVersion();
  return newer(version,chrome.runtime.getManifest().version)?version:null;
}
async function latestVersion(){
  const previous=await store.get('version-check'),now=Date.now();
  let version=previous?.version;
  if(!previous||now<previous.at||now-previous.at>=86400000){
    try{
      const res=await fetch(VERSION_URL,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
        cache:'no-store',signal:AbortSignal.timeout(5000)});
      if(res.ok){
        const manifest=await res.json();
        if(manifest.manifest_version===3&&manifest.short_name===chrome.runtime.getManifest().short_name)
          version=manifest.version;
      }
    }catch{} // Offline or GitHub unavailable: translation remains independent.
    if(!newer(version,chrome.runtime.getManifest().version))version=null;
    await store.set('version-check',{at:now,version});
  }
  return newer(version,chrome.runtime.getManifest().version)?version:null;
}
async function handle(message,sender){
  await ready;if(sender.id!==chrome.runtime.id)throw new Error('无效来源。');
  const internal=sender.url?.startsWith(chrome.runtime.getURL(''));
  const youtube=sender.tab&&/^https:\/\/www\.youtube\.com\//.test(sender.url||'');
  if(!internal&&!youtube)throw new Error('页面无效。');
  const config=await settings();
  config.language=await videoLanguage(message.videoId||message.state?.videoId);
  if(message.type==='settings')return publicSettings(config);
  if(message.type==='checkUpdate'){
    if(config.updateHints===false||config.enabled===false)return null;
    versionCheck??=latestVersion().finally(()=>{versionCheck=null;});
    return versionCheck;
  }
  if(message.type==='updateStatus'){
    const currentVersion=chrome.runtime.getManifest().version,download=await store.get('update-download');
    return {currentVersion,readyVersion:await readyVersion(),
      ...(Number.isInteger(download?.downloadId)&&download.downloadId>=0&&newer(download.version,currentVersion)
        ?{download:{downloadId:download.downloadId,version:download.version}}:{})};
  }
  if(message.type==='downloadUpdate'){
    if(!youtube||config.updateHints===false||config.enabled===false)return false;
    const current=chrome.runtime.getManifest().version;
    const version=(await store.get('version-check'))?.version;
    if(!newer(version,current))return false;
    const downloadId=await chrome.downloads.download({url:PACKAGE_URL,conflictAction:'uniquify'});
    const download={downloadId,version};
    await store.set('update-download',download);
    return download;
  }
  if(message.type==='reloadUpdatedExtension'||message.type==='reloadExtension'){
    const permanent=message.type==='reloadExtension';
    const fromSettings=permanent&&internal&&sender.url?.split(/[?#]/)[0]===chrome.runtime.getURL('settings.html');
    if(!fromSettings&&(!youtube||!Number.isInteger(sender.tab.id)||!ordinaryVideo(sender.url)))
      throw new Error(permanent?'请在翻译器面板或扩展设置页重新加载插件。':'请在YouTube普通视频页应用新版。');
    return transition(async()=>{
      assertNotApplying();
      const version=permanent?await localVersion():await readyVersion();
      if(!version)throw new Error(permanent?'无法读取插件文件，请确认原目录文件完整后再试。':'新版文件还未替换到原插件目录，请先运行更新工具或覆盖原目录。');
      if(permanent&&newer(chrome.runtime.getManifest().version,version))throw new Error('原目录文件比当前运行版本旧，请先覆盖新版文件，避免降级。');
      let tab;
      if(!fromSettings){
        tab=await chrome.tabs.get(sender.tab.id);
        if(!tab||ordinaryVideo(tab.url)!==ordinaryVideo(sender.url))throw new Error('目标视频已切换，请重新打开视频面板。');
      }
      if((await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length){
        const status=await chrome.runtime.sendMessage({target:'offscreen',type:'updateStatus'});
        if(!status?.ok||typeof status.busy!=='boolean')throw new Error(status?.error||'暂未确认翻译线程状态，请稍后重试。');
        if(status.busy)throw new Error('请先等待翻译结束或停止后，再应用新版。');
      }
      applyingUpdate=true;
      try{await store.set('update-apply',{...(tab?{tabId:tab.id,url:tab.url}:{}),expectedVersion:version});}
      catch(error){applyingUpdate=false;throw error;}
      return {reloading:true};
    });
  }
  if(message.type==='openSettings'){await chrome.tabs.create({url:chrome.runtime.getURL('settings.html')});return true;}
  if(message.type==='openHelp'){await chrome.tabs.create({url:chrome.runtime.getURL('help.html')});return true;}
  if(message.type==='openUpdateHelp'){await chrome.tabs.create({url:chrome.runtime.getURL('help.html#update')});return true;}
  if(message.type==='listVideoTabs'){
    if(!internal)throw new Error('请在扩展设置中选择视频。');
    return (await chrome.tabs.query({url:'https://www.youtube.com/watch*'})).filter(tab=>/^[A-Za-z0-9_-]{11}$/.test(new URL(tab.url).searchParams.get('v')||''))
      .map(tab=>({tabId:tab.id,videoId:new URL(tab.url).searchParams.get('v'),title:tab.title||'YouTube视频'}));
  }
  if(message.type==='advancedImport'){
    assertNotApplying();
    if(!internal||!Number.isInteger(message.tabId))throw new Error('请先选择目标视频标签页。');
    const tab=await chrome.tabs.get(message.tabId);
    if(!/^https:\/\/www\.youtube\.com\/watch\?/.test(tab.url||''))throw new Error('目标标签页不是普通YouTube视频。');
    const currentId=new URL(tab.url).searchParams.get('v');
    if(currentId!==message.videoId)throw new Error('目标视频已切换，请重新选择。');
    return handle({type:'importText',text:message.text,videoId:currentId},{id:chrome.runtime.id,url:tab.url,tab});
  }
  if(message.type==='saveSettings'){
    const input=message.settings||{};
    return transition(async()=>{
      const current=await settings(),next={...current};
      for(const field of ['updateHints','quickEnabled','enabled','bilingual','visible','background','mainBold','sourceBold','mainShadow','sourceShadow'])if(typeof input[field]==='boolean')next[field]=input[field];
      if(Number.isFinite(input.quickMinutes))next.quickMinutes=quickMinutes(input.quickMinutes);
      if(Number.isFinite(input.fontSize))next.fontSize=Math.max(16,Math.min(42,input.fontSize));
      if(Number.isFinite(input.sourceScale))next.sourceScale=Math.max(.4,Math.min(.9,input.sourceScale));
      for(const field of ['mainColor','sourceColor'])if(typeof input[field]==='string'&&/^#[0-9a-fA-F]{6}$/.test(input[field]))next[field]=input[field].toLowerCase();
      if(youtube&&/^[A-Za-z0-9_-]{11}$/.test(message.videoId||'')&&typeof input.language==='string'&&
          /^(auto|[a-z]{2,3}(?:-[a-z0-9]{1,8})*)$/i.test(input.language)){
        await store.set('language:'+message.videoId,input.language);
      }
      delete next.language;
      if('apiKey'in input){if(!internal)throw new Error('请在扩展自己的设置页保存密钥。');next.apiKey=String(input.apiKey).trim();}
      const activationChanged=(current.enabled!==false)!==(next.enabled!==false);
      if(activationChanged)next.enabledEpoch=(current.enabledEpoch||0)+1;
      await chrome.storage.local.set({settings:next});
      if(activationChanged){
        await store.set('translation-control',{enabled:next.enabled!==false,epoch:next.enabledEpoch});
        if(!next.enabled&&(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length){
          await chrome.runtime.sendMessage({target:'offscreen',type:'cancelAll'}).catch(()=>{});
        }
        await Promise.allSettled((await chrome.tabs.query({url:'https://www.youtube.com/*'})).map(tab=>chrome.tabs.sendMessage(tab.id,
          {type:'activationChanged',enabled:next.enabled!==false,enabledEpoch:next.enabledEpoch})));
      }
      return publicSettings({...next,language:await videoLanguage(message.videoId)});
    });
  }
  if(message.type==='progress'){
    if(sender.url!==chrome.runtime.getURL('offscreen.html'))throw new Error('无效任务来源。');
    if(message.state.enabledEpoch!==undefined&&message.state.enabledEpoch!==(config.enabledEpoch||0))return true;
    const active=await store.get(jobKey(message.state.videoId,config.language||'auto')+':active');
    if(!message.state.jobId?.startsWith(jobKey(message.state.videoId,config.language)+':source:')||
        active&&active!==message.state.jobId)return true;
    await Promise.allSettled((await chrome.tabs.query({url:'https://www.youtube.com/*'})).map(tab=>chrome.tabs.sendMessage(tab.id,{type:'jobUpdate',state:message.state})));
    return true;
  }
  const videoId=message.videoId;
  if(!/^[A-Za-z0-9_-]{11}$/.test(videoId||''))throw new Error('请打开一个YouTube视频。');
  const language=config.language||'auto',baseId=jobKey(videoId,language);
  let jobId=await store.get(baseId+':active')||baseId;
  if(message.type==='find'){
    const job=await readJob(jobId);
    if(job&&['queued','analyzing','translating','reviewing'].includes(job.status)&&!(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length){
      if(job.optimizing)Object.assign(job,{status:'complete',optimizing:false,progress:100,message:'已保留原字幕。'});
      else {job.status='paused';job.message='上次浏览器处理已中断，点击继续可复用缓存。';}
      await store.set(jobId,job);
    }
    const view=await preview(job);
    return canUpgrade(job,config)?{...view,canUpgrade:true}:view||null;
  }
  if(message.type==='optimize'){
    assertNotApplying();
    if(!youtube||message.jobId!==jobId)return false;
    return transition(async()=>{
      assertNotApplying();
      const current=await settings(),job=await readJob(jobId);
      if(!canUpgrade(job,current)||job.jobId!==jobId||job.videoId!==videoId||
          message.epoch!==(current.enabledEpoch||0)||await videoLanguage(videoId)!==language||
          await store.get(baseId+':active')!==jobId)return false;
      const tab=await chrome.tabs.get(sender.tab.id);
      if(tab.active===false||!tab.url||new URL(tab.url).searchParams.get('v')!==videoId)return false;
      // Reserve the version before dispatch. Two tabs cannot pay for the same
      // migration. Missing or changed source data must never start a new job.
      const source=await store.get(jobId+':sourceData');
      if(source?.metadata?.id!==videoId||!Array.isArray(source?.raw?.events)||
          await sourceId(baseId,source.raw)!==jobId)return false;
      const {words,timing}=wordsFromJson3(source.raw,(source.metadata.duration||86400)*1000);
      const aligned=alignCachedCaptions(job,words);
      if(!aligned)return false;
      const marked={...aligned,timing,segmentationVersion:SEGMENTATION_VERSION};
      const lengthOnly=job.segmentationVersion===1;
      const needsUpgrade=lengthOnly ? marked.cues.some(tooLong) : readabilityIssues(marked.cues).length>0;
      if(!needsUpgrade){
        await store.set(jobId,marked);return false;
      }
      await offscreen();
      await store.set(jobId,marked);
      const response=await chrome.runtime.sendMessage({target:'offscreen',type:'start',jobId,
        raw:source.raw,metadata:source.metadata,key:current.apiKey,enabledEpoch:message.epoch,optimize:true,lengthOnly});
      if(response?.ok===false)await store.set(jobId,job);
      return Boolean(response?.ok);
    });
  }
  if(message.type==='inspect'){
    const meta=await tabMetadata(sender.tab.id);
    if(meta.id!==videoId)return [];
    return [...new Set(rankTracks(meta).map(t=>t.languageCode))];
  }
  if(message.type==='start'||message.type==='import'||message.type==='importText'){
    assertNotApplying();
    const epoch=config.enabledEpoch||0;await assertEnabled(epoch);
    if(!config.apiKey)throw new Error('请先在扩展设置页配置DeepSeek密钥。');
    let existing=await readJob(jobId);if(message.type==='start'&&existing?.status==='complete')return preview(existing);
    const force=message.type==='start'&&message.force===true;
    const canForce=job=>youtube&&message.jobId===jobId&&job?.jobId===jobId&&job.videoId===videoId&&
      ['failed','paused','cancelled'].includes(job.status)&&!job.connectionFailure;
    if(force&&!canForce(existing))throw new Error('翻译状态已变化。');
    let source;
    if(message.type==='importText'){
      if(typeof message.text!=='string'||message.text.length>20e6)throw new Error('字幕文件过大或无效。');
      source=parseTimedText(message.text);if(!source.metadata){source.metadata=await tabMetadata(sender.tab.id);delete source.metadata.tracks;}
    }else if(message.type==='import')source=message.source;
    else{
      const cachedSource=await store.get(jobId+':sourceData');
      source=cachedSource?.metadata?.id===videoId&&Array.isArray(cachedSource?.raw?.events)
        ?cachedSource:await acquire(sender.tab.id,language,videoId);
    }
    if((message.type==='import'||message.type==='importText')&&(!source?.raw?.events||source?.metadata?.id!==videoId))throw new Error('请在对应视频页面导入原字幕。');
    await assertEnabled(epoch);
    // A webpage track and an imported file can have different word indexes or
    // clocks for the same video. Resume only the task for this exact source.
    const sourceJobId=await sourceId(baseId,source.raw),sourceChanged=Boolean(existing&&jobId!==sourceJobId);
    if(force&&sourceChanged)throw new Error('字幕来源已变化，请重新开始翻译。');
    jobId=sourceJobId;
    return transition(async()=>{
      assertNotApplying();
      await assertEnabled(epoch);
      if(await videoLanguage(videoId)!==language)throw new Error('字幕语言已切换，请重新点击开始翻译。');
      if(force&&(!canForce(await readJob(jobId))||await store.get(baseId+':active')!==jobId))
        throw new Error('翻译状态已变化。');
      await store.set(baseId+':active',jobId);
      existing=await readJob(jobId);if(existing?.status==='complete')return preview(existing);
      const initial=existing||{jobId,videoId,metadata:source.metadata,cues:[],status:'queued',progress:0,
        message:sourceChanged?'字幕来源已变化，正在准备新的翻译任务。':'正在准备整句翻译。'};
      await store.set(jobId+':sourceData',{raw:source.raw,metadata:source.metadata});
      await offscreen();
      const prefs=await settings(),seconds=source.metadata.duration;
      // A task keeps its original mode when resumed, including pre-upgrade jobs.
      const quick=existing?existing.quick===true:prefs.quickEnabled!==false&&Number.isFinite(seconds)&&
        seconds>0&&seconds<=60*quickMinutes(prefs.quickMinutes);
      const response=await chrome.runtime.sendMessage({target:'offscreen',type:'start',jobId,raw:source.raw,
        metadata:source.metadata,key:prefs.apiKey,enabledEpoch:epoch,quick,force});
      if(!response?.ok)throw new Error(response?.error||'未能启动浏览器翻译线程。');return preview(initial);
    });
  }
  if(message.type==='cancel'){
    if((await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length)await chrome.runtime.sendMessage({target:'offscreen',type:'cancel',jobId});
    return {message:'当前API请求完成后停止，保留缓存。'};
  }
  if(message.type==='download'){
    const job=await preview(await readJob(jobId));if(!job?.cues?.length)throw new Error('字幕尚未生成。');
    await chrome.downloads.download({url:`data:application/x-subrip;charset=utf-8,${encodeURIComponent(srt(job.cues,message.bilingual))}`,filename:`${videoId}.${message.bilingual?'bilingual':'zh-CN'}.srt`,saveAs:true});return true;
  }
  throw new Error('不支持的操作。');
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message.target==='offscreen')return;
  handle(message,sender).then(data=>{
    reply({ok:true,data});
    if(['reloadUpdatedExtension','reloadExtension'].includes(message.type)&&data?.reloading)setTimeout(()=>{
      try{chrome.runtime.reload();}catch{applyingUpdate=false;store.remove('update-apply').catch(()=>{});}
    },100);
  }).catch(error=>reply({ok:false,error:error.message}));return true;
});
chrome.action.onClicked.addListener(async tab=>{
  if(/^https:\/\/www\.youtube\.com\//.test(tab.url||'')){
    try{await chrome.tabs.sendMessage(tab.id,{type:'togglePanel'});}catch{await chrome.tabs.reload(tab.id);}
  }else await chrome.tabs.create({url:chrome.runtime.getURL('help.html')});
});
