---
name: ar-connect
description: "First step of an agent-ready check: find the code to check, or ask the person to connect it. Uses a checkout already here, or a repository this runtime is granted, or connects GitHub and registers a repository with introspection_open. Sets up the output directory outside the code and records how the repository checks itself."
---

# Agent-ready: connect the code

Find the one repository to check, get a checkout of it at a known commit, and set up where the results go. Say nothing about checks that pass; open with the first question only when one is needed.

## 1. Look for the code that is already here

In this order, and stop at the first that applies:

1. **A path the person named.** The prompt names a local directory to check: use it if it is a Git checkout, and say so if it is not. This is how the check runs on the person's own machine: `introspection local --work-dir <this Recipe>` started in a folder beside their checkout, naming the checkout in the prompt. When the working directory is inside the checkout they named, the run was started inside it: ask as item 2 says.
2. **A run started inside the checkout.** The working directory is inside a Git checkout (`git rev-parse --show-toplevel` succeeds) and it is not this Recipe's own directory: that is the code. The terminal shows only files under the working directory, and the results never go inside the checkout, so started this way the review cards and the report cannot be shown. Before scanning, say so in one sentence and ask with `ask_user_question`, header "Where", question "I can't show review cards from inside the checkout. How should I go on?": **Report only** ("I scan and write the report; you open it from the output folder") or **Stop** ("Start me again from a folder beside the checkout", with the command: `mkdir -p ../ar-check && cd ../ar-check && introspection local --work-dir <this Recipe> -- "Check <the checkout's path>"`). A person who already asked for a report only is not asked.
3. **A checkout the task asked for.** One directory under `/workspace/repos/`: that is the code. More than one: ask which, with `ask_user_question`, one option per directory.
4. **A repository this runtime is granted.** The session's repositories list the ones it may clone. One: clone it. Several: ask which, one option each, plus the person's own answer. Clone with `git clone https://github.com/<owner>/<name> /workspace/repos/<name>`; `git` authenticates with a short-lived token for a granted repository.

Then record the commit: `git -C <checkout> rev-parse HEAD`. Every finding cites this commit.

**Paths to leave out.** When the person names paths not to check ("skip the vendored SDK"), turn each into a repository-relative path prefix, record them as `exclude` in `run.json`, and pass each to the scanner as `--exclude`. Findings never cite an excluded path, and the report lists what was left out.

## 2. Otherwise, ask the person to connect it

Nothing above applies. Ask once, with `ask_user_question`, header "Code", question "Which repository should I check?":

- **A GitHub repository**: "Connect a repository in your GitHub organization."
- **Not now**: "Stop here; nothing is checked."

For **A GitHub repository**, each connection is its own call, with `wait: true`, on its own in a turn, naming the target and never a link:

1. If GitHub is not connected to the organization (the person says so, or registering below fails because of it): `introspection_open` with `{kind: "integration", provider: "github"}`, reason "So I can read the repository you choose".
2. Ask which repository, as `owner/name`, with `ask_user_question` and a typed answer.
3. `introspection_open` with `{kind: "repository", provider: "github", name: "<name>"}`, reason "So the project can reach <owner/name>". For a repository the GitHub App already reaches, this registers it with the project without opening GitHub. One the App cannot see needs the organization to give the App access to it: say so, and ask again once it has.

`connected` is what the person did, not proof. Try the clone.

- **It clones**: carry on.
- **It does not**: this runtime may clone only the repositories its version was built with. Tell the person in two sentences: the repository is now connected to the project, and this agent needs it added to its repositories and deployed again before it can read it, which the Operator does when asked "add <owner/name> to agent-ready's repositories and deploy". Then stop, as below.

On a host without `introspection_open`, give the same steps as the commands `introspection open --integrations github --wait` and `introspection open --repository --name <name> --wait` for the person to run, and wait for them to say they are done.

**Stopping here.** For **Not now**, or a repository that does not clone, set up the output as step 3 says, naming the repository `unconnected` when there is none. Write `run.json` with `commit` and `checkout` null, `run_status` `incomplete` and `reason` `not_now` or `awaiting_grant`, then run `ar-fix`'s summary step and end.

## 3. Set up the output

- **On the platform**: `OUT=/workspace/outputs/agent-ready`. The platform keeps it as the task's output files.
- **A local run started beside the checkout**: `OUT=<working directory>/outputs/agent-ready`, the same shape as on the platform, so the review can show the cards and the report. Give a card or the report to `review_artifacts` and `show_artifact` by its path under the working directory.
- **A local run started inside the checkout**: `OUT=$HOME/.introspection/agent-ready/<name>/<UTC timestamp>`. Never inside the checkout.

Write `$OUT/run.json`:

```json
{ "repository": "owner/name", "commit": "<sha>", "checkout": "<absolute path>", "exclude": [], "mode": "interactive", "run_status": "in_progress" }
```

`mode` is `interactive` when a person can answer in this session, and `delegated` when the task came from another agent or has no one to answer (the task's metadata says `"agent_ready": {"mode": "delegated"}`, or the first interactive tool call is declined). A delegated run never asks: where a step would ask, it records the question in `run.json` as `"pending"` and carries on with the default.

## 4. Learn how the repository checks itself

Before anything is scanned or changed, read how the repository is built and tested: its README and contribution guide, agent instructions (`AGENTS.md`, `CLAUDE.md`), the Makefile or task runner, package scripts, hook configuration, and the CI workflows that run on a pull request. Write `$OUT/commands.json`, one entry per command:

```json
[ { "command": "make lint", "covers": ["*.py", "*.ts"], "installed": true, "cost": "cheap", "ci": "ci.yml" } ]
```

`covers` is the paths or file kinds it checks; `installed` whether its tools are on this machine now; `cost` is `cheap` (under a minute), `slow`, or `expensive` (an image build, a cluster or a service stack); `ci` the workflow that already runs it on a pull request, if one does. Read the files; never run a command to find out what it does. The scan, the fix and the verifier all use this file, and nobody rediscovers it. A repository with no such commands has an empty list: that is itself a finding.

## 5. A fix task from an earlier scan

When the task metadata names `"agent_ready": {"approved": [...]}` and `/workspace/files/` holds that scan's `findings.json` and `areas.json`, do not scan again: copy both into `$OUT`, check them with `ar-review`'s `cards.mjs`, write `decisions.json` with the named areas `approved` and the rest `not_reviewed`, and go straight to `ar-fix`, which re-reads each finding at the current commit before changing anything.

## Done when

There is one checkout at a recorded commit, and `$OUT/run.json` and `$OUT/commands.json` exist. Or the person chose not now, or the repository is connected but not yet granted, and `summary.json` says so. Next is `ar-scan`, or `ar-fix` for a fix task from an earlier scan.
