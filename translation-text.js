// Model transport envelopes are never subtitle text, including in old caches.
const envelope=/(?:["'](?:consumed_through|segments|translations|first_word_id|last_word_id|chunk_id|zh|notes)["']\s*:)|^```(?:json)?/i;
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
    if(typeof parsed.text==='string')return cleanTranslation(parsed.text,depth+1);
    throw new Error('模型返回了结构数据，需要重新生成译文。');
  }
  if(envelope.test(raw)||/^[{[]/.test(raw))throw new Error('模型返回了结构数据，需要重新生成译文。');
  return raw;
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
