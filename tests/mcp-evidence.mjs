import { reviewChanges } from "../dist/core/flowlens.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const tmp = mkdtempSync(join(tmpdir(), "flowlens-mcp-"));
const root = join(tmp, "views");
mkdirSync(root);
const write = (name, data) => writeFileSync(join(root, name), data);
const bytes = data => Buffer.byteLength(JSON.stringify(data));

async function session(dir, run) {
  const client = new Client({ name: "evidence", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["mcp/server.mjs"], env: { FLOWLENS_ROOT: dir }, stderr: "pipe",
  });
  let log = "";
  transport.stderr.on("data", chunk => log += chunk);
  try {
    await client.connect(transport);
    async function query(args, error, name = "diagram_evidence") {
      const result = await client.callTool({ name, arguments: args });
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
      assert.ok(bytes(result) <= (args.maxBytes ?? 8192));
      if (error) {
        assert.equal(result.isError, true);
        assert.equal(result.structuredContent.error, error);
      } else assert.ok(!result.isError, JSON.stringify(result.content));
      return result.structuredContent;
    }
    await run(query, client, (args, error) => query(args, error, "graph_query"));
  } finally {
    await client.close();
    assert.doesNotMatch(log, /PRIVATE_SENTINEL/);
  }
}

try {
  await session(root, async query => {
    const diff = (args, error) => query(args, error, "revision_diff");
    const flow = body => ({ source: "flowchart LR\n" + body });
    const before = flow("A --> B");
    const after = flow("A\nB --> C");
    const pair = { before, after, start: "A", target: "B" };
    const route = { from: "A", to: "B" };
    for (const revision of [after, flow("A --> C --> B"), flow("A --> B\n???")]) {
      const core = reviewChanges({ text: before.source }, { text: revision.source }, route,
        { requiredRoutes: [route] });
      assert.ok(core.ok);
      const result = await diff({ ...pair, after: revision });
      assert.equal(result.warnings.after, core.right.warnings.length);
      assert.equal(result.changes, [...core.nodes, ...core.edges].filter(e => e.status !== "unchanged").length);
      for (const side of ["before", "after"]) {
        const evidence = result.items.filter(i => i.type === "step" && i.revision === side);
        assert.deepEqual(evidence.map(i => i.edgeId), core.paths[side].edgeIds ?? []);
      }
    }
    const chain = await diff({ before: flow("A --> B --> C --> D"), after: flow("A\nB\nC\nD"), start: "A" });
    assert.deepEqual(chain.items.filter(i => i.type === "route").map(i => i.target), ["B", "C", "D"]);
    assert.equal(chain.items.filter(i => i.type === "step").length, 3);
    const same = await diff({ ...pair, after: before });
    assert.equal(same.sameSource, true);
    assert.equal(same.changes, 0);
    const formatting = await diff({ ...pair, after: flow("\n  A --> B") });
    assert.equal(formatting.sameSource, false);
    assert.equal(formatting.changes, 0);
    assert.deepEqual(formatting.items.slice(1).map(i => i.sourceRef.startLine), [2, 3]);
    const lost = await diff(pair);
    assert.equal(lost.items[0].status, "lost");
    assert.equal(lost.items[1].revision, "before");
    assert.equal(lost.items[1].sourceRef.startLine, 2);
    assert.equal(lost.changes, 3);
    const gained = await diff({ before: after, after: before, start: "A" });
    assert.equal(gained.items[0].status, "gained");
    assert.equal(gained.items[1].revision, "after");
    const missing = await diff({ ...pair, after: flow("A") });
    assert.equal(missing.items[0].status, "missing-endpoint");
    const bypass = await diff({ ...pair, after: flow("A --> C --> B"), maxItems: 1, maxBytes: 1024 });
    assert.equal(bypass.items[0].status, "preserved");
    let page = bypass;
    const items = [];
    while (page.next) {
      assert.ok(page.next.before.ref && page.next.after.ref);
      page = await diff(page.next);
      items.push(...page.items);
    }
    assert.deepEqual(items.filter(i => i.type === "step").map(i => [i.revision, i.to]),
      [["before", "B"], ["after", "C"], ["after", "B"]]);
    const parallel = await diff({ ...pair, before: flow("A -->|one| B\nA -->|two| B"),
      after: flow("A -->|three| B\nA -->|four| B") });
    assert.equal(parallel.ambiguities, 1);
    assert.equal(parallel.items.filter(i => i.status === "removed").length, 2);
    assert.equal(parallel.items.filter(i => i.status === "added").length, 2);
    const partial = await diff({ ...pair, after: flow("A\nB\n??? PRIVATE_SENTINEL") });
    assert.equal(partial.coverage, "incomplete");
    assert.equal(partial.items[0].line, 4);
    assert.equal(partial.items[1].status, "incomplete");
    await diff({ ...pair, after: { source: "erDiagram\nPRIVATE_SENTINEL" } }, "AFTER_IMPORT_FAILED");
    await diff({ ...pair, before: flow("") }, "BEFORE_IMPORT_FAILED");
    await diff({ ...pair, after: { source: "sequenceDiagram\nA->>B: hello" } }, "INCOMPATIBLE_DIAGRAM_KIND");
    write("revision.mmd", before.source);
    const pinned = await diff({ ...pair, before: { path: "revision.mmd" }, maxItems: 1 });
    write("revision.mmd", after.source);
    await diff(pinned.next, "BEFORE_STALE_REFERENCE");
  });
  await session(root, async (query, client, graph) => {
    const path = "impact.flowlens.json";
    const route = "Checkout --> Pay --> Billing";
    const documents = [route, route + "\nCheckout --> Proxy --> Billing", "Checkout --> Pay\nBilling",
      route, route, route, "Checkout --> Pay", null].map((body, i) => ({
      id: "doc-" + (i + 1), name: i + ".mmd", source: body ? "flowchart LR\n" + body : "erDiagram",
    }));
    const pay = (i, label = "Pay") => ["doc-" + i, "Pay", "node", label, "flow"];
    const matching = [
      { type: "confirm", left: pay(1), right: pay(2) },
      { type: "confirm", left: pay(2), right: pay(3) },
      { type: "reject", left: pay(1), right: pay(4) },
      { type: "confirm", left: pay(1), right: pay(6, "Old") },
      { type: "confirm", left: pay(1), right: pay(7) },
    ];
    const data = JSON.stringify({ schemaVersion: "1.1", name: "Sales", id: "sales",
      nextDocumentNumber: 9, documents, matching });
    write(path, data);
    const hits = await query({ path, query: "Pay" }, undefined, "workspace_search");
    const ref = hits.items.find(item => item.workspaceDocumentId === "doc-1").occurrenceId;
    const impact = (args, error) => query(args, error, "removal_impact");
    const endpoints = { start: "Checkout", target: "Billing" };
    await impact({ ref: hits.ref, ...endpoints }, "OCCURRENCE_REQUIRED");
    let page = await impact({ ref, ...endpoints, maxItems: 3 });
    assert.equal(page.coverage, "incomplete");
    assert.equal(page.staleDecisions, 1);
    assert.equal(page.affectedDocuments, 4);
    const rows = [...page.items];
    while (page.next) {
      page = await impact(page.next);
      rows.push(...page.items);
    }
    assert.deepEqual(rows.filter(r => r.type === "confirmation").map(r => r.decisionIndex), [0, 1, 4]);
    const docs = rows.filter(r => r.type === "document");
    assert.deepEqual(docs.map(r => [r.workspaceDocumentId, r.status]), [
      ["doc-1", "lost"], ["doc-2", "preserved"], ["doc-3", "already-disconnected"],
      ["doc-7", "missing-endpoint"], ["doc-8", "import-failed"],
    ]);
    const steps = rows.filter(r => r.type === "step");
    assert.deepEqual(steps.filter(r => r.documentId === docs[0].documentId).map(r => r.to), ["Pay", "Billing"]);
    assert.deepEqual(steps.filter(r => r.phase === "after").map(r => r.to), ["Proxy", "Billing"]);
    assert.equal(steps.at(-1).sourceRef.startLine, 3);
    const original = await graph({ ref: docs[0].documentId, mode: "path", ...endpoints });
    assert.equal(original.items[0].to, "Pay");
    assert.equal(readFileSync(join(root, path), "utf8"), data);
    const partial = await query({ source: "flowchart LR\n" + route + "\n???" });
    const check = await impact({ ...endpoints, ref: partial.items.find(n => n.id === "Pay").occurrenceId });
    assert.equal(check.items[0].status, "incomplete");
  });
  await session("", async query => {
    await query({ path: "diagram.mmd" }, "ROOT_REQUIRED");
    await query({}, "INVALID_INPUT");
    const first = await query({ source: "flowchart LR\nA --> B\nC\n???", maxItems: 1 });
    assert.equal(first.coverage, "incomplete");
    assert.equal(first.truncated, true);
    assert.equal(first.omitted, 2);
    const rest = await query({ ...first.next, maxItems: 5 });
    assert.deepEqual(rest.items.map(n => n.id), ["B", "C"]);
    assert.deepEqual((await query({ ref: rest.items[1].occurrenceId })).items, []);
    await query({ ref: first.ref, offset: 10 }, "INVALID_OFFSET");
    await query({ ref: first.ref, path: "ignored.mmd" }, "INVALID_INPUT");
    await query({ source: "erDiagram\nPRIVATE_SENTINEL" }, "IMPORT_FAILED");
    await query({ source: "ж".repeat(525000) }, "INPUT_LIMIT");
    for (let i = 0; i < 8; i++) await query({ source: "flowchart LR\nX" + i });
    await query({ ref: first.ref }, "STALE_REFERENCE");
  });

  write("../external.mmd", "flowchart LR\nPRIVATE_SENTINEL");
  symlinkSync(join(tmp, "external.mmd"), join(root, "link.mmd"));
  symlinkSync(tmp, join(root, "outside"));
  write("large.mmd", "x".repeat(1048577));
  write("graph.mmd", "flowchart LR\n" + Array.from({ length: 10001 }, (_, i) => "A --> N" + i).join("\n"));
  write("orders.mmd", "flowchart LR\n%% PRIVATE_SENTINEL\n" +
    Array.from({ length: 1000 }, (_, i) => "Orders --> Q" + i).join("\n"));
  const snapshot = JSON.parse(readFileSync("tests/fixtures/workspace-1.2.flowlens.json"));
  snapshot.documents[5].source = "erDiagram\nPRIVATE_SENTINEL";
  write("sales.flowlens.json", JSON.stringify(snapshot));
  write("orders.dot", readFileSync("examples/parity/orders.dot"));
  write("orders.igm.json", readFileSync("examples/parity/orders.igm.json"));
  write("empty.flowlens.json", JSON.stringify({ schemaVersion: "1.0", name: "empty", id: "e", nextDocumentNumber: 1, documents: [] }));
  write("many.flowlens.json", JSON.stringify({ documents: Array(65).fill({}) }));
  write("invalid.flowlens.json", "{PRIVATE_SENTINEL");
  write("routes.mmd", readFileSync("examples/parity/orders.mmd"));
  await session(root, async (query, client, graph) => {
    assert.ok((await client.listTools()).tools.some(t => t.name === "graph_query"));
    const route = { path: "routes.mmd", mode: "path", start: "Checkout", target: "Billing" };
    const routePage = await graph({ ...route, maxBytes: 1024, maxItems: 1 });
    assert.equal(routePage.status, "found");
    assert.equal(routePage.hops, 3);
    assert.equal(routePage.items.length, 1);
    assert.equal(routePage.omitted, 2);
    const middle = await graph(routePage.next);
    const last = await graph(middle.next);
    const steps = [...routePage.items, ...middle.items, ...last.items];
    assert.deepEqual(steps.map(e => e.to), ["Orders", "Queue", "Billing"]);
    assert.deepEqual(steps.map(e => e.sourceRef.startLine), [2, 3, 5]);
    assert.deepEqual(steps, (await graph(route)).items);
    assert.equal((await graph({ ...route, maxDepth: 2 })).status, "depth-limit");
    assert.equal((await graph({ ...route, target: "Archive" })).status, "no-path");
    const self = await graph({ ...route, target: "Checkout" });
    assert.equal(self.hops, 0);
    assert.equal(self.status, "found");
    await graph({ ...route, target: "Missing" }, "UNKNOWN_NODE");
    await graph({ ...route, target: undefined }, "INVALID_TARGET");
    await graph({ ...route, maxBytes: 512 }, "BUDGET_TOO_SMALL");
    await graph({ mode: "cycle", source: "erDiagram", start: "A" }, "IMPORT_FAILED");
    const partial = await graph({ mode: "path", source: "flowchart LR\nA\nB\n???", start: "A", target: "B" });
    assert.equal(partial.status, "incomplete");
    assert.equal(partial.coverage, "incomplete");
    const upstream = await graph({ ref: steps[1].toId, mode: "upstream", maxDepth: 1 });
    assert.equal(upstream.status, "depth-limit");
    assert.deepEqual(upstream.items.map(e => [e.from, e.to]), [["Orders", "Queue"]]);
    const downstream = await graph({ ref: routePage.documentId, start: "Checkout", mode: "downstream", maxItems: 1 });
    assert.equal(downstream.status, "complete");
    assert.ok(downstream.truncated);
    assert.equal((await graph(downstream.next)).items[0].depth, 2);
    const cycle = { ref: steps[0].toId, mode: "cycle" };
    assert.equal((await graph({ ...cycle, maxDepth: 2 })).status, "depth-limit");
    const loop = await graph({ ...cycle, maxDepth: 3 });
    assert.equal(loop.items.at(-1).label, "retry");
    assert.equal(loop.items.at(-1).to, "Orders");
    assert.equal((await graph({ ref: routePage.ref, mode: "cycle" })).status, "no-cycle");
    const parallel = await graph({ ...route, start: "Queue", target: "Audit" });
    assert.equal(parallel.items[0].edgeId, "Queue->Audit#0");
    assert.equal(parallel.items[0].sourceRef.startLine, 6);
    write("routes.mmd", "flowchart LR\nX --> Y");
    await graph(routePage.next, "STALE_REFERENCE");

    for (const path of ["../external.mmd", "/etc/data.mmd", "a/../orders.mmd", "a\\b.dot", "private.txt"]) {
      await query({ path }, "INVALID_PATH");
    }
    for (const path of ["link.mmd", "outside/external.mmd"]) await query({ path }, "UNSAFE_PATH");
    await query({ path: "missing.mmd" }, "FILE_UNAVAILABLE");
    await query({ path: "large.mmd" }, "INPUT_LIMIT");
    await query({ path: "graph.mmd" }, "GRAPH_LIMIT");
    await query({ path: "invalid.flowlens.json" }, "IMPORT_FAILED");
    for (const args of [{ maxItems: 101 }, { maxBytes: 10 }, { maxBytes: 65537 }, { ref: "invalid" }]) {
      assert.equal((await client.callTool({ name: "diagram_evidence", arguments: args })).isError, true);
    }
    assert.equal((await query({ path: "orders.dot" })).format, "dot");
    assert.equal((await query({ path: "orders.igm.json" })).format, "igm-json");
    const empty = await query({ path: "empty.flowlens.json" });
    assert.deepEqual(empty.items, []);
    assert.equal(empty.truncated, false);
    assert.equal(empty.coverage, "complete");
    await query({ path: "many.flowlens.json" }, "INPUT_LIMIT");
    const search = (args, error) => query(args, error, "workspace_search");
    const bulk = Array.from({ length: 40 }, (_, i) => ({
      id: "doc-" + (i + 1), name: "sales-" + i + ".mmd",
      source: "flowchart LR\n%% PRIVATE_SENTINEL\nsubgraph Team\nPaymentService --> Queue\nend",
    }));
    write("bulk.flowlens.json", JSON.stringify({
      schemaVersion: "1.0", name: "sales", id: "bulk", nextDocumentNumber: 41, documents: bulk,
    }));
    const bounded = await search({ path: "bulk.flowlens.json", query: "paymentservice", maxBytes: 1024 });
    assert.equal(bounded.coverage, "complete");
    assert.equal(bounded.items.length + bounded.omitted, 40);
    assert.ok(bounded.truncated);
    const more = await search(bounded.next);
    assert.equal(more.items[0].relation, "unconfirmed");
    const incident = await query({ ref: more.items[0].occurrenceId });
    assert.equal(incident.items[0].source, "PaymentService");
    assert.equal(incident.items[0].sourceRef.startLine, 4);
    const request = { path: "sales.flowlens.json", query: "orders api" };
    await search({ ...request, path: "orders.mmd" }, "WORKSPACE_REQUIRED");
    await search({ ...request, path: "link.mmd" }, "UNSAFE_PATH");
    const all = await search(request);
    assert.equal(all.coverage, "incomplete");
    assert.deepEqual(all.skippedIds, ["doc-6"]);
    assert.equal(all.items.length, 5);
    const [anchor, rejected, deployment] = all.items;
    assert.equal(anchor.id, "OrderService");
    assert.equal(anchor.sourceRef.startLine, 2);
    assert.equal(anchor.relation, "anchor");
    assert.equal(rejected.relation, "rejected");
    assert.equal(rejected.diagramKind, "sequence");
    assert.notEqual(rejected.groupId, anchor.groupId);
    assert.equal(deployment.id, "order-service");
    assert.equal(deployment.match, "confirmed-link");
    for (const item of all.items.slice(2)) {
      assert.equal(item.relation, "confirmed");
      assert.equal(item.groupId, anchor.groupId);
    }
    const otherLabel = await search({ ref: all.ref, query: "order-service" });
    assert.equal(otherLabel.items[0].occurrenceId, deployment.occurrenceId);
    assert.equal(otherLabel.items[0].groupId, anchor.groupId);
    assert.equal(otherLabel.items.length, 4);
    const caller = await graph({ ref: deployment.occurrenceId, mode: "upstream" });
    assert.equal(caller.items[0].from, "Gateway");
    assert.equal(caller.items[0].toId, deployment.occurrenceId);
    await graph({ ref: deployment.occurrenceId, mode: "path", targetRef: anchor.occurrenceId }, "TARGET_DOCUMENT_MISMATCH");
    await graph({ ref: all.ref, mode: "upstream", start: "Checkout" }, "DOCUMENT_REQUIRED");
    const adjacent = await query({ ref: deployment.occurrenceId });
    assert.equal(adjacent.items[0].source, "Gateway");
    assert.equal(adjacent.items[0].targetId, deployment.occurrenceId);
    const emptySearch = await search({ ref: all.ref, query: "no-such-entity" });
    assert.deepEqual(emptySearch.items, []);
    assert.equal(emptySearch.coverage, "incomplete");
    assert.equal((await search({ ref: all.ref, query: "architecture.mmd" })).items.length, 0);
    await search({ query: "Orders", ref: anchor.documentId }, "OCCURRENCE_REQUIRED");
    let page = await search({ query: request.query, ref: rejected.occurrenceId, maxBytes: 1024, maxItems: 1 });
    assert.equal(page.anchorId, rejected.occurrenceId);
    assert.equal(page.items[0].relation, "rejected");
    assert.equal(page.omitted, 4);
    const ids = [page.items[0].occurrenceId];
    while (page.next) {
      page = await search(page.next);
      assert.equal(page.anchorId, rejected.occurrenceId);
      ids.push(page.items[0].occurrenceId);
    }
    assert.deepEqual(ids, all.items.map(i => i.occurrenceId));

    const firstDocs = await query({ path: "sales.flowlens.json", maxItems: 2 });
    assert.equal(firstDocs.omitted, 4);
    const docs = await query({ path: "sales.flowlens.json" });
    assert.deepEqual((await query(firstDocs.next)).items, docs.items.slice(2, 4));
    assert.equal(docs.coverage, "incomplete");
    assert.equal(docs.items[5].error, "IMPORT_FAILED");
    await query({ ref: docs.items[5].documentId }, "IMPORT_FAILED");
    const sequence = await query({ ref: docs.items[3].documentId });
    assert.notEqual(sequence.items[0].occurrenceId,
      (await query({ ref: docs.items[0].documentId })).items[0].occurrenceId);
    assert.equal(sequence.workspaceDocumentId, "doc-4");
    assert.equal(sequence.diagramKind, "sequence");
    assert.equal(sequence.coverage, "complete");
    const reply = await graph({ ref: sequence.items[0].occurrenceId, mode: "cycle" });
    assert.equal(reply.diagramKind, "sequence");
    assert.deepEqual(reply.items.map(edge => edge.kind), ["message", "return"]);
    assert.ok(reply.items.every(edge => edge.directed));
    assert.deepEqual(reply.items.map(edge => edge.sourceRef.startLine), [4, 6]);
    const messages = await query({ ref: sequence.items[0].occurrenceId });
    assert.deepEqual(messages.items.map(e => e.kind), ["message", "message", "return"]);
    assert.equal(messages.items[0].sourceRef.startLine, 4);
    snapshot.documents[1].source = "digraph { Gateway -> Renamed }";
    snapshot.documents[5].source = "flowchart LR\nA --> B\n???";
    write("sales.flowlens.json", JSON.stringify(snapshot));
    await search({ ref: all.ref, query: request.query }, "STALE_REFERENCE");
    const stale = await search(request);
    assert.equal(stale.staleDecisions, 1);
    assert.equal(stale.warnings, 1);
    assert.equal(stale.skipped, 0);
    assert.equal(stale.coverage, "incomplete");
    assert.ok(!stale.items.some(item => item.id === "Renamed"));
    write("sales.flowlens.json", "{}");
    await query({ ref: messages.ref }, "STALE_REFERENCE");

    const first = await query({ path: "orders.mmd", maxBytes: 1024 });
    assert.equal(first.coverage, "complete");
    assert.ok(first.truncated && first.items.length < 20);
    assert.equal(first.items.length + first.omitted, 1001);
    const second = await query(first.next);
    assert.deepEqual(second, await query(first.next));
    assert.equal(second.items[0].id, "Q" + (first.items.length - 1));
    const ref = first.items[0].occurrenceId;
    const edges = await query({ ref, maxBytes: 1024 });
    assert.equal(edges.items.length + edges.omitted, 1000);
    assert.equal(edges.items[0].sourceId, ref);
    assert.equal(edges.items[0].sourceRef.startLine, 3);
    assert.equal(edges.items[0].sourceRef.file, "orders.mmd");
    assert.equal((await query({ ref: edges.items[0].targetId })).items.length, 1);
    await query({ ref, maxBytes: 512 }, "BUDGET_TOO_SMALL");
    const measure = async args => bytes(await client.callTool({ name: "diagram_evidence", arguments: args }));
    console.log("1,000 edges, 1024-byte budget. Nodes, continuation and incident edges:",
      await measure({ path: "orders.mmd", maxBytes: 1024 }), await measure(first.next), await measure({ ref, maxBytes: 1024 }));
    write("orders.mmd", "flowchart LR\nOrders --> Q0");
    await query(first.next, "STALE_REFERENCE");
    await query({ ref }, "STALE_REFERENCE");
    const refreshed = await query({ path: "orders.mmd" });
    assert.notEqual(refreshed.ref, first.ref);
    rmSync(join(root, "orders.mmd"));
    symlinkSync(join(tmp, "external.mmd"), join(root, "orders.mmd"));
    await query({ ref: refreshed.ref }, "STALE_REFERENCE");
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
