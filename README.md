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
    review -- "approved: a change" --> choice{{"Would you like a different model to review<br/>the pull requests before they're marked ready?"}}
    choice --> fix["FIX<br/>The lead changes it in its own worktree,<br/>runs the checks and re-runs the rules"]
    fix --> gate{"GATE<br/>Is this area approved?"}
    gate -- no --> refused(["Refused"])
    gate -- "yes, and the person answered<br/>No, open them ready" --> ready(["Pull request opened ready on agent-ready/area.<br/>A person merges"])
    gate -- "yes, and the person answered<br/>Yes, review first" --> draft(["Draft pull request opened on agent-ready/area"])
    draft --> verify[["VERIFIER, a different model<br/>tries to break the draft<br/>reports, never commits"]]
    verify -- "fails, at most twice" --> refix["The lead checks each problem and fixes<br/>the confirmed ones with new commits"]
    refix --> verify
    verify -- passes --> marked(["Marked ready for review.<br/>A person merges"])
    verify -- "still fails" --> kept(["Left a draft,<br/>with the problems still open"])
```

Each card is an outcome the person approves: why it matters, where, what changes, what keeps working, what they would still do (a repository setting, rotating a leaked secret), and how it is checked.

When the person approves at least one change, the agent asks once whether a different model should review each pull request before it is marked ready. **Yes, review first** opens each one as a draft; the verifier, on GPT-6.2 Astra, reviews it and replies with the problems it finds, changing nothing; the lead checks each problem the verifier reports against the code, fixes the confirmed ones with new commits, and has it reviewed again, at most twice; and only a draft that passes is marked ready. One that still fails stays a draft, recorded `pr_draft` with the problems. **No, open them ready** opens each pull request ready for review once the repository's own checks pass, for teams whose own review tools pick a pull request up when it is ready; no verifier runs.

The verifier is a different model family from the lead on purpose, so its review does not share the author's blind spots.

A round offers at most eight cards, labelled by priority: P0 (high), P1 (medium), P2 (low). The first round offers P0 and P1 only, and says how many findings it is holding back. Run the check again in the same repository for the next round: it re-checks the held findings at the new commit, drops the ones fixed since, and offers the next eight without scanning again.

## Who can do what

| Agent | Model | Reads the code | Changes a checkout | Writes to the Git host |
| --- | --- | --- | --- | --- |
| Lead | Claude Opus 5.5 | Yes | In its own worktree, under the output folder's `worktrees/` | Pull requests, as drafts or ready, for approved areas only, and marking its own drafts ready |
| Reader | Claude Sonnet 5.5 | Yes | No: it has no shell and no write tool | No |
| Verifier | GPT-6.2 Astra, a different model family on purpose | Yes | Checks a commit out in its own worktree to run the checks; edits no file and never commits | No: it reads the draft with git, and replies to the lead |

`extensions/gate.mjs` refuses the tool call, as well as the instructions forbidding it: only the lead commits, pushes or uses `gh`, and no subagent writes or edits a file (the verifier replies with its verdict, and the lead writes it to `verification/`); a push names only `agent-ready/<area>` branches and runs, like `gh pr create --head agent-ready/<area>` (with `--draft` or without) and `gh pr ready agent-ready/<area>`, only after the review approved that area; `gh pr ready` takes only that branch name, and a number, a URL, no argument (the current branch) and `--undo` are refused; a command that changes a checkout runs only in a worktree under the output folder, never in the person's checkout; and merges, forced pushes, `git config`, `git stash` and every other `gh` write are refused. The gate reads `git` and `gh` by name, so a command hidden in a script is not seen: the access the session holds (the runtime's GitHub grant, or the person's own login) is the boundary that cannot be talked around. Turn on required-review branch protection.

## Run it on your own repository

1. Install the Introspection CLI and Pi (once; needs Node.js 24 or later):

   ```bash
   npm install -g @introspection-ai/cli @earendil-works/pi-coding-agent
   pi auth login anthropic       # sign in with your Claude account, or add --api-key
   ```

   The first run installs the Recipes extension Pi needs; nothing else is required.

2. Make your own copy of this Recipe (once), in a folder that is not inside a git repository:

   ```bash
   cd ~/src
   introspection init agent-ready --template template-agent-ready
   ```

   `init` copies this template without its history into `~/src/agent-ready`, a repository of its own that you can change, commit and later deploy. Run it outside the repository you want checked: inside a git repository, `init` adds the Recipe to that repository instead. The template is private, so your git credentials must reach `introspection-recipes/template-agent-ready`.

3. Run it from inside the repository you want checked:

   ```bash
   cd ~/src/your-repo
   introspection local --work-dir ~/src/agent-ready -- "Check this repository is agent-ready"
   ```

   `--work-dir` only tells the CLI where the Recipe is; the agent checks the repository you are in. Ask for "a report only" to change nothing, or name paths to leave out ("skip vendor/"). The results go to `.agent-ready/` at the root of your repository, which the agent adds to `.git/info/exclude` so git never sees it; delete the folder when you are done. Pi also leaves a `.pi/` folder of its own session state in the directory it runs in; delete it too, or add it to your ignore list. Fixes are made in worktrees under that folder, on `agent-ready/<area>` branches, and nothing is pushed or opened for an area you did not approve. The verifier asks for `openai/gpt-6.2-astra`: if your Pi cannot reach it, answer **No, open them ready** when asked about an independent review, or set the verifier's `ai.model` in your copy to a model it can reach, ideally of a different family from the lead's.

## Deploy on the platform

Sign up, then connect GitHub to your organization, so the agent can read the repositories to check and open pull requests on them. In the dashboard, or:

```bash
introspection login
introspection open --integrations github --wait
```

The GitHub App must reach every repository you want checked.

### Start the Operator

Ask the Operator, in the dashboard chat or with `introspection operator`:

> Create a new recipe from `template-agent-ready` and deploy it.

Tell it which repositories to check; it keeps your copy on Introspection, so there is no repository of your own to set up. When the runtime is ready, start a chat on it: "Check my repository is agent-ready".

### With the CLI

To keep your copy in a GitHub repository of your own:

1. Create your own copy of this template, grant it the repository to check, and push it to GitHub:

   ```bash
   introspection init agent-ready --template template-agent-ready
   cd agent-ready

   REPO=your-org/your-repo   # the repository to check
   introspection repositories add "$REPO"
   sed -i.bak "s#your-org/your-repo#$REPO#" .introspection/agent-ready.yaml && rm .introspection/agent-ready.yaml.bak

   git add -A && git commit -m "chore: check $REPO"
   git remote add origin git@github.com:${REPO%%/*}/agent-ready.git   # an empty repository you created on GitHub
   git push -u origin main
   ```

   To check several repositories, add each one and list it under `runtime.github.repositories` in `.introspection/agent-ready.yaml`.

   Keep the name `agent-ready`, so the manifest stays `.introspection/agent-ready.yaml`. The template is private, so your git credentials must reach `introspection-recipes/template-agent-ready`.

   `llm_mode: managed` runs the agents on Introspection's managed models, so no credential or endpoint is bound. To use your own key or keep model calls inside your boundary, see [Use your own model endpoint](#use-your-own-model-endpoint-llm_mode-byok).

   The GitHub App must reach your new repository too: with access to selected repositories only, add it there.

2. Turn on required-review branch protection on every branch the agent can push to.
3. `introspection check`, then `introspection runtimes create` from your copy to create the runtime and its first version. Later versions build from each push to your default branch. Start a chat on the runtime: "Check my repository is agent-ready".

## Use your own model endpoint (`llm_mode: byok`)

Optional. With `llm_mode: managed`, the agent's model calls, and so the source it reads, go through Introspection's model gateway. To send them only to an endpoint you choose, set `llm_mode: byok` in your copy's manifest and bind the endpoint:

```bash
introspection bindings credentials create --name ANTHROPIC_API_KEY --from-env ANTHROPIC_API_KEY -r agent-ready
introspection bindings endpoints create --kind llm --name anthropic \
  --endpoint-url https://<model endpoint inside your boundary> \
  --header 'x-api-key=${ANTHROPIC_API_KEY}' -r agent-ready
```

Set `ai.model` in `agents/*.yaml` to match the endpoint's provider. The verifier (`agents/ar-verifier.yaml`) runs on `openai/gpt-6.2-astra`, a different model family from the lead on purpose, so its review does not share the author's blind spots. Set it to a model your endpoint serves, of another family where it serves one, or answer **No, open them ready** when the agent asks about an independent review. The mode is fixed when a version is built, so a change applies from the next version built from your default branch.

## Package

| Path | What it is |
| --- | --- |
| `SYSTEM.md` | Trust, scope and the order of the steps |
| `agents/agent.yaml` | The lead, with `ask_user_question`, `introspection_open`, `review_artifacts`, `show_artifact` and two subagents |
| `agents/ar-reader.yaml` | Reads one area and replies with notes; it cannot change anything |
| `agents/ar-verifier.yaml` | Reviews a draft pull request it did not write, on a different model family, in its own worktree, and tries to show it is wrong |
| `skills/ar-connect` | Find or connect the code; set up the output; record the repository's own commands |
| `skills/ar-scan` | `scan.mjs` and its rules, `validate.mjs` (the findings contract), and how readers split the work |
| `skills/ar-review` | Grouping into at most eight areas a round, `cards.mjs`, and the question on an independent review |
| `skills/ar-fix` | Fix, pull request, independent review, and `summary.mjs` |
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
- A passing verifier shows the change passes the repository's checks and the verifier's attempts to break it. With **No, open them ready**, no verifier runs: the pull request has passed only the lead's own checks until your review tools read it.
- The defaults are opinionated: open version floors over carets, numeric base tags, a Makefile as the entry point. A repository that decided otherwise, and wrote down why, gets a `warn` the person can decline.

## Credits

The connect, review, fix and verify shape, the gate and the continuation follow Introspection's post-quantum Recipe.

## License

Apache-2.0.
