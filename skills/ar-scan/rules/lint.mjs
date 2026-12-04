// Linting and formatting: each language has a linter and a formatter, CI
// enforces both, and the toolchain version is written down.

import { automation, mention, mentionedAnywhere, mentionedInCi } from "../lib/automation.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

const EXT = {
  js: /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/,
  python: /\.py$/,
  rust: /\.rs$/,
  go: /\.go$/,
  swift: /\.swift$/,
  shell: /\.(sh|bash)$/,
};

// The languages with at least `min` source files outside fixtures.
export function languages(repo, min = 1) {
  const out = [];
  for (const [lang, re] of Object.entries(EXT)) {
    const count = repo.files.filter((f) => re.test(f) && !/(^|\/)(fixtures?|testdata)\//.test(f)).length;
    if (count >= min) out.push(lang);
  }
  return out;
}

function pyprojectHas(repo, re) {
  for (const rel of repo.find(/(^|\/)pyproject\.toml$/)) {
    const place = repo.placeOf(rel, re);
    if (place) return place;
  }
  return null;
}

function packageHas(repo, key) {
  for (const rel of repo.find(/(^|\/)package\.json$/)) {
    if (repo.json(rel)?.[key]) return at(rel);
  }
  return null;
}

function firstFile(repo, re) {
  const rel = repo.files.find((f) => re.test(f) && !f.includes("/fixtures/"));
  return rel ? at(rel) : null;
}

const LINTERS = {
  js: (repo) =>
    firstFile(repo, /(^|\/)(eslint\.config\.\w+|\.eslintrc(\.\w+)?|biome\.jsonc?|\.oxlintrc\.json|deno\.jsonc?)$/) ??
    packageHas(repo, "eslintConfig") ??
    mentionedAnywhere(repo, /\b(eslint|oxlint|biome (lint|check|ci))\b/),
  python: (repo) =>
    firstFile(repo, /(^|\/)(\.?ruff\.toml|\.flake8|\.pylintrc)$/) ??
    pyprojectHas(repo, /^\[tool\.(ruff|pylint|flake8)/) ??
    mentionedAnywhere(repo, /\bruff\s+check\b|\bflake8\b|\bpylint\b/),
  rust: (repo) => firstFile(repo, /(^|\/)\.?clippy\.toml$/) ?? mentionedAnywhere(repo, /cargo\s+(\+\S+\s+)?clippy/),
  go: (repo) => firstFile(repo, /(^|\/)\.golangci\.(ya?ml|toml|json)$/) ?? mentionedAnywhere(repo, /golangci-lint|staticcheck|\bgo\s+vet\b/),
  swift: (repo) => firstFile(repo, /(^|\/)\.swiftlint\.ya?ml$/) ?? mentionedAnywhere(repo, /swiftlint/),
  shell: (repo) => firstFile(repo, /(^|\/)\.shellcheckrc$/) ?? mentionedAnywhere(repo, /shellcheck/),
};

const FORMATTERS = {
  js: (repo) =>
    firstFile(repo, /(^|\/)(\.prettierrc(\.\w+)?|prettier\.config\.\w+|biome\.jsonc?|dprint\.jsonc?)$/) ??
    packageHas(repo, "prettier") ??
    mentionedAnywhere(repo, /\b(prettier|biome (format|check|ci)|dprint)\b/),
  python: (repo) => mentionedAnywhere(repo, /\bruff\s+format\b|\bblack\b|\bruff-format\b/) ?? pyprojectHas(repo, /^\[tool\.(black|ruff\.format)\]/),
  rust: (repo) => firstFile(repo, /(^|\/)\.?rustfmt\.toml$/) ?? mentionedAnywhere(repo, /cargo\s+(\+\S+\s+)?fmt|rustfmt/),
  go: (repo) => mentionedAnywhere(repo, /\bgofmt\b|\bgoimports\b|\bgofumpt\b|golangci-lint\s+fmt/),
  swift: (repo) => firstFile(repo, /(^|\/)\.swift-format$|(^|\/)\.swiftformat$/) ?? mentionedAnywhere(repo, /swift-format|swiftformat/),
  shell: (repo) => mentionedAnywhere(repo, /\bshfmt\b/),
};

const LINT_IN_CI =
  /\b(eslint|oxlint|biome (lint|check|ci)|ruff\s+check|flake8|pylint|clippy|golangci-lint|go\s+vet|staticcheck|swiftlint|shellcheck|(make|just|task)\s+lint\w*|(pnpm|npm|yarn|bun)\s+(run\s+)?lint\w*|(pre-commit|prek)\s+run|pre-commit\/action)\b/;
const FORMAT_IN_CI =
  /prettier\s+(.*\s)?(--check|-c)\b|format:check|fmt:check|format-check|fmt-check|check-format|ruff\s+format\s+(.*\s)?--check|black\s+(.*\s)?--check|cargo\s+(\+\S+\s+)?fmt\s+(.*\s)?--check|gofmt\s+-l|gofumpt\s+-l|biome\s+(check|ci)|dprint\s+check|swift-format\s+lint|(pre-commit|prek)\s+run|pre-commit\/action|(make|just|task)\s+(lint|check)\b/;

export const rules = [
  {
    id: "lint.linter",
    category: "lint",
    severity: "medium",
    title: "Every language in the repository has a linter",
    run(repo) {
      const langs = languages(repo).filter((l) => l !== "shell");
      if (langs.length === 0) return na("No source language the scanner knows.");
      const missing = langs.filter((l) => !LINTERS[l](repo));
      const found = langs.map((l) => LINTERS[l](repo)).filter(Boolean);
      return missing.length ? fail(`No linter for ${missing.join(", ")}.`, found) : pass(`Linters for ${langs.join(", ")}.`, found);
    },
  },
  {
    id: "lint.formatter",
    category: "lint",
    severity: "medium",
    title: "Every language has one formatter, so diffs carry only real changes",
    run(repo) {
      const langs = languages(repo).filter((l) => l !== "shell");
      if (langs.length === 0) return na("No source language the scanner knows.");
      const missing = langs.filter((l) => !FORMATTERS[l](repo));
      const found = langs.map((l) => FORMATTERS[l](repo)).filter(Boolean);
      return missing.length ? fail(`No formatter for ${missing.join(", ")}.`, found) : pass(`Formatters for ${langs.join(", ")}.`, found);
    },
  },
  {
    id: "lint.enforced-in-ci",
    category: "lint",
    severity: "medium",
    title: "CI fails a pull request that does not lint",
    run(repo) {
      if (languages(repo).length === 0) return na("No source to lint.");
      if (automation(repo).ci.length === 0) return fail("No CI configuration.");
      const place = mentionedInCi(repo, LINT_IN_CI);
      return place ? pass("CI lints.", [place]) : fail("No CI job runs a linter.");
    },
  },
  {
    id: "lint.format-check-in-ci",
    category: "lint",
    severity: "medium",
    title: "CI checks formatting, not only hooks",
    run(repo) {
      if (languages(repo).length === 0) return na("No source to format.");
      if (automation(repo).ci.length === 0) return fail("No CI configuration.");
      const place = mentionedInCi(repo, FORMAT_IN_CI);
      return place
        ? pass("CI checks formatting.", [place])
        : fail("No CI job checks formatting; an unformatted change merges and the next one carries its diff.");
    },
  },
  {
    id: "lint.typecheck",
    category: "lint",
    severity: "low",
    title: "Typed languages are type-checked strictly",
    run(repo) {
      const langs = languages(repo);
      const results = [];
      const missing = [];
      if (langs.includes("js") && repo.find(/(^|\/)tsconfig[\w.-]*\.json$/).length) {
        const strict = repo
          .find(/(^|\/)tsconfig[\w.-]*\.json$/)
          .map((f) => repo.placeOf(f, /"strict"\s*:\s*true/))
          .find(Boolean);
        if (strict) results.push(strict);
        else missing.push("TypeScript strict mode");
      }
      if (langs.includes("python")) {
        const typed =
          firstFile(repo, /(^|\/)(mypy\.ini|\.mypy\.ini|pyrightconfig\.json|ty\.toml)$/) ??
          pyprojectHas(repo, /^\[tool\.(mypy|pyright|ty|basedpyright)\]/) ??
          mentionedAnywhere(repo, /\b(mypy|pyright|basedpyright|ty\s+check)\b/);
        if (typed) results.push(typed);
        else missing.push("a Python type checker");
      }
      if (results.length === 0 && missing.length === 0) return na("No TypeScript or Python.");
      return missing.length ? warn(`No ${missing.join(" or ")}.`, results) : pass("Type checking is configured.", results);
    },
  },
  {
    id: "lint.toolchain-pinned",
    category: "lint",
    severity: "low",
    title: "The toolchain version is written down for every language",
    run(repo) {
      const langs = languages(repo);
      if (langs.length === 0) return na("No source language the scanner knows.");
      if (repo.first(".tool-versions", "mise.toml", ".mise.toml", ".devcontainer/devcontainer.json", "flake.nix")) {
        return pass("A version manager file pins the toolchain.", [
          at(repo.first(".tool-versions", "mise.toml", ".mise.toml", ".devcontainer/devcontainer.json", "flake.nix")),
        ]);
      }
      const missing = [];
      const found = [];
      const check = (lang, place) => (place ? found.push(place) : missing.push(lang));
      if (langs.includes("js")) {
        check("Node.js", firstFile(repo, /^(\.node-version|\.nvmrc)$/) ?? mention(repo, repo.find(/^package\.json$/), /"(engines|packageManager|volta)"\s*:/));
      }
      if (langs.includes("python")) check("Python", firstFile(repo, /^\.python-version$/) ?? pyprojectHas(repo, /^\s*requires-python\s*=/));
      if (langs.includes("rust"))
        check("Rust", firstFile(repo, /^rust-toolchain(\.toml)?$/) ?? mention(repo, repo.find(/^Cargo\.toml$/), /^\s*rust-version\s*=/));
      if (langs.includes("go")) check("Go", mention(repo, repo.find(/(^|\/)go\.mod$/), /^(go|toolchain)\s+\d/));
      if (found.length === 0 && missing.length === 0) return na("No language whose toolchain the scanner checks.");
      return missing.length ? warn(`No pinned version for ${missing.join(", ")}.`, found) : pass("Toolchain versions are written down.", found);
    },
  },
  {
    id: "lint.shellcheck",
    category: "lint",
    severity: "low",
    title: "Shell scripts are checked with shellcheck",
    run(repo) {
      if (!languages(repo, 3).includes("shell")) return na("Fewer than three shell scripts.");
      const place = LINTERS.shell(repo);
      return place ? pass("shellcheck runs.", [place]) : warn("Shell scripts are not linted.");
    },
  },
  {
    id: "lint.editorconfig",
    category: "lint",
    severity: "low",
    title: "An .editorconfig sets whitespace for every editor",
    run(repo) {
      if (repo.files.length === 0) return na("Empty repository.");
      return repo.has(".editorconfig") ? pass("Present.", [at(".editorconfig")]) : warn("No .editorconfig.");
    },
  },
];
