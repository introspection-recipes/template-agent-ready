---
name: ar-scan
description: "Second step of an agent-ready check: run the rule scanner over the connected repository, have ar-reader subagents judge what rules cannot (does the README really run the app, are the charts sound, does local mode work), merge it into banded findings, and write findings.json and REPORT.md. Read-only."
---

# Agent-ready: scan

The scan changes nothing in the repository. It reads, observes what the unchanged repository does, and writes only to `$OUT`. It never tests a fix or a proposed configuration: that waits for the review. Read `agent-ready-standards` first: it holds the rules, the bands and the targets this step uses.

## 1. Run the rules

```sh
node "<this skill's directory>/scan.mjs" "$CHECKOUT" --out "$OUT" [--exclude <prefix> ...]
```

It runs every rule and writes `$OUT/scan.json` (each rule's `status`, `severity`, `detail` and `places`) and `$OUT/SCORECARD.md` (a table per category). It reads only what git tracks or would track, never opens a file that usually holds secrets (it lists a committed `.env` by path without reading it), and never copies a line into its output.

A result is evidence to confirm, not a finding. The rules read configuration by pattern and indentation: they miss a setting spread across included files or generated at build time, and they can mistake an example or a vendored copy for the repository's own. A `pass` proves only that the pattern is there.

## 2. Read what rules cannot judge

Give each area to its own `ar-reader` subagent, all at once, with: the checkout path and commit, the area, the rule results in it from `scan.json`, the commands from `commands.json`, and the paths it must not open (`run.json`'s `exclude`). Each reader can only read, and replies with its notes: write each reply to `$OUT/notes/<area>.md` yourself. Without the subagent tool, read the areas yourself, in order, and say so in the report.

1. **Dependencies and images** (`deps`, `docker`). Confirm each failing rule at its places; find manifests and images the rules could not see (generated Dockerfiles, a base set in CI, a second package manager); say which upper bounds a comment justifies; read whether Dependabot's groups match how the packages really move together.
2. **The feedback loop** (`hooks`, `lint`, `ci`). Which checks run where, and what a change can skip: a hook CI never repeats, a linter configured but never run, a formatter CI only fixes, a required workflow skipped by its path filter, a job with secrets reachable from a fork. Whether the hooks are fast enough that nobody bypasses them.
3. **Deployment** (`helm` and any Kubernetes, Terraform or compose files that deploy). Whether each chart can be installed by someone who did not write it: documented values, sensible defaults, the service account and its permissions, resources, security context, probes, image and registry values, scheduling. What `helm template` would render with default values, read from the templates.
4. **Running it** (`local`, `make`, `docs`). Follow the README and `AGENTS.md` as a new contributor would, from clone to a running app and a passing test, and note each step that is missing, wrong or needs a credential the docs do not mention. Whether the Makefile's help is enough to find every verb, and whether `AGENTS.md` says what an agent most needs: layout, commands, and the rules the code does not show.

A reader writes one block per observation, most important first: the place with its line, what holds there, which rule it confirms, contradicts or adds to, and READ (it read the files) or INFERRED.

**Area 5 is yours, only while the readers work, and it stops when they finish.** Run only `cheap` commands from `commands.json` whose tools are `installed`, at most once each: `make help` or `make -n <target>`, and the test, lint and format-check commands. Never install a tool or a dependency, build an image, start a stack, or search outside the checkout (its `.agent-ready/` folder is yours, not the repository's); a command that fails for want of something missing is itself evidence, and a command that fails twice is dropped. Record each command, its exit status and how long it took in `$OUT/notes/local-run.md`: this is evidence `local_run`, and the strongest there is for "the documented commands work".

## 3. Merge into findings

One finding per distinct gap, listing every place it holds. A finding usually rests on one rule, but one gap seen by two rules is one finding (a missing formatter and no format check in CI are separate gaps; seven Dockerfiles on codename bases are one). A list much longer than about 30 for one repository still has duplicates.

For each finding, from the scan, the readers' notes and your own reading:

- **category**, from the rule's, and **rules**: the rule ids it rests on; empty only for a finding a reader made that no rule covers.
- **why**: what goes wrong for a person or an agent without it, in one sentence, in the repository's terms.
- **band**, by `agent-ready-standards`. **verdict** `confirmed` when you or a reader read it at the pinned commit or a command showed it; `unverified` with a `check` that settles it otherwise.
- **evidence**: `scan` when a rule result alone shows it, `read` when reading did, `local_run` when a command did.
- **target**: the kind of change (`add_config`, `change_config`, `add_command`, `document`, `upgrade`, `human_task`, `wait`) in one sentence.
- Practices already in place that the person would want to keep are `info` findings, with target `wait`.

Write `$OUT/findings.json` in rank order, ids `F-001` upward, then:

```sh
node "<this skill's directory>/validate.mjs" "$OUT/findings.json"
```

Fix every error it reports. Then re-open the cited place of the top ten findings yourself.

```json
{
  "id": "F-001",
  "title": "A pull request title can run commands in the release workflow",
  "category": "ci",
  "rules": ["ci.script-injection"],
  "band": "high", "verdict": "confirmed", "evidence": "read",
  "why": "Anyone who opens a pull request can run shell in a job that holds the release token.",
  "places": [{ "path": ".github/workflows/release.yml", "line": 41 }],
  "target": { "kind": "change_config", "summary": "Pass the title through env: and quote it" }
}
```

## 4. Write the report

`$OUT/REPORT.md`, short: one paragraph on how ready the repository is for agents and why; the scorecard table from `SCORECARD.md`; the ranked findings as a table (id, band, category, title, confirmed or not); detail only for `high` findings and the top ten, each with what goes wrong, for whom, and the smallest change that fixes it; what is already good (the `info` findings); then what was not covered and why (the paths `run.json` excludes, readers that did not run, the rules' limits). It names places by path and line and never quotes a secret.

## Done when

`findings.json` passes the validator, `REPORT.md` agrees with it, and every `fail` in `scan.json` has a finding or a stated reason it has none. Next is `ar-review`.
