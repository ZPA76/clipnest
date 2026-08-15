# GitHub 发布清单

## 仓库中上传

将源码包解压后上传整个项目，但不要上传以下目录：

- `node_modules/`
- `release/`
- `test-artifacts/`

仓库首页需要保留：

- `README.md`
- `LICENSE`
- `CHANGELOG.md`
- `PRIVACY.md`
- `package.json` 与 `package-lock.json`
- `src/`、`native/`、`assets/`、`scripts/`、`tests/`、`docs/`

## Release 中上传

1. 在仓库主页打开 `Releases`。
2. 创建标签 `v1.2.0`，标题填写 `剪藏 ClipNest 1.2.0`。
3. 将 `docs/RELEASE_NOTES_v1.2.0.md` 内容粘贴到版本说明。
4. 上传以下三个文件：

```text
ClipNest-1.2.0-x64-Setup.exe
ClipNest-1.2.0-x64-Portable.exe
ClipNest-1.2.0-SHA256SUMS.txt
```

5. 检查版本号、附件和说明后再发布。

GitHub 官方建议使用 Release 分发可执行文件，而源码快照会由 GitHub 按标签自动生成。

官方说明：<https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository>
