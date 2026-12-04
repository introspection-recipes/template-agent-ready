#!/usr/bin/env node
// Checks findings.json. Passing shows the file is well formed and consistent
// with the scanner's rules, not that a judgement is right.
//
// Usage: validate.mjs <findings.json>

import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { CATEGORIES, RULES } from "./scan.mjs";

export const BANDS = ["high", "medium", "low", "info"];
export const VERDICTS = ["confirmed", "unverified"];
export const EVIDENCE = ["scan", "read", "local_run"];
export const TARGETS = ["add_config", "change_config", "add_command", "document", "upgrade", "human_task", "wait"];

const ID = /^F-\d{3}$/;
const RULE_IDS = new Set(RULES.map((r) => r.id));
const SEVERITY = new Map(RULES.map((r) => [r.id, r.severity]));
// A PEM block or a long base64 run has no place in a finding.
const SECRET_SHAPE = /-----BEGIN [A-Z ]+-----|[A-Za-z0-9+/]{40,}={0,2}/;

function oneOf(errors, where, value, allowed) {
  if (!allowed.includes(value)) errors.push(`${where}: ${JSON.stringify(value)} is not one of ${allowed.join(", ")}`);
}

function text(errors, where, value) {
  if (typeof value !== "string" || !value.trim()) errors.push(`${where}: must be a non-empty string`);
}

export function validateFindings(findings) {
  const errors = [];
  if (!Array.isArray(findings)) return ["findings.json must be an array"];
  const ids = new Set();

  findings.forEach((f, i) => {
    const at = `findings[${i}]${f?.id ? ` (${f.id})` : ""}`;
    if (!f || typeof f !== "object") {
      errors.push(`${at}: must be an object`);
      return;
    }
    if (!ID.test(f.id ?? "")) errors.push(`${at}.id: must look like F-001`);
    if (ids.has(f.id)) errors.push(`${at}.id: duplicate`);
    ids.add(f.id);
    text(errors, `${at}.title`, f.title);
    oneOf(errors, `${at}.category`, f.category, CATEGORIES);
    oneOf(errors, `${at}.band`, f.band, BANDS);
    oneOf(errors, `${at}.verdict`, f.verdict, VERDICTS);
    oneOf(errors, `${at}.evidence`, f.evidence, EVIDENCE);
    text(errors, `${at}.why`, f.why);

    if (!Array.isArray(f.rules)) {
      errors.push(`${at}.rules: a list of the scanner's rule ids, empty only for a finding a reader made`);
    } else {
      for (const rule of f.rules) if (!RULE_IDS.has(rule)) errors.push(`${at}.rules: ${rule} is not a scanner rule`);
      if (f.rules.length === 0 && f.evidence === "scan") errors.push(`${at}.rules: evidence scan names the rules it rests on`);
    }

    if (!Array.isArray(f.places) || (f.places.length === 0 && f.band !== "info")) {
      errors.push(`${at}.places: at least one, or none for an info finding about something absent`);
    } else {
      f.places.forEach((p, j) => {
        if (typeof p?.path !== "string" || !p.path || p.path.startsWith("/") || p.path.split("/").includes("..")) {
          errors.push(`${at}.places[${j}].path: repository-relative, without ..`);
        }
        if (p?.line !== undefined && !(Number.isInteger(p.line) && p.line > 0)) errors.push(`${at}.places[${j}].line: a positive integer when given`);
      });
    }

    if (!f.target || typeof f.target !== "object") {
      errors.push(`${at}.target: required`);
    } else {
      oneOf(errors, `${at}.target.kind`, f.target.kind, TARGETS);
      text(errors, `${at}.target.summary`, f.target.summary);
    }

    if (f.verdict === "unverified") text(errors, `${at}.check`, f.check);
    if (f.band === "high" && f.verdict !== "confirmed") errors.push(`${at}.band: high needs a confirmed finding`);
    if (f.band === "high" && Array.isArray(f.rules) && !f.rules.some((r) => SEVERITY.get(r) === "high")) {
      errors.push(`${at}.band: high is for what a high-severity rule names (CI on pull requests, script injection, pull_request_target, a committed .env)`);
    }
    if (f.band === "info" && f.target?.kind !== "wait") errors.push(`${at}.target.kind: an info finding records what is in place; its target is wait`);

    if (SECRET_SHAPE.test(JSON.stringify(f))) errors.push(`${at}: holds a key block or a long encoded value; record where it is, not what it is`);
  });

  return errors;
}

function main(argv) {
  if (!argv[0]) {
    process.stderr.write("usage: validate.mjs <findings.json>\n");
    return 2;
  }
  const errors = validateFindings(JSON.parse(fs.readFileSync(argv[0], "utf8")));
  for (const error of errors) process.stderr.write(`${error}\n`);
  if (errors.length === 0) process.stdout.write(`${argv[0]}: valid\n`);
  return errors.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
