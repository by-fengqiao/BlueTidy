# BlueTidy

BlueTidy 是一款面向 Windows 的软件资产治理桌面工具。它把“电脑里装了什么、哪些可以迁移、哪些只能保留原位、哪些缓存可以安全清理”整理成一个可操作的工作台，帮助用户在不破坏软件可用性的前提下释放系统盘空间。

项目采用 Tauri 2 + React + Rust 构建：前端负责资产列表、迁移治理、瘦身清理、事务回滚和 AI 助手交互；Rust 工作区负责 Windows 软件识别、风险判断、迁移事务、回滚和清理执行。

![BlueTidy 资产详情](output/playwright/bluetidy-strong-assets.png)

## 核心能力

- 软件资产扫描：从注册表卸载项、开始菜单快捷方式、Scoop 目录和 winget 列表收集软件信息。
- 迁移能力评估：根据安装目录、安装类型、系统路径边界和可信度判断软件是否可迁移。
- 迁移计划生成：展示源目录、目标目录、预计大小、权限需求、警告和阻断原因。
- 真实迁移与联接保持：将软件目录迁移到目标位置，并在原路径创建目录联接以保持兼容。
- 事务记录与回滚：迁移过程写入事务日志，已提交事务可以一键恢复到原安装目录。
- 软件瘦身清理：只针对软件安装目录内可识别的缓存、日志和临时目录生成清理候选。
- AI 辅助解释：可接入 OpenAI 兼容接口；默认也提供本地规则顾问。

## 界面预览

### 资产详情

资产页用于查看软件来源、安装类型、占用大小、可信度、风险等级、迁移判断和注册表证据。左侧可按关键词和迁移状态筛选，右侧 AI 助手只接收软件元数据、路径、大小和风险摘要，不读取文件内容。

![资产详情页](output/playwright/bluetidy-strong-assets.png)

### 迁移治理

迁移页会先生成计划，再允许执行真实迁移。计划中会列出源路径、目标路径、预计迁移大小、权限需求、跨卷提示和阻断条件，避免用户直接移动目录后造成软件失效。

![迁移治理页](output/playwright/bluetidy-strong-migration-final.png)

### 软件瘦身

瘦身页只分析当前软件安装目录下命中的缓存、日志和临时目录。BlueTidy 不会卸载软件，也不会清理系统目录或任意扫描文件内容。

![软件瘦身页](output/playwright/bluetidy-cleanup-final.png)

### 事务与回滚

迁移会写入事务历史。若迁移后发现软件异常，可以通过事务记录执行回滚，把目标目录移回原安装目录并移除原路径联接。

![事务与回滚页](output/playwright/bluetidy-strong-transactions.png)

## 工作流

1. 点击“扫描资产”，读取本机软件资产。
2. 在左侧列表选择软件，并查看迁移支持状态。
3. 选择目标目录，例如 `D:\BlueTidy-Moved`。
4. 进入“迁移治理”，生成迁移计划。
5. 核对计划中的路径、警告和阻断项。
6. 执行真实迁移，必要时从“事务与回滚”恢复。
7. 对缓存、日志、临时目录明确的软件，可进入“软件瘦身”分析并清理。

## 安全边界

BlueTidy 的默认策略偏保守：

- 没有可信安装目录的软件不会生成真实迁移入口。
- Windows、System32、SysWOW64、Drivers、WindowsApps 等系统路径会被阻断。
- Scoop、MSIX、winget 等由外部包管理器维护的软件默认不直接搬迁。
- 目标目录不能位于源安装目录内部。
- 目标目录已存在或目标卷空间不足时会阻断迁移。
- 清理功能只删除候选目录中的内容，不删除软件本体。
- 清理时遇到联接或符号链接会跳过，避免误删边界外数据。

## 项目结构

```text
.
├─ apps/desktop                 # Tauri + React 桌面应用
│  ├─ src                       # 前端界面、状态和 API 封装
│  └─ src-tauri                 # Tauri 命令与桌面打包配置
├─ crates/asset-model           # 软件资产、迁移计划、清理计划等共享数据结构
├─ crates/collector             # Windows 软件资产采集与迁移能力评估
├─ crates/migrator              # 迁移、目录联接、事务日志、回滚和清理执行
├─ crates/advisor               # 本地规则顾问与 OpenAI 兼容 AI 建议
└─ crates/smoke                 # 冒烟验证入口
```

## 开发运行

安装依赖：

```powershell
pnpm install
```

启动前端预览：

```powershell
pnpm dev
```

运行 Tauri 桌面应用：

```powershell
pnpm tauri dev
```

构建前端：

```powershell
pnpm build
```

运行 Rust 工作区测试：

```powershell
cargo test --workspace
```

打包安装程序：

```powershell
pnpm tauri build
```

构建产物会输出到 Tauri / Cargo 的 release 目录，例如：

```text
target/release/bundle/nsis/BlueTidy_0.1.0_x64-setup.exe
target/release/bundle/msi/BlueTidy_0.1.0_x64_en-US.msi
```

## 适用场景

- 系统盘空间紧张，需要判断哪些大型软件可以迁移到其他盘。
- 想清理软件缓存和日志，但不想误删系统目录或用户数据。
- 需要记录每一次软件迁移动作，并保留可回滚证据。
- 需要把 Windows 软件治理做成可解释、可审计、可逐步扩展的桌面工具。

## 当前定位

BlueTidy v0.1.0 更接近一个安全优先的 MVP：它优先支持具备明确安装目录的 MSI/EXE 软件，迁移前尽量给出可解释判断。后续可继续扩展更多 Provider，例如更完整的 winget、Steam、Epic、Microsoft Store、Scoop 迁移策略，以及更细粒度的软件缓存规则。
