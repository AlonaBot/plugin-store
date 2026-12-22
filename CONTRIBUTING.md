# Contributing to the component index

[简体中文](CONTRIBUTING.zh-CN.md)

Follow the [Core contribution guide](https://github.com/AlonaBot/AlonaBot/blob/main/CONTRIBUTING.md) for scope, dependency approval, commit language, PR format and review. This guide adds the index-specific steps.

## Request a listing

1. Publish a GitHub Release in a publicly accessible component repository. Provide platform archives containing the component's `plugin.yaml` declaration and required resources.
2. Complete the [submission form](.github/ISSUE_TEMPLATE/submit-plugin.yml) with the repository and optional tags; preflight automatically reads the latest Release and component role from `plugin.yaml` in the release archives. The WebUI and docs store publish dialogs can prefill these fields.
3. Review the preflight comment. Once the checks pass, the bot opens a PR for maintainers to merge. Edit your request or comment `/recheck` after fixing the release.

Reviewers check that the repository and Release are accessible, the archive declaration matches the repository and role, and the entry is useful and unique. Use relevant search tags. Review the component's source and documentation before listing it.

## Merging and removal

Submit the repository and reason via the [removal form](.github/ISSUE_TEMPLATE/remove.yml). Each request that passes the checks gets its own PR, which a maintainer reviews and merges. The bot updates the PR when the request changes or main advances, and leaves it alone once a maintainer pushes to its branch. If the latest preflight comment reports a failure, hold the merge.

To reject a request, close its issue; the bot then closes the PR. Closing only the PR also pauses the request until the issue is edited, reopened or rechecked.

One of six groups is checked hourly. Archived or confirmed private repositories and repositories returning three consecutive 404s enter the removal queue. Submit a new request to relist.

Allow Actions to create PRs in both the organization and repository settings. Run Store snapshot on main before Component requests. The repository token explicitly dispatches Listing validation.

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
