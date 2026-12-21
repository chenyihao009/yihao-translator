// Model transport envelopes are never subtitle text, including in old caches.
const envelope=/(?:["'](?:consumed_through|segments|translations?|translated_text|first_word_id|last_word_id|chunk_id|zh(?:[-_]cn)?|notes)["']\s*:)|^```(?:json)?/i;
// Only allow known sound cues. A bracketed array, truncated object or a
// second payload after a cue must still pass the usual transport checks.
const sounds=new Map([
  ['music','音乐'],['background music','背景音乐'],['applause','掌声'],
  ['laughter','笑声'],['laughs','笑声'],['cheering','欢呼声'],['sound effect','音效'],
  ['音乐','音乐'],['背景音乐','背景音乐'],['音乐声','音乐声'],['音乐响起','音乐响起'],
  ['掌声','掌声'],['笑声','笑声'],['欢呼声','欢呼声'],['音效','音效']
]);
function soundPrefix(text){
  let rest=text,prefix='';
  while(rest.startsWith('[')||rest.startsWith('【')){
    const match=/^(?:\[([^\[\]]{1,24})\]|【([^【】]{1,24})】)/.exec(rest);
    if(!match)break;
    const label=sounds.get((match[1]||match[2]).trim().toLowerCase());
    if(!label)break;
    prefix+='【'+label+'】';
    rest=rest.slice(match[0].length).trimStart();
  }
  return {prefix,rest};
}
export function soundCaption(text){
  const {prefix,rest}=soundPrefix(text.trim());
  return prefix&&/^[。.!！?？]*$/.test(rest)?prefix:null;
}
export function cleanTranslation(value,depth=0){
  if(depth>5)throw new Error('译文嵌套过深。');
  if(typeof value!=='string')throw new Error('没有可用译文。');
  const raw=value.trim();if(!raw)throw new Error('没有可用译文。');
  const candidate=raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```[。.!！?？]*$/,'').replace(/[。.!！?？]+$/,'').trim();
  let parsed;
  try{parsed=JSON.parse(candidate);}catch{}
  if(typeof parsed==='string')return cleanTranslation(parsed,depth+1);
  if(parsed&&typeof parsed==='object'){
    if(typeof parsed.zh==='string')return cleanTranslation(parsed.zh,depth+1);
    const items=Array.isArray(parsed.segments)?parsed.segments:Array.isArray(parsed.translations)?parsed.translations:null;
    if(items?.length&&items.every(item=>typeof item?.zh==='string'))return items.map(item=>cleanTranslation(item.zh,depth+1)).join(' ');
    for(const name of ['zh-CN','zh_CN','translation','translated_text','text']){
      if(typeof parsed[name]==='string')return cleanTranslation(parsed[name],depth+1);
    }
    throw new Error('模型返回了结构数据，需要重新生成译文。');
  }
  const {prefix,rest}=soundPrefix(raw);
  if(envelope.test(rest)||/^[{[]/.test(rest))throw new Error('模型返回了结构数据，需要重新生成译文。');
  return prefix&&rest&&!/^[。.!！?？]*$/.test(rest)?prefix+' '+rest:prefix||rest;
}

export function repairCachedJob(job){
  if(!job?.cues?.length)return job;
  let changed=false,bad=-1;
  const cues=job.cues.map((cue,index)=>{
    try{const zh=cleanTranslation(cue.zh);if(zh!==cue.zh){changed=true;return {...cue,zh};}}
    catch{if(bad<0)bad=index;}
    return cue;
  });
  if(bad>=0){
    const kept=cues.slice(0,bad),next={...job,cues:kept,consumed:kept.at(-1)?.last_word_id||0,status:'paused',
      message:'已保留可用字幕，点击继续翻译。',progress:Math.min(job.progress||0,95)};
    delete next.pendingDraft;delete next.quality;return next;
  }
  return changed?{...job,cues}:job;
}
