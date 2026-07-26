# 参与 BlueTidy 开发

BlueTidy 会移动和删除真实文件。提交代码时，正确处理失败路径比增加一个按钮更重要。

## 开始之前

- Bug 和功能建议请先搜索现有 Issue。
- 大范围界面重构、迁移协议变化或新的清理规则，先开 Issue 说明边界和回滚方案。
- 安全问题不要提交公开 Issue，请按 [安全策略](SECURITY.md) 私密报告。

## 本地开发

需要 Windows 10/11、Rust stable、Node.js 20+、pnpm 10+、Windows C++ 构建工具和 WebView2 开发环境。

```powershell
pnpm install
pnpm tauri dev
```

提交前运行：

```powershell
pnpm build
cargo fmt --all -- --check
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```

## 提交要求

- 一个 Pull Request 只解决一个明确问题。
- 不要提交 `target/`、`node_modules/`、构建日志、真实 API Key 或包含私人路径的扫描结果。
- 涉及迁移、回滚和清理规则时，至少加入一个允许用例和一个阻断用例。
- 新增文件操作必须说明失败后的磁盘状态，不能依赖“通常不会失败”。
- 用户可见文案使用简体中文；技术名词与 Windows 官方称呼保持一致。

Pull Request 请写明改动目的、验证命令和可能影响的数据边界。界面变化应附脱敏截图。
