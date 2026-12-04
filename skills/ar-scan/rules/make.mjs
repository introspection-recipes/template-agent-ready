// One entry point: a Makefile (or task runner) with a help target and the
// standard verbs, a README that runs the app end to end, agent instructions,
// and docs that name only commands that exist.

import { FIXTURE } from "../lib/repo.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

const MAKEFILES = ["Makefile", "GNUmakefile", "makefile"];
const JUSTFILES = ["justfile", "Justfile", ".justfile"];
const TASKFILES = ["Taskfile.yml", "Taskfile.yaml", "taskfile.yml", "taskfile.yaml"];
const DOCS =
  /^(README|CONTRIBUTING|AGENTS|CLAUDE|DEVELOPING|DEVELOPMENT|HACKING)\.md$|^docs\/(README|DEVELOPING|DEVELOPMENT|CONTRIBUTING|getting-started|local-development)\.md$/i;
// Verbs a contributor or an agent reaches for first, each with its usual names.
export const VERBS = {
  setup: /^(install|setup|deps|bootstrap|init)$/,
  run: /^(dev|run|up|start|serve|local|dev-up)$/,
  test: /^(test|tests|unit|test-unit|check-tests?)$/,
  lint: /^(lint|check|lint-all)$/,
  format: /^(format|fmt|format-all)$/,
  build: /^(build|all|compile)$/,
};

// Targets of a Makefile and the files it includes: { name, line, path, doc }.
export function makeTargets(repo) {
  const file = repo.first(...MAKEFILES);
  if (!file) return null;
  const files = [file, ...repo.find(/(^|\/)[^/]+\.mk$/)];
  const targets = [];
  const phony = new Set();
  for (const rel of files) {
    let continuing = false;
    repo.lines(rel).forEach((line, i) => {
      const p = /^\.PHONY\s*:\s*(.*)$/.exec(line) ?? (continuing ? [line, line] : null);
      if (p) {
        for (const t of p[1]
          .replace(/\\\s*$/, "")
          .trim()
          .split(/\s+/))
          if (t) phony.add(t);
        continuing = /\\\s*$/.test(line);
        return;
      }
      const m = /^([A-Za-z0-9][\w./%-]*(?:\s+[A-Za-z0-9][\w./%-]*)*)\s*:(?![=:])([^#]*?)(##\s*(.*))?$/.exec(line);
      if (!m || /^\s/.test(line)) return;
      for (const name of m[1].split(/\s+/)) targets.push({ name, line: i + 1, path: rel, doc: m[4]?.trim() ?? null });
    });
  }
  return { file, targets, phony, defaultGoal: /^\.DEFAULT_GOAL\s*:?=\s*(\S+)/m.exec(repo.read(file) ?? "")?.[1] ?? targets[0]?.name ?? null };
}

function justRecipes(repo) {
  const file = repo.first(...JUSTFILES);
  if (!file) return null;
  const names = [];
  for (const line of repo.lines(file)) {
    const m = /^@?([A-Za-z][\w-]*)(\s+[^:=]*)?:(?!=)/.exec(line);
    if (m) names.push(m[1]);
  }
  return { file, names };
}

function taskNames(repo) {
  const file = repo.first(...TASKFILES);
  if (!file) return null;
  const names = [];
  let inTasks = false;
  for (const line of repo.lines(file)) {
    if (/^tasks\s*:/.test(line)) inTasks = true;
    else if (/^\S/.test(line)) inTasks = false;
    const m = /^ {2}([\w:-]+)\s*:/.exec(line);
    if (inTasks && m) names.push(m[1]);
  }
  return { file, names };
}

// Every name a contributor can run: make targets, just recipes, tasks and
// root package scripts.
function runnable(repo) {
  const make = makeTargets(repo);
  const just = justRecipes(repo);
  const task = taskNames(repo);
  const scripts = repo.find(/(^|\/)package\.json$/).flatMap((f) => Object.keys(repo.json(f)?.scripts ?? {}));
  return {
    make,
    just,
    task,
    scripts,
    names: new Set([...(make?.targets.map((t) => t.name) ?? []), ...(just?.names ?? []), ...(task?.names ?? []), ...scripts]),
  };
}

// The code in a Markdown file, line by line: fenced blocks and inline spans.
function codeLines(lines) {
  const out = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced) out.push({ line: i + 1, code: line });
    else for (const m of line.matchAll(/`([^`]+)`/g)) out.push({ line: i + 1, code: m[1] });
  });
  return out;
}

const INVOCATIONS = [
  { tool: "make", re: /(?:^|[\s;&|(])make\s+((?:-\S+\s+|\w+=\S*\s+)*)([A-Za-z][\w./*-]*)/g },
  { tool: "just", re: /(?:^|[\s;&|(])just\s+()([A-Za-z][\w*-]*)/g },
  { tool: "script", re: /(?:^|[\s;&|(])(?:npm|pnpm|yarn|bun)\s+((?:-\S+\s+\S+\s+)*)run\s+([A-Za-z][\w:.*-]*)/g },
];

export const rules = [
  {
    id: "make.entry-point",
    category: "make",
    severity: "medium",
    title: "A Makefile (or task runner) is the one entry point",
    run(repo) {
      const r = runnable(repo);
      const file = r.make?.file ?? r.just?.file ?? r.task?.file;
      if (file) return pass(`Entry point: ${file}.`, [at(file)]);
      if (r.scripts.length)
        return warn("Only package scripts: fine for one language, but a Makefile gives every tool and agent one entry point.", [at("package.json")]);
      const manifests = new Set(
        repo.files.filter((f) => /(^|\/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/.test(f) && !FIXTURE.test(f)).map((f) => f.split("/").pop()),
      );
      const services = repo.files.some((f) => /(^|\/)((docker-)?compose(\.[\w-]+)?\.ya?ml|Dockerfile)$/.test(f) && !FIXTURE.test(f));
      return manifests.size > 1 || services
        ? fail("No Makefile, justfile or Taskfile across several toolchains: each contributor rediscovers how to build, run and test.")
        : warn("No Makefile: the language's own tool is the only entry point, and nothing lists the commands.");
    },
  },
  {
    id: "make.help",
    category: "make",
    severity: "low",
    title: "`make` with no target prints documented help",
    run(repo) {
      const make = makeTargets(repo);
      if (!make) return na("No Makefile.");
      const visible = make.targets.filter((t) => !/[%.]/.test(t.name) && !t.name.startsWith("_"));
      const documented = visible.filter((t) => t.doc);
      const help = make.targets.find((t) => t.name === "help");
      const problems = [];
      if (!help) problems.push("no help target");
      else if (make.defaultGoal !== "help") problems.push("help is not the default goal");
      if (visible.length && documented.length / visible.length < 0.5)
        problems.push(`${documented.length} of ${visible.length} targets carry a \`## \` description`);
      return problems.length
        ? warn(`${problems.join("; ")}.`, [at(make.file, help?.line)])
        : pass(`help is the default and ${documented.length} targets are documented.`, [at(make.file, help.line)]);
    },
  },
  {
    id: "make.standard-verbs",
    category: "make",
    severity: "medium",
    title: "Setup, run, test, lint, format and build each have a command",
    run(repo) {
      const r = runnable(repo);
      if (r.names.size === 0) return na("No task runner or scripts.");
      const missing = Object.entries(VERBS)
        .filter(([, re]) => ![...r.names].some((n) => re.test(n.split(":")[0])))
        .map(([verb]) => verb);
      const file = r.make?.file ?? r.just?.file ?? r.task?.file ?? "package.json";
      if (missing.includes("test"))
        return fail(`No test command; also missing: ${missing.filter((m) => m !== "test").join(", ") || "nothing else"}.`, [at(file)]);
      return missing.length ? warn(`No command for ${missing.join(", ")}.`, [at(file)]) : pass("Every standard verb has a command.", [at(file)]);
    },
  },
  {
    id: "make.phony",
    category: "make",
    severity: "low",
    title: "Makefile targets that are not files are .PHONY",
    run(repo) {
      const make = makeTargets(repo);
      if (!make) return na("No Makefile.");
      const verbs = make.targets.filter((t) => Object.values(VERBS).some((re) => re.test(t.name)) || t.name === "help");
      const bad = verbs.filter((t) => !make.phony.has(t.name) && !repo.has(t.name));
      return bad.length
        ? warn(
            `${bad.map((t) => t.name).join(", ")} are not .PHONY; a file of that name silently skips them.`,
            bad.map((t) => at(t.path, t.line)),
          )
        : pass("Verb targets are .PHONY.");
    },
  },
  {
    id: "docs.commands-exist",
    category: "docs",
    severity: "medium",
    title: "Every make target and script the docs name exists",
    run(repo) {
      const r = runnable(repo);
      const docs = repo.files.filter((f) => DOCS.test(f));
      if (docs.length === 0) return na("No README, CONTRIBUTING or AGENTS file.");
      const bad = [];
      let named = 0;
      for (const rel of docs) {
        for (const { line, code } of codeLines(repo.lines(rel))) {
          for (const { tool, re } of INVOCATIONS) {
            for (const m of code.matchAll(re)) {
              const name = m[2];
              // Another directory's runner, a glob, or a placeholder is not this repository's target.
              if (/(^|\s)(-C|-f|--file|--filter|--dir|--prefix|-w|--workspace)\b/.test(m[1]) || /\bcd\s/.test(code) || /[*<>]/.test(name)) continue;
              named += 1;
              const known =
                tool === "make" ? r.make?.targets.some((t) => t.name === name) : tool === "just" ? r.just?.names.includes(name) : r.scripts.includes(name);
              if (!known) bad.push(at(rel, line));
            }
          }
        }
      }
      if (named === 0) return na("The docs name no make target or script.");
      return bad.length
        ? fail(`${bad.length} of ${named} commands the docs name do not exist; an agent following them fails first time.`, bad)
        : pass(`${named} documented commands exist.`);
    },
  },
  {
    id: "docs.readme-run",
    category: "docs",
    severity: "medium",
    title: "The README says how to run the app end to end",
    run(repo) {
      const readme = repo.first("README.md", "readme.md", "README.rst", "README");
      if (!readme) return fail("No README.");
      const lines = repo.lines(readme);
      const heading = lines.findIndex((l) =>
        /^#{1,4}\s.*\b(getting started|quick ?start|develop(ment|ing)?|local(ly)?|run(ning)?|setup|set up|install(ation)?|usage|build(ing)?)\b/i.test(l),
      );
      if (heading < 0) return warn("No getting-started, development or run section.", [at(readme)]);
      const after = lines.slice(heading + 1, heading + 60);
      const end = after.findIndex((l) => /^#{1,4}\s/.test(l) && !/^#{4}/.test(l));
      const section = end < 0 ? after : after.slice(0, end);
      return section.some((l) => /^\s*(```|~~~)/.test(l))
        ? pass("The README has a run section with commands.", [at(readme, heading + 1)])
        : warn("The run section has no commands to copy.", [at(readme, heading + 1)]);
    },
  },
  {
    id: "docs.agents-md",
    category: "docs",
    severity: "medium",
    title: "AGENTS.md tells a coding agent how to work in the repository",
    run(repo) {
      const agents = repo.first("AGENTS.md");
      const other =
        repo.first("CLAUDE.md", ".github/copilot-instructions.md", ".cursorrules", "GEMINI.md", ".windsurfrules") ?? repo.find(/^\.cursor\/rules\//)[0];
      if (!agents) {
        return other
          ? warn(`Only ${other}: AGENTS.md is the file most agents read; keep tool-specific files as a pointer to it.`, [at(other)])
          : fail("No AGENTS.md or other agent instructions.");
      }
      const text = repo.read(agents) ?? "";
      const missing = [];
      if (!/\b(test|pytest|vitest|jest|cargo test|go test)\b/i.test(text)) missing.push("how to test");
      if (!/\b(lint|ruff|eslint|clippy|golangci|format|prettier)\b/i.test(text)) missing.push("how to lint and format");
      return missing.length
        ? warn(`AGENTS.md does not say ${missing.join(" or ")}.`, [at(agents)])
        : pass("AGENTS.md names how to test and lint.", [at(agents)]);
    },
  },
  {
    id: "docs.contributing",
    category: "docs",
    severity: "low",
    title: "A contribution guide or pull request template",
    run(repo) {
      const file = repo.first(
        "CONTRIBUTING.md",
        ".github/CONTRIBUTING.md",
        "docs/CONTRIBUTING.md",
        ".github/pull_request_template.md",
        ".github/PULL_REQUEST_TEMPLATE.md",
        "PULL_REQUEST_TEMPLATE.md",
      );
      return file ? pass(`${file}.`, [at(file)]) : warn("No CONTRIBUTING.md or pull request template.");
    },
  },
  {
    id: "docs.codeowners",
    category: "docs",
    severity: "low",
    title: "CODEOWNERS routes reviews",
    run(repo) {
      const file = repo.first("CODEOWNERS", ".github/CODEOWNERS", "docs/CODEOWNERS");
      return file ? pass(`${file}.`, [at(file)]) : warn("No CODEOWNERS.");
    },
  },
  {
    id: "docs.license",
    category: "docs",
    severity: "low",
    title: "A LICENSE file",
    run(repo) {
      const file = repo.files.find((f) => /^(LICEN[CS]E|COPYING)(\.\w+)?$/i.test(f));
      return file ? pass(`${file}.`, [at(file)]) : warn("No LICENSE: nobody else may legally use the code.");
    },
  },
];
