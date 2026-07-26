## 改动目的

说明这个 Pull Request 解决什么问题。

## 主要改动

- 请列出改动点。

## 验证

- [ ] `pnpm build`
- [ ] `cargo fmt --all -- --check`
- [ ] `cargo test --workspace`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`

## 文件安全检查

- [ ] 不会扩大受保护路径之外的操作边界
- [ ] 失败时不会提前删除唯一源副本
- [ ] 新增迁移或清理规则包含允许与阻断测试
- [ ] 日志、截图和测试数据已脱敏

不涉及文件操作时，可在说明中标记对应项目不适用。
