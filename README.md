# 拾页阅读器

纯本地的 Electron TXT 阅读器，使用 React、TypeScript、Vite 和 SQLite。支持 UTF-8 / GB18030 编码预览、最近阅读、正文虚拟滚动、自动保存与段落恢复，以及全局字号、行距、浅深色设置。

## 开始使用

需要 Node.js 22.13 或更高版本（建议 24 LTS）。

```sh
npm ci
npx install-electron --no
npm run dev
```

Electron 45 的运行时需要单独安装。开发时前端热更新；修改主进程或 preload 后重新运行 `npm run dev`。

```sh
npm run build
npm start
```

打开 TXT 后先预览编码，再确认导入。原文件移动或删除后仍可从书架阅读；切换编码需确认重置进度。移除书籍只清除应用中的正文和记录，原始文件不变。

## 验证与打包

```sh
npm run check       # 类型检查、构建、Vitest、文档检查
npm run test:e2e    # Playwright 启动真实 Electron 窗口
npm run package    # 生成当前操作系统/架构的本地应用到 release/
```

桌面集成测试使用临时数据目录，文件选择对话框由测试替身返回真实夹具路径，正文解析、IPC、SQLite 和界面均使用真实实现。存储失败测试通过 SQLite 触发器模拟，不影响个人书架。测试需要可用的桌面会话。

打包使用 `@electron/packager` 和 ASAR，SQLite 使用 Electron 内置的 `node:sqlite`，无需重建第三方原生驱动。可以用 `ELECTRON_ZIP_DIR` 指向已缓存的官方 Electron ZIP 目录，供离线打包使用。当前只验证本机 macOS Apple Silicon；Windows、Intel Mac、签名、公证和正式安装器仍需各自验证，不能视为已发布版本。

## 本地数据与实现

数据库为 Electron `userData` 目录下的 `reader.sqlite`（macOS 默认 `~/Library/Application Support/ShiyeReader/`）。原始字节、正文副本、进度和设置都存入 SQLite；删除应用数据会丢失本地书架，首版没有云备份。

- `src/main/`：主窗口、文件对话框、存储工作线程和 SQLite 事务。
- `src/preload/`：有限的类型化 IPC 桥接；窗口开启 sandbox 和 contextIsolation。
- `src/shared/`：数据类型、严格解码、段落和字符进度规则。
- `src/renderer/`：React 书架、编码预览、虚拟阅读和设置。
- `tests/`：编码/存储/保存队列单元测试与 Electron 集成测试。

[产品设计](docs/product-design.md) · [技术设计](docs/technical-design.md)

## 提交与代码审查

项目仓库：[wdan740-hub/wdan-reader](https://github.com/wdan740-hub/wdan-reader)。

修改使用 `codex/` 前缀的分支。完成相关测试、运行 `npm run check` 和 `npm run test:e2e` 后提交并推送，通过面向 `main` 的 Pull Request 审查。具体约定见 [AGENTS.md](AGENTS.md)。

在 Codex 的「代码审查」插件中选择 PR，或粘贴 PR 链接，然后点击 **Review with Codex**。可以要求重点检查数据丢失、进度恢复、编码切换和 IPC 安全；逐项确认发现的问题后再修复和验证。

若要在 GitHub 评论区用 `@codex review` 触发云端审查，需要另行在 Codex 代码审查设置中启用该仓库。安装插件和启用云端自动审查是两个独立步骤。
