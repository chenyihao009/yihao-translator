import {validateSegments,normalized,sentenceCount,joinWords,splitsMask} from './core.js';
import {validateNumbers} from './numbers.js';
import {cleanTranslation,soundCaption} from './translation-text.js';

function structural(message){const error=new Error(message);error.code='SUBTITLE_STRUCTURE';return error;}
export function readabilityIssues(cues){
  return cues.flatMap(cue=>{
    const reasons=[];
    try{if(sentenceCount(cue.zh)>1)reasons.push('一条包含多个完整句子，应按原词范围分别显示');}catch{}
    if(/(?:以及|比如|包括|因为|如果|但是|令人.{1,6}的)[。！？]$/.test(cue.zh))
      reasons.push('句末可能缺少后半句，核对原词范围内的相邻字幕，不得猜测或补写原文以外的信息');
    // English UI names count as words, rather than as many Chinese characters.
    const units=(cue.zh.match(/\p{Script=Han}/gu)||[]).length+(cue.zh.match(/[A-Za-z0-9]+/g)||[]).length*2;
    if(cue.end_ms-cue.start_ms>=8500&&units>=28)
      reasons.push('单条显示时间较长，检查是否包含两个独立动作或话题');
    if(/[。！？।॥][”」』）)]*\s*\p{L}/u.test(cue.source||''))
      reasons.push('原文含多句，请按原文句界拆开，避免压缩成一个长句');
    if(units>48)reasons.push('中文偏长，优先压缩赘词或在完整分句处分开，不按字数硬切');
    return reasons.length?[{first_word_id:cue.first_word_id,last_word_id:cue.last_word_id,reasons}]:[];
  });
}
function text(value){return typeof value==='string'?value.replace(/\r?\n/g,' ').replace(/\s+/g,' ').trim():'';}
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
  for(let index=0;index<words.length;index++){
    const size=index-start+1,word=words[index],next=words[index+1];
    if(splitsMask(word,next))continue;
    const sentence=/[.!?。！？।॥][”’"')\]]*$/.test(word.text)&&!/(?:\b(?:Mr|Mrs|Dr|Ms|St)|(?:[A-Za-z]\.)+[A-Za-z])\.$/i.test(word.text);
    if(index===words.length-1||size>=limit||(size>=6&&(sentence||(next&&next.start_ms-word.end_ms>650)))){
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
