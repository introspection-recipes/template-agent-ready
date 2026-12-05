#!/usr/bin/env node
// Checks areas.json against findings.json and writes one review card per area,
// at most eight a round, for review_artifacts. Round 1 offers P0 and P1
// findings only; a finding offered in an earlier round (rounds/<n>/areas.json)
// or resolved since is never offered again.
//
// Usage: cards.mjs <out-dir>          (reads findings.json, areas.json, run.json
//                                      and rounds/; writes cards/NN-<id>-<slug>.md)
//        cards.mjs <out-dir> --held   (prints what is held for a later round)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_AREAS = 8;
export const KINDS = ["pull_request", "human_task", "wait"];
const BAND_ORDER = { high: 0, medium: 1, low: 2 };
export const PRIORITY = { high: "P0", medium: "P1", low: "P2" };
const AREA_ID = /^A[1-9]\d*$/;
const PLACES_SHOWN = 5;

function text(errors, where, value) {
  if (typeof value !== "string" || !value.trim()) errors.push(`${where}: must be a non-empty string`);
}

// `round` is run.json's; `earlier` is every area of the earlier rounds.
export function validateAreas(areas, findings, { round = 1, earlier = [] } = {}) {
  const errors = [];
  if (!Array.isArray(areas)) return ["areas.json must be an array"];
  if (areas.length === 0) errors.push("areas.json: at least one area; with no finding to act on, write no areas and no cards");
  if (areas.length > MAX_AREAS) errors.push(`areas.json: at most ${MAX_AREAS} areas, got ${areas.length}`);

  const byId = new Map(findings.map((f) => [f.id, f]));
  const claimed = new Map();
  const offered = new Map(earlier.flatMap((a) => a.findings.map((id) => [id, a.id])));
  const ids = new Set(earlier.map((a) => a.id));
  let lastBand = -1;

  areas.forEach((a, i) => {
    const at = `areas[${i}]${a?.id ? ` (${a.id})` : ""}`;
    if (!AREA_ID.test(a?.id ?? "")) errors.push(`${at}.id: A followed by a number`);
    if (ids.has(a.id)) errors.push(`${at}.id: duplicate, or used in an earlier round; continue the numbering`);
    ids.add(a.id);
    for (const key of ["title", "why", "change", "keeps", "verify"]) text(errors, `${at}.${key}`, a[key]);
    if (!KINDS.includes(a.kind)) errors.push(`${at}.kind: one of ${KINDS.join(", ")}`);
    if (!Array.isArray(a.you_do)) errors.push(`${at}.you_do: a list, empty when nothing is left to a person`);
    if (!Array.isArray(a.findings) || a.findings.length === 0) {
      errors.push(`${at}.findings: at least one`);
      return;
    }
    let best = 9;
    for (const id of a.findings) {
      const f = byId.get(id);
      if (!f) {
        errors.push(`${at}.findings: ${id} is not in findings.json`);
        continue;
      }
      if (f.band === "info") errors.push(`${at}.findings: ${id} is already in place`);
      if (f.resolved) errors.push(`${at}.findings: ${id} is resolved`);
      if (offered.has(id)) errors.push(`${at}.findings: ${id} was offered in an earlier round, in ${offered.get(id)}`);
      if (round === 1 && f.band === "low") errors.push(`${at}.findings: ${id} is P2; the first round offers P0 and P1 only`);
      if (claimed.has(id)) errors.push(`${at}.findings: ${id} is already in ${claimed.get(id)}`);
      claimed.set(id, a.id);
      best = Math.min(best, BAND_ORDER[f.band] ?? 9);
    }
    if (best < lastBand) errors.push(`${at}: areas are ordered by their highest band`);
    lastBand = best;
    a.band = Object.keys(BAND_ORDER).find((band) => BAND_ORDER[band] === best) ?? "low";
  });

  return errors;
}

function slug(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

export function renderCard(area, findings) {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const own = area.findings.map((id) => byId.get(id));
  const places = own.flatMap((f) => f.places.map((p) => (p.line ? `${p.path}:${p.line}` : p.path)));
  const shown = places
    .slice(0, PLACES_SHOWN)
    .map((p) => `\`${p}\``)
    .join(", ");
  const more = places.length > PLACES_SHOWN ? `, and ${places.length - PLACES_SHOWN} more` : "";
  const unverified = own.filter((f) => f.verdict === "unverified").length;
  const onApprove = {
    pull_request: `I open one pull request on \`agent-ready/${area.id.toLowerCase()}\`, a draft until its CI passes and, if you ask for one, a review by a different model; then it is ready for your review. Nothing is merged.`,
    human_task: "I write the steps for a person to take, in the report. Nothing in the repository changes.",
    wait: "I record what this waits for and when to look again. Nothing changes now.",
  }[area.kind];

  return [
    "---",
    `area: ${area.id}`,
    `band: ${area.band}`,
    `priority: ${PRIORITY[area.band]}`,
    `findings: [${area.findings.join(", ")}]`,
    `kind: ${area.kind}`,
    "---",
    "",
    `# ${area.title}`,
    "",
    `**Why it matters.** ${area.why}`,
    "",
    `**Where.** ${shown || "Repository-wide"}${more}.${unverified ? ` ${unverified} of ${own.length} not yet confirmed; the report says how to settle each.` : ""}`,
    "",
    `**What changes.** ${area.change}`,
    "",
    `**What keeps working.** ${area.keeps}`,
    "",
    `**What you'd still do.** ${area.you_do.length ? area.you_do.join(" ") : "Nothing beyond reviewing and merging."}`,
    "",
    `**How it's checked.** ${area.verify}`,
    "",
    `**If you approve.** ${onApprove}`,
    "",
  ].join("\n");
}

function readJson(file, fallback) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;
}

// Every area of the rounds before this one, from rounds/<n>/areas.json.
export function earlierAreas(outDir) {
  const dir = path.join(outDir, "rounds");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /^\d+$/.test(name))
    .sort((a, b) => Number(a) - Number(b))
    .flatMap((name) => readJson(path.join(dir, name, "areas.json"), []));
}

// The findings not yet offered on a card and not resolved, by priority: what a
// later round can still offer.
export function held(outDir) {
  const findings = readJson(path.join(outDir, "findings.json"), []);
  const offered = new Set([...earlierAreas(outDir), ...readJson(path.join(outDir, "areas.json"), [])].flatMap((a) => a.findings));
  const out = { P0: [], P1: [], P2: [] };
  for (const f of findings) {
    if (f.band === "info" || f.resolved || offered.has(f.id)) continue;
    out[PRIORITY[f.band]]?.push(f.id);
  }
  return out;
}

export function writeCards(outDir) {
  const findings = readJson(path.join(outDir, "findings.json"));
  const areas = readJson(path.join(outDir, "areas.json"));
  const round = readJson(path.join(outDir, "run.json"), {}).round ?? 1;
  const errors = validateAreas(areas, findings, { round, earlier: earlierAreas(outDir) });
  if (errors.length) return { errors, cards: [] };

  const dir = path.join(outDir, "cards");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cards = areas.map((area, i) => {
    const file = path.join(dir, `${String(i + 1).padStart(2, "0")}-${area.id.toLowerCase()}-${slug(area.title)}.md`);
    fs.writeFileSync(file, renderCard(area, findings));
    return { path: file, label: `${area.id} · ${PRIORITY[area.band]}: ${area.title}` };
  });
  fs.writeFileSync(path.join(dir, "index.json"), `${JSON.stringify(cards, null, 2)}\n`);
  return { errors: [], cards };
}

function main(argv) {
  if (!argv[0]) {
    process.stderr.write("usage: cards.mjs <out-dir> [--held]\n");
    return 2;
  }
  if (argv.includes("--held")) {
    process.stdout.write(`${JSON.stringify(held(argv[0]))}\n`);
    return 0;
  }
  const { errors, cards } = writeCards(argv[0]);
  for (const error of errors) process.stderr.write(`${error}\n`);
  if (errors.length) return 1;
  process.stdout.write(`${JSON.stringify(cards, null, 2)}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
