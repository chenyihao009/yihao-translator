"""Windows release helper. Called by scripts/package.py --windows."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import tempfile

HERE=Path(__file__).resolve().parent

def build(output, version, files, digest):
    compiler=Path(os.environ['SystemRoot'])/'Microsoft.NET/Framework/v4.0.30319/csc.exe'
    payload=output/f'YIHAO-Translator-v{version}.zip'
    target=output/'YIHAO-Updater.exe'
    with tempfile.TemporaryDirectory(prefix='yihao-build-') as directory:
        stage=Path(directory)
        config=stage/'Embedded.cs'
        names=',\n'.join(json.dumps(name,ensure_ascii=False) for name in files)
        config.write_text(f'''using System.Reflection;
[assembly:AssemblyTitle("YIHAO 翻译器更新工具")]
[assembly:AssemblyProduct("YIHAO 翻译器")]
[assembly:AssemblyVersion("{version}")]
[assembly:AssemblyFileVersion("{version}.0")]
namespace Yihao {{
    static class Embedded {{
        internal const string Version="{version}";
        internal const string Hash="{digest}";
        internal static readonly string[] Files={{ {names} }};
    }}
}}
''',encoding='utf-8-sig')
        command=[str(compiler),'/nologo','/utf8output','/codepage:65001','/optimize+','/platform:anycpu',
                 '/r:System.Core.dll,System.IO.Compression.dll,System.Web.Extensions.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Runtime.Serialization.dll',
                 '/win32manifest:'+str(HERE/'app.manifest'),'/resource:'+str(payload)+',yihao.zip']
        sources=[str(config),str(HERE/'Update.cs'),str(HERE/'Window.cs')]
        exe=stage/target.name
        subprocess.run(command+['/target:winexe','/out:'+str(exe)]+sources,check=True,cwd=stage)
        tests=stage/'Tests.exe'
        subprocess.run(command+['/target:exe','/main:Yihao.Tests','/out:'+str(tests)]+sources+[str(HERE/'Tests.cs')],check=True,cwd=stage)
        subprocess.run([str(tests),str(payload),str(stage)],cwd=stage,check=True,timeout=60)
        shutil.copyfile(exe,target)
    return target
