export function finding(overrides = {}) {
  return {
    id: "F-001",
    title: "Docker base images never update",
    category: "docker",
    rules: ["docker.base-numeric"],
    band: "medium",
    verdict: "confirmed",
    evidence: "scan",
    why: "Dependabot compares only the numeric parts of a tag, so the OS under every image stays where it is.",
    places: [{ path: "Dockerfile", line: 1 }],
    target: { kind: "change_config", summary: "Name the base by version number" },
    ...overrides,
  };
}

export function area(overrides = {}) {
  return {
    id: "A1",
    title: "Images pick up OS fixes on their own",
    findings: ["F-001"],
    kind: "pull_request",
    why: "Two images sit on a codename base Dependabot cannot move.",
    change: "Both Dockerfiles name the base by version number.",
    keeps: "The same OS release and packages; only the tag's spelling changes.",
    you_do: [],
    verify: "The images build, and the base-numeric rule passes on the branch.",
    ...overrides,
  };
}
