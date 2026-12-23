import { revisionEvidence, revisionInput } from "./revision.mjs";
import { removalInput, removalPage } from "./removal.mjs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { graphInput, graphPage } from "./graph-query.mjs";
import { searchInput, searchWorkspace } from "./search.mjs";
import { configuredRoot, createResolver } from "./references.mjs";
import { evidence, evidenceInput } from "./evidence.mjs";
import pkg from "../package.json" with { type: "json" };

const server = new McpServer({ name: "flowlens", version: pkg.version });
let resolve;
try {
  resolve = createResolver(configuredRoot(process.env.FLOWLENS_ROOT));
} catch {
  console.error("FlowLens MCP: FLOWLENS_ROOT must be an existing absolute directory");
  process.exit(1);
}
server.registerTool("diagram_evidence", {
  description: "Supply exactly one path, source or ref. Snapshot → documents, documentId → nodes, occurrenceId → one-hop edges. Pass next as arguments to continue.",
  inputSchema: evidenceInput,
  annotations: { readOnlyHint: true, openWorldHint: false },
}, args => evidence(resolve, args));

server.registerTool("workspace_search", {
  description: "Find entity IDs, labels and aliases in a .flowlens.json snapshot. Compare matches to the first hit or a supplied occurrence ref. Follow occurrenceId with diagram_evidence.",
  inputSchema: searchInput,
  annotations: { readOnlyHint: true, openWorldHint: false },
}, args => evidence(resolve, args, searchWorkspace));

server.registerTool("graph_query", {
  description: "Within one document, check reachability with a shortest path, explore upstream or downstream, or find a directed cycle through start. Pass an occurrenceId as ref or specify a start node ID. Check status, coverage and next.",
  inputSchema: graphInput,
  annotations: { readOnlyHint: true, openWorldHint: false },
}, args => evidence(resolve, args, graphPage));

server.registerTool("removal_impact", {
  description: "Compare paths before and after excluding an occurrence and confirmed equivalents per diagram. Check coverage and follow next. No runtime predictions.",
  inputSchema: removalInput,
  annotations: { readOnlyHint: true, openWorldHint: false },
}, args => evidence(resolve, args, removalPage));

server.registerTool("revision_diff", {
  description: "Compare two compatible flowcharts. Show structural changes and gained or lost downstream routes from start. Set target for before and after witnesses even if preserved. Follow next and inspect warnings.",
  inputSchema: revisionInput,
  annotations: { readOnlyHint: true, openWorldHint: false },
}, args => revisionEvidence(resolve, args));


// Parser errors can include fragments of the caller's input.
server.server.onerror = () => console.error("FlowLens MCP: invalid message or transport error");
await server.connect(new StdioServerTransport());
