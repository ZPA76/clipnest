# 剪藏 ClipNest

剪藏是一款本地优先的 Windows 剪贴板管理器，用于保存文本、图片和文件复制记录，并将高频文本整理为常用内容。

![历史记录界面](docs/images/history.png)

## 主要功能

- 自动保存文本剪贴板历史，不自动上传任何内容。
- 将常用回复、地址、模板等文本加入“常用内容”。
- 自动归档复制的图片与文件。
- 支持关键词搜索、单条删除和分类清理。
- 双击或按 Enter，将记录粘贴回上一个窗口。
- 全局快捷键唤醒，默认 `Ctrl + Shift + V`，可在设置中修改。
- 支持 Windows 登录时自动启动。
- 最小化或关闭窗口后驻留系统托盘。

## 下载与安装

Windows 10/11 x64 用户建议从仓库的 **Releases** 页面下载：

| 文件 | 用途 |
| --- | --- |
| `ClipNest-1.0.1-x64-Setup.exe` | 安装版，创建桌面和开始菜单快捷方式 |
| `ClipNest-1.0.1-x64-Portable.exe` | 便携版，无需安装即可运行 |
| `ClipNest-1.0.1-SHA256SUMS.txt` | 安装包完整性校验值 |

本项目暂未购买商业代码签名证书，Windows SmartScreen 可能显示未知发布者提示。请只从项目 Releases 或作者提供的校验包下载，并核对 SHA-256。

## 使用方法

1. 启动剪藏后，在其他程序中正常复制文字、图片或文件。
2. 按 `Ctrl + Shift + V` 唤醒剪藏。
3. 单击记录右侧星标可加入或移出常用内容。
4. 双击记录，或选中记录后按 Enter，即可回填并粘贴到之前使用的窗口。
5. 在设置中调整唤醒快捷键、自动粘贴和开机启动。

![常用内容](docs/images/favorites.png)

![非文本内容](docs/images/nontext.png)

![设置](docs/images/settings.png)

## 数据与隐私

剪藏不包含账号、云同步、广告或遥测功能。剪贴板记录保存在当前 Windows 用户的本地数据目录中，可通过“设置 > 数据目录”直接打开。

剪贴板可能包含密码、令牌或个人信息。本软件不会自动加密历史记录，请定期清理不再需要的敏感内容。详见 [PRIVACY.md](PRIVACY.md)。

## 从源码构建

环境要求：

- Windows 10/11 x64
- Node.js 24 或兼容版本
- Windows 自带的 .NET Framework 4.x C# 编译器

```powershell
npm install
npm test
npm run test:e2e
npm run build
```

构建结果位于 `release/`：安装版、便携版和解包测试目录会同时生成。

## 项目结构

```text
src/main/       Electron 主进程、剪贴板监听与本地存储
src/renderer/   桌面界面
native/         Windows 原生窗口恢复与粘贴助手源码
assets/         应用与托盘图标
scripts/        构建和自动化验证脚本
tests/          单元测试与粘贴目标测试程序
docs/           发布截图和平台发布说明
```

## 版本记录

参见 [CHANGELOG.md](CHANGELOG.md)。

## 许可

当前版本保留全部权利。公开源代码不等于自动允许复制、修改或再发布；如后续决定采用 MIT、Apache-2.0 等开源许可证，应单独替换 [LICENSE](LICENSE)。

