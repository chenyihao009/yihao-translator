using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Yihao {
    static class Program {
        [STAThread]
        static void Main() {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool first;
            using(var gate=new Mutex(true,@"Local\YIHAO-Translator-Update",out first)) {
                if(!first) { MessageBox.Show("更新工具已打开，请回到原窗口。","YIHAO 翻译器"); return; }
                try {
                    string local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    var update=Update.Open(Path.Combine(local,"YIHAO-Translator","Backups"));
                    Application.Run(new Window(update,Path.Combine(local,"Google","Chrome","User Data")));
                } catch(Exception) {
                    MessageBox.Show("更新工具无法启动。请把同一包内 YIHAO-Extension 文件夹里的内容复制到原插件目录，替换同名文件。","YIHAO 翻译器");
                }
            }
        }
    }

    sealed class Window : Form {
        static readonly Color Ink=Color.FromArgb(26,48,36),Green=Color.FromArgb(33,88,62);
        static readonly Color Muted=Color.FromArgb(75,99,86),Paper=Color.FromArgb(247,249,246);
        readonly Update update;
        readonly ComboBox paths=new ComboBox();
        readonly Label heading,tip,info,detail,address,next;
        const string ExtensionsUrl="chrome://extensions";
        readonly Button browse,primary,export,backup;
        readonly ToolTip tooltip=new ToolTip();
        bool busy,done;

        Label TextAt(string text,int x,int y,int w,int h,float size,Color color,bool bold=false) {
            var label=new Label {Text=text,ForeColor=color,BackColor=Color.Transparent,UseMnemonic=false,
                Font=new Font("Microsoft YaHei UI",size,bold?FontStyle.Bold:FontStyle.Regular)};
            label.SetBounds(x,y,w,h); Controls.Add(label); return label;
        }
        Button ActionAt(string text,int x,int y,int w,int h,bool strong=false) {
            var button=new Button {Text=text,FlatStyle=FlatStyle.Flat,Cursor=Cursors.Hand,UseVisualStyleBackColor=false,
                ForeColor=strong?Color.White:Green,BackColor=strong?Green:Color.White,
                Font=new Font("Microsoft YaHei UI",strong?10:9,FontStyle.Bold)};
            button.FlatAppearance.BorderSize=strong?0:1;button.FlatAppearance.BorderColor=Color.FromArgb(196,211,199);
            button.FlatAppearance.MouseOverBackColor=strong?Color.FromArgb(29,73,51):Color.FromArgb(235,243,235);
            button.SetBounds(x,y,w,h); Controls.Add(button);return button;
        }
        internal Window(Update updater,string chrome) {
            update=updater;
            Text="YIHAO 翻译器  ·  Windows 更新工具";
            SuspendLayout();
            AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;
            ClientSize=new Size(560,382);BackColor=Paper;FormBorderStyle=FormBorderStyle.FixedSingle;
            StartPosition=FormStartPosition.CenterScreen;MaximizeBox=false;ShowIcon=false;
            Font=new Font("Microsoft YaHei UI",9);
            TextAt("YIHAO  翻译器",28,23,250,23,10,Green,true);
            var version=TextAt("v"+update.Version,342,23,188,22,10,Green,true);
            version.TextAlign=ContentAlignment.TopRight;
            heading=TextAt("更新已有插件",27,57,502,39,17,Ink,true);
            tip=TextAt("请先等翻译结束。保留原扩展和原目录，通常无需重填密钥。",29,104,504,26,9.5f,Muted);
            info=TextAt("正在查找 Chrome 加载的插件文件夹…",29,148,503,23,9.5f,Ink,true);
            paths.SetBounds(31,180,388,32);paths.Font=new Font("Microsoft YaHei UI",10);
            paths.AccessibleName="原插件文件夹";paths.DropDownStyle=ComboBoxStyle.DropDownList;
            paths.IntegralHeight=false;paths.DropDownHeight=122;paths.Enabled=false;
            paths.SelectedIndexChanged+=(s,e)=>SelectPath();
            Controls.Add(paths);
            browse=ActionAt("选择文件夹",431,178,98,31);browse.Enabled=false;browse.Click+=(s,e)=>Browse();
            detail=TextAt("也可以把原插件文件夹拖到窗口里。",29,222,503,47,9,Muted);
            address=TextAt(ExtensionsUrl,29,179,503,30,12,Green,true);
            next=TextAt("2    回到 YouTube，刷新视频页面",29,245,503,24,9.5f,Ink,true);
            address.Visible=next.Visible=false;
            primary=ActionAt("备份并更新",31,276,498,44,true);
            primary.Enabled=false;primary.Click+=async(s,e)=>await ApplySelection();
            export=ActionAt("打开插件文件夹",31,335,180,31);
            export.Click+=(s,e)=>{
                if(!done){OpenFolder();return;}
                try { Clipboard.SetText(ExtensionsUrl);export.Text="地址已复制"; }
                catch {export.Text="请手动输入上方地址";}
            };
            backup=ActionAt("查看备份位置",398,335,131,31);backup.Visible=false;
            backup.Click+=(s,e)=>MessageBox.Show(this,update.LastBackup+"\n\n按 Ctrl+C 可复制这个窗口的内容。","备份位置");
            AllowDrop=true;
            DragEnter+=(s,e)=>{if(!busy&&!done&&browse.Enabled&&e.Data.GetDataPresent(DataFormats.FileDrop)) e.Effect=DragDropEffects.Copy;};
            DragDrop+=(s,e)=>{
                if(!busy&&!done&&browse.Enabled) {
                    var items=e.Data.GetData(DataFormats.FileDrop) as string[];
                    if(items!=null&&items.Length==1) Pick(items[0]);
                }
            };
            FormClosing+=(s,e)=>{if(busy) e.Cancel=true;};
            ResumeLayout();
            if(chrome!=null) Shown+=async(s,e)=>{
                var found=await Task.Run(()=>Yihao.Update.Find(chrome));
                if(!IsDisposed) ShowPaths(found);
            };
        }
        internal void ShowPaths(List<Install> found) {
            foreach(var item in found) paths.Items.Add(item);
            browse.Enabled=true; paths.Enabled=paths.Items.Count>0;
            if(found.Count==1) paths.SelectedIndex=0;
            else {
                info.Text=found.Count==0?"未找到旧版。首次安装请加载 YIHAO-Extension 文件夹。":"找到多份插件，请选择当前使用的文件夹";
                detail.Text="更新时请选原来的文件夹。可在 chrome://extensions 的扩展详情中\n查看加载位置，也可以把原文件夹拖到此处。";
            }
        }
        void SelectPath() {
            var item=paths.SelectedItem as Install;
            primary.Enabled=false;
            if(item==null) return;
            tooltip.SetToolTip(paths,item.Root);
            info.Text="原插件文件夹";
            detail.ForeColor=Muted;
            if(item.Version>=update.Version) {
                detail.Text=item.Version==update.Version?"文件已是 v"+update.Version+"。请打开 Chrome 扩展详情 → 扩展程序选项，\n点击页面下方的“重新加载插件”，再刷新 YouTube。":
                    "此目录的版本为 v"+item.Version+"，比更新包新，已阻止降级。";
                return;
            }
            info.Text="原插件文件夹     ·     v"+item.Version+"   →   v"+update.Version;
            detail.Text="请核对位置。更新前会备份同名文件，只替换插件文件。\n工具不会要求输入 API Key。";
            primary.Enabled=true;
        }
        void Browse() {
            using(var dialog=new FolderBrowserDialog{Description="选择 Chrome 原来加载的 YIHAO 翻译器文件夹",ShowNewFolderButton=false}) {
                if(dialog.ShowDialog(this)==DialogResult.OK) Pick(dialog.SelectedPath);
            }
        }
        internal void Pick(string path) {
            try {
                var item=Yihao.Update.Inspect(path);
                paths.Enabled=true;paths.SelectedIndex=paths.Items.Add(item);
            } catch(Exception ex) {
                paths.SelectedIndex=-1;primary.Enabled=false;
                info.Text="请选择原插件文件夹";
                detail.Text=ex is InvalidDataException?ex.Message:"无法使用这个位置，可用包内的 YIHAO-Extension 手动更新。";
                detail.ForeColor=Color.SaddleBrown;
            }
        }
        internal async Task ApplySelection() {
            if(busy) return;
            if(done) { Close(); return; }
            var current=paths.SelectedItem as Install;
            if(current==null||!primary.Enabled) return;
            busy=true;primary.Text="正在备份和替换…";
            primary.Enabled=browse.Enabled=paths.Enabled=export.Enabled=backup.Enabled=false;
            try {
                await Task.Run(()=>update.Apply(current));
            } catch(Exception ex) {
                browse.Enabled=paths.Enabled=primary.Enabled=true;
                primary.Text="重新尝试";
                detail.ForeColor=Color.SaddleBrown;
                detail.Text=ex is IOException && ex.InnerException!=null?ex.Message:"更新失败。请将 YIHAO-Extension 里的文件和子文件夹复制到原目录，替换同名文件。";
                return;
            } finally {
                backup.Visible=update.LastBackup!=null;backup.Enabled=export.Enabled=true;busy=false;
            }
            done=true;
            heading.Text="文件已更新，再完成两步";
            tip.Text="请在原来的 Chrome 用户中操作，保留原扩展。";
            info.Text="1    在 Chrome 地址栏打开以下地址";
            paths.Visible=browse.Visible=false;
            detail.ForeColor=Muted;
            detail.Height=info.Height;
            detail.Text="原插件详情 → 扩展程序选项 → 重新加载插件。确认版本为 v"+update.Version+"。";
            address.Visible=next.Visible=true;
            primary.Text="完成";primary.Enabled=true;
            export.Text="复制扩展管理页地址";
        }
        void OpenFolder() {
            try {
                var folder=Yihao.Update.Inspect(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"YIHAO-Extension"));
                if(folder.Version!=update.Version)throw new InvalidDataException();
                var explorer=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe");
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(explorer,"\""+folder.Root+"\""){UseShellExecute=false});
            } catch {
                detail.Text="请先完整解压下载包，再打开里面的 YIHAO-Extension 文件夹。";
            }
        }
    }
}
