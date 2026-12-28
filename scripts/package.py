"""Build the source archive and the single end-user distribution for Windows.
Standard library only. No key, browser profile, network or private workspace required.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import tempfile
import zipfile

ROOT=Path(__file__).resolve().parents[1]
DIST_NAME='YIHAO-Translator.zip'
EXTENSION='YIHAO-Extension'
RUNTIME=['manifest.json','content.js','core.js','caption-source.js','numbers.js','store.js','capture.js','source.js','service-worker.js',
         'worker.js','review.js','recovery.js','translation-text.js','offscreen.html','offscreen.js','settings.html','settings.js','sentence-prompt.txt','subtitle-rules.txt','review-prompt.txt','help.html','help.js']
DOCS=['docs/INSTALL.md','docs/API_KEY.md','docs/FAQ.md','docs/UPDATE.md','docs/PRIVACY.md',
      'docs/PUBLISH_GITHUB.md','docs/DEVELOPMENT.md','docs/字幕规范.md',
      'docs/assets/main-panel.png','docs/assets/quick-translation.png','docs/assets/subtitle-style.png','docs/assets/bilingual-preview.png',
      'docs/assets/download.svg','docs/assets/install-folder.svg','docs/assets/subtitle-details-main.png','docs/assets/subtitle-details-source.png',
      'docs/assets/bilingual-no-background.png','docs/assets/settings-page.png','docs/assets/chrome-install.png']
COMMON=RUNTIME+DOCS+['README.md','NOTICE.md','RELEASE_NOTES.md','samples/demo.en.srt','samples/README.md','开始使用.txt']
SOURCE=COMMON+['scripts/windows/Update.cs','scripts/windows/Window.cs','scripts/windows/app.manifest',
               'scripts/windows/Tests.cs','scripts/windows/build.py','.gitignore','.gitattributes','.github/ISSUE_TEMPLATE/bug_report.yml','package.json',
               'scripts/check.mjs','scripts/package.py','tests/source.test.mjs','tests/core.test.mjs','tests/worker-control.test.mjs','tests/background-control.test.mjs',
               'tests/caption-source.test.mjs','tests/numbers.test.mjs','tests/subtitle-validation.test.mjs','tests/worker-budget.test.mjs','tests/review.test.mjs','tests/worker-review.test.mjs','tests/recovery.test.mjs','tests/translation-text.test.mjs']

def validate(files):
    patterns=[re.compile(r'sk-[A-Za-z0-9_-]{20,}'),re.compile(r'gh[pousr]_[A-Za-z0-9_]{30,}'),re.compile(r'github_pat_[A-Za-z0-9_]{30,}')]
    for name in files:
        path=ROOT/name
        if not path.is_file():raise ValueError('Missing required public file: '+name)
        if path.suffix.lower() not in ('.png','.jpg','.jpeg'):
            content=path.read_text(encoding='utf-8')
            if any(pattern.search(content)for pattern in patterns):raise ValueError('Credential-like text found in '+name)
            if re.search(r'[A-Z]:\\(?:Users|CODEX)\\|/(?:Users|home)/[A-Za-z0-9_.-]+/',content):raise ValueError('Private absolute path found in '+name)
    manifest=json.loads((ROOT/'manifest.json').read_text(encoding='utf-8'))
    required=[manifest['background']['service_worker'],manifest['options_page']]
    required.extend(script for entry in manifest['content_scripts']for script in entry['js'])
    if not all(name in RUNTIME for name in required):raise ValueError('Runtime file list does not match manifest')
    if (ROOT/'LICENSE').exists()or(ROOT/'LICENSE.md').exists():raise ValueError('License was not selected for this release; confirm before adding one')
    if len(SOURCE)>100:raise ValueError('Source package exceeds beginner web upload file count guidance')

def archive(target,files):
    with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED)as package:
        for name in files:package.write(ROOT/name,name)
    with zipfile.ZipFile(target)as package:
        if 'manifest.json'not in package.namelist():raise ValueError('Manifest must be at ZIP root')
        if any(name.startswith('extension/')for name in package.namelist()):raise ValueError('Unexpected nested extension directory')
    return hashlib.sha256(target.read_bytes()).hexdigest()

def bundle(target,version):
    # Keep the embedded updater input private to the build. The loose files in
    # the public bundle come from that same snapshot, even if the tree changes.
    import runpy
    build=runpy.run_path(str(ROOT/'scripts/windows/build.py'))['build']
    with tempfile.TemporaryDirectory(prefix='yihao-package-',dir=target.parent) as directory:
        stage=Path(directory)
        payload=stage/f'YIHAO-Translator-v{version}.zip'
        digest=archive(payload,COMMON)
        exe=build(stage,version,COMMON,digest)
        final=stage/target.name
        with zipfile.ZipFile(payload) as source:
            with zipfile.ZipFile(final,'w',zipfile.ZIP_DEFLATED) as package:
                package.write(exe,exe.name)
                package.writestr('安装与更新.txt',f'''YIHAO 翻译器  v{version}

首次安装   打开 chrome://extensions，开启开发者模式，加载 {EXTENSION} 文件夹。
已有插件   Windows 用户运行 YIHAO-Updater.exe，核对原目录，点击“备份并更新”。
手动更新   把 {EXTENSION} 里面的文件和子文件夹复制到原插件目录，替换同名文件。

下载和替换文件还需应用：在 chrome://extensions 重新加载原扩展，再刷新 YouTube。
也可点击“更多选项”或扩展设置页的“重新加载插件”。旧面板没有按钮时，打开扩展程序选项使用新设置页按钮。请勿移除扩展。
右下角显示 v{version} 即已更新。'''.replace('\n','\r\n').encode('utf-8-sig'))
                for name in COMMON:package.writestr(f'{EXTENSION}/{name}',source.read(name))
            with zipfile.ZipFile(final) as package:
                expected={exe.name,'安装与更新.txt'}|{f'{EXTENSION}/{name}' for name in COMMON}
                if set(package.namelist())!=expected or len(package.namelist())!=len(expected) or package.testzip():
                    raise ValueError('Unexpected bundle layout')
                if package.read(exe.name)!=exe.read_bytes() or any(
                    package.read(f'{EXTENSION}/{n}')!=source.read(n) for n in COMMON):
                    raise ValueError('Updater and manual files do not match')
        final.replace(target)

def release_notes(version):
    """Reuse the two README video links and only the current changelog entry."""
    readme=(ROOT/'README.md').read_text(encoding='utf-8')
    videos=next((line for line in readme.splitlines() if '](https://chenyihao009.github.io/yihao-translator/)' in line),'')
    if '](https://chenyihao009.github.io/yihao-translator/?video=settings)' not in videos:
        raise ValueError('请在 README 最新版本下保留两条教程链接。')
    log=(ROOT/'RELEASE_NOTES.md').read_text(encoding='utf-8')
    match=re.search(r'^## v([\d.]+) · (\d{4}-\d{2}-\d{2})\n(.*?)(?=^## |\Z)',log,re.M|re.S)
    if not match or match[1]!=version or not match[3].strip():
        raise ValueError('需要与插件版本一致的最新更新说明。')
    return f'''{match[2]}

{videos}

{match[3].strip()}

下载下方的 **{DIST_NAME}**，选择“全部解压”。

首次安装请在 Chrome 加载 **{EXTENSION}** 文件夹。已有插件的 Windows 用户可运行 **YIHAO-Updater.exe**，核对原目录后点击“备份并更新”。工具未签名，也可把 **{EXTENSION}** 里面的文件和子文件夹复制到原插件目录并替换。

覆盖原目录后，在“更多选项”点击 **重新加载插件**。旧面板没有按钮时，进入 `chrome://extensions` → 原插件“详情” → “扩展程序选项”，点击新设置页下方的 **重新加载插件**，再回到 YouTube 刷新视频。也可直接使用原卡片的重载图标。保留原扩展和原目录，无需移除重装。
'''

def main():
    parser=argparse.ArgumentParser(description='制作普通用户安装包与GitHub源码包，无需密钥。')
    parser.add_argument('--output',type=Path,default=ROOT/'dist')
    parser.add_argument("--windows",action="store_true",help="构建统一发布包，含 Windows 更新工具与可直接加载的插件文件夹。")
    args=parser.parse_args();args.output.mkdir(parents=True,exist_ok=True)
    validate(SOURCE)
    version=json.loads((ROOT/'manifest.json').read_text(encoding='utf-8'))['version']
    package_version=json.loads((ROOT/'package.json').read_text(encoding='utf-8'))['version']
    if package_version!=version:raise ValueError('Version mismatch')
    notes=release_notes(version)
    source=args.output/f'YIHAO-Translator-GitHub-v{version}.zip'
    digest=archive(source,SOURCE)
    results=[{'filename':source.name,'files':len(SOURCE),'bytes':source.stat().st_size,'sha256':digest}]
    if args.windows:
        target=args.output.resolve()/DIST_NAME
        bundle(target,version)
        results.append({'filename':target.name,'bytes':target.stat().st_size,'sha256':hashlib.sha256(target.read_bytes()).hexdigest()})
    (args.output/'SHA256SUMS.txt').write_text(''.join(f"{item['sha256']}  {item['filename']}\n"for item in results),encoding='utf-8')
    (args.output/'GitHub-发布说明.md').write_text(notes,encoding='utf-8')
    print(json.dumps({'version':version,'release':DIST_NAME if args.windows else None,'no_private_files':True,'packages':results},ensure_ascii=False,indent=2))

if __name__=='__main__':main()
