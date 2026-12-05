# AGENTS.md

This repository is a Recipe: a packaged coding agent that checks another repository for agent-readiness and opens verified pull requests for the areas a person approves. `README.md` says what it does for a user; this file says how to change it.

## Layout

- `SYSTEM.md`, `agents/*.yaml`, `prompts/*.md`: the lead agent, its subagent (`ar-reader`) and the suggested prompts. Reviews use the Recipes library's built-in reviewer, through the agent tool's `review` action, so no agent file declares one.
- `skills/ar-*/SKILL.md`: the four steps and the reference (`ar-standards`). The scripts beside them are the only code the agent runs.
- `skills/ar-scan/rules/*.mjs`: one file per category. Each rule is `{ id, category, severity, title, run(repo) }` and returns `pass`, `fail`, `warn` or `na` from `lib/result.mjs`.
- `extensions/`: `gate.mjs` refuses the tool calls `SYSTEM.md` forbids; `continue-until.mjs` keeps the lead going until `summary.json` exists. Their logic is in `extensions/lib/`, tested without Pi.
- `test/`: `node:test` tests, and `test/fixtures/` repositories the scanner runs over.

## Commands

```sh
make install   # dev tools and git hooks
make test      # node --test
make lint      # eslint
make format    # prettier --write (make format-check to check)
make scan REPO=../some-repo   # the rule scanner alone
make check     # introspection check: validates the Recipe package
```

## Rules

- **The scripts have no runtime dependencies.** Node.js built-ins only: the Recipe installs with `--prod` and runs wherever the customer's code is.
- **A rule never copies file text into its output.** It returns places (path and line) and its own `detail` words. It never reads a file `isSecretFile` matches; it may list one by path.
- **Every rule has a test** in `test/scan.test.mjs` against a fixture that fails it and one that passes it. A false positive costs more than a miss: a person stops trusting the card. Before changing a rule, run `make scan` on two or three real repositories and read every result that changed.
- **A new rule** goes in its category's file, gets a section in `skills/ar-standards/SKILL.md` saying why it matters to an agent and what the fix is, and is never `high` severity unless a single result means a security or correctness failure.
- **Skill text is instructions to a model.** Write it in plain imperative sentences, name files and commands exactly, and keep the reasons. When you change a contract (`findings.json`, `areas.json`, `decisions.json`, `summary.json`), change its validator and its tests in the same commit.
- **The gate is a security boundary.** A change to `extensions/lib/gate.mjs` adds a test in `test/gate.test.mjs` for both the call it now allows and one it still refuses.
- Pull request titles are Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
