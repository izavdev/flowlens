import assert from "node:assert/strict";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const args = ["mcp/server.mjs"];
const client = new Client({ name: "flowlens-test", version: "1" });
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args, env: { FLOWLENS_ROOT: resolve("examples") },
  }));
  assert.equal(client.getServerVersion().name, "flowlens");
  const names = (await client.listTools()).tools.map(tool => tool.name);
  assert.ok(names.includes("workspace_search"));
  assert.ok(!names.includes("graph_summary"));
  const search = query => client.callTool({
    name: "workspace_search", arguments: { path: "service-review.flowlens.json", query },
  });
  assert.equal((await search("  ")).isError, true);
  const result = (await search("Orders API")).structuredContent;
  assert.equal(result.coverage, "complete");
  assert.equal(result.items[0].alias, "Orders API");
  assert.equal(result.items.find(i => i.name === "legacy.mmd").relation, "unconfirmed");
  assert.equal(result.items.filter(i => i.relation === "confirmed").length, 3);
} finally {
  await client.close();
}

// Send broken frames directly, then check recovery and clean exit on EOF.
const child = spawn(process.execPath, args, { timeout: 10000 });
let stdout = "", stderr = "";
child.stdout.setEncoding("utf8").on("data", chunk => stdout += chunk);
child.stderr.setEncoding("utf8").on("data", chunk => stderr += chunk);
const closed = once(child, "close");
child.stdin.end('{"private-input"\n{}\n{"jsonrpc":"2.0","id":7,"method":"ping"}\n');
assert.deepEqual(await closed, [0, null]);
assert.match(stderr, /FlowLens MCP/);
assert.doesNotMatch(stderr, /private-input/);
assert.deepEqual(JSON.parse(stdout), { jsonrpc: "2.0", id: 7, result: {} });
console.log("MCP stdio tests passed");
