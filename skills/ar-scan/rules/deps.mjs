// Dependencies: Dependabot covers every manifest, ranges are open floors,
// installs are locked, and nothing comes from a git source.

import { FIXTURE, basename, dirOf } from "../lib/repo.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

const DOCKERFILE = /(^|\/)(Dockerfile|Containerfile)(\.[\w.-]+)?$|\.[Dd]ockerfile$/;
const COMPOSE = /(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/;
const JS_LOCKS = ["pnpm-lock.yaml", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lockb", "bun.lock"];
const PY_LOCKS = ["uv.lock", "poetry.lock", "pdm.lock", "Pipfile.lock", "pylock.toml", "requirements.lock", "requirements.txt"];

// Which Dependabot ecosystems may cover a manifest of each kind.
const ACCEPTS = {
  npm: ["npm", "bun"],
  python: ["pip", "uv"],
  cargo: ["cargo"],
  gomod: ["gomod"],
  docker: ["docker"],
  "docker-compose": ["docker-compose"],
  "github-actions": ["github-actions"],
  helm: ["helm"],
  terraform: ["terraform"],
  bundler: ["bundler"],
  maven: ["maven"],
  gradle: ["gradle"],
  swift: ["swift"],
  composer: ["composer"],
  mix: ["mix"],
  pub: ["pub"],
  nuget: ["nuget"],
  devcontainers: ["devcontainers"],
};

function deps(pkg) {
  return { ...pkg?.dependencies, ...pkg?.devDependencies, ...pkg?.optionalDependencies, ...pkg?.peerDependencies };
}

// Directories whose manifest makes every directory below a workspace member,
// so one Dependabot entry and one lockfile at the root cover them.
export function workspaceRoots(repo) {
  const roots = { npm: [], python: [], cargo: [], gomod: [] };
  for (const rel of repo.find(/(^|\/)pnpm-workspace\.yaml$/)) roots.npm.push(dirOf(rel));
  for (const rel of repo.find(/(^|\/)package\.json$/)) if (repo.json(rel)?.workspaces) roots.npm.push(dirOf(rel));
  for (const rel of repo.find(/(^|\/)pyproject\.toml$/)) if (/^\[tool\.uv\.workspace\]/m.test(repo.read(rel) ?? "")) roots.python.push(dirOf(rel));
  for (const rel of repo.find(/(^|\/)Cargo\.toml$/)) if (/^\[workspace\]/m.test(repo.read(rel) ?? "")) roots.cargo.push(dirOf(rel));
  for (const rel of repo.find(/(^|\/)go\.work$/)) roots.gomod.push(dirOf(rel));
  return roots;
}

function inside(dir, root) {
  return root === "" || dir === root || dir.startsWith(`${root}/`);
}

function memberOf(roots, dir) {
  return (roots ?? []).find((root) => root !== dir && inside(dir, root)) ?? null;
}

// Every manifest Dependabot could update: { kind, dir, path }.
export function manifests(repo) {
  const out = [];
  const add = (kind, rel, dir = dirOf(rel)) => out.push({ kind, dir, path: rel });
  for (const rel of repo.files) {
    if (FIXTURE.test(rel)) continue;
    const name = basename(rel);
    if (name === "package.json") add("npm", rel);
    else if (/^(pyproject\.toml|setup\.py|Pipfile|requirements[\w.-]*\.(txt|in))$/.test(name)) add("python", rel);
    else if (name === "Cargo.toml") add("cargo", rel);
    else if (name === "go.mod") add("gomod", rel);
    else if (DOCKERFILE.test(rel)) add("docker", rel);
    else if (COMPOSE.test(rel)) add("docker-compose", rel);
    else if (name === "Chart.yaml" && /^dependencies\s*:/m.test(repo.read(rel) ?? "")) add("helm", rel);
    else if (/\.tf$/.test(name) && /\b(required_providers|source\s*=)/.test(repo.read(rel) ?? "")) add("terraform", rel);
    else if (name === "Gemfile") add("bundler", rel);
    else if (name === "pom.xml") add("maven", rel);
    else if (/^build\.gradle(\.kts)?$/.test(name)) add("gradle", rel);
    else if (name === "Package.swift") add("swift", rel);
    else if (name === "composer.json") add("composer", rel);
    else if (name === "mix.exs") add("mix", rel);
    else if (name === "pubspec.yaml") add("pub", rel);
    else if (/\.(cs|fs)proj$/.test(name)) add("nuget", rel);
    else if (/(^|\/)\.devcontainer(\/[^/]+)?\/devcontainer\.json$|^\.devcontainer\.json$/.test(rel)) add("devcontainers", rel);
  }
  if (repo.find(/^\.github\/workflows\/[^/]+\.ya?ml$/).length) add("github-actions", ".github/workflows", "");
  return out;
}

// Dependabot's configuration, read by indentation: one entry per
// `- package-ecosystem:` with the keys under it.
export function parseDependabot(lines) {
  const entries = [];
  let current = null;
  let indent = -1;
  let inDirectories = false;
  lines.forEach((line, i) => {
    const start = /^(\s*)-\s+package-ecosystem\s*:\s*["']?([\w-]+)/.exec(line);
    if (start) {
      indent = start[1].length;
      current = { ecosystem: start[2], line: i + 1, dirs: [], keys: new Set() };
      entries.push(current);
      inDirectories = false;
      return;
    }
    if (!current || /^\s*(#.*)?$/.test(line)) return;
    const lead = /^(\s*)/.exec(line)[1].length;
    if (lead <= indent) {
      current = null;
      return;
    }
    const key = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (key && lead === indent + 2) {
      current.keys.add(key[1]);
      inDirectories = key[1] === "directories";
      if (key[1] === "directory") current.dirs.push(clean(key[2]));
      if (inDirectories && key[2].trim().startsWith("[")) {
        for (const d of key[2].replace(/[[\]]/g, "").split(",")) if (d.trim()) current.dirs.push(clean(d));
      }
      return;
    }
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (inDirectories && item) current.dirs.push(clean(item[1]));
  });
  return entries;
}

function clean(value) {
  return value
    .replace(/#.*$/, "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^\/+|\/+$/g, "");
}

function globToRegex(glob) {
  const escape = (part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*");
  return new RegExp(`^${glob.split("**").map(escape).join(".*")}$`);
}

function covers(entry, manifest, roots) {
  if (!(ACCEPTS[manifest.kind] ?? []).includes(entry.ecosystem)) return false;
  const want = manifest.kind === "github-actions" ? ["", ".github/workflows"] : [manifest.dir];
  const workspace = { npm: roots.npm, python: roots.python, cargo: roots.cargo, gomod: roots.gomod }[manifest.kind];
  const member = memberOf(workspace, manifest.dir);
  if (member !== null) want.push(member);
  return entry.dirs.some((dir) => want.some((w) => (dir.includes("*") ? globToRegex(dir).test(w) : dir === w)));
}

const DEPENDABOT = [".github/dependabot.yml", ".github/dependabot.yaml"];

function dependabot(repo) {
  const file = repo.first(...DEPENDABOT);
  return file ? { file, entries: parseDependabot(repo.lines(file)) } : null;
}

// One `"name": "range"` line of a package.json, as a place.
function depLine(repo, rel, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return repo.placeOf(rel, new RegExp(`"${escaped}"\\s*:`)) ?? at(rel);
}

const SOURCE_PIN = /^(git\+|git:|github:|gitlab:|bitbucket:|https?:\/\/)|^[\w.-]+\/[\w.-]+(#.*)?$/;

export const rules = [
  {
    id: "deps.dependabot-present",
    category: "deps",
    severity: "medium",
    title: "Dependabot is configured",
    run(repo) {
      const found = manifests(repo);
      if (found.length === 0) return na("No manifest Dependabot updates.");
      const config = dependabot(repo);
      if (config) return pass(`${config.entries.length} update entries.`, [at(config.file)]);
      const renovate = repo.first("renovate.json", "renovate.json5", ".renovaterc", ".renovaterc.json", ".github/renovate.json", ".github/renovate.json5");
      if (renovate) return warn("Renovate is configured instead of Dependabot.", [at(renovate)]);
      return fail(
        `No .github/dependabot.yml, and ${found.length} manifests it could update.`,
        found.slice(0, 10).map((m) => at(m.path)),
      );
    },
  },
  {
    id: "deps.dependabot-coverage",
    category: "deps",
    severity: "medium",
    title: "Every ecosystem and directory has a Dependabot entry",
    run(repo) {
      const config = dependabot(repo);
      if (!config) return na("No Dependabot configuration.");
      const roots = workspaceRoots(repo);
      const seen = new Set();
      const missing = [];
      for (const m of manifests(repo)) {
        const key = `${m.kind}:${m.dir}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!config.entries.some((e) => covers(e, m, roots))) missing.push(m);
      }
      if (missing.length === 0) return pass(`Every manifest directory is covered (${seen.size}).`, [at(config.file)]);
      const kinds = [...new Set(missing.map((m) => m.kind))].join(", ");
      return fail(
        `${missing.length} manifest directories have no entry (${kinds}).`,
        missing.map((m) => at(m.path)),
      );
    },
  },
  {
    id: "deps.dependabot-groups",
    category: "deps",
    severity: "low",
    title: "Dependabot groups compatible updates",
    run(repo) {
      const config = dependabot(repo);
      if (!config) return na("No Dependabot configuration.");
      const without = config.entries.filter((e) => !e.keys.has("groups"));
      return without.length
        ? warn(
            `${without.length} of ${config.entries.length} entries open one pull request per dependency.`,
            without.map((e) => at(config.file, e.line)),
          )
        : pass("Every entry groups its updates.");
    },
  },
  {
    id: "deps.dependabot-cooldown",
    category: "deps",
    severity: "low",
    title: "Third-party updates wait out a cooldown",
    run(repo) {
      const config = dependabot(repo);
      if (!config) return na("No Dependabot configuration.");
      const without = config.entries.filter((e) => !e.keys.has("cooldown"));
      return without.length
        ? warn(
            `${without.length} of ${config.entries.length} entries take a release the day it is published.`,
            without.map((e) => at(config.file, e.line)),
          )
        : pass("Every entry has a cooldown.");
    },
  },
  {
    id: "deps.dependabot-commit-message",
    category: "deps",
    severity: "low",
    title: "Dependabot writes Conventional Commit messages",
    run(repo) {
      const config = dependabot(repo);
      if (!config) return na("No Dependabot configuration.");
      const without = config.entries.filter((e) => !e.keys.has("commit-message"));
      return without.length
        ? warn(
            `${without.length} of ${config.entries.length} entries use Dependabot's default commit message.`,
            without.map((e) => at(config.file, e.line)),
          )
        : pass("Every entry sets a commit-message prefix.");
    },
  },
  {
    id: "deps.version-floors",
    category: "deps",
    severity: "medium",
    title: "Dependency ranges are open floors (>=), not carets",
    run(repo) {
      const caretZero = [];
      const ceilings = [];
      let checked = 0;
      for (const rel of repo.find(/(^|\/)package\.json$/)) {
        if (FIXTURE.test(rel)) continue;
        const pkg = repo.json(rel);
        for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
          for (const [name, raw] of Object.entries(pkg?.[field] ?? {})) {
            const range = String(raw).replace(/^npm:.*@/, "");
            if (/^(workspace|file|link|portal|catalog):/.test(range) || SOURCE_PIN.test(range)) continue;
            checked += 1;
            if (/^[\^~]0\./.test(range)) caretZero.push(depLine(repo, rel, name));
            else if (/^[\^~]/.test(range) || /^\d+\.\d+\.\d+$/.test(range)) ceilings.push(depLine(repo, rel, name));
          }
        }
      }
      for (const rel of repo.find(/(^|\/)Cargo\.toml$/)) {
        let section = "";
        repo.lines(rel).forEach((line, i) => {
          const header = /^\s*\[([^\]]+)\]/.exec(line);
          if (header) {
            section = header[1];
            return;
          }
          if (!/(^|\.)dependencies$/.test(section) || /dev-dependencies$/.test(section)) return;
          const m = /^\s*[\w-]+\s*=\s*(?:"([^"]+)"|\{[^}]*\bversion\s*=\s*"([^"]+)")/.exec(line);
          if (!m) return;
          checked += 1;
          if (/^\^?0\./.test(m[1] ?? m[2])) ceilings.push(at(rel, i + 1));
        });
      }
      for (const rel of repo.find(/(^|\/)pyproject\.toml$/)) {
        let inList = false;
        let section = "";
        repo.lines(rel).forEach((line, i) => {
          const header = /^\s*\[([^\]]+)\]/.exec(line);
          if (header) {
            section = header[1];
            inList = false;
          }
          if (/^\s*(dependencies|[\w-]+)\s*=\s*\[/.test(line) && /^project(\.optional-dependencies)?$/.test(section)) inList = true;
          if (inList) {
            for (const spec of line.matchAll(/"([^"]+)"/g)) {
              checked += 1;
              if (/~=|==|\^|</.test(spec[1].split(";")[0])) ceilings.push(at(rel, i + 1));
            }
          }
          if (inList && /\]/.test(line)) inList = false;
          if (section === "tool.poetry.dependencies" && /^\s*[\w-]+\s*=\s*"\^/.test(line)) ceilings.push(at(rel, i + 1));
        });
      }
      if (checked === 0) return na("No dependency ranges to read.");
      if (caretZero.length) {
        return fail(`${caretZero.length} ranges pin a 0.x minor (a caret or tilde on 0.x is a ceiling), and ${ceilings.length} more have an upper bound.`, [
          ...caretZero,
          ...ceilings,
        ]);
      }
      if (ceilings.length) return warn(`${ceilings.length} of ${checked} ranges carry an upper bound (caret, tilde, ~=, == or <).`, ceilings);
      return pass(`${checked} ranges are open floors.`);
    },
  },
  {
    id: "deps.lockfiles",
    category: "deps",
    severity: "medium",
    title: "Every install root commits its lockfile",
    run(repo) {
      const roots = workspaceRoots(repo);
      const missing = [];
      const libraries = [];
      let checked = 0;
      const hasIn = (dir, names) => names.some((n) => repo.has(dir ? `${dir}/${n}` : n));
      for (const rel of repo.find(/(^|\/)package\.json$/)) {
        const dir = dirOf(rel);
        if (FIXTURE.test(rel) || memberOf(roots.npm, dir) !== null) continue;
        if (Object.keys(deps(repo.json(rel))).length === 0) continue;
        checked += 1;
        if (!hasIn(dir, JS_LOCKS)) missing.push(at(rel));
      }
      for (const rel of repo.find(/(^|\/)pyproject\.toml$/)) {
        const dir = dirOf(rel);
        if (memberOf(roots.python, dir) !== null || !/^\s*dependencies\s*=\s*\[\s*("|$)/m.test(repo.read(rel) ?? "")) continue;
        checked += 1;
        if (!hasIn(dir, PY_LOCKS)) missing.push(at(rel));
      }
      for (const rel of repo.find(/(^|\/)Cargo\.toml$/)) {
        const dir = dirOf(rel);
        if (memberOf(roots.cargo, dir) !== null) continue;
        checked += 1;
        if (!hasIn(dir, ["Cargo.lock"])) libraries.push(at(rel));
      }
      for (const rel of repo.find(/(^|\/)go\.mod$/)) {
        if (!/^require\b/m.test(repo.read(rel) ?? "")) continue;
        checked += 1;
        if (!hasIn(dirOf(rel), ["go.sum"])) missing.push(at(rel));
      }
      if (checked === 0) return na("No install root with dependencies.");
      // The repository's own root unlocked is a fail; a nested package or a
      // Rust library without one may be deliberate, so the lead reads it.
      if (missing.some((p) => !p.path.includes("/")))
        return fail(`The root install has no lockfile; ${missing.length + libraries.length} of ${checked} roots are unlocked.`, [...missing, ...libraries]);
      if (missing.length || libraries.length)
        return warn(`${missing.length + libraries.length} of ${checked} nested install roots have no lockfile.`, [...missing, ...libraries]);
      return pass(`${checked} install roots are locked.`);
    },
  },
  {
    id: "deps.no-git-sources",
    category: "deps",
    severity: "low",
    title: "Dependencies come from a registry, not a git source",
    run(repo) {
      const found = [];
      for (const rel of repo.find(/(^|\/)package\.json$/)) {
        if (FIXTURE.test(rel)) continue;
        for (const [name, range] of Object.entries(deps(repo.json(rel)))) {
          if (SOURCE_PIN.test(String(range))) found.push(depLine(repo, rel, name));
        }
      }
      for (const rel of repo.find(/(^|\/)(Cargo|pyproject)\.toml$/)) {
        repo.lines(rel).forEach((line, i) => {
          if (/\bgit\s*=\s*"|@\s*git\+|"git\+/.test(line)) found.push(at(rel, i + 1));
        });
      }
      return found.length
        ? warn(`${found.length} dependencies resolve from a git source, outside the registry and its review.`, found)
        : pass("Every dependency resolves from a registry.");
    },
  },
];
