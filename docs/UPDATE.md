# 更新 YIHAO 翻译器

**保留原扩展、原文件夹和同一个 Chrome 用户。** 这样通常能保留密钥、字幕样式和已有进度。请先等翻译结束或停止任务。首次安装请看[安装图解](../README.md)。

## Windows 自动替换

1. 运行 [YIHAO-Updater.exe](https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Updater.exe)，核对找到的原插件文件夹。找不到时，可把原文件夹拖到窗口里。
2. 点击 **备份并更新**。工具自带对应版本，不需要输入密钥。

工具未签名。如果 Windows 提示风险或更新不成功，可以直接用下面的 ZIP。

## 手动替换

1. [下载最新 ZIP](https://github.com/chenyihao009/yihao-translator/archive/refs/heads/main.zip) 并全部解压。打开能看到 `manifest.json` 的那一层。
2. 先复制一份原插件文件夹作备份。把新版文件夹**里面的文件和子文件夹**复制到原插件文件夹，选择替换同名文件。找不到原目录时，在扩展的“详细信息”里查看加载位置。

## 最后两步

1. 打开 `chrome://extensions`，保持右上角“开发者模式”开启。点 **YIHAO 翻译器卡片上的重新加载图标**，确认版本为 **0.1.13**。保留原来的卡片，无需重新添加。
2. 刷新 YouTube 视频页面。旧任务可点“继续翻译”。

自动更新工具在 `%LOCALAPPDATA%\YIHAO-Translator\Backups` 备份被覆盖的文件。需要回退时，把对应备份里的内容覆盖回原目录，再重新加载。
