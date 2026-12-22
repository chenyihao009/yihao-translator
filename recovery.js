import {validateSegments,normalized,sentenceCount,joinWords,splitsMask,hanCount,MAX_HAN,tooLong} from './core.js';
import {validateNumbers} from './numbers.js';
import {cleanTranslation,soundCaption} from './translation-text.js';

function structural(message){const error=new Error(message);error.code='SUBTITLE_STRUCTURE';return error;}
export const danglingCue=cue=>/(?:以及|比如|包括|因为|如果|但是|令人.{1,6}的)[。！？]$/.test(cue.zh);
// Catch an apparent "rewrite" which just deletes the end of the old line
// or inserts a full stop mid-phrase at the character limit.
export function clippedRewrite(draft,cues){
  if(!tooLong(draft))return false;
  const first=cues.find(c=>c.first_word_id===draft.first_word_id);
  if(!first)return false;
  const prefix=first.zh.replace(/[。！？…]+$/,'');
  if(!prefix||!draft.zh.startsWith(prefix))return false;
  return first.last_word_id>=draft.last_word_id||
    (hanCount(prefix)===MAX_HAN&&!/^[，。！？；：、,\s]/.test(draft.zh.slice(prefix.length)));
}
export function readabilityIssues(cues){
  return cues.flatMap(cue=>{
    const reasons=[];
    try{if(sentenceCount(cue.zh)>1)reasons.push('一条包含多个完整句子，应按原词范围分别显示');}catch{}
    if(danglingCue(cue))
      reasons.push('句末可能缺少后半句，核对原词范围内的相邻字幕，不得猜测或补写原文以外的信息');
    // English UI names count as words, rather than as many Chinese characters.
    const han=hanCount(cue.zh),units=han+(cue.zh.match(/[A-Za-z0-9]+/g)||[]).length*2;
    if(cue.end_ms-cue.start_ms>=8500&&units>=28)
      reasons.push('单条显示时间较长，检查是否包含两个独立动作或话题');
    if(/[。！？।॥][”」』）)]*\s*\p{L}/u.test(cue.source||''))
      reasons.push('原文含多句，请按原文句界拆开，避免压缩成一个长句');
    if(han>MAX_HAN)reasons.push('共'+han+'个汉字，超过'+MAX_HAN+'字上限。请按完整意思重新分配原词并翻译，不能截字或只换行');
    else if(units>48)reasons.push('中英混排偏长，保留完整术语，按独立意思精简或分条');
    return reasons.length?[{first_word_id:cue.first_word_id,last_word_id:cue.last_word_id,reasons}]:[];
  });
}
function text(value){return typeof value==='string'?value.replace(/\r?\n/g,' ').replace(/\s+/g,' ').trim():'';}
// When a rewrite isn't available, only use a boundary we can identify on
// BOTH sides. Neither character counts nor word proportions determine time.
const sentenceEnd=value=>/[.!?。！？।॥][”’"')\]]*$/.test(value)&&!/(?:\b(?:Mr|Mrs|Dr|Ms|St|Prof)|(?:[A-Za-z]\.)+[A-Za-z])\.$/i.test(value);
function localClauses(cue,span){
  if(!span.length||!cue.source||span[0].id!==cue.first_word_id||span.at(-1).id!==cue.last_word_id||
      normalized(joinWords(span))!==normalized(cue.source))return null;
  const parts=cue.zh.split(/(?<=[。！？；：])\s*(?=\S)/u);
  if(parts.length<2||parts.some(zh=>!hanCount(zh)||hanCount(zh)>MAX_HAN||
      /(?:的|包括|因为|以及|比如|如果|但是|如下|问题是|说)[。！？；：]$/.test(zh)))return null;
  const stops=[];
  for(let i=1;i<span.length;i++)if(sentenceEnd(span[i-1].text))stops.push(i);
  if(stops.length!==parts.length-1){
    // An unpunctuated transcript needs an unambiguous discourse marker.
    if(parts.length!==2||stops.length)return null;
    const marker=/：$/.test(parts[0])?/^(?:where|namely|specifically)$/i:
      /^(?:不过|但是|然而)?在.*之前/.test(parts[1])?/^before$/i:
      /^(?:不过|但是|然而|可是)/.test(parts[1])?/^(?:but|however)$/i:
      /^(?:接下来|然后|下一步)/.test(parts[1])?/^(?:then|next)$/i:null;
    if(!marker)return null;
    for(let i=1;i<span.length-1;i++)if(marker.test(span[i].text))stops.push(i);
    if(stops.length!==1)return null;
  }
  stops.push(span.length);
  const segments=parts.map((zh,i)=>{
    const words=span.slice(stops[i-1]||0,stops[i]);
    return {first_word_id:words[0].id,last_word_id:words.at(-1).id,en:joinWords(words),zh:zh.replace(/[；：]$/,'。')};
  });
  try{
    return validateSegments({segments,consumed_through:cue.last_word_id},span,true).cues
      .map(item=>({...item,notes:cue.notes||[],reviewStatus:'needs_check',recovered:true}));
  }catch{return null;}
}

// Do not damage the saved draft while previewing a pre-upgrade video. If
// neither language provides a safe break, keep that span available to retry.
export function readableCues(cues,words=[]){
  if(!cues.some(tooLong))return cues;
  return cues.flatMap(cue=>{
    if(!tooLong(cue))return [cue];
    return localClauses(cue,words.slice(cue.first_word_id-1,cue.last_word_id))||
      [{...cue,zh:'【待补译】',missing:true,longDraft:cue.zh}];
  }).map((cue,i)=>({...cue,id:i+1}));
}
function endSentence(value,source){
  const sound=soundCaption(source);
  if(sound)return sound;
  let result;
  try{result=text(cleanTranslation(value)).replace(/-->/g,'→');}catch{throw structural('片段需要重新生成中文译文。');}
  if(soundCaption(result))throw structural('声音标记后缺少对白译文。');
  if(!result)return '';
  result=result.replace(/([.!?])([”」』）)\]】"’']*)$/,(_,mark,close)=>({'.':'。','!':'！','?':'？'}[mark])+close);
  if(!/[。？！…][”」』）)\]】"’']*$/.test(result))result=result.replace(/[，,；;：:—-]+$/,'')+'。';
  return result;
}
function cueFor(item,span){
  const source=joinWords(span),en=text(item.en),zh=endSentence(item.zh,source);
  if(!zh)throw structural('片段没有可用译文。');
  const numeric=validateNumbers(source,zh);
  const notes=[...(Array.isArray(item.notes)?item.notes.filter(note=>typeof note==='string'):[]),...numeric.notes,...numeric.errors];
  if(en&&normalized(en)!==normalized(source))notes.push('原文显示已从原字幕恢复，未采用模型改写的原文。');
  return {first_word_id:span[0].id,last_word_id:span.at(-1).id,start_ms:span[0].start_ms,end_ms:span.at(-1).end_ms,
    source:!span.some(w=>w.joinLeft)&&!/\[\s*_{2,}\s*\]/.test(source)&&en&&normalized(en)===normalized(source)?en:source,zh,notes:[...new Set(notes)].slice(0,20),recovered:true};
}

// Only unusable text or an unreliable source span blocks this path. Wording,
// punctuation and numerical doubts stay internal and can be improved by review.
export function recoverSegments(output,words,isFinal){
  if(!words?.length||!Array.isArray(output?.segments)||!output.segments.length)throw structural('没有可用字幕片段。');
  const map=new Map(words.map(word=>[word.id,word]));let next=words[0].id;
  const cues=output.segments.map(item=>{
    const first=item?.first_word_id,last=item?.last_word_id;
    if(!Number.isInteger(first)||!Number.isInteger(last)||first!==next||last<first||!map.has(last))throw structural('字幕范围需要重新对齐。');
    if(splitsMask(map.get(last),map.get(last+1)))throw structural('请保留完整的消音标记。');
    const span=words.filter(word=>word.id>=first&&word.id<=last);
    if(span.length!==last-first+1)throw structural('字幕范围需要重新对齐。');
    const cue=cueFor(item,span);next=last+1;return cue;
  });
  const consumed=cues.at(-1).last_word_id;
  if(output.consumed_through!==consumed||(isFinal&&consumed!==words.at(-1).id))throw structural('字幕范围尚未覆盖完整输入。');
  // Preserve nicer model punctuation when all strict checks happen to pass.
  try{return validateSegments(output,words,isFinal);}catch{}
  return {cues,consumed};
}

// The last resort fixes source spans in code. The model then translates text
// only, and has no opportunity to invent or skip word IDs or timestamps.
export function makeFallbackChunks(words,{maxWords=36}={}){
  const limit=Math.max(8,Math.min(60,Math.floor(maxWords)||36)),chunks=[];let start=0;
  function boundary(index){
    const word=words[index],next=words[index+1];
    if(splitsMask(word,next))return false;
    if(sentenceEnd(word.text))return true;
    if(index-start<5||!next)return false;
    return next.start_ms-word.end_ms>650||/[；;]$/.test(word.text)||
      /^(?:but|however|then|instead|pero|entonces|しかし|そして|लेकिन|फिर)$/i.test(next.text)||
      (/^where$/i.test(next.text)&&/^(?:you|we|they|I|it)$/i.test(words[index+2]?.text));
  }
  for(let index=0;index<words.length;index++){
    const size=index-start+1,word=words[index],next=words[index+1];
    if(splitsMask(word,next))continue;
    const ready=boundary(index);
    if(index===words.length-1||size>=limit||ready){
      // The word limit is a request budget. Allow a short lookahead for a
      // complete thought rather than stopping just before its final words.
      if(!ready&&size>=limit){
        for(let j=index+1;j<words.length&&j<=index+8;j++){
          if(boundary(j)){index=j;break;}
        }
      }
      const span=words.slice(start,index+1);
      chunks.push({chunk_id:chunks.length+1,first_word_id:span[0].id,last_word_id:span.at(-1).id,
        source:joinWords(span),start_ms:span[0].start_ms,end_ms:span.at(-1).end_ms});
      start=index+1;
    }
  }
  return chunks;
}

export function recoverFixedTranslations(output,chunks){
  const items=Array.isArray(output?.translations)?output.translations:[];
  const byId=new Map();
  for(const item of items){
    if(!Number.isInteger(item?.chunk_id)||byId.has(item.chunk_id))throw structural('字幕片段需要重新整理。');
    byId.set(item.chunk_id,item);
  }
  if(!chunks.length||items.length!==chunks.length)throw structural('部分片段还没有译文。');
  const cues=chunks.map(chunk=>{
    const item=byId.get(chunk.chunk_id);if(!item)throw structural('部分片段还没有译文。');
    const zh=endSentence(item.zh,chunk.source),numeric=validateNumbers(chunk.source,zh);
    return {first_word_id:chunk.first_word_id,last_word_id:chunk.last_word_id,start_ms:chunk.start_ms,end_ms:chunk.end_ms,
      source:chunk.source,zh,notes:[...new Set([...numeric.notes,...numeric.errors])].slice(0,20),recovered:true};
  });
  return {cues,consumed:cues.at(-1).last_word_id};
}
