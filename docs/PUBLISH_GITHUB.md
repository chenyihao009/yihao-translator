# 发布到 GitHub

1. 在仓库根目录同步修改 manifest.json、package.json、设置页、帮助页和说明中的版本。README 下载标题下只显示最新版和日期，更新历史写入 RELEASE_NOTES.md。
2. 在 Windows 运行 `node scripts/check.mjs`、`node --test` 和 `python scripts/package.py --windows`。在临时目录试用安装包与更新工具。
3. 提交已验证的源码到 main。若使用网页上传，解压 `YIHAO-Translator-GitHub-v0.1.13.zip` 并上传里面的文件。不要上传私人配置、浏览器资料或整个工作区。
4. 在 Releases 新建正式版本，选择本次提交，新建标签 `v0.1.13`，标题填“v0.1.13 · YIHAO 翻译器”。只填写当前版本的更新摘要。上传 `YIHAO-Translator-v0.1.13.zip` 和 `YIHAO-Updater.exe` 两个附件，设为最新版并发布。
5. 重新下载两个附件并核对 SHA256SUMS.txt。检查主页两个下载链接和[更新说明](UPDATE.md)。

扩展读取 main 分支的 manifest.json 检查新版。Windows 下载地址指向最新正式 Release 中同名的 EXE。每次发布都要重新构建并附上对应版本的工具。
