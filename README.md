# Agent-ready check

A Recipe that checks a repository for the practices that let coding agents, and the people working beside them, change it safely and fast. It scores the repository, shows the person the areas most worth improving, and opens a verified pull request for each area they approve.

An agent does its best work in a repository where one command sets it up, runs it, tests it, lints it and formats it; where the same checks run before a commit and in CI; where a workflow cannot leak a token; and where dependencies and images stay current without anyone remembering. This Recipe checks for exactly that, with about sixty deterministic rules and a model's judgement for what rules cannot see.

## What it checks

| Category | What a passing repository has |
| --- | --- |
| `deps` | Dependabot entries for every ecosystem and directory (npm, uv/pip, Cargo, Go, Docker, compose, Actions, Helm, Terraform…), grouped, with a cooldown and Conventional Commit messages; open `>=` floors instead of `^` ceilings (a caret on `0.x` fails); a committed lockfile; no git-sourced dependencies |
| `docker` | Base images tagged by version number, never `latest` or a codename like `bookworm` that Dependabot never moves; pinned tool versions; a `.dockerignore`; a non-root final stage |
| `hooks` | Git hooks that install themselves, a secret scanner (gitleaks or similar), and CI running the same hooks |
| `lint` | A linter and a formatter for every language, both enforced in CI; strict type checking; pinned toolchain versions; `.editorconfig`; shellcheck |
| `ci` | CI on every pull request; least-privilege `permissions:`; no untrusted event text in a shell; no `pull_request_target` checkout of the head; actions pinned to releases; concurrency, timeouts, actionlint, Conventional Commit titles |
| `helm` | Chart metadata, documented values and a schema, a service account, resources, a security context, probes, an image tag defaulting to `appVersion`, scheduling values, a PodDisruptionBudget, current APIs, pinned dependencies, and `helm lint` in CI |
| `local` | Backing services started with one command (compose with healthchecks, a devcontainer, or testcontainers), an `.env.example`, and no committed `.env` |
| `make`, `docs` | A Makefile with `help` as the default goal and targets for setup, run, test, lint, format and build; a README that runs the app end to end; an `AGENTS.md`; docs that name only commands that exist; a contribution guide, CODEOWNERS and a LICENSE |

[`skills/ar-standards/SKILL.md`](skills/ar-standards/SKILL.md) says why each one matters to an agent and what the fix looks like.

## What the person sees

```mermaid
flowchart TD
    ask(["Check my repository is agent-ready"]) --> connect
    connect["CONNECT<br/>A checkout already here, a granted<br/>repository, or connect one"] --> scan
    scan["SCAN<br/>About sixty rules score the repository;<br/>the lead runs its cheap commands"] --> readers
    readers[["READERS, one area each<br/>judge what rules cannot<br/>no shell, no writes"]] --> findings
    findings["FINDINGS<br/>Merged, banded high, medium or low,<br/>with a scorecard and a report"] --> mode{"Report only?"}
    mode -- yes --> report(["The report is shown.<br/>Nothing is changed"])
    mode -- no --> review{{"REVIEW<br/>The person decides each card:<br/>approve, comment, or request changes"}}
    review -- not approved --> skip(["No change for that area"])
    review -- "approved: a person's task" --> steps(["The steps are written.<br/>Nothing is changed"])
    review -- "approved: a change" --> fix["FIX<br/>The lead changes it in its own worktree<br/>and re-runs the rules"]
    fix --> verify[["VERIFIER<br/>tries to break the change<br/>reports, never commits"]]
    verify -- "fails, at most twice" --> fix
    verify -- "still fails" --> failed(["Recorded with its evidence.<br/>Nothing is opened"])
    verify -- passes --> gate{"GATE<br/>Is this area approved?"}
    gate -- yes --> pr(["Pull request opened on agent-ready/area.<br/>A person merges"])
    gate -- no --> refused(["Refused"])
```

Each card is an outcome the person approves: why it matters, where, what changes, what keeps working, what they would still do (a repository setting, rotating a leaked secret), and how it is checked.

## Who can do what

| Agent | Model | Reads the code | Changes a checkout | Writes to the Git host |
| --- | --- | --- | --- | --- |
| Lead | Claude Opus 5.5 | Yes | In its own worktree, under the output folder's `worktrees/` | Pull requests, for approved areas only |
| Reader | Claude Sonnet 5.5 | Yes | No: it has no shell and no write tool | No |
| Verifier | Claude Sonnet 5.5 | Yes | Checks a commit out in its own worktree; never commits | No |

`extensions/gate.mjs` refuses the tool call, as well as the instructions forbidding it: only the lead commits, pushes or uses `gh`; a push names only `agent-ready/<area>` branches and runs, like `gh pr create`, only after the review approved that area; a command that changes a checkout runs only in a worktree under the output folder, never in the person's checkout; and merges, forced pushes, `git config`, `git stash` and every other `gh` write are refused. The gate reads `git` and `gh` by name, so a command hidden in a script is not seen: the access the session holds (the runtime's GitHub grant, or the person's own login) is the boundary that cannot be talked around. Turn on required-review branch protection.

## Run the scanner alone

The rules are plain Node.js with no dependencies, so they run anywhere:

```bash
node skills/ar-scan/scan.mjs ~/src/your-repo --out /tmp/agent-ready
open /tmp/agent-ready/SCORECARD.md
```

`scan.json` holds each rule's status, severity and the places it points to by path and line; it never copies a line of the repository or opens a file that usually holds secrets.

## Run the agent on your own machine

Start in a folder beside the checkout, name the checkout in the prompt, and point `--work-dir` at this Recipe:

```bash
mkdir -p ~/ar-check && cd ~/ar-check
introspection local --work-dir ~/src/recipe-agent-ready -- "Check ~/src/your-repo for agent-readiness. Skip vendor/."
```

The results land in `outputs/agent-ready/` in that folder, never inside your checkout, so the terminal can show the review cards and the report. Started from inside the checkout instead, it can only write the report to `~/.introspection/agent-ready/<repo>/<timestamp>/`, and says so first. The model is your local Pi configuration's.

## Deploy on the platform

1. Deploy your own copy of this Recipe and grant the repositories to check in `.introspection/agent-ready.yaml`:

   ```yaml
   runtime:
     llm_mode: managed
     github:
       repositories:
         - your-org/your-repo
       permissions:
         contents: write # read, for a check that opens no pull requests
         pull_requests: write # leave out with contents: read
   ```

   To keep model calls inside your own boundary, set `llm_mode: byok`, bind an `llm` endpoint, and set `ai.model` in `agents/*.yaml` to match its provider.

2. Turn on required-review branch protection on every branch the agent can push to.
3. `introspection check`, then merge to build a version, and start a chat on the runtime: "Check my repository is agent-ready".

## Run it from another agent

A task with `"agent_ready": {"mode": "delegated"}` in its metadata asks nothing: it scans, writes the cards, and ends with every area `pending`. The calling agent shows the cards to its person and starts a second task with `"agent_ready": {"approved": ["A1", "A3"]}` to fix those. `summary.json` (the scorecard, counts by band, and each area's decision, outcome and pull request) is what the caller reads.

## Package

| Path | What it is |
| --- | --- |
| `SYSTEM.md` | Trust, scope and the order of the steps |
| `agents/agent.yaml` | The lead, with `ask_user_question`, `introspection_open`, `review_artifacts`, `show_artifact` and two subagents |
| `agents/ar-reader.yaml` | Reads one area and replies with notes; it cannot change anything |
| `agents/ar-verifier.yaml` | Checks a change it did not write, in its own worktree, and tries to show it is wrong |
| `skills/ar-connect` | Find or connect the code; set up the output; record the repository's own commands |
| `skills/ar-scan` | `scan.mjs` and its rules, `validate.mjs` (the findings contract), and how readers split the work |
| `skills/ar-review` | Grouping into at most eight areas, and `cards.mjs` |
| `skills/ar-fix` | Fix, verify, pull request, and `summary.mjs` |
| `skills/ar-standards` | Every rule: why it matters, the band, and the fix |
| `extensions/` | The gate, and the continuation that keeps the lead going until `summary.json` is written |

## Develop

```bash
make install   # dev tools and git hooks
make test
make lint format-check
make scan REPO=../another-repo
make check     # introspection check
```

`AGENTS.md` has the rules for changing a rule.

## Limits

- The rules read configuration by pattern and indentation. They miss a setting spread across included files or generated at build time, and can mistake an example or vendored copy for the repository's own; the readers and the lead confirm each result before it becomes a finding.
- Only GitHub Actions is checked in depth; other CI systems are noticed, not audited.
- The defaults are opinionated: open version floors over carets, numeric base tags, a Makefile as the entry point. A repository that decided otherwise, and wrote down why, gets a `warn` the person can decline.

## Credits

The connect, review, fix and verify shape, the gate and the continuation follow Introspection's post-quantum Recipe.

## License

Apache-2.0.
