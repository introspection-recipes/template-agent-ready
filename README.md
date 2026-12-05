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
    review -- "approved: a change" --> fix
    fix["FIX<br/>The lead changes it in its own worktree,<br/>runs the checks and re-runs the rules"]
    fix --> gate{"GATE<br/>Is this area approved?"}
    gate -- no --> refused(["Refused"])
    gate -- yes --> draft(["Draft pull request opened on agent-ready/area"])
    draft --> ci["CI<br/>The lead confirms the draft and waits for its checks,<br/>at most 60 minutes and two fixes for a failure the change caused"]
    ci -- "still failing, or running<br/>after 60 minutes" --> held(["Left a draft, checks_failed or checks_pending,<br/>with a link to its checks"])
    ci -- "green" --> choice{{"Asked at the first green CI, and the answer holds:<br/>would you like a different model<br/>to review it before it's marked ready?"}}
    choice -- "No, I have my own review process" --> marked(["Marked ready for review.<br/>A person merges"])
    choice -- "Yes, review first" --> verify[["REVIEWER, the Recipes library's built-in one<br/>GPT-6.2 Astra by default<br/>reads the brief, runs nothing, changes nothing"]]
    verify -- "a blocking problem" --> refix["The lead checks each blocking problem, fixes<br/>the confirmed ones with new commits,<br/>and lists the minor ones for the person"]
    refix --> verify2[["SECOND REVIEW, the last<br/>checks the blocking problems are fixed<br/>and reviews only the new diff"]]
    verify -- "no blocking problem,<br/>or interrupted: no more fixes" --> green{"CI on the final commit,<br/>whatever the review found"}
    verify2 --> green
    green -- "review passed, CI green" --> marked
    green -- "CI failing, or still running<br/>after 60 minutes" --> draftci(["Left a draft,<br/>checks_failed or checks_pending"])
    green -- "a blocking problem stands,<br/>or the review was interrupted" --> kept(["Left a draft, review_failed,<br/>with what is still open"])
```

Each card is an outcome the person approves: why it matters, where, what changes, what keeps working, what they would still do (a repository setting, rotating a leaked secret), and how it is checked.

Each approved change follows the Recipes library's shared pull-request flow, the `review` skill's "From pull request to ready", the same in every coding-agent Recipe that uses it. This Recipe adds only its branch names, where it records outcomes, and what the review brief carries.

- **A draft first.** Each pull request opens as a draft on `agent-ready/<area>`, and the lead confirms it exists at the commit it pushed.
- **CI before anything else.** The lead waits for the draft's checks, 15 minutes at a time and at most 60 minutes in all, and fixes a failure the change caused with a new commit, at most two. A failure is recorded as pre-existing, and not fixed, only when the same check fails the same way on the base branch. A pull request that shows no checks yet is not taken to have none: the lead polls `gh pr checks` every 20 seconds for at most 3 minutes, and records `none` only when no check registers and no workflow runs on pull requests. When CI is still failing or running at the end, the pull request stays a draft, `checks_failed` or `checks_pending`, nothing is asked and no review starts, and the lead gives the link to its checks.
- **Then one question.** Once a pull request's CI is green, the lead asks once whether a different model should review it before it is marked ready, and the answer holds for the rest of the run. **No, I have my own review process** marks it ready (`verifier` `skipped`), for teams whose existing reviewers, including any AI review agents, take it from there. **Yes, review first**, or no answer, starts a review.
- **The review.** The reviewer is the Recipes library's built-in one, started with the agent tool's `review` action, on GPT-6.2 Astra by default: a different model family from the lead on purpose, so its review does not share the author's blind spots. It reads the brief and the changed files, runs no commands and changes nothing, so the lead's brief carries what it weighs: the card, the diff, the checks the lead ran on the change and on the unchanged repository, the scanner's comparison, and the rules the change follows. It replies with each problem as `blocking` (wrong or broken behaviour, a false claim, a security issue, a check the change makes fail, or a piece the card promised that is missing) or `minor`; a review fails only on a blocking one. The lead checks each blocking problem against the code, fixes the confirmed ones with new commits, and has it reviewed once more, scoped to the diff since: at most two reviews, never a third. Minor problems are listed for the person, since the pull request's body is written once. A review that ends without a verdict is recorded `interrupted` and ends the review: nothing more is fixed or reviewed, and the draft stays with `review_failed`.
- **Ready only when green.** After the last review the lead checks CI again on the final commit. A draft is marked ready only when the review passed and every required check passed, was skipped, or fails the same way on the base branch; otherwise it stays a draft, with `checks_failed`, `checks_pending` or `review_failed`.

`decisions.json` and `summary.json` record each pull request's outcome, the review (`pass`, `fail`, `interrupted`, `skipped`, or none when CI was never green) and its CI state on its final commit (`pass`, `fail`, `pending` or `none`).

A round offers at most eight cards, labelled by priority: P0 (high), P1 (medium), P2 (low). The first round offers P0 and P1 only, and says how many findings it is holding back. Run the check again in the same repository for the next round: it re-checks the held findings at the new commit, drops the ones fixed since, and offers the next eight without scanning again.

## Who can do what

| Agent | Model | Reads the code | Changes a checkout | Writes to the Git host |
| --- | --- | --- | --- | --- |
| Lead | Claude Opus 5.5 | Yes | In its own worktree, under the output folder's `worktrees/` | Pull requests, as drafts or ready, for approved areas only, and marking its own drafts ready |
| Reader | Claude Sonnet 5.5 | Yes | No: it has no shell and no write tool | No |
| Reviewer | GPT-6.2 Astra by default: the Recipes library's built-in reviewer, a different model family on purpose | Yes, what the brief names | No: it runs no commands and has no write tool | No: it replies to the lead |

`extensions/gate.mjs` refuses the tool call, as well as the instructions forbidding it: only the lead commits, pushes or uses `gh`, told from a subagent by its session rather than its name, so the Recipes library's built-in reviewer is refused `gh` like any other subagent, and no subagent writes or edits a file (the reviewer replies with its verdict, and the lead writes it to `verification/`); a push names only `agent-ready/<area>` branches and runs, like `gh pr create --head agent-ready/<area>` (with `--draft` or without) and `gh pr ready agent-ready/<area>`, only after the review approved that area; `gh pr ready` takes only that branch name, and a number, a URL, no argument (the current branch) and `--undo` are refused; a command that changes a checkout runs only in a worktree under the output folder, never in the person's checkout; and merges, forced pushes, `git config`, `git stash` and every other `gh` write are refused. The gate reads `git` and `gh` by name, so a command hidden in a script is not seen: the access the session holds (the runtime's GitHub grant, or the person's own login) is the boundary that cannot be talked around. Turn on required-review branch protection.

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

   `--work-dir` only tells the CLI where the Recipe is; the agent checks the repository you are in. Ask for "a report only" to change nothing, or name paths to leave out ("skip vendor/"). The results go to `.agent-ready/` at the root of your repository, which the agent adds to `.git/info/exclude` so git never sees it; delete the folder when you are done. Pi also leaves a `.pi/` folder of its own session state in the directory it runs in; delete it too, or add it to your ignore list. Fixes are made in worktrees under that folder, on `agent-ready/<area>` branches, and nothing is pushed or opened for an area you did not approve. The verifier asks for `openai/gpt-6.2-astra`: if your Pi cannot reach it, answer **No, I have my own review process** when asked about an independent review, or set the verifier's `ai.model` in your copy to a model it can reach, ideally of a different family from the lead's.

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

Tell it which repositories to check. When the runtime is ready, start a chat on it: "Check my repository is agent-ready".

### With the CLI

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

Set `ai.model` in `agents/*.yaml` to match the endpoint's provider. The reviewer is the Recipes library's built-in one, on its default `openai/gpt-6.2-astra`, a different model family from the lead on purpose, so its review does not share the author's blind spots. To use a model your endpoint serves, of another family where it serves one, add `"model": "<provider>/<model_id>"` to the review call in `skills/ar-fix/SKILL.md`, or answer **No, I have my own review process** when the agent asks about a review. The mode is fixed when a version is built, so a change applies from the next version built from your default branch.

## Package

| Path | What it is |
| --- | --- |
| `SYSTEM.md` | Trust, scope and the order of the steps |
| `agents/agent.yaml` | The lead, with `ask_user_question`, `introspection_open`, `review_artifacts`, `show_artifact` and the reader subagent, which gives it the agent tool and its `review` action |
| `agents/ar-reader.yaml` | Reads one area and replies with notes; it cannot change anything |
| `skills/ar-connect` | Find or connect the code; set up the output; record the repository's own commands |
| `skills/ar-scan` | `scan.mjs` and its rules, `validate.mjs` (the findings contract), and how readers split the work |
| `skills/ar-review` | Grouping into at most eight areas a round, and `cards.mjs` |
| `skills/ar-fix` | Fix, the draft pull request, what this Recipe adds to the shared flow (branch names, outcomes, the review brief), and `summary.mjs` |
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
- A passing review shows the reviewer found no blocking problem in the brief and the changed files; it runs no checks itself, and relies on the output the lead gives it and on CI. With **No, I have my own review process**, no review runs: the pull request has passed CI and the lead's own checks until your review tools read it.
- The defaults are opinionated: open version floors over carets, numeric base tags, a Makefile as the entry point. A repository that decided otherwise, and wrote down why, gets a `warn` the person can decline.

## Credits

The connect, review, fix and verify shape, the gate and the continuation follow Introspection's post-quantum Recipe.

## License

Apache-2.0.
