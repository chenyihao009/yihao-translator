using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Yihao {
    // Only bind the unpacked extension locations, never Chrome extension data.
    [DataContract] sealed class ChromePrefs {
        [DataMember(Name="extensions")] public ExtensionPrefs Extensions { get; set; }
    }
    [DataContract] sealed class ExtensionPrefs {
        [DataMember(Name="settings")] public Dictionary<string,ChromePath> Settings { get; set; }
    }
    [DataContract] sealed class ChromePath {
        [DataMember(Name="path")] public string Path { get; set; }
        [DataMember(Name="location")] public int Location { get; set; }
    }
    sealed class Install {
        public readonly string Root;
        public readonly Version Version;
        public Install(string path, Version v) { Root=path; Version=v; }
        public override string ToString() { return Root; }
    }
    sealed class Update {
        static readonly StringComparer Paths=StringComparer.OrdinalIgnoreCase;
        static readonly Encoding Utf8=new UTF8Encoding(false,true);
        readonly byte[] zip;
        readonly Dictionary<string,byte[]> files=new Dictionary<string,byte[]>(Paths);
        readonly string backups;
        public readonly Version Version;
        public string LastBackup { get; private set; }

        public static Update Open(string backupFolder) {
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("yihao.zip"))
            using(var buffer=new MemoryStream()) {
                stream.CopyTo(buffer);
                return new Update(buffer.ToArray(),backupFolder);
            }
        }
        internal Update(byte[] bytes,string backupFolder) {
            using(var sha=SHA256.Create()) {
                var actual=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
                if(actual!=Embedded.Hash) throw new InvalidDataException("更新包校验失败，请重新下载。");
            }
            zip=bytes;
            backups=backupFolder;
            using(var archive=new ZipArchive(new MemoryStream(zip),ZipArchiveMode.Read)) {
                foreach(var entry in archive.Entries) {
                    string name=entry.FullName;
                    if(!Embedded.Files.Contains(name)||entry.Length>32*1024*1024) throw new InvalidDataException("更新包文件不匹配。");
                    using(var stream=entry.Open())
                    using(var data=new MemoryStream()) {
                        stream.CopyTo(data);
                        files.Add(name,data.ToArray());
                    }
                }
            }
            if(files.Count!=Embedded.Files.Length) throw new InvalidDataException("更新包缺少文件。");
            Version=ReadVersion(Utf8.GetString(files["manifest.json"]));
            if(Version.ToString()!=Embedded.Version) throw new InvalidDataException("安装包版本不匹配。");
        }

        static Version ReadVersion(string text) {
            var json=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(text.TrimStart('\uFEFF'));
            string name=(string)json["name"];
            var background=(Dictionary<string,object>)json["background"];
            var hosts=(System.Collections.IList)json["host_permissions"];
            if((int)json["manifest_version"]!=3 ||
               !(name=="YIHAO 翻译器 · YouTube 双语字幕" || name=="整句中文字幕 · YouTube") ||
               (string)background["service_worker"]!="service-worker.js" || (string)json["options_page"]!="settings.html" ||
               !hosts.Contains("https://www.youtube.com/*") || !hosts.Contains("https://api.deepseek.com/*"))
                throw new InvalidDataException("请选择 YIHAO 翻译器原来的文件夹。");
            return Version.Parse((string)json["version"]);
        }

        static void CheckPath(string path) {
            if(path.Length<3 || path[1]!=':' || path[2]!='\\' || path.IndexOf(':',2)>=0 ||
               !String.Equals(path,Path.GetFullPath(path),StringComparison.OrdinalIgnoreCase))
                throw new IOException("请选择本机的完整文件夹路径。");
            var drive=new DriveInfo(path.Substring(0,3));
            if(drive.DriveType!=DriveType.Fixed && drive.DriveType!=DriveType.Removable)
                throw new IOException("请选择本机磁盘中的插件文件夹。");
            for(string p=path;p!=null;p=Path.GetDirectoryName(p)) {
                try {
                    if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)
                        throw new IOException("路径包含链接或重定向，请使用手动更新。");
                } catch(FileNotFoundException) { } catch(DirectoryNotFoundException) { }
            }
        }

        public static Install Inspect(string path) {
            path=path.TrimEnd('\\');
            CheckPath(path);
            var manifest=Path.Combine(path,"manifest.json");
            CheckPath(manifest);
            var info=new FileInfo(manifest);
            if(!info.Exists||info.Length>128*1024||!File.Exists(Path.Combine(path,"service-worker.js"))||
               !File.Exists(Path.Combine(path,"content.js")))
                throw new InvalidDataException("请选择能直接看到 manifest.json 的原插件文件夹。");
            if(Directory.Exists(Path.Combine(path,".git"))||File.Exists(Path.Combine(path,".git")))
                throw new InvalidDataException("这是开发仓库，请使用 Git 更新，避免覆盖本地修改。");
            try { return new Install(path,ReadVersion(File.ReadAllText(manifest,Utf8))); }
            catch(Exception ex) { throw new InvalidDataException("未识别到 YIHAO 翻译器，请核对原目录。",ex); }
        }

        static List<ChromePath> Locations(string file) {
            CheckPath(file);
            var info=new FileInfo(file);
            if(!info.Exists||info.Length>32*1024*1024) return new List<ChromePath>();
            var reader=new DataContractJsonSerializer(typeof(ChromePrefs),
                new DataContractJsonSerializerSettings{UseSimpleDictionaryFormat=true});
            using(var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)) {
                var prefs=(ChromePrefs)reader.ReadObject(stream);
                if(prefs!=null&&prefs.Extensions!=null&&prefs.Extensions.Settings!=null)
                    return prefs.Extensions.Settings.Values.ToList();
            }
            return new List<ChromePath>();
        }
        public static List<Install> Find(string chrome) {
            var result=new List<Install>();
            var seen=new HashSet<string>(Paths);
            string[] dirs;
            try { CheckPath(chrome); dirs=Directory.GetDirectories(chrome); }
            catch(Exception) { return result; }
            foreach(var dir in dirs) {
                var profile=Path.GetFileName(dir);
                if(profile!="Default"&&!profile.StartsWith("Profile ",StringComparison.Ordinal)) continue;
                foreach(var name in new[]{"Secure Preferences","Preferences"}) {
                    List<ChromePath> locations;
                    try { locations=Locations(Path.Combine(dir,name)); }
                    catch(Exception) { continue; } // Chrome may be writing preferences.
                    foreach(var item in locations) {
                        if(item==null||(item.Location!=4&&item.Location!=8)||String.IsNullOrEmpty(item.Path)) continue;
                        try {
                            var install=Inspect(item.Path);
                            if(seen.Add(install.Root)) result.Add(install);
                        } catch(Exception) { } // Missing or unrelated unpacked extension.
                    }
                }
            }
            return result;
        }
        public void SaveZip(string path) {
            using(var stream=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)) stream.Write(zip,0,zip.Length);
        }
        static void Put(string path,byte[] content,bool replace) {
            CheckPath(path);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            var temp=Path.Combine(Path.GetDirectoryName(path),".yihao-"+Guid.NewGuid().ToString("N")+".tmp");
            bool created=false;
            try {
                using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    created=true; stream.Write(content,0,content.Length); stream.Flush(true);
                }
                if(replace) File.Replace(temp,path,null);
                else File.Move(temp,path);
                created=false;
            } finally { if(created) File.Delete(temp); }
        }
        public string Apply(Install selected) {
            LastBackup=null;
            var installed=Inspect(selected.Root);
            if(installed.Version!=selected.Version) throw new IOException("原目录的版本已变化，请重新打开更新工具。");
            if(installed.Version>Version) throw new IOException("已安装的版本更新，不能降级。");
            if(installed.Version==Version) return null;
            var root=installed.Root;
            var order=files.Keys.OrderBy(n=>n=="manifest.json"?1:0).ToList();
            var backup=Path.Combine(backups,DateTime.Now.ToString("yyyyMMdd-HHmmss")+"-v"+installed.Version+"-"+Guid.NewGuid().ToString("N").Substring(0,8));
            CheckPath(backup);
            if(backup.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase)) throw new IOException("备份目录不能在插件目录内。");
            // Preflight all targets and back up only files this release replaces.
            var existed=new HashSet<string>(Paths);
            var changed=new List<string>();
            foreach(var name in order) {
                string target=Path.Combine(root,name.Replace('/','\\'));
                CheckPath(target);
                if(Directory.Exists(target)) throw new IOException("文件名和已有文件夹冲突，未更新。");
                if(File.Exists(target)) {
                    var info=new FileInfo(target);
                    if(info.IsReadOnly||info.Length>32*1024*1024) throw new IOException("原文件只读或异常，未更新。");
                    existed.Add(name);
                }
            }
            foreach(var name in existed) {
                var copy=Path.Combine(backup,name.Replace('/','\\'));
                CheckPath(copy);
                Directory.CreateDirectory(Path.GetDirectoryName(copy));
                File.Copy(Path.Combine(root,name),copy,false);
            }
            LastBackup=backup;
            try {
                foreach(var name in order) {
                    var path=Path.Combine(root,name.Replace('/','\\'));
                    Put(path,files[name],existed.Contains(name));
                    changed.Add(name);
                    if(!File.ReadAllBytes(path).SequenceEqual(files[name])) throw new IOException("文件校验失败。");
                }
                if(Inspect(root).Version!=Version) throw new IOException("版本校验失败。");
                return backup;
            } catch(Exception ex) {
                bool restored=true;
                changed.Reverse();
                foreach(var name in changed) {
                    try {
                        var target=Path.Combine(root,name.Replace('/','\\'));
                        CheckPath(target);
                        if(existed.Contains(name)) Put(target,File.ReadAllBytes(Path.Combine(backup,name)),true);
                        else File.Delete(target);
                    } catch(Exception) { restored=false; }
                }
                throw new IOException(restored?"替换失败，已回退。请关闭占用文件的程序后重试，或使用 ZIP。":
                    "回退未完成。请先查看备份，恢复原文件或使用 ZIP 覆盖。",ex);
            }
        }
    }
}
