#!/usr/bin/env node
// Checks areas.json against findings.json and writes one review card per area,
// at most eight, for review_artifacts.
//
// Usage: cards.mjs <out-dir>     (reads <out-dir>/findings.json and areas.json,
//                                 writes <out-dir>/cards/NN-<id>-<slug>.md)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_AREAS = 8;
export const KINDS = ["pull_request", "human_task", "wait"];
const BAND_ORDER = { high: 0, medium: 1, low: 2 };
const AREA_ID = /^A[1-8]$/;
const PLACES_SHOWN = 5;

function text(errors, where, value) {
  if (typeof value !== "string" || !value.trim()) errors.push(`${where}: must be a non-empty string`);
}

export function validateAreas(areas, findings) {
  const errors = [];
  if (!Array.isArray(areas)) return ["areas.json must be an array"];
  if (areas.length === 0) errors.push("areas.json: at least one area; with no finding to act on, write no areas and no cards");
  if (areas.length > MAX_AREAS) errors.push(`areas.json: at most ${MAX_AREAS} areas, got ${areas.length}`);

  const byId = new Map(findings.map((f) => [f.id, f]));
  const claimed = new Map();
  const ids = new Set();
  let lastBand = -1;

  areas.forEach((a, i) => {
    const at = `areas[${i}]${a?.id ? ` (${a.id})` : ""}`;
    if (!AREA_ID.test(a?.id ?? "")) errors.push(`${at}.id: A1 to A8`);
    if (ids.has(a.id)) errors.push(`${at}.id: duplicate`);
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
    pull_request: `I open one pull request on \`agent-ready/${area.id.toLowerCase()}\`, ready for your review, once an independent check of the change passes. Nothing is merged.`,
    human_task: "I write the steps for a person to take, in the report. Nothing in the repository changes.",
    wait: "I record what this waits for and when to look again. Nothing changes now.",
  }[area.kind];

  return [
    "---",
    `area: ${area.id}`,
    `band: ${area.band}`,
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

export function writeCards(outDir) {
  const findings = JSON.parse(fs.readFileSync(path.join(outDir, "findings.json"), "utf8"));
  const areas = JSON.parse(fs.readFileSync(path.join(outDir, "areas.json"), "utf8"));
  const errors = validateAreas(areas, findings);
  if (errors.length) return { errors, cards: [] };

  const dir = path.join(outDir, "cards");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cards = areas.map((area, i) => {
    const file = path.join(dir, `${String(i + 1).padStart(2, "0")}-${area.id.toLowerCase()}-${slug(area.title)}.md`);
    fs.writeFileSync(file, renderCard(area, findings));
    return { path: file, label: `${area.id} · ${area.band}: ${area.title}` };
  });
  fs.writeFileSync(path.join(dir, "index.json"), `${JSON.stringify(cards, null, 2)}\n`);
  return { errors: [], cards };
}

function main(argv) {
  if (!argv[0]) {
    process.stderr.write("usage: cards.mjs <out-dir>\n");
    return 2;
  }
  const { errors, cards } = writeCards(argv[0]);
  for (const error of errors) process.stderr.write(`${error}\n`);
  if (errors.length) return 1;
  process.stdout.write(`${JSON.stringify(cards, null, 2)}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
