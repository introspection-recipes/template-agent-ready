// Helm charts: documented values, a service account, resources, a security
// context, probes, a versioned image, scheduling knobs and current APIs.

import { mentionedAnywhere } from "../lib/automation.mjs";
import { FIXTURE, dirOf } from "../lib/repo.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

const WORKLOAD = /^kind\s*:\s*(Deployment|StatefulSet|DaemonSet|Job|CronJob)\b/;
const DEPRECATED_API =
  /^\s*apiVersion\s*:\s*["']?(extensions\/v1beta1|apps\/v1beta[12]|policy\/v1beta1|networking\.k8s\.io\/v1beta1|batch\/v1beta1|autoscaling\/v2beta[12]|rbac\.authorization\.k8s\.io\/v1beta1|admissionregistration\.k8s\.io\/v1beta1|apiextensions\.k8s\.io\/v1beta1|storage\.k8s\.io\/v1beta1|scheduling\.k8s\.io\/v1beta1|flowcontrol\.apiserver\.k8s\.io\/v1beta[123]|external-secrets\.io\/v1beta1)\b/;
const SECURITY = {
  runAsNonRoot: /runAsNonRoot\s*:/,
  allowPrivilegeEscalation: /allowPrivilegeEscalation\s*:/,
  readOnlyRootFilesystem: /readOnlyRootFilesystem\s*:/,
  "capabilities.drop": /drop\s*:\s*\[\s*["']?ALL|drop\s*:\s*\n\s*-\s*["']?ALL\b/,
  seccompProfile: /seccompProfile\s*:/,
};

export function charts(repo) {
  return repo
    .find(/(^|\/)Chart\.yaml$/)
    .filter((f) => !FIXTURE.test(f) && !/\/charts\/[^/]+\/Chart\.yaml$/.test(f))
    .map((chartFile) => {
      const dir = dirOf(chartFile);
      const prefix = dir ? `${dir}/` : "";
      const templates = repo.files.filter((f) => f.startsWith(`${prefix}templates/`) && /\.(ya?ml|tpl)$/.test(f));
      const values = repo.has(`${prefix}values.yaml`) ? `${prefix}values.yaml` : null;
      const text = (files) => files.map((f) => repo.read(f) ?? "").join("\n");
      const workloads = templates.filter((f) => repo.lines(f).some((l) => WORKLOAD.test(l)));
      return { dir, prefix, chartFile, templates, values, workloads, templateText: text(templates), valuesText: values ? (repo.read(values) ?? "") : "" };
    });
}

// Runs `check(chart)` on every chart; each returns a list of problems, each
// { place, what, minor }. `status` is the result when any problem is not
// minor; minor ones alone warn.
function perChart(repo, status, check, { needsWorkloads = false } = {}) {
  const all = charts(repo).filter((c) => !needsWorkloads || c.workloads.length);
  if (all.length === 0) return na(needsWorkloads ? "No chart with a workload." : "No Helm chart.");
  const problems = all.flatMap(check);
  if (problems.length === 0) return pass(`${all.length} charts.`);
  const what = [...new Set(problems.map((p) => p.what))].join("; ");
  const severe = status === "fail" && problems.some((p) => !p.minor);
  return (severe ? fail : warn)(
    `${problems.length} problems across ${all.length} charts: ${what}.`,
    problems.map((p) => p.place),
  );
}

export const rules = [
  {
    id: "helm.chart-metadata",
    category: "helm",
    severity: "low",
    title: "Chart.yaml is apiVersion v2 with a description, version and appVersion",
    run: (repo) =>
      perChart(repo, "warn", (c) => {
        const text = repo.read(c.chartFile) ?? "";
        const missing = ["apiVersion: v2", "description", "version", "appVersion"].filter((k) =>
          k === "apiVersion: v2" ? !/^apiVersion\s*:\s*["']?v2/m.test(text) : !new RegExp(`^${k}\\s*:`, "m").test(text),
        );
        return missing.length ? [{ place: at(c.chartFile), what: `missing ${missing.join(", ")}` }] : [];
      }),
  },
  {
    id: "helm.values-documented",
    category: "helm",
    severity: "low",
    title: "Every value is documented and the chart README is generated from it",
    run: (repo) =>
      perChart(repo, "warn", (c) => {
        const out = [];
        if (!c.values) return [{ place: at(c.chartFile), what: "no values.yaml" }];
        if (!/^\s*#\s*--\s/m.test(c.valuesText)) out.push({ place: at(c.values), what: "values carry no `# --` descriptions" });
        if (!repo.has(`${c.prefix}README.md`)) out.push({ place: at(c.chartFile), what: "no chart README" });
        return out;
      }),
  },
  {
    id: "helm.values-schema",
    category: "helm",
    severity: "low",
    title: "values.schema.json rejects a mistyped value at install",
    run: (repo) =>
      perChart(repo, "warn", (c) => (repo.has(`${c.prefix}values.schema.json`) ? [] : [{ place: at(c.chartFile), what: "no values.schema.json" }])),
  },
  {
    id: "helm.service-account",
    category: "helm",
    severity: "medium",
    title: "Workloads run as their own service account, created by the chart",
    run: (repo) =>
      perChart(
        repo,
        "fail",
        (c) => {
          const out = [];
          if (!/serviceAccountName\s*:/.test(c.templateText))
            out.push({ place: at(c.workloads[0]), what: "pods run as the namespace's default service account" });
          if (!/kind\s*:\s*ServiceAccount\b/.test(c.templateText) || !/serviceAccount\.create/.test(c.templateText))
            out.push({ place: at(c.chartFile), what: "no ServiceAccount template behind serviceAccount.create", minor: true });
          if (!/automountServiceAccountToken\s*:/.test(c.templateText + c.valuesText))
            out.push({ place: at(c.chartFile), what: "automountServiceAccountToken is not set", minor: true });
          return out;
        },
        { needsWorkloads: true },
      ),
  },
  {
    id: "helm.resources",
    category: "helm",
    severity: "medium",
    title: "Containers declare resource requests and a memory limit",
    run: (repo) =>
      perChart(
        repo,
        "fail",
        (c) => {
          if (!/resources\s*:/.test(c.templateText)) return [{ place: at(c.workloads[0]), what: "templates set no resources" }];
          const out = [];
          const empty = repo.placeOf(c.values ?? "", /^\s*resources\s*:\s*\{\s*\}/);
          if (empty) out.push({ place: empty, what: "a resources default is empty" });
          if (!/^\s*requests\s*:/m.test(c.valuesText + c.templateText)) out.push({ place: at(c.values ?? c.chartFile), what: "no requests" });
          if (!/^\s*limits\s*:[\s\S]*?^\s*memory\s*:/m.test(c.valuesText + c.templateText))
            out.push({ place: at(c.values ?? c.chartFile), what: "no memory limit" });
          return out;
        },
        { needsWorkloads: true },
      ),
  },
  {
    id: "helm.security-context",
    category: "helm",
    severity: "medium",
    title: "Pods and containers run with a restrictive security context",
    run: (repo) =>
      perChart(
        repo,
        "warn",
        (c) => {
          const text = c.templateText + c.valuesText;
          const missing = Object.entries(SECURITY)
            .filter(([, re]) => !re.test(text))
            .map(([k]) => k);
          return missing.length ? [{ place: at(c.values ?? c.workloads[0]), what: `no ${missing.join(", ")}` }] : [];
        },
        { needsWorkloads: true },
      ),
  },
  {
    id: "helm.probes",
    category: "helm",
    severity: "medium",
    title: "Long-running workloads have readiness and liveness probes",
    run: (repo) =>
      perChart(
        repo,
        "warn",
        (c) => {
          const servers = c.workloads.filter((f) => repo.lines(f).some((l) => /kind\s*:\s*(Deployment|StatefulSet|DaemonSet)\b/.test(l)));
          return servers.flatMap((f) => {
            const text = repo.read(f) ?? "";
            const missing = ["readinessProbe", "livenessProbe"].filter((p) => !new RegExp(p).test(text) && !new RegExp(p).test(c.valuesText));
            return missing.length ? [{ place: at(f), what: `no ${missing.join(" or ")}` }] : [];
          });
        },
        { needsWorkloads: true },
      ),
  },
  {
    id: "helm.image",
    category: "helm",
    severity: "medium",
    title: "Images are repository plus tag, defaulting to the chart's appVersion",
    run: (repo) =>
      perChart(
        repo,
        "fail",
        (c) => {
          const out = [];
          const latest = repo.placeOf(c.values ?? "", /^\s*tag\s*:\s*["']?latest["']?\s*$/);
          if (latest) out.push({ place: latest, what: "an image tag defaults to latest" });
          if (/image\s*:/.test(c.templateText) && !/\.Chart\.AppVersion/.test(c.templateText))
            out.push({ place: at(c.workloads[0]), what: "the image tag does not fall back to .Chart.AppVersion" });
          return out;
        },
        { needsWorkloads: true },
      ),
  },
  {
    id: "helm.scheduling",
    category: "helm",
    severity: "low",
    title: "nodeSelector, tolerations and affinity are values",
    run: (repo) =>
      perChart(
        repo,
        "warn",
        (c) => {
          const missing = ["nodeSelector", "tolerations", "affinity"].filter((k) => !new RegExp(`\\.Values\\.([\\w.]+\\.)?${k}\\b`).test(c.templateText));
          return missing.length ? [{ place: at(c.values ?? c.chartFile), what: `no ${missing.join(", ")} value` }] : [];
        },
        { needsWorkloads: true },
      ),
  },
  {
    id: "helm.pod-disruption-budget",
    category: "helm",
    severity: "low",
    title: "A scalable workload has a PodDisruptionBudget",
    run: (repo) =>
      perChart(
        repo,
        "warn",
        (c) => {
          if (!/replicaCount|replicas\s*:/.test(c.valuesText + c.templateText)) return [];
          return /kind\s*:\s*PodDisruptionBudget/.test(c.templateText) ? [] : [{ place: at(c.chartFile), what: "no PodDisruptionBudget" }];
        },
        { needsWorkloads: true },
      ),
  },
  {
    id: "helm.api-versions",
    category: "helm",
    severity: "medium",
    title: "Templates use current stable Kubernetes APIs",
    run: (repo) =>
      perChart(repo, "fail", (c) =>
        c.templates.flatMap((f) => {
          const index = repo.lines(f).findIndex((l) => DEPRECATED_API.test(l));
          return index < 0 ? [] : [{ place: at(f, index + 1), what: "a removed or beta API version" }];
        }),
      ),
  },
  {
    id: "helm.dependencies-pinned",
    category: "helm",
    severity: "low",
    title: "Chart dependencies are pinned to exact versions",
    run: (repo) =>
      perChart(repo, "warn", (c) => {
        const out = [];
        let inDeps = false;
        repo.lines(c.chartFile).forEach((line, i) => {
          if (/^dependencies\s*:/.test(line)) inDeps = true;
          else if (/^\S/.test(line)) inDeps = false;
          if (inDeps && /^\s*-?\s*version\s*:\s*["']?[~^>*x<]|^\s*-?\s*version\s*:.*\b[x*]\b/.test(line))
            out.push({ place: at(c.chartFile, i + 1), what: "a dependency version is a range (a CRD-owning chart then upgrades its CRDs unreviewed)" });
        });
        return out;
      }),
  },
  {
    id: "helm.lint-in-ci",
    category: "helm",
    severity: "low",
    title: "CI lints and renders every chart",
    run(repo) {
      if (charts(repo).length === 0) return na("No Helm chart.");
      const place = mentionedAnywhere(repo, /\bhelm\s+(lint|template)\b|\bct\s+(lint|install)\b|chart-testing|kubeconform|kubeval/);
      return place ? pass("Charts are linted.", [place]) : warn("Nothing lints or renders the charts before they ship.");
    },
  },
];
