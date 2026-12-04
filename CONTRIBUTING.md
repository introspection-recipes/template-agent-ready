# Contributing

Thanks for helping. `AGENTS.md` describes the layout and the rules, for people and coding agents alike.

1. `make install`, then make your change on a branch.
2. `make lint format-check test` pass locally (the pre-commit hook runs them).
3. A new or changed rule comes with a fixture test, and with `make scan REPO=<a real repository>` output you have read.
4. Open a pull request with a Conventional Commit title.

Report a security problem privately through GitHub's security advisories, not in an issue.
