# 发布到 GitHub

1. 修改 manifest.json、package.json、设置页、帮助页与相关文档中的版本号。README 下载链接下仅保留最新日期和版本，更新历史写入 RELEASE_NOTES.md。面板右下角自动读取 manifest.json。
2. 在 Windows 运行 `node scripts/check.mjs`、`node --test` 和 `python scripts/package.py --windows`。检查 dist 中的 YIHAO-Translator.zip。解压后应有 YIHAO-Extension 文件夹、YIHAO-Updater.exe 和安装与更新.txt。
3. 提交已验证的源码到 main。使用网页时，可解压 YIHAO-Translator-GitHub-v0.1.14.zip，上传其中的源码。不要上传个人配置、浏览器资料或整个工作区。
4. 在 Releases 创建正式版 v0.1.14，选择本次提交，只写当前更新摘要。**只上传 YIHAO-Translator.zip 一个附件**，保留文件名并设为最新版。
5. 从[统一下载入口](https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Translator.zip)重新下载，对照 SHA256SUMS.txt 和[更新说明](UPDATE.md)检查。插件根据 main 的 manifest.json 判断是否有更新。
