// Where a repository says what it runs: CI workflows, hooks, task runners and
// package scripts. Rules ask whether a tool is run anywhere, and where.

const TASK_RUNNERS = /^(Makefile|GNUmakefile|makefile|justfile|Justfile|\.justfile|Taskfile\.ya?ml|taskfile\.ya?ml|mise\.toml|\.mise\.toml)$/;
const HOOK_FILES = /^(\.pre-commit-config\.ya?ml|\.?lefthook\.ya?ml|\.lintstagedrc(\.\w+)?|lint-staged\.config\.\w+)$/;

export function workflows(repo) {
  return repo.find(/^\.github\/workflows\/[^/]+\.ya?ml$/);
}

export function hookFiles(repo) {
  return repo.files.filter((rel) => HOOK_FILES.test(rel) || /^(\.githooks|\.husky|hooks|\.git-hooks)\/[^/_][^/]*$/.test(rel));
}

export function taskRunners(repo) {
  return repo.files.filter((rel) => TASK_RUNNERS.test(rel));
}

export function packageJsons(repo) {
  return repo.find(/(^|\/)package\.json$/);
}

// Every file that says what runs, by kind.
export function automation(repo) {
  if (repo._automation) return repo._automation;
  const ci = [...workflows(repo), ...repo.find(/^(\.gitlab-ci\.yml|\.circleci\/config\.yml|azure-pipelines\.yml|\.buildkite\/.+\.ya?ml)$/)];
  const hooks = hookFiles(repo);
  const tasks = [...taskRunners(repo), ...repo.find(/(^|\/)scripts\/[^/]+\.(sh|mjs|js|py)$/)];
  const scripts = packageJsons(repo);
  repo._automation = { ci, hooks, tasks, scripts, all: [...ci, ...hooks, ...tasks, ...scripts] };
  return repo._automation;
}

// The first place among `files` where a line matches `re`, or null.
export function mention(repo, files, re) {
  for (const rel of files) {
    const place = repo.placeOf(rel, re);
    if (place) return place;
  }
  return null;
}

export function mentionedAnywhere(repo, re) {
  return mention(repo, automation(repo).all, re);
}

export function mentionedInCi(repo, re) {
  return mention(repo, automation(repo).ci, re);
}

// Workflows triggered by a pull request.
export function prWorkflows(repo) {
  return workflows(repo).filter((rel) => /(^|[\s[,{-])(pull_request|pull_request_target|merge_group)\b/m.test(onBlock(repo.lines(rel))));
}

// The text of a workflow's `on:` trigger, inline or as a block.
export function onBlock(lines) {
  const start = lines.findIndex((line) => /^["']?on["']?\s*:/.test(line));
  if (start < 0) return "";
  const out = [lines[start].replace(/^["']?on["']?\s*:/, "")];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith("#")) break;
    out.push(lines[i]);
  }
  return out.join("\n");
}

// A workflow's jobs: name, first line and the lines of each, read by
// indentation under the top-level `jobs:` key.
export function jobs(lines) {
  const start = lines.findIndex((line) => /^jobs\s*:/.test(line));
  if (start < 0) return [];
  const out = [];
  let current = null;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && !line.startsWith("#")) break;
    const m = /^ {2}([\w.-]+)\s*:\s*(#.*)?$/.exec(line);
    if (m) {
      current = { name: m[1], line: i + 1, lines: [] };
      out.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return out;
}
