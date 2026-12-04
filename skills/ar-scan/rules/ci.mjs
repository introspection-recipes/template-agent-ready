// GitHub Actions: pull requests are checked, tokens are least-privilege,
// untrusted input never reaches a shell, and runs are bounded.

import { jobs, mentionedAnywhere, onBlock, prWorkflows, workflows } from "../lib/automation.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

// Event fields an outside contributor writes. Interpolated into `run:` they
// are shell code.
const UNTRUSTED =
  /\$\{\{\s*(github\.head_ref|github\.event\.(issue\.(title|body)|pull_request\.(title|body|head\.(ref|label|repo\.default_branch))|comment\.body|review\.body|review_comment\.body|pages\.[^}]*page_name|commits\.[^}]*(message|author\.(email|name))|head_commit\.(message|author\.(email|name))|workflow_run\.(head_branch|display_title|head_commit\.message)|discussion\.(title|body)))/;
const BRANCH_REF = /^(main|master|develop|dev|trunk|HEAD|latest)$/;

// Lines that are shell: each `run:` value, inline or as a block, and an
// actions/github-script `script:` block.
export function shellLines(lines) {
  const out = [];
  let blockIndent = -1;
  lines.forEach((line, i) => {
    const indent = /^(\s*)/.exec(line)[1].length;
    if (blockIndent >= 0) {
      if (line.trim() === "" || indent > blockIndent) {
        out.push(i);
        return;
      }
      blockIndent = -1;
    }
    const m = /^(\s*)(?:-\s+)?(run|script)\s*:\s*(.*)$/.exec(line);
    if (!m) return;
    const key = m[1].length + (/^\s*-\s/.test(line) ? 2 : 0);
    if (/^[|>][-+]?\s*(#.*)?$/.test(m[3].trim())) blockIndent = key;
    else out.push(i);
  });
  return out;
}

export const rules = [
  {
    id: "ci.pr-checks",
    category: "ci",
    severity: "high",
    title: "CI runs on every pull request",
    run(repo) {
      const all = workflows(repo);
      const other = repo.first(".gitlab-ci.yml", ".circleci/config.yml", "azure-pipelines.yml", "Jenkinsfile", "bitbucket-pipelines.yml");
      if (all.length === 0 && other) return na(`CI is ${other}; the GitHub Actions checks do not apply.`);
      if (all.length === 0) return fail("No CI: nothing checks a pull request before it merges.");
      const pr = prWorkflows(repo);
      return pr.length
        ? pass(
            `${pr.length} workflows run on pull requests.`,
            pr.map((f) => at(f)),
          )
        : fail(
            "No workflow runs on pull_request.",
            all.map((f) => at(f)),
          );
    },
  },
  {
    id: "ci.permissions",
    category: "ci",
    severity: "medium",
    title: "Every workflow declares least-privilege token permissions",
    run(repo) {
      const all = workflows(repo);
      if (all.length === 0) return na("No workflows.");
      const bad = [];
      for (const rel of all) {
        const lines = repo.lines(rel);
        const writeAll = lines.findIndex((l) => /^\s*permissions\s*:\s*write-all\b/.test(l));
        if (writeAll >= 0) {
          bad.push(at(rel, writeAll + 1));
          continue;
        }
        if (lines.some((l) => /^permissions\s*:/.test(l))) continue;
        const list = jobs(lines);
        const unset = list.filter((j) => !j.lines.some((l) => /^ {4}permissions\s*:/.test(l)));
        if (list.length === 0 || unset.length) bad.push(at(rel, unset[0]?.line));
      }
      return bad.length
        ? fail(`${bad.length} of ${all.length} workflows run with the repository's default token permissions or write-all.`, bad)
        : pass(`${all.length} workflows declare permissions.`);
    },
  },
  {
    id: "ci.script-injection",
    category: "ci",
    severity: "high",
    title: "No untrusted event text is interpolated into a shell",
    run(repo) {
      const all = workflows(repo);
      if (all.length === 0) return na("No workflows.");
      const bad = [];
      for (const rel of all) {
        const lines = repo.lines(rel);
        for (const i of shellLines(lines)) if (UNTRUSTED.test(lines[i])) bad.push(at(rel, i + 1));
      }
      return bad.length
        ? fail(`${bad.length} run steps interpolate text a contributor controls; pass it through env: instead.`, bad)
        : pass("No run step interpolates untrusted event text.");
    },
  },
  {
    id: "ci.pull-request-target",
    category: "ci",
    severity: "high",
    title: "pull_request_target never checks out the contributor's code",
    run(repo) {
      const targets = workflows(repo).filter((rel) => /\bpull_request_target\b/.test(onBlock(repo.lines(rel))));
      if (targets.length === 0) return na("No pull_request_target workflow.");
      const bad = [];
      for (const rel of targets) {
        repo.lines(rel).forEach((line, i) => {
          if (/^\s*ref\s*:.*\$\{\{\s*(github\.event\.pull_request\.head\.(sha|ref)|github\.head_ref)/.test(line)) bad.push(at(rel, i + 1));
        });
      }
      return bad.length
        ? fail("A pull_request_target workflow checks out the pull request's head with a write token and secrets.", bad)
        : pass(
            `${targets.length} pull_request_target workflows check out only the base.`,
            targets.map((f) => at(f)),
          );
    },
  },
  {
    id: "ci.action-refs",
    category: "ci",
    severity: "low",
    title: "Third-party actions are pinned to a release, not a branch",
    run(repo) {
      const all = workflows(repo);
      if (all.length === 0) return na("No workflows.");
      const bad = [];
      let count = 0;
      for (const rel of all) {
        repo.lines(rel).forEach((line, i) => {
          const m = /^\s*(?:-\s+)?uses\s*:\s*["']?([^"'\s#]+)/.exec(line);
          if (!m || m[1].startsWith("./") || m[1].startsWith("docker://")) return;
          count += 1;
          const ref = m[1].includes("@") ? m[1].slice(m[1].lastIndexOf("@") + 1) : "";
          if (!ref || BRANCH_REF.test(ref)) bad.push(at(rel, i + 1));
        });
      }
      if (count === 0) return na("No third-party actions.");
      return bad.length
        ? warn(`${bad.length} of ${count} actions follow a branch, so their code changes under you.`, bad)
        : pass(`${count} actions are pinned to a release or commit.`);
    },
  },
  {
    id: "ci.concurrency",
    category: "ci",
    severity: "low",
    title: "Pull request workflows cancel superseded runs",
    run(repo) {
      const pr = prWorkflows(repo);
      if (pr.length === 0) return na("No pull request workflows.");
      const bad = pr.filter((rel) => !repo.lines(rel).some((l) => /^concurrency\s*:/.test(l) || /^ {4}concurrency\s*:/.test(l)));
      return bad.length
        ? warn(
            `${bad.length} of ${pr.length} pull request workflows keep running after a new push.`,
            bad.map((f) => at(f)),
          )
        : pass("Superseded runs are cancelled.");
    },
  },
  {
    id: "ci.timeouts",
    category: "ci",
    severity: "low",
    title: "Every job has a timeout",
    run(repo) {
      const all = workflows(repo);
      if (all.length === 0) return na("No workflows.");
      const bad = [];
      let total = 0;
      for (const rel of all) {
        for (const job of jobs(repo.lines(rel))) {
          if (job.lines.some((l) => /^ {4}uses\s*:/.test(l))) continue;
          total += 1;
          if (!job.lines.some((l) => /^ {4}timeout-minutes\s*:/.test(l))) bad.push(at(rel, job.line));
        }
      }
      if (total === 0) return na("No jobs read.");
      return bad.length ? warn(`${bad.length} of ${total} jobs can run for six hours.`, bad) : pass(`${total} jobs have a timeout.`);
    },
  },
  {
    id: "ci.actionlint",
    category: "ci",
    severity: "low",
    title: "Workflows are linted with actionlint",
    run(repo) {
      if (workflows(repo).length === 0) return na("No workflows.");
      const place = mentionedAnywhere(repo, /actionlint/);
      return place ? pass("actionlint runs.", [place]) : warn("Nothing lints the workflows; a broken one is found when it runs.");
    },
  },
  {
    id: "ci.pr-title",
    category: "ci",
    severity: "low",
    title: "Pull request titles follow Conventional Commits",
    run(repo) {
      if (workflows(repo).length === 0) return na("No workflows.");
      const config = repo.first(
        "commitlint.config.js",
        "commitlint.config.mjs",
        "commitlint.config.cjs",
        "commitlint.config.ts",
        ".commitlintrc",
        ".commitlintrc.json",
        ".commitlintrc.yml",
        "release-please-config.json",
        ".releaserc",
        ".releaserc.json",
      );
      const place = mentionedAnywhere(repo, /semantic-pull-request|commitlint|conventional-?commit|release-please/i);
      if (place) return pass("Titles are checked or released from Conventional Commits.", [place]);
      if (config) return pass("Releases read Conventional Commits.", [at(config)]);
      return warn("Nothing checks pull request titles, so the history cannot drive a changelog.");
    },
  },
];
