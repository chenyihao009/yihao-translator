# [⬇ 下载 YIHAO 翻译器（ZIP）](https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Translator.zip)

**最新版本 v0.1.14** · 2026-12-21 · [如何更新](docs/UPDATE.md)

**[▶ 新手视频教程（2 分钟）](https://chenyihao009.github.io/yihao-translator/)**　·　[常用设置与更新（33 秒）](https://chenyihao009.github.io/yihao-translator/?video=settings)

面板右下角可以查看版本号。新装和更新共用一个 ZIP，内含 Windows 更新工具和完整插件文件。

YouTube 整句双语字幕 · 电脑版 Chrome 116+ · 自备 DeepSeek API Key，按用量付费。

## ① 下载并解压

点击上方链接，选择“全部解压”。**首次安装**请保留 `YIHAO-Extension` 文件夹，按下图加载。

**已有插件**可运行 `YIHAO-Updater.exe` 更新。工具未签名，无法运行时直接用同一包里的文件[手动覆盖原目录](docs/UPDATE.md)，无需再次下载。

![文件夹结构示意：选择直接包含manifest.json的文件夹](docs/assets/install-folder.svg)

## ② 加载到 Chrome

地址栏输入 `chrome://extensions` → 开启右上角“开发者模式” → 点击左上角“加载…”按钮，选择 `YIHAO-Extension` 文件夹。

![Chrome扩展管理页实拍：先开启开发者模式，再点击加载按钮](docs/assets/chrome-install.png)

## ③ 保存自己的密钥

打开 YouTube 视频并刷新，点击右侧 **YIHAO 翻译器 → 开始翻译**。首次会打开下图，填入自己的 DeepSeek 密钥，点击“保存密钥”。[不会创建密钥？点这里](docs/API_KEY.md)

![首次设置：填写自己的DeepSeek密钥并点击保存密钥](docs/assets/settings-page.png)

## ④ 回到视频，开始翻译

回到视频点击 **开始翻译**，3 分钟以内的视频默认直接翻译，较长视频先预读全文。暂时不用时，关闭标题旁的 **启用翻译**。字号和背景在“字幕样式”里调整。

打开有旧字幕的视频时，插件会在前台自动检查一次。疑似粘连、过长或残缺的片段可能调用 DeepSeek，按用量计费。

![YIHAO翻译器面板：开始翻译、字幕样式、快速翻译和更多选项](docs/assets/main-panel.png)

测试版：自动获取字幕仍在验证，失败时可[导入原字幕](docs/INSTALL.md#自动获取失败时导入对应字幕)；无字幕视频暂不支持。

[更新日志](RELEASE_NOTES.md) · [常见问题](docs/FAQ.md) · [更新方法](docs/UPDATE.md) · [隐私说明](docs/PRIVACY.md) · [许可状态](NOTICE.md)
