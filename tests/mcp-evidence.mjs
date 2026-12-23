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
    async function query(args, error) {
      const result = await client.callTool({ name: "diagram_evidence", arguments: args });
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
      assert.ok(bytes(result) <= (args.maxBytes ?? 8192));
      if (error) {
        assert.equal(result.isError, true);
        assert.equal(result.structuredContent.error, error);
      } else assert.ok(!result.isError, JSON.stringify(result.content));
      return result.structuredContent;
    }
    await run(query, client);
  } finally {
    await client.close();
    assert.doesNotMatch(log, /PRIVATE_SENTINEL/);
  }
}

try {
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
  await session(root, async (query, client) => {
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
    const messages = await query({ ref: sequence.items[0].occurrenceId });
    assert.deepEqual(messages.items.map(e => e.kind), ["message", "message", "return"]);
    assert.equal(messages.items[0].sourceRef.startLine, 4);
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
