import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { importGraph } from "../dist/core/flowlens.mjs";
import { InputError, readBlob } from "./git-blob.mjs";

const manifest = "flowlens.paths.json";
const text = value => typeof value === "string" && value.trim() !== "" && !/[\x00-\x1f]/.test(value);

function validPath(path, glob = false) {
  if (!text(path) || /[\\:!?[\]{}()#]/.test(path)) return false;
  return path.split("/").every(part => part && part !== "." && part !== ".." &&
    (glob ? !part.includes("**") || part === "**" : !part.includes("*")));
}

export function validateManifest(config) {
  if (config?.version !== 1 || !Array.isArray(config.mappings) ||
      (config.exclusions !== undefined && !Array.isArray(config.exclusions)) ||
      Object.keys(config).some(k => !["version", "mappings", "exclusions"].includes(k))) {
    throw new Error("Invalid manifest or unsupported version");
  }
  const seen = new Set();
  for (const [kind, entries] of [["mapping", config.mappings], ["exclusion", config.exclusions ?? []]]) {
    for (const [index, rule] of entries.entries()) {
      const id = kind + " " + (index + 1);
      const mapping = kind === "mapping";
      const fields = mapping ? ["paths", "component", "view", "scope"] : ["paths", "reason"];
      if (!Array.isArray(rule?.paths) || !rule.paths.length || Object.keys(rule).some(k => !fields.includes(k)) ||
          (mapping ? !validPath(rule.view) || !text(rule.component) || !text(rule.scope) : !text(rule.reason))) {
        throw new Error("Invalid " + id);
      }
      for (const pattern of rule.paths) {
        if (!validPath(pattern, true)) throw new Error("Invalid pattern in " + id);
        const key = JSON.stringify([pattern, rule.component, rule.view]);
        if (seen.has(key)) throw new Error("Duplicate pattern and target in " + id);
        seen.add(key);
      }
    }
  }
  return config;
}

function load(repo, sha) {
  try {
    const raw = readBlob(repo, sha, manifest, "mapping", true);
    if (!raw) return { problem: "No manifest" };
    return { config: validateManifest(JSON.parse(raw)) };
  } catch (error) {
    if (error instanceof InputError) return { problem: "Manifest unavailable or unsupported" };
    return { problem: error instanceof SyntaxError ? "Invalid JSON" : error.message };
  }
}

// One parse per view per revision. Never follow working-tree links or execute PR code.
function references(repo, sha, config) {
  const views = new Map();
  const gaps = [];
  for (const { component, view } of config.mappings) {
    if (!views.has(view)) {
      let ids;
      try {
        const graph = importGraph(readBlob(repo, sha, view, "view").toString());
        if (graph.ok && !graph.warnings.length) ids = new Set(graph.doc.nodes.map(n => n.id));
      } catch {
        // Missing, oversized and non-regular files all leave the view unverified.
      }
      views.set(view, ids);
    }
    const ids = views.get(view);
    if (!ids) gaps.push(view + " unavailable or incomplete");
    else if (!ids.has(component)) gaps.push(view + " missing ID " + component);
  }
  return [...new Set(gaps)];
}

export function selectPaths(config, paths) {
  return paths.map(path => {
    const matches = rule => rule.paths.some(pattern => posix.matchesGlob(path, pattern));
    const targets = config.mappings.filter(rule => path === rule.view || matches(rule))
      .map(({ component, view, scope }) => ({ component, view, scope }));
    if (targets.length) return { path, status: "mapped", targets };
    const reasons = (config.exclusions ?? []).filter(matches).map(rule => rule.reason);
    return reasons.length ? { path, status: "excluded", reasons } : { path, status: "unmapped" };
  });
}

export function resolvePaths(repo, base, head) {
  if (![base, head].every(s => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(s))) throw new Error("Expected full commit IDs");
  const paths = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", base, head, "--"], {
    cwd: repo, encoding: "utf8", timeout: 15000, maxBuffer: 4 * 1024 * 1024,
  }).split("\0").filter(Boolean);
  const { config, problem } = load(repo, base);
  const gaps = problem ? [problem + " in base"] : [
    ...references(repo, base, config).map(g => "Base " + g),
    ...references(repo, head, config).map(g => "Head " + g),
  ];
  const files = selectPaths(config ?? { mappings: [] }, paths.filter(path => path !== manifest));
  const result = { base, head, files, gaps };
  if (paths.includes(manifest)) {
    const proposal = load(repo, head);
    result.proposal = proposal.problem ? [proposal.problem] : references(repo, head, proposal.config);
  }
  result.coverage = gaps.length || files.some(f => f.status === "unmapped") ? "unknown" : "classified";
  return result;
}

if (import.meta.main) {
  const [base, head] = process.argv.slice(2);
  try {
    console.log(JSON.stringify(resolvePaths(process.cwd(), base, head), null, 2));
  } catch {
    console.error("Cannot resolve paths. Run from the repository root with two fetched full commit IDs.");
    process.exitCode = 2;
  }
}
