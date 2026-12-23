import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { importGraph } from "../dist/core/flowlens.mjs";
import { configuredRoot, createResolver, inputBytes } from "./references.mjs";
import { evidence, evidenceInput, failure } from "./evidence.mjs";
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

server.registerTool("graph_summary", {
  description: "Count nodes, edges and import warnings in inline Mermaid, DOT or IGM JSON.",
  inputSchema: { source: z.string().min(1).max(1_000_000) },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, ({ source }) => {
  if (Buffer.byteLength(source) > inputBytes) return failure("INPUT_LIMIT");
  let result;
  try {
    result = importGraph(source);
  } catch {
    return failure("IMPORT_FAILED");
  }
  if (!result.ok) {
    return failure("IMPORT_FAILED");
  }
  const summary = {
    format: result.format,
    nodes: result.doc.nodes.length,
    edges: result.doc.edges.length,
    warnings: result.warnings.length,
  };
  return { structuredContent: summary, content: [{ type: "text", text: JSON.stringify(summary) }] };
});

// Parser errors can include fragments of the caller's input.
server.server.onerror = () => console.error("FlowLens MCP: invalid message or transport error");
await server.connect(new StdioServerTransport());
