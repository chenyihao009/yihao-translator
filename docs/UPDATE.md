# 更新 YIHAO 翻译器

[▶ 常用设置与更新（33 秒）](https://chenyihao009.github.io/yihao-translator/?video=settings)　点「用 Windows 工具更新」或「手动覆盖旧文件」，直接看对应步骤。

[下载 YIHAO-Translator.zip](https://github.com/chenyihao009/yihao-translator/releases/latest/download/YIHAO-Translator.zip)，选择 **全部解压**。若已从插件下载，直接解压即可。

**保留原扩展、原文件夹和同一个 Chrome 用户。** 这样通常能保留密钥、样式和翻译进度。请先等待翻译结束或停止任务。

## Windows 更新

双击 `YIHAO-Updater.exe`，核对原来的插件文件夹，点击 **备份并更新**。找不到时，可把原插件文件夹拖到窗口里。

## 自动更新失败时

工具未签名。若 Windows 拦截、自动更新失败或使用其他系统，可以直接手动更新，**无需重新下载**。

1. 打开刚才解压出来的 `YIHAO-Extension`。找到原来加载的插件文件夹，可在 Chrome 扩展详情查看路径。
2. 备份原文件夹。把新版文件夹**里面的所有文件和子文件夹**复制到原文件夹，替换同名文件。两边的 `manifest.json` 应该重合。

## 最后两步

1. 打开 `chrome://extensions`，保持开发者模式开启，点击原卡片的 **重新加载** 图标。
2. 刷新 YouTube 视频，打开翻译器。右下角看到 **v0.1.15** 就更新好了。

自动更新工具会把被覆盖的文件备份到 `%LOCALAPPDATA%\YIHAO-Translator\Backups`。
