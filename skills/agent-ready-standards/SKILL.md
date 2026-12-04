---
name: agent-ready-standards
description: Reference for the agent-ready steps - what each scanner rule checks, why it matters when coding agents work in the repository, how a finding is banded, and the target and shape of each fix (Dependabot, version floors, Dockerfiles, hooks, lint and format, GitHub Actions, Helm, local mode, Makefile, README and AGENTS.md). Read it when classifying, banding or choosing a fix.
---

# Agent-ready reference

A repository is agent-ready when an agent that has never seen it can find the one command to set up, run, test, lint and format it; gets fast, deterministic feedback before a pull request and the same feedback in CI; cannot leak a secret or widen a token by accident; and inherits dependencies and images that stay current without anyone remembering to update them. Every rule below serves one of those.

State no fact about a tool's behaviour that is not here or in documentation you opened during the task, and check the installed version before relying on a feature.

## Bands

Keep `high` small.

- **high**: a confirmed result of a `high`-severity rule: no CI on pull requests; untrusted event text interpolated into a workflow's shell; a `pull_request_target` workflow that checks out the contributor's code; a real `.env` committed or left unignored.
- **medium**: what makes an agent's change wrong or unreviewable without anyone noticing: manifests Dependabot does not cover, a caret on `0.x`, an image tag that never moves, no linter or formatter or no CI enforcing them, no secret scan, workflows without declared permissions, a chart without resources, a service account or a security context, no way to start backing services locally, no Makefile across several toolchains, docs that name commands that do not exist, no `AGENTS.md`.
- **low**: hygiene that saves time and noise: Dependabot groups, cooldowns and commit messages, `.editorconfig`, timeouts, concurrency, `help` targets, `.PHONY`, PodDisruptionBudgets, CODEOWNERS.
- **info**: a practice already in place worth recording, so progress shows. Its target is `wait`.

A scanner `warn` is at most `low` unless your reading shows it matters more; a `fail` takes its rule's severity unless reading shows it does not apply (a fixture, an example, a vendored copy), in which case drop it and say why in the report. An unconfirmed finding never takes `high`.

## Dependencies

**Dependabot covers every manifest** (`deps.dependabot-*`). One `updates` entry per ecosystem and directory: `npm` (or `bun`), `uv` or `pip`, `cargo`, `gomod`, `docker` (one directory per Dockerfile directory, or a `directories:` glob), `docker-compose`, `github-actions` (directory `/`), `helm` (charts with `dependencies:`), `terraform`, and the rest as found. A workspace (pnpm, npm or yarn workspaces, uv workspace, Cargo workspace, `go.work`) is one entry at its root. Shape each entry:

```yaml
- package-ecosystem: "npm"
  directory: "/"
  schedule: { interval: "weekly" }
  cooldown:
    default-days: 3
    exclude: ["@your-org/*"] # first-party packages arrive the day they ship
  commit-message: { prefix: "chore", include: "scope" } # renders chore(deps): ...
  groups:
    first-party: { patterns: ["@your-org/*"] }
    compatible: { update-types: ["minor", "patch"], patterns: ["*"] }
    major: { update-types: ["major"], patterns: ["*"] }
    security: { applies-to: security-updates, patterns: ["*"] }
```

Never put `(deps)` in `prefix`: Dependabot appends the scope itself, and `chore(deps)(deps):` is not a Conventional Commit. Packages that must move together (an SDK fleet, OpenTelemetry) get their own group.

**Ranges are open floors** (`deps.version-floors`). In `dependencies` and `peerDependencies`, write `>=1.4.0`, not `^1.4.0`. The lockfile already pins what installs and CI gates every relock, so a ceiling only forces a republish whenever a sibling moves, or silently holds a package below its fixes. ⚠️ **A caret or tilde on `0.x` pins the minor**: `^0.25.1` rejects `0.26.0`, in npm and Cargo alike. That is a `fail`. Add an upper bound only where a known later version is incompatible, with a comment naming it. `pnpm add` and `pnpm up` rewrite a range to a caret: put the floor back. Python libraries take `>=` in `[project] dependencies`; `==` and `~=` belong in a lockfile. Cargo `0.x` requirements are reported as ceilings to read, not changed blindly: in Rust a `0.x` minor is a breaking release, so a library may keep the caret deliberately and say so.

**Every install root is locked** (`deps.lockfiles`). The repository's root install always commits its lockfile (`pnpm-lock.yaml`, `package-lock.json`, `uv.lock`, `Cargo.lock`, `go.sum`). A nested package published on its own may not need one; read it before proposing one.

**No git sources** (`deps.no-git-sources`). A dependency taken from a git URL resolves outside the lockfile's review and drifts from what the release ships. Wait for a release, then raise the floor.

## Container images

- **Bases name a version** (`docker.base-versioned`, `docker.base-numeric`). `debian:13-slim`, never `debian:trixie-slim`, `latest` or no tag: Dependabot compares only the numeric parts of a tag, so a codename never moves. Where an official image offers only codename variants for a specific OS (`python:3.13-slim-trixie`), drop the codename (`python:3.13-slim`) and accept the image's default OS, or pin a digest that Dependabot updates. A base set by a build `ARG` keeps a default.
- **Tools are pinned** (`docker.tool-pins`). `ARG CRANE_VERSION=0.20.2`, never `latest` or a `releases/latest/download` URL.
- **A `.dockerignore`** keeps `.git`, `node_modules`, build output and `.env*` out of the build context.
- **Non-root** final stage: `USER` a non-zero UID, or a `:nonroot` distroless base.

## Git hooks

- **Hooks exist** (`hooks.configured`) and are fast: format, lint on staged files, a secret scan, a lockfile-in-sync check. Anything slower than a few seconds belongs in CI. pre-commit (or prek), husky, lefthook or a `.githooks/` directory all count.
- **They install themselves** (`hooks.auto-install`): `"prepare": "git config core.hooksPath .githooks || true"`, husky's `prepare`, or the Makefile's `install` running `pre-commit install`. A step only a README mentions is skipped on most clones and by every agent.
- **A secret scanner runs** (`hooks.secret-scan`): gitleaks, trufflehog or detect-secrets, in a hook and in CI. Allow-list test fixtures by path in its config, never by disabling it.
- **CI runs the same hooks** (`hooks.ci-parity`): `pre-commit run --all-files` (or `prek run`) in a workflow, since `--no-verify` skips every hook.

## Lint and format

- One linter and one formatter per language (`lint.linter`, `lint.formatter`): ESLint, Biome or oxlint and Prettier or Biome for TypeScript and JavaScript; Ruff check and Ruff format for Python; clippy and rustfmt for Rust; golangci-lint and gofmt for Go; SwiftLint and swift-format for Swift; shellcheck for shell.
- **CI enforces both** (`lint.enforced-in-ci`, `lint.format-check-in-ci`): a check mode (`prettier --check`, `ruff format --check`, `cargo fmt --check`), never a fix in CI. Each has a Makefile target an agent can run before pushing (`make lint`, `make format`).
- Type checkers run strictly (`lint.typecheck`): `"strict": true` in `tsconfig.json`; mypy, pyright or ty for Python.
- The toolchain version is written down (`lint.toolchain-pinned`): `.node-version` or `packageManager`, `.python-version`, `rust-toolchain.toml`, `go` in `go.mod`, or `mise.toml`.

## GitHub Actions

- **Pull requests run CI** (`ci.pr-checks`): without it an agent's change merges unchecked.
- **Least-privilege tokens** (`ci.permissions`): `permissions: { contents: read }` at the top of every workflow, widened per job. Never `write-all`.
- **No script injection** (`ci.script-injection`): never interpolate `${{ github.event.pull_request.title }}`, `github.head_ref`, issue and comment bodies or commit messages into `run:`. Pass them through `env:` and quote the variable:

  ```yaml
  - env:
      TITLE: ${{ github.event.pull_request.title }}
    run: echo "$TITLE"
  ```

- **`pull_request_target` never checks out the head** (`ci.pull-request-target`): it runs with secrets and a write token.
- **Actions are pinned to a release** (`ci.action-refs`), never `@main`. A major tag (`@v4`) with Dependabot's `github-actions` ecosystem is the baseline; a full commit SHA with a version comment is stricter, and Dependabot updates it too.
- **Bounded runs**: `concurrency: { group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true }` on pull request workflows, and `timeout-minutes` on every job.
- **actionlint** runs in CI or a hook. **Conventional Commit titles** are checked (`amannn/action-semantic-pull-request`) or a release tool reads them (release-please).

## Helm charts

For each chart with a workload:

- `Chart.yaml` is `apiVersion: v2` with `description`, `version` and `appVersion`.
- **Values are documented**: one `# -- ` line above each value, and a README generated from them with helm-docs. A `values.schema.json` rejects a mistyped value at install.
- **Its own service account**: `templates/serviceaccount.yaml` behind `serviceAccount.create`, `serviceAccountName` on every pod, `automountServiceAccountToken: false` unless the pod calls the Kubernetes API, and `serviceAccount.annotations` for workload identity.
- **Resources**: requests for CPU and memory and a memory limit on every container; a memory-bound workload sets its memory request equal to its limit. Never an empty `resources: {}` default.
- **Security context**: `runAsNonRoot: true`, `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities: { drop: ["ALL"] }` and `seccompProfile: { type: RuntimeDefault }`, as values with those defaults.
- **Probes**: readiness and liveness on every Deployment, StatefulSet and DaemonSet.
- **Image**: `image.repository` plus `image.tag` defaulting to `.Chart.AppVersion`, never `latest`, with an optional registry prefix value so one chart pulls from any registry.
- **Scheduling**: `nodeSelector`, `tolerations` and `affinity` as values, empty by default. A scalable workload has a PodDisruptionBudget.
- **Current APIs** only: `policy/v1`, `autoscaling/v2`, `networking.k8s.io/v1`, `batch/v1`, `external-secrets.io/v1`. An extension CRD without a stable version keeps the version the installed CRD serves.
- **Dependencies pinned exactly**, above all a chart that installs CRDs: a floating range upgrades CRDs nobody reviewed.
- CI runs `helm lint` and `helm template` (or chart-testing) on every chart.

## Local mode

- **Backing services start with one command** (`local.stack`): a `compose.yaml` with every database, cache and broker the code talks to, each with a `healthcheck` and dependents waiting on `condition: service_healthy`. A devcontainer, Tilt, kind or testcontainers in the tests also count. An agent that cannot start the stack cannot test its change.
- **Settings are listed** (`local.env-example`): `.env.example` names every variable the code reads, with safe local defaults and no real values; the code loads it through one typed settings module.
- **No real `.env` is committed** (`local.env-not-committed`): `.env` and `.env.*` are in `.gitignore`, except the example. A committed one is a leaked secret: rotating what it holds is a `human_task`.
- Tests run without cloud credentials; anything that needs them is marked and skipped by default.

## One entry point

- **A Makefile** (or justfile or Taskfile) whose default goal is `help`, printing every target from its `## ` comment:

  ```make
  .DEFAULT_GOAL := help
  .PHONY: help install dev test lint format build

  help: ## Show this help
  	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "} {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

  install: ## Install dependencies and git hooks
  dev: ## Start backing services and the app locally
  test: ## Run the tests
  lint: ## Lint and type-check
  format: ## Format in place
  build: ## Build artifacts and images
  ```

  Setup, run, test, lint, format and build each have a target (`make.standard-verbs`); verb targets are `.PHONY`. A single-language repository may rely on its package scripts, but a repository with several toolchains or services needs the Makefile.
- **The README runs the app end to end** (`docs.readme-run`): prerequisites, then a copyable block from clone to a running app and a passing test, using the Makefile's targets.
- **Docs name only commands that exist** (`docs.commands-exist`): every `make x`, `just x` and `npm run x` in the README, CONTRIBUTING and AGENTS files is a real target or script. Fix the doc or add the target; never leave a stale command.
- **`AGENTS.md`** (`docs.agents-md`) is the file most coding agents read: the layout, how to set up, test, lint and format, the rules that are not obvious from the code, and what never to do. Tool-specific files (`CLAUDE.md`, `.github/copilot-instructions.md`, Cursor rules) point to it (`@AGENTS.md`) rather than repeating it.
- A contribution guide or pull request template, CODEOWNERS, and a LICENSE for anything public.

## Never

- Weaken a check to make a finding pass: no disabled rule, no `--no-verify`, no lowered severity, no widened ignore list beyond the fixture that needs it.
- Change what a deployed system does in the same change that adds a check: a new linter lands with its existing violations fixed or baselined, never with the build turned red for everyone else.
- Rotate, create or delete a credential, or rewrite history to remove a committed secret. Those are a person's.
- Copy a secret's value anywhere, a finding included.
