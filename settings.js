const status=document.querySelector('#status'),importStatus=document.querySelector('#importStatus');
const ask=async message=>{const response=await chrome.runtime.sendMessage(message);if(!response?.ok)throw new Error(response?.error||'操作失败，请刷新页面。');return response.data;};
const reloadStatus=document.querySelector('#reloadStatus'),reloadButton=document.querySelector('#reloadPlugin');
reloadStatus.textContent='当前运行版本：v'+chrome.runtime.getManifest().version;
async function reloadLegacyBackground(){
  const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']});
  const {hasActiveJobs,set}=await import('./store.js');
  if(contexts.length){
    let response;try{response=await chrome.runtime.sendMessage({target:'offscreen',type:'updateStatus'});}catch{}
    if(response?.busy===true||(response?.busy!==false&&await hasActiveJobs()))throw new Error('请先等待翻译结束或停止后，再重新加载插件。');
  }
  // The new settings file can be opened from disk before Chrome reloads its
  // old background. This explicit local fallback bootstraps that first update.
  const response=await fetch(chrome.runtime.getURL('manifest.json')+'?t='+Date.now(),{cache:'no-store'});
  const disk=await response.json(),current=chrome.runtime.getManifest();
  const parts=value=>typeof value==='string'&&/^\d+(?:\.\d+){0,3}$/.test(value)?value.split('.').map(Number):null;
  const a=parts(disk.version),b=parts(current.version);
  if(disk.manifest_version!==3||disk.name!==current.name||!a||!b||a.some(n=>n>65535))throw new Error('插件文件不完整，请先完整覆盖新版文件。');
  for(let i=0;i<4;i++){
    if((a[i]||0)<(b[i]||0))throw new Error('原目录文件比当前版本旧，请先覆盖新版文件。');
    if((a[i]||0)>(b[i]||0))break;
  }
  await set('update-apply',{expectedVersion:disk.version});
  setTimeout(()=>chrome.runtime.reload(),100);
}
reloadButton.onclick=async()=>{
  if(reloadButton.disabled)return;
  reloadButton.disabled=true;reloadStatus.textContent='正在重新加载插件，完成后请回到YouTube刷新视频。';
  try{
    // Older backgrounds validate a video ID even for unknown settings commands.
    // This inert ID allows their normal unsupported-command reply; no video
    // acquisition or translation is requested by the reload message.
    try{await ask({type:'reloadExtension',videoId:'ReloadSetup'});}
    catch(error){if(error.message!=='不支持的操作。')throw error;await reloadLegacyBackground();}
  }catch(error){reloadStatus.textContent=error.message;reloadButton.disabled=false;}
};
ask({type:'settings'}).then(config=>status.textContent=config.keyConfigured?'已保存密钥；不必重复填写。':'尚未保存密钥。').catch(error=>status.textContent=error.message);
document.querySelector('#save').addEventListener('click',async()=>{
  const input=document.querySelector('#key'),key=input.value.trim();
  if(!key.startsWith('sk-')){status.textContent='请粘贴DeepSeek开放平台创建的API Key。';return;}
  try{await ask({type:'saveSettings',settings:{apiKey:key}});input.value='';status.textContent='已保存。回到YouTube即可开始翻译。';}catch(error){status.textContent=error.message;}
});
document.querySelector('#clear').addEventListener('click',async()=>{try{await ask({type:'saveSettings',settings:{apiKey:''}});document.querySelector('#key').value='';status.textContent='本机密钥已清除，已有字幕缓存保留。';}catch(error){status.textContent=error.message;}});
let tabs=[];
async function refreshTabs(){
  try{tabs=await ask({type:'listVideoTabs'});const select=document.querySelector('#targetTab');select.replaceChildren();
    const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent=tabs.length?'请选择目标视频':'请先打开一个YouTube视频';select.append(placeholder);
    for(const tab of tabs){const option=document.createElement('option');option.value=String(tab.tabId);option.textContent=tab.title;select.append(option);}
    document.querySelector('#import').disabled=!tabs.length;
  }catch(error){importStatus.textContent=error.message;}
}
document.querySelector('#refreshTabs').onclick=refreshTabs;
document.querySelector('#advanced').ontoggle=()=>{if(document.querySelector('#advanced').open)refreshTabs();};
document.querySelector('#import').onclick=()=>{if(!document.querySelector('#targetTab').value){importStatus.textContent='请先选择目标视频，并核对标题。';return;}document.querySelector('#importFile').click();};
document.querySelector('#importFile').onchange=async event=>{
  const file=event.target.files[0],selected=tabs.find(tab=>String(tab.tabId)===document.querySelector('#targetTab').value);
  try{if(!file)return;if(!selected)throw new Error('目标视频已变化，请刷新视频列表。');if(file.size>20e6)throw new Error('字幕文件过大。');
    importStatus.textContent='正在导入…';await ask({type:'advancedImport',tabId:selected.tabId,videoId:selected.videoId,text:await file.text()});importStatus.textContent='已交给所选视频处理，请回到YouTube查看进度。';
  }catch(error){importStatus.textContent=error.message;}finally{event.target.value='';}
};
