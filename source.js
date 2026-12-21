export async function tabMetadata(tabId){
  const [result]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:()=>{
    const response=document.querySelector('#movie_player')?.getPlayerResponse?.()||window.ytInitialPlayerResponse;
    const details=response?.videoDetails||{};
    const renderer=response?.captions?.playerCaptionsTracklistRenderer;
    const audio=(response?.streamingData?.adaptiveFormats||[]).map(f=>f.audioTrack).filter(Boolean);
    const original=audio.find(t=>t.isOriginal===true||t.audioIsOriginal===true||/(?:\boriginal\b|原声|原音|オリジナル)/i.test(t.displayName||''));
    const audioCode=track=>track?.languageCode||track?.id?.split('.')[0];
    const originalLanguage=audioCode(original)||details.originalLanguage;
    const defaultLanguage=details.defaultAudioLanguage||audioCode(audio.find(t=>t.audioIsDefault));
    return {originalLanguage,defaultLanguage,id:details.videoId,title:details.title,duration:Number(details.lengthSeconds),uploader:details.author,tracks:renderer?.captionTracks||[]};
  }});
  if(!result.result?.id)throw new Error('请等待YouTube播放器加载完成后重试。');
  return result.result;
}
const base=code=>String(code||'').toLowerCase().split('-')[0];
const same=(a,b)=>Boolean(base(a))&&base(a)===base(b);
const playable=track=>{
  try{
    const url=new URL(track.baseUrl);
    return url.origin==='https://www.youtube.com'&&url.pathname==='/api/timedtext'&&
      !url.searchParams.has('tlang')&&/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(track.languageCode);
  }catch{return false;}
};
// Treat ASR as evidence of a spoken language, never as proof. A dubbed
// default, UI language, title or creator nationality cannot settle this.
export function rankTracks(metadata,language='auto'){
  const tracks=(metadata.tracks||[]).filter(playable);
  const asr=[...new Set(tracks.filter(t=>t.kind==='asr').map(t=>base(t.languageCode)))];
  const original=metadata.originalLanguage;
  const likely=[original,asr.length===1?asr[0]:null,metadata.defaultLanguage].find(code=>tracks.some(t=>same(t.languageCode,code)));
  const explicit=language!=='auto',preferred=explicit?language:likely;
  const score=t=>(same(t.languageCode,preferred)?100:0)+(t.kind!=='asr'?10:0)+
    (t.languageCode===preferred?1:0);
  return tracks.filter(t=>!explicit||same(t.languageCode,language)).sort((a,b)=>score(b)-score(a));
}
export function inspectScript(raw){
  const sample=(raw?.events||[]).slice(0,40).flatMap(e=>(e.segs||[]).map(s=>s.utf8||'')).join('').slice(0,2000);
  const letters=(sample.match(/\p{L}/gu)||[]).length;
  if(letters<10)return;
  const enough=re=>(sample.match(re)||[]).length>=Math.max(5,letters*.2);
  if(enough(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu))return 'ja';
  if(enough(/\p{Script=Hangul}/gu))return 'ko';
  if(enough(/\p{Script=Devanagari}/gu))return 'Deva';
  if(enough(/\p{Script=Latin}/gu))return 'Latn';
}
const hasText=raw=>Array.isArray(raw?.events)&&raw.events.some(e=>e.segs?.some(s=>s.utf8?.trim()));
export async function acquire(tabId,language,expectedId){
  const metadata=await tabMetadata(tabId);
  if(metadata.id!==expectedId)throw new Error('视频已切换，请重试当前视频。');
  const tracks=rankTracks(metadata,language);
  if(!tracks.length)throw new Error('没有找到所选语言的字幕，请在更多选项中切换为自动选择，或导入原字幕。');
  delete metadata.tracks;
  let firstError,backup;
  // Try a second source only if the first failed or its script conflicts
  // strongly with a Japanese/Korean label. Never translate both.
  for(const track of tracks.slice(0,2)){
    try{
      const result=await readTrack(tabId,expectedId,track,{...metadata});
      const script=inspectScript(result.raw),code=base(track.languageCode);
      if(script==='ja'||script==='ko')result.metadata.detectedLanguage=script;
      result.metadata.fallback=Boolean(track!==tracks[0]||metadata.originalLanguage&&!same(metadata.originalLanguage,code));
      if(language==='auto'&&['ja','ko'].includes(code)&&script==='Latn'&&
          tracks[1]&&same(tracks[1].languageCode,code)&&track===tracks[0]){
        backup=result;continue;
      }
      return result;
    }catch(error){
      if(error.code==='LOGIN_REQUIRED')throw error;
      firstError??=error;
    }
  }
  if(backup)return backup;
  throw firstError;
}
async function readTrack(tabId,expectedId,track,metadata){
  const url=new URL(track.baseUrl);
  if(url.hostname!=='www.youtube.com'||url.pathname!=='/api/timedtext')throw new Error('字幕地址不在允许范围。');
  url.searchParams.set('fmt','json3');url.searchParams.delete('tlang');
  let text='',status=0;
  try{const r=await fetch(url,{credentials:'include',signal:AbortSignal.timeout(15000)});status=r.status;text=await r.text();}catch{}
  if(!text.trim()||status!==200){
    const [result]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:async captionUrl=>{
      const response=await fetch(captionUrl,{credentials:'include'});return {status:response.status,text:await response.text()};
    },args:[url.href]});
    text=result.result?.text||'';status=result.result?.status;
  }
  let raw;try{raw=JSON.parse(text);}catch{}
  if(!hasText(raw)){
    const [captured]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:async(videoId,lang,kind)=>{
      const player=document.querySelector('#movie_player');
      const existing=window.__ytzhCaptionCache?.[videoId];
      if(existing&&existing.language===lang&&existing.kind===kind)return existing.raw;
      const button=document.querySelector('.ytp-subtitles-button');
      if(button&&button.getAttribute('aria-pressed')!=='true')button.click();
      try{player?.loadModule?.('captions');player?.setOption?.('captions','track',{languageCode:lang,...(kind?{kind}: {})});}catch{}
      for(let i=0;i<100;i++){const item=window.__ytzhCaptionCache?.[videoId];if(item&&item.language===lang&&item.kind===kind)return item.raw;await new Promise(resolve=>setTimeout(resolve,100));}
      return null;
    },args:[expectedId,track.languageCode,track.kind||'']});
    raw=captured.result;
  }
  if(!hasText(raw)){
    // Public player-client compatibility path, equivalent to the standalone extractor's public caption route.
    // No account cookies, video media, or age-restricted content are requested here.
    try{
      const response=await fetch('https://www.youtube.com/youtubei/v1/player',{method:'POST',credentials:'omit',
        headers:{'Content-Type':'application/json','X-YouTube-Client-Name':'101','X-YouTube-Client-Version':'1.02'},
        body:JSON.stringify({videoId:expectedId,context:{client:{clientName:'VISIONOS',clientVersion:'1.02',
          deviceMake:'Apple',deviceModel:'RealityDevice17,1',osName:'visionOS',osVersion:'26.5.23O471',
          userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'}}}),
        signal:AbortSignal.timeout(15000)});
      const compatible=await response.json();
      if(compatible.playabilityStatus?.status==='LOGIN_REQUIRED'){
        throw new Error('YTZH_SESSION_REQUIRED');
      }
      if(compatible.playabilityStatus?.status==='OK'){
        const candidates=compatible.captions?.playerCaptionsTracklistRenderer?.captionTracks||[];
        const candidate=candidates.find(t=>playable(t)&&t.languageCode===track.languageCode&&t.kind===track.kind);
        if(candidate){const captionUrl=new URL(candidate.baseUrl);if(captionUrl.hostname==='www.youtube.com'&&captionUrl.pathname==='/api/timedtext'){
          captionUrl.searchParams.set('fmt','json3');captionUrl.searchParams.delete('tlang');
          const captions=await fetch(captionUrl,{credentials:'omit',signal:AbortSignal.timeout(15000)});
          raw=await captions.json();metadata.acquisition='public-player-client';
        }}
      }
    }catch(error){if(error.message==='YTZH_SESSION_REQUIRED')throw Object.assign(new Error('请先在常用 Chrome 中完成 YouTube 登录或验证，再重试。'),{code:'LOGIN_REQUIRED'});}
  }
  if(!hasText(raw))throw new Error(`网页字幕接口未返回可用内容（${status||'网络失败'}）。请开启原字幕重试，也可在扩展设置的“高级排错”中导入原字幕。`);
  if(!Array.isArray(raw.events))throw new Error('字幕数据格式不支持。');
  delete metadata.tracks;metadata.language=track.languageCode;metadata.subtitle_type=track.kind==='asr'?'automatic':'manual';
  return {raw,metadata};
}
