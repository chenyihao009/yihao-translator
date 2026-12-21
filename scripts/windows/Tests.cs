using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Web.Script.Serialization;

namespace Yihao {
    // Compiled separately. The public updater has no silent update command.
    static class Tests {
        static void Assert(bool condition,string label) {
            if(!condition)throw new Exception(label);
        }
        static void Refuses(Action action,string label) {
            try { action(); } catch(IOException) { return; } catch(InvalidDataException) { return; }
            throw new Exception(label);
        }
        static void Make(string folder,string manifest,string version) {
            Directory.CreateDirectory(folder);
            File.WriteAllText(Path.Combine(folder,"manifest.json"),manifest.Replace(Embedded.Version,version));
            File.WriteAllText(Path.Combine(folder,"content.js"),"previous");
            File.WriteAllText(Path.Combine(folder,"service-worker.js"),"previous");
            File.WriteAllText(Path.Combine(folder,"personal.txt"),"untouched");
        }
        [STAThread]
        static void Main(string[] args) {
            try { TestBuild(args); }
            catch(Exception ex) {
                Console.OutputEncoding=System.Text.Encoding.UTF8;
                for(;ex!=null;ex=ex.InnerException) Console.Error.WriteLine(ex.GetType().Name+" "+ex.Message+" "+ex.StackTrace);
                Environment.ExitCode=1;
            }
        }
        static void TestBuild(string[] args) {
            var scratch=args[1];
            var update=Update.Open(Path.Combine(scratch,"Backups"));
            var zip=File.ReadAllBytes(args[0]);
            zip[42]^=1;
            Refuses(()=>new Update(zip,scratch),"bad archive accepted");
            string manifest;
            using(var archive=new ZipArchive(File.OpenRead(args[0]),ZipArchiveMode.Read))
            using(var reader=new StreamReader(archive.GetEntry("manifest.json").Open()))manifest=reader.ReadToEnd();
            var root=Path.Combine(scratch,"旧版本 空格","extension");
            var broken=Path.Combine(scratch,"unrelated");
            var later=Path.Combine(scratch,"newer");
            Make(root,manifest,"0.1.1");
            Make(broken,manifest.Replace("YIHAO","OTHER"),"0.1.1");
            Make(later,manifest,"10.0.0");
            Refuses(()=>Update.Inspect(broken),"unrelated folder");
            Refuses(()=>update.Apply(Update.Inspect(later)),"downgrade");
            Directory.CreateDirectory(Path.Combine(later,".git"));
            Refuses(()=>Update.Inspect(later),"developer folder");
            var prefs=Path.Combine(scratch,"Default","Secure Preferences");
            Directory.CreateDirectory(Path.GetDirectoryName(prefs));
            var mock=new {extensions=new {settings=new {
                first=new {path=root,location=4},same=new {path=root,location=8},
                wrong=new {path=broken,location=4},other=new {path="unknown",location=1}}}};
            File.WriteAllText(prefs,new JavaScriptSerializer().Serialize(mock));
            Directory.CreateDirectory(Path.Combine(scratch,"Profile 2"));
            File.WriteAllText(Path.Combine(scratch,"Profile 2","Preferences"),"{");
            var found=Update.Find(scratch);
            Assert(found.Count==1&&found[0].Root==root,"Chrome directory detection");
            var installed=found[0];
            var service=Path.Combine(root,"service-worker.js");
            using(File.Open(service,FileMode.Open,FileAccess.Read,FileShare.Read)) {
                Refuses(()=>update.Apply(installed),"locked file");
                Assert(update.LastBackup!=null,"rollback did not exercise writes");
            }
            Assert(File.ReadAllText(Path.Combine(root,"content.js"))=="previous"&&
                !File.Exists(Path.Combine(root,"core.js"))&&Update.Inspect(root).Version==installed.Version,"rollback");
            var backup=update.Apply(installed);
            Assert(Update.Inspect(root).Version==update.Version,"update");
            using(var archive=new ZipArchive(File.OpenRead(args[0]),ZipArchiveMode.Read))
                foreach(var entry in archive.Entries)
                    using(var stream=entry.Open())
                    using(var copy=new MemoryStream()) {
                        stream.CopyTo(copy);
                        Assert(copy.ToArray().SequenceEqual(File.ReadAllBytes(Path.Combine(root,entry.FullName))),"manual file mismatch");
                    }
            Assert(File.ReadAllText(Path.Combine(backup,"content.js"))=="previous","backup");
            Assert(File.ReadAllText(Path.Combine(root,"personal.txt"))=="untouched","unrelated file");
            Assert(!File.Exists(Path.Combine(backup,"personal.txt")),"unrelated backup");
            Assert(update.Apply(Update.Inspect(root))==null,"same version");
            Refuses(()=>update.Apply(installed),"stale selection");
        }
    }
}
