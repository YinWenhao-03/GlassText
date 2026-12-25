# yinwenhao.top / GlassText

`glasstext/` 为个人网站下载页源码，部署到 `https://yinwenhao.top/glasstext/`。沿用现有服务器和网站，不迁移托管。

发布完成后，将已确认的 GitHub release 元数据（tag_name、html_url、draft、prerelease、assets 的 name/state/size/browser_download_url）写到 `glasstext/latest.json`。更新客户端只接受官方仓库对应版本的 ZIP 地址；元数据不包含阅读内容。

仅在 Mac 与 Windows 构建、自检和发布都通过、附件确实存在后更新页面及版本信息。部署前备份网站原主页并校验其 SHA-256，避免覆盖同时发生的修改；主页新增 `/glasstext/` 链接，其余内容保持原样。
