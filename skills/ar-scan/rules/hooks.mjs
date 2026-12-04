// Git hooks: a fast check before every commit, installed without a manual
// step, a secret scan, and CI running the same hooks.

import { automation, hookFiles, mention, mentionedAnywhere, mentionedInCi } from "../lib/automation.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

const SECRET_SCANNERS = /\b(gitleaks|trufflehog|detect-secrets|ggshield|secretlint|trufflesecurity)\b/i;

function hookKind(repo) {
  if (repo.first(".pre-commit-config.yaml", ".pre-commit-config.yml")) return "pre-commit";
  if (repo.find(/^\.husky\/[^/_][^/]*$/).length) return "husky";
  if (repo.first("lefthook.yml", "lefthook.yaml", ".lefthook.yml", ".lefthook.yaml")) return "lefthook";
  if (repo.find(/^(\.githooks|hooks|\.git-hooks)\/[^/]+$/).length) return "hooks-path";
  const pkg = repo.json("package.json");
  if (pkg?.["simple-git-hooks"]) return "simple-git-hooks";
  return null;
}

export const rules = [
  {
    id: "hooks.configured",
    category: "hooks",
    severity: "medium",
    title: "Git hooks run checks before a commit",
    run(repo) {
      const kind = hookKind(repo);
      if (!kind) return fail("No pre-commit, husky, lefthook or hooks directory: a broken commit is found only in CI.");
      return pass(
        `Hooks via ${kind}.`,
        hookFiles(repo)
          .slice(0, 5)
          .map((f) => at(f)),
      );
    },
  },
  {
    id: "hooks.auto-install",
    category: "hooks",
    severity: "low",
    title: "Hooks install themselves with the project's install step",
    run(repo) {
      const kind = hookKind(repo);
      if (!kind) return na("No hooks.");
      const docs = repo.files.filter((f) => /^(README|CONTRIBUTING|AGENTS|CLAUDE)\.md$/i.test(f));
      const wiring = {
        "pre-commit": /\b(pre-commit|prek)\s+install\b/,
        husky: /"prepare"\s*:\s*"[^"]*husky|husky\s+install|\bhusky\b/,
        lefthook: /lefthook\s+install/,
        "hooks-path": /core\.hooksPath/,
        "simple-git-hooks": /simple-git-hooks/,
      }[kind];
      const automatic = mention(repo, [...automation(repo).scripts, ...automation(repo).tasks], wiring);
      if (automatic) return pass(`Installed by ${automatic.path}.`, [automatic]);
      const documented = mention(repo, docs, wiring);
      return documented
        ? warn("Hooks install only when someone runs the documented step by hand.", [documented])
        : warn("Nothing installs the hooks; a fresh clone commits without them.");
    },
  },
  {
    id: "hooks.secret-scan",
    category: "hooks",
    severity: "medium",
    title: "A secret scanner runs before a commit or in CI",
    run(repo) {
      const config = repo.first(".gitleaks.toml", ".gitleaksignore", ".secrets.baseline", ".trufflehog.yml");
      const place = mentionedAnywhere(repo, SECRET_SCANNERS);
      if (place) return pass(`Secret scanning in ${place.path}.`, [place]);
      if (config) return warn("A scanner is configured but nothing runs it.", [at(config)]);
      return fail("No secret scanner runs in hooks or CI.");
    },
  },
  {
    id: "hooks.ci-parity",
    category: "hooks",
    severity: "low",
    title: "CI runs the same hooks, so a skipped hook is caught",
    run(repo) {
      if (hookKind(repo) !== "pre-commit") return na("Only checked for pre-commit configurations.");
      const place = mentionedInCi(repo, /\b(pre-commit|prek)\s+run\b|pre-commit\/action|pre-commit-ci|j178\/prek-action/);
      return place ? pass("CI runs the hooks.", [place]) : warn("CI does not run pre-commit; `git commit --no-verify` skips every check.");
    },
  },
];
