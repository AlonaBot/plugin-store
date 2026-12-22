# Contributing to the component index

[简体中文](CONTRIBUTING.zh-CN.md)

Follow the [Core contribution guide](https://github.com/AlonaBot/AlonaBot/blob/main/CONTRIBUTING.md) for scope, dependency approval, commit language, PR format and review. This guide adds the index-specific steps.

## Request a listing

1. Publish a GitHub Release in a publicly accessible component repository. Provide platform archives containing the component's `plugin.yaml` declaration and required resources.
2. Complete the [submission form](.github/ISSUE_TEMPLATE/submit-plugin.yml) with the repository and optional tags; preflight automatically reads the latest Release and component role from `plugin.yaml` in the release archives. The WebUI and docs store publish dialogs can prefill these fields.
3. Review the preflight comment. Edit your request or comment `/recheck` after fixing the release.

Reviewers check that the repository and Release are accessible, the archive declaration matches the repository and role, and the entry is useful and unique. Use relevant search tags. Review the component's source and documentation before listing it.

## Approval and removal

Submit the repository and reason via the [removal form](.github/ISSUE_TEMPLATE/remove.yml). Organization members can request either action directly. Other requests require the `approved` label from a maintainer with write, maintain or admin access. Material changes invalidate approval. Requests use separate PRs and merge serially after checks. Failed PRs become drafts; close the draft after resolving the problem and recheck the issue.

One of six groups is checked hourly. Archived or confirmed private repositories and repositories returning three consecutive 404s enter the removal queue. Submit a new request to relist.

Allow Actions to create PRs and create the `approved` label. Run Store snapshot on main before Component requests. The repository token explicitly dispatches Listing validation and post-merge publication.

## Change the index

Keep entries to `repo`, `role` and optional `tags`, following the [index format](docs/index-format.md). Preserve existing entries unless the change specifically concerns them.

Run:

```sh
node scripts/check-index.mjs
git diff --check
```

Use `type(scope): 中文摘要` for commit and PR titles, with a Simplified Chinese summary, such as `docs(index): 更新收录指南`. For breaking changes, use `!`, as in `feat(store)!: 调整索引契约`. Complete the PR template with the reason, actual verification and compatibility or risk information. The maintainer reviews and squash-merges the PR after its current checks pass.

CI validates the local index with Node.js and checks repository changes. Snapshot generation downloads and validates archives without executing components. Core performs component installation checks when a user installs a package.

Report vulnerabilities through [Core's private security reporting channel](https://github.com/AlonaBot/AlonaBot/security/advisories/new). Remove credentials and real user data from public reports.
