# 参与组件索引维护

[English](CONTRIBUTING.md)

范围确认、依赖审批、提交语言、PR 格式与审查流程遵循 [Core 贡献指南](https://github.com/AlonaBot/AlonaBot/blob/main/CONTRIBUTING.zh-CN.md)。本页补充索引仓库的具体步骤。

## 申请收录

1. 在公开可访问的组件仓库发布 GitHub Release，提供含 `plugin.yaml` 声明及必要资源的平台归档。
2. 填写[收录表单](.github/ISSUE_TEMPLATE/submit-plugin.yml)，提供仓库与可选标签；最新 Release 与组件角色由预检自动从发布归档中的 `plugin.yaml` 读取。WebUI 与文档站商店的发布弹窗可预填这些字段。
3. 机器人在同一条评论报告预检结果，通过后自动开 PR，由维护者合并。修改申请后自动重检；修复发布包后可评论 `/recheck`。

审核时确认仓库和 Release 可访问、包内声明与仓库及角色一致、条目有实际用途且没有重复。标签用于检索，审核者在收录前检查组件源码与文档。

## 合并与下架

使用[下架表单](.github/ISSUE_TEMPLATE/remove.yml)提交仓库与原因。每项申请通过检查后独立创建 PR，由维护者审核并合并。申请内容变化或 main 前进时，机器人自动更新 PR；维护者向该分支追加提交后，机器人不再改动。最新预检评论报告失败时，先不要合并。

拒绝申请时关闭 Issue，机器人随后关闭 PR。只关闭 PR 也会暂停该申请，直到 Issue 被修改、重新打开或要求重检。

每小时轮询一组仓库，共六组。已归档、确认私有或连续三次仓库查询返回 404 时自动申请下架。恢复公开后可重新申请收录。

启用前在组织和仓库的 Actions 设置中允许创建 PR。先在 main 运行 Store snapshot 初始化快照，再运行 Component requests。自动化使用仓库令牌显式触发 Listing validation。

## 修改索引

条目仅使用 `repo`、`role` 与可选的 `tags`，遵循[索引格式](docs/index-format.zh-CN.md)。保留与本次修改无关的现有条目。

运行：

```sh
node scripts/check-index.mjs
git diff --check
```

提交标题和 PR 标题使用 `type(scope): 中文摘要`，例如 `docs(index): 更新收录指南`。有破坏性变更时，在作用域后加 `!`，例如 `feat(store)!: 调整索引契约`。按 PR 模板填写原因、实际验证与兼容性或风险；维护者在当前提交检查通过后审查并 squash 合并。

CI 使用 Node.js 校验本地索引并检查仓库改动，快照工作流会下载并检查发布归档，不执行组件。用户安装包时，由 Core 执行组件安装检查。

安全漏洞通过 [Core 私密报告入口](https://github.com/AlonaBot/AlonaBot/security/advisories/new)提交。公开报告先移除凭据与真实用户数据。
