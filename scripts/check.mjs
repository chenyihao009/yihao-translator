import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8'));
const pkg=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
if(manifest.version!==pkg.version)throw new Error('Version mismatch');
const readme=await fs.readFile(path.join(root,'README.md'),'utf8');
const publicZip='https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Translator.zip';
for(const name of ['README.md','help.html','docs/INSTALL.md','docs/UPDATE.md','service-worker.js']){
  const text=await fs.readFile(path.join(root,name),'utf8');
  if(!text.includes(publicZip)||/\/archive\/refs\/heads\/main\.zip|\/download\/[^\s"')]+\.exe/i.test(text))
    throw new Error(name+' 需要指向统一安装包。');
}
const notes=await fs.readFile(path.join(root,'RELEASE_NOTES.md'),'utf8');
const latest=notes.match(/^## v([\d.]+) · (\d{4}-\d{2}-\d{2})$/m);
const intro=readme.split(/^---\s*$/m,1)[0];
const versions=intro.match(/\bv\d+\.\d+\.\d+(?:\.\d+)?\b/g)||[];
const banner='docs/assets/download.svg';
await fs.access(path.join(root,banner));
if(!intro.startsWith('[![')||!intro.split('\n')[0].includes(']('+banner+')]('+publicZip+')')){
  throw new Error('首页顶部的下载按钮必须指向最新版统一 ZIP。');
}
const points=intro.match(/^- .+$/gm)||[];
if(points.length<1||points.length>3)throw new Error('首页保留 1 至 3 条简短更新，详细步骤放在图文教程中。');
const tutorial='https://chenyihao009.github.io/yihao-translator/';
const videos=readme.split(/\r?\n/).find(line=>line.includes(']('+tutorial+')'))||'';
if(!videos.includes(']('+tutorial+')')||!videos.includes(']('+tutorial+'?video=settings)')){
  throw new Error('请在 README 最新版本下保留新手教程和设置更新视频链接。');
}
if(!latest||latest[1]!==manifest.version||versions.length!==1||
   versions[0]!=='v'+manifest.version||!intro.includes(latest[2])){
  throw new Error('请在 README 下载链接下只展示最新版，并核对更新日志首条的版本和日期。');
}
for(const name of (await fs.readdir(root)).filter(name=>name.endsWith('.js'))){
  execFileSync(process.execPath,['--check',path.join(root,name)],{stdio:'pipe'});
}
const required=[manifest.background.service_worker,manifest.options_page,'offscreen.html','offscreen.js','worker.js','review.js','recovery.js','translation-text.js','help.html','help.js','sentence-prompt.txt','subtitle-rules.txt','review-prompt.txt',
  ...manifest.content_scripts.flatMap(script=>script.js)];
for(const name of required)await fs.access(path.join(root,name));
// DeepSeek JSON mode rejects prompts that do not explicitly mention JSON.
for(const name of ['sentence-prompt.txt','review-prompt.txt']){
  if(!/json/i.test(await fs.readFile(path.join(root,name),'utf8')))throw new Error(`JSON instruction missing in ${name}`);
}
if(manifest.host_permissions.some(host=>!['https://www.youtube.com/*','https://api.deepseek.com/*'].includes(host)))throw new Error('Unexpected host permission');
console.log(`Syntax and manifest checks passed for v${manifest.version}.`);
