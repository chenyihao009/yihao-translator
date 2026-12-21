# 发布到 GitHub

1. 修改 manifest.json、package.json、设置页与帮助页的版本号。README 顶部保留可点击的下载横幅，下方只展示最新版本、日期和 1 至 3 条简短更新。分隔线下保留两条视频链接，图文教程按需展开。安装截图放在 INSTALL.md，更新历史写入 RELEASE_NOTES.md。
2. 在 Windows 运行 `node scripts/check.mjs`、`node --test` 和 `python scripts/package.py --windows`。检查 dist 中的 YIHAO-Translator.zip。解压后应有 YIHAO-Extension 文件夹、YIHAO-Updater.exe 和安装与更新.txt。
3. 提交已验证的源码到 main。使用网页时，可解压 YIHAO-Translator-GitHub-v0.1.14.zip，上传其中的源码。不要上传个人配置、浏览器资料或整个工作区。
4. 在 Releases 创建正式版 v0.1.14，选择本次提交。正文用打包生成的 `dist/GitHub-发布说明.md`，包含视频链接、本次更新摘要和安装说明。**只上传 YIHAO-Translator.zip 一个附件**，保留文件名并设为最新版。
5. 从[统一下载入口](https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Translator.zip)重新下载，对照 SHA256SUMS.txt 和[更新说明](UPDATE.md)检查。插件根据 main 的 manifest.json 判断是否有更新。

## 每次发布都检查视频

- 在首页和最新版 Release 分别打开[新手教程](https://chenyihao009.github.io/yihao-translator/)与[常用设置和更新](https://chenyihao009.github.io/yihao-translator/?video=settings)，确认能播放、有声音、能跳转，下载按钮仍指向最新 ZIP。
- GitHub Pages 从本仓库 `gh-pages` 分支根目录发布。操作没变时保留原教程和演示版本。安装、密钥、翻译或更新步骤改变时，同步更新对应视频、预览图、章节时间和演示版本，沿用两个网页地址。时长改变时也要更新首页和说明里的时长。
- 在单独目录用 `git worktree add ../yihao-video gh-pages` 检出视频分支。新电脑可先运行 `git fetch origin gh-pages`。新手片文件名为 `start.mp4`、`start.jpg`，补充片为 `settings.mp4`、`settings.jpg`，播放页面为 `index.html`。保留 `.nojekyll`，提交并推送到 `gh-pages` 后检查线上播放。
- 录制时使用演示数据，检查画面和配音中没有私人信息。视频和剪辑素材不放进插件安装包。
