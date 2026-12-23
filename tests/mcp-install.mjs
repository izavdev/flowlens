import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import pkg from "../package.json" with { type: "json" };

const archive = resolve("dist/release/flowlens-mcp-" + pkg.version + ".tgz");
const prompt = "Will removing PaymentService in checkout.mmd disconnect Checkout from Billing? Check confirmed views, exclude namesakes, cite paths and gaps, then verify checkout against head.mmd.";
const bytes = s => Buffer.byteLength(s);
const strings = data => data.map(value => JSON.stringify(value));
const total = list => list.reduce((sum, s) => sum + bytes(s), 0);

async function review(client) {
  const requests = [], responses = [];
  const schemas = await client.listTools();
  assert.ok(schemas.tools.every(t => t.annotations.readOnlyHint));
  async function call(name, args) {
    const request = { name, arguments: args };
    const response = await client.callTool(request);
    assert.ok(!response.isError, JSON.stringify(response.content));
    requests.push(request);
    responses.push(response);
    return response.structuredContent;
  }

  const search = await call("workspace_search", { path: "base.flowlens.json", query: "PaymentService" });
  assert.deepEqual(search.skippedIds, ["doc-4"]);
  assert.equal(search.coverage, "incomplete");
  const selected = search.items.find(i => i.name === "checkout.mmd" && i.id === "PaymentService");
  assert.equal(selected.sourceRef.startLine, 2);
  assert.equal(search.items.find(i => i.name === "legacy.mmd").relation, "rejected");
  const fallback = search.items.find(i => i.name === "fallback.mmd");
  assert.equal(fallback.relation, "confirmed");
  assert.equal(fallback.id, "Pay");
  const endpoints = { start: "Checkout", target: "Billing" };
  const trace = await call("graph_query", { ref: selected.documentId, ...endpoints, mode: "path" });
  const path = steps => steps.map(s => [s.from, s.to, s.sourceRef.startLine]);
  const baseline = [["Checkout", "PaymentService", 2], ["PaymentService", "Billing", 3]];
  assert.deepEqual(path(trace.items), baseline);

  const first = await call("removal_impact", { ref: selected.occurrenceId, ...endpoints, maxItems: 6 });
  assert.ok(first.truncated && first.next);
  assert.ok(!first.items.some(r => r.phase === "after"));
  assert.equal(first.coverage, "incomplete");
  const rows = [...first.items];
  let page = first;
  while (page.next) {
    page = await call("removal_impact", page.next);
    rows.push(...page.items);
  }
  assert.deepEqual(rows.filter(r => r.type === "confirmation").map(r => r.decisionIndex), [0]);
  assert.deepEqual(rows.filter(r => r.type === "document").map(r => [r.name, r.status]),
    [["checkout.mmd", "lost"], ["fallback.mmd", "preserved"], ["inventory.mmd", "import-failed"]]);
  assert.deepEqual(rows.filter(r => r.type === "excluded").map(r => r.occurrenceId),
    [selected.occurrenceId, fallback.occurrenceId]);
  assert.deepEqual(path(rows.filter(r => r.phase === "after" && r.documentId === fallback.documentId)),
    [["Checkout", "Backup", 4], ["Backup", "Billing", 5]]);
  const diff = await call("revision_diff", { before: { ref: selected.documentId }, after: { path: "head.mmd" }, ...endpoints });
  assert.equal(diff.coverage, "complete");
  assert.equal(diff.items[0].status, "lost");
  assert.equal(diff.items[0].after, "unreachable");
  assert.deepEqual(path(diff.items.filter(r => r.revision === "before")), baseline);
  assert.ok(diff.items.some(r => r.type === "node" && r.status === "removed" && r.before.id === selected.id));
  assert.ok(responses.every(r => !r.structuredContent.truncated || r.structuredContent === first));
  return { schemas: strings([schemas]), requests: strings(requests), responses: strings(responses) };
}

for (const size of ["small", "large"]) {
  const temp = mkdtempSync(join(tmpdir(), "flowlens-install-"));
  const root = join(temp, "views");
  mkdirSync(root);
  const client = new Client({ name: "clean-review", version: "1" });
  try {
    const base = JSON.parse(readFileSync("examples/removal/base.flowlens.json"));
    if (size === "large") {
      for (let i = 0; i < 20; i++) {
        const edges = Array.from({ length: 100 }, (_, j) => "Worker" + j + " --> Queue" + j);
        base.documents.push({ id: "doc-" + (5 + i), name: "batch" + i + ".mmd", source: ["flowchart LR", ...edges].join("\n") });
      }
      base.nextDocumentNumber = 25;
    }
    const full = [JSON.stringify(base), readFileSync("examples/removal/head.mmd", "utf8")];
    for (const [i, name] of ["base.flowlens.json", "head.mmd"].entries()) {
      writeFileSync(join(root, name), full[i], { mode: 0o444 });
    }
    chmodSync(root, 0o555);
    await client.connect(new StdioClientTransport({
      cwd: temp, command: "npx", args: ["--offline", "--yes", "--ignore-scripts", "--package=" + archive, "flowlens-mcp"],
      env: { FLOWLENS_ROOT: root, npm_config_cache: join(temp, "cache") },
    }));
    const parts = { prompt: [prompt], full, ...await review(client) };
    console.log(size, parts.requests.length, "calls", Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, total(v)])));
    writeFileSync("dist/review-" + size + ".json", JSON.stringify(parts));
  } finally {
    await client.close();
    chmodSync(root, 0o755);
    rmSync(temp, { recursive: true, force: true });
  }
}
