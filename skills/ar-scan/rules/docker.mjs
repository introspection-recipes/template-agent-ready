// Container images: bases named by a version Dependabot can compare, tooling
// pinned, a .dockerignore, and a final stage that does not run as root.

import { FIXTURE } from "../lib/repo.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

const DOCKERFILE = /(^|\/)(Dockerfile|Containerfile)(\.[\w.-]+)?$|\.[Dd]ockerfile$/;
const COMPOSE = /(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/;
// Debian and Ubuntu release codenames. A tag carrying one never moves under
// Dependabot, which compares only the numeric parts of a tag.
const CODENAME =
  /(^|[-.:_])(jessie|stretch|buster|bullseye|bookworm|trixie|forky|duke|xenial|bionic|focal|jammy|lunar|mantic|noble|oracular|plucky|questing)(?=$|[-.:_])/;

export function dockerfiles(repo) {
  return repo.files.filter((rel) => DOCKERFILE.test(rel) && !FIXTURE.test(rel));
}

function composeFiles(repo) {
  return repo.files.filter((rel) => COMPOSE.test(rel) && !FIXTURE.test(rel));
}

function expand(ref, args) {
  return ref.replace(/\$\{?(\w+)(?::?-([^}]*))?\}?/g, (whole, name, fallback) => args[name] ?? fallback ?? whole);
}

// Each FROM of a Dockerfile, with build args expanded from their defaults:
// { line, ref, stage, internal } where `internal` names an earlier stage.
export function froms(lines) {
  const args = {};
  const stages = new Set();
  const out = [];
  lines.forEach((line, i) => {
    const arg = /^\s*ARG\s+(\w+)(?:=(["']?)([^"'\s]*)\2)?/i.exec(line);
    if (arg && arg[3] !== undefined) args[arg[1]] = arg[3];
    const from = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (!from) return;
    const ref = expand(from[1], args);
    out.push({ line: i + 1, ref, stage: from[2]?.toLowerCase() ?? null, internal: stages.has(ref.toLowerCase()) || ref === "scratch" });
    if (from[2]) stages.add(from[2].toLowerCase());
  });
  return out;
}

// The tag of an image reference, "" when it has none, or null for a digest.
export function tagOf(ref) {
  if (ref.includes("@sha256:")) return null;
  const last = ref.slice(ref.lastIndexOf("/") + 1);
  return last.includes(":") ? last.slice(last.indexOf(":") + 1) : "";
}

function imageRefs(repo) {
  const refs = [];
  for (const rel of dockerfiles(repo)) {
    for (const f of froms(repo.lines(rel))) if (!f.internal) refs.push({ path: rel, line: f.line, ref: f.ref });
  }
  for (const rel of composeFiles(repo)) {
    repo.lines(rel).forEach((line, i) => {
      const m = /^\s*image\s*:\s*["']?([^"'\s#]+)/.exec(line);
      if (m) refs.push({ path: rel, line: i + 1, ref: m[1] });
    });
  }
  return refs;
}

export const rules = [
  {
    id: "docker.base-versioned",
    category: "docker",
    severity: "medium",
    title: "Base images are tagged with a version, not latest or nothing",
    run(repo) {
      const refs = imageRefs(repo);
      if (refs.length === 0) return na("No Dockerfile or compose image.");
      const bad = refs.filter((r) => {
        if (/\$/.test(r.ref)) return false;
        const tag = tagOf(r.ref);
        return tag === "" || tag === "latest";
      });
      const unresolved = refs.filter((r) => /\$/.test(r.ref));
      if (bad.length)
        return fail(
          `${bad.length} of ${refs.length} images use latest or no tag.`,
          bad.map((r) => at(r.path, r.line)),
        );
      if (unresolved.length)
        return warn(
          `${unresolved.length} images come from a build argument with no default, so no tool can track them.`,
          unresolved.map((r) => at(r.path, r.line)),
        );
      return pass(`${refs.length} images name a tag or digest.`);
    },
  },
  {
    id: "docker.base-numeric",
    category: "docker",
    severity: "medium",
    title: "Base images name the OS by version number, not codename",
    run(repo) {
      const refs = imageRefs(repo).filter((r) => tagOf(r.ref));
      if (refs.length === 0) return na("No tagged image.");
      const bad = refs.filter((r) => CODENAME.test(tagOf(r.ref)));
      return bad.length
        ? fail(
            `${bad.length} images name a release codename, which Dependabot never moves.`,
            bad.map((r) => at(r.path, r.line)),
          )
        : pass(`${refs.length} tagged images use version numbers.`);
    },
  },
  {
    id: "docker.tool-pins",
    category: "docker",
    severity: "low",
    title: "Tools installed in an image are pinned to a version",
    run(repo) {
      const files = dockerfiles(repo);
      if (files.length === 0) return na("No Dockerfile.");
      const bad = [];
      for (const rel of files) {
        repo.lines(rel).forEach((line, i) => {
          if (
            /^\s*ARG\s+\w*VERSION\w*=["']?latest\b/i.test(line) ||
            /releases\/latest\/download|\/latest\/(download|install)|install\.sh\s*\|\s*(ba)?sh(?!.*(-v|--version|VERSION))/i.test(line)
          ) {
            bad.push(at(rel, i + 1));
          }
        });
      }
      return bad.length ? warn(`${bad.length} installs take whatever is latest at build time.`, bad) : pass("No install takes latest.");
    },
  },
  {
    id: "docker.dockerignore",
    category: "docker",
    severity: "low",
    title: "A .dockerignore keeps the build context small and secret-free",
    run(repo) {
      const files = dockerfiles(repo);
      if (files.length === 0) return na("No Dockerfile.");
      const ignores = repo.find(/(^|\/)\.dockerignore$|\.[Dd]ockerfile\.dockerignore$/);
      if (ignores.length === 0)
        return warn(
          "No .dockerignore: every build sends the whole directory, .env files included.",
          files.slice(0, 5).map((f) => at(f)),
        );
      return pass(
        `${ignores.length} .dockerignore files.`,
        ignores.map((f) => at(f)),
      );
    },
  },
  {
    id: "docker.non-root",
    category: "docker",
    severity: "low",
    title: "The final image stage runs as a non-root user",
    run(repo) {
      const files = dockerfiles(repo);
      if (files.length === 0) return na("No Dockerfile.");
      const bad = [];
      for (const rel of files) {
        const lines = repo.lines(rel);
        const all = froms(lines);
        const last = all[all.length - 1];
        if (!last) continue;
        if (/nonroot|distroless.*:nonroot|chainguard/.test(last.ref)) continue;
        const tail = lines.slice(last.line);
        const user = tail
          .map((l) => /^\s*USER\s+(\S+)/i.exec(l)?.[1])
          .filter(Boolean)
          .pop();
        if (!user || /^(root|0)(:|$)/.test(user)) bad.push(at(rel, last.line));
      }
      return bad.length ? warn(`${bad.length} of ${files.length} images run as root.`, bad) : pass(`${files.length} images set a non-root USER.`);
    },
  },
];
