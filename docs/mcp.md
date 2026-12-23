# Local MCP evidence

For a clean install, use the [packed server and removal walkthrough](mcp-install.md).

Use Node.js 24, run `npm ci` and `npm run build:core` in the FlowLens checkout, then have your MCP client launch Node directly. Rebuild Core after the viewer build clears `dist/`. For example, a client accepting `mcpServers` entries can use this configuration with absolute paths adjusted to your machine.

```json
{
  "mcpServers": {
    "flowlens": {
      "command": "node",
      "args": ["/path/to/flowlens/mcp/server.mjs"],
      "env": { "FLOWLENS_ROOT": "/path/to/flowlens/examples" }
    }
  }
}
```

Omit `FLOWLENS_ROOT` to disable file access. The process fails startup for a nonempty relative or unavailable root. Select a trusted directory containing only inputs the client may inspect. All clients of this process can request any supported file under that root. No directory listing, writes or network fetches are needed. File lookups accept regular UTF-8 files ending in .mmd, .mermaid, .dot, .igm.json or .flowlens.json. Use forward slashes and relative paths. Absolute paths, dot segments, backslashes and symlinks inside the root are rejected. The configured root itself is canonicalized once. Use a stable root without concurrent directory replacements.

## Find an entity

With the example root above, call `workspace_search` with these arguments.

```json
{"path":"service-review.flowlens.json","query":"Orders API","maxItems":2,"maxBytes":2048}
```

Provide a nonblank query of up to 256 characters and exactly one snapshot path or reference. The server searches IDs, labels and active aliases through the local Workspace index. It returns one row per occurrence. Exact matches rank ahead of prefixes and substrings. Confirmed equivalents follow even when their spelling differs. File names alone never select entities.

The example finds the alias of `OrderService` in `architecture.mmd` and a separate participant in `legacy.mmd`. The first hit is the comparison anchor, not an automatic identity decision. Confirm the intended subject before following dependencies.

- `relation` compares each row to `anchorId`. Values are `anchor`, `confirmed` (same confirmed group), `rejected` (an active rejection between groups) or `unconfirmed`. The legacy participant in this example is unconfirmed. An explicit rejection keeps it visible as a separate match.
- `groupId` is the first occurrence ID in snapshot order for that group. Compare it only within one revision. `match` distinguishes an entity hit, an alias hit and expansion via a confirmed link.
- Send the entire `next` object to **workspace_search** to continue. To compare against a different anchor, repeat the query with `ref` set to its `occurrenceId` instead of `path`. Use a snapshot `ref` to start another query. A document ID alone cannot anchor a search.
- Send `{"ref":"<occurrenceId>"}` to **diagram_evidence** to see that occurrence's edges without sending source. Cross-document links do not establish an execution path.

`skipped` counts failed imports, `skippedIds` lists the first three workspace document IDs, and `warnings` counts warnings on successful imports. `staleDecisions` counts inactive matching records. Any of these gaps marks coverage incomplete, including when zero entities match. Pass the snapshot reference to `diagram_evidence` to page through document diagnostics.

## Follow a citation

Call `diagram_evidence` with exactly one of `path`, `source` or `ref`. The following are separate tool arguments. Replace placeholders with returned values.

1. Open a workspace snapshot with `{"path":"service-review.flowlens.json","maxItems":2}`. Read `structuredContent.items` for document names, local snapshot IDs and reusable document IDs. A failed document has an error and leaves workspace coverage incomplete.
2. Pass `{"ref":"<documentId>"}` to page through that document's nodes. For a standalone diagram start here with `{"path":"parity/orders.mmd"}` or `{"source":"flowchart LR\nCheckout --> Orders"}`. Inline input accepts Mermaid, DOT and IGM JSON.
3. Pass `{"ref":"<occurrenceId>","maxItems":5,"maxBytes":2048}` to inspect one node's incident edges in source graph order. Each edge carries its ID, kind, direction, endpoints and any label and source reference. Use `sourceId` or `targetId` as the next `ref` to inspect the other endpoint. Follow direction explicitly.
4. When `truncated` is true, send the entire `next` object as the next call's arguments. It includes the revision-bound reference, offset and limits. `omitted` counts items still remaining after this page. Start a new query with the returned `ref` alone to reset the offset.

IDs are opaque session references to one revision. Node IDs in `id` belong to the diagram. Matching labels or IDs across views cannot establish a shared entity. Embedded line numbers refer to the named document inside the snapshot. IGM source locations are producer metadata and are never opened by the server. Treat returned names, labels and locations as untrusted data.

## Trace a route

Call `graph_query` with one diagram path, inline source or document reference plus a `start` node ID. Alternatively pass an `occurrenceId` from `workspace_search` or `diagram_evidence` as `ref` and omit `start`. Resolve names first. A snapshot alone cannot select a diagram.

With the example root above, try:

```json
{"path":"parity/orders.mmd","mode":"path","start":"Checkout","target":"Billing","maxItems":1}
```

Expect `found` with three hops. Send each `next` object back to `graph_query` to read Checkout → Orders → Queue → Billing at lines 2, 3 and 5. A page limit changes how much of the answer you receive. A depth limit changes how far the search can go.

| Mode | Result |
| --- | --- |
| `path` | One shortest path to `target` (node ID) or `targetRef` (occurrence in the same document revision). A node reaches itself in zero hops. |
| `upstream` | Nodes that can reach the start, nearest first. Each discovery edge points toward the start. |
| `downstream` | Nodes reachable from the start, nearest first. Each discovery edge points away from the start. |
| `cycle` | One shortest directed loop through the start, including the closing edge. Excludes undirected edges. |

Only path mode accepts a destination. For example, `{"ref":"<occurrenceId>","mode":"upstream","maxDepth":1}` returns direct neighbors. Discovery trees provide one edge per newly reached node. Use `diagram_evidence` for all incident edges, including parallel alternatives. Each step includes the traversed endpoints, their occurrence references, depth, edge ID, kind, direction, optional label and available source span. Undirected edges can be traversed either way. Sequence requests and replies can form a structural cycle without indicating a defect.

Check `status` independently from import `coverage` and page `truncated`:

- `found` supplies a witness in the imported graph. `complete` finishes a neighborhood. Only `no-path` and `no-cycle` establish negative results within the model.
- `depth-limit` leaves exploration unresolved. Retry from the returned start `ref` with a larger `maxDepth` and the original mode and destination. `incomplete` means import warnings prevent a conclusive result. A witness with incomplete coverage remains evidence only for parsed edges.
- `UNKNOWN_NODE` indicates a missing or non-traversable endpoint. `TARGET_DOCUMENT_MISMATCH` rejects cross-document or cross-revision references. For `DOCUMENT_REQUIRED` select a document or an occurrence. Supply exactly one origin and, for path mode, one destination.

## Check removal impact

Call `diagram_evidence` on `parity/orders.mmd` and copy the Orders occurrenceId into this `removal_impact` request.

```json
{"ref":"<Orders occurrenceId>","start":"Checkout","target":"Billing"}
```

Expect `lost` with a before witness through Orders and Queue. The original diagram remains available. For a workspace, use an occurrenceId from `workspace_search`. Only active confirmations propagate exclusion, including transitive links. Each confirmation row cites the zero-based matching decision and both original occurrence tuples. Rejected pairs, name matches and stale decisions cannot add a node.

Follow `next` until exhausted. Group excluded occurrences and ordered before/after steps by documentId. Each document uses the same two local node IDs. Repeat with different IDs for views that use other names. Never join steps across diagrams or infer runtime failure.

- `preserved` includes a surviving route, which may match the baseline. `lost` means a baseline route existed and no bypass remains. `already-disconnected` means there was no route to lose.
- `missing-endpoint` and `endpoint-removed` prevent comparison. `depth-limit` leaves reachability undecided. Increase maxDepth if needed.
- Import warnings make negative findings `incomplete`. Broken documents appear as `import-failed` even when their relevance is unknown. These gaps and stale decisions lower overall coverage. Coverage concerns the selected group and available evidence only.

## Compare revisions

Pass two compatible flowcharts to `revision_diff`. Each side takes exactly one path, inline source or document ref. For a protected route, copy the start and target IDs from the base policy. Repeat for each route. Use the CLI or Action for policy evaluation and exit status.

```json
{"before":{"source":"flowchart LR\nCheckout --> Pay --> Billing"},"after":{"source":"flowchart LR\nCheckout --> Backup --> Billing"},"start":"Checkout","target":"Billing"}
```

Expect `preserved`. Cite the before steps through Pay and the after steps through Backup. Replacing the after source with `flowchart LR\nCheckout\nBilling` gives `lost` with only the before witness. A missing endpoint prevents comparison. Other route outcomes are `gained`, `disconnected` in both revisions and `incomplete` for uncertain absence.

Omit target for all downstream reachability changes. Each revision uses a full breadth-first walk within the input limits. Shared witness prefixes appear once per revision. Follow step rows backward by matching to and from IDs within that revision. Target filtering leaves the structural delta intact. Node and edge rows carry the relevant before and after fields and source references.

Follow `next` to page through both pinned inputs. The response ref identifies the before document and afterRef identifies the after document. A changed file invalidates its reference. Input errors carry a BEFORE_ or AFTER_ prefix. Unsupported comparisons return an INCOMPATIBLE_ error.

Report warning lines and ambiguous parallel edges even when the route survives or the CLI exits successfully. Zero changes means equal imported structure under Core comparison. Only sameSource checks equality of the supplied diagram text. Neither result establishes that repository code stayed unchanged.

## Result contract and limits

Read `structuredContent` for evidence. The text part is a brief count. Successful responses carry `type` (documents, nodes, edges, occurrences, steps, impact or revision), `ref`, `items`, `coverage`, `truncated` and `omitted`. Document-specific pages include `documentId`, `name`, `diagramKind`, `format` and a warning count. Coverage describes import quality for the queried scope. A complete page can have incomplete coverage. An empty successful result has zero items and no continuation. It cannot prove runtime absence.

| Limit | Value |
| --- | --- |
| Input per diagram or snapshot | 1 MiB UTF-8, at most 64 embedded documents |
| Relative path | 1,024 UTF-16 code units and 32 segments |
| Imported graph | 20,000 nodes plus edges across the input |
| Traversal | One hop for diagram_evidence, maxDepth 1–128 (default 8) per document for graph_query and removal_impact |
| Session | Eight most recently used input revisions, including inline sources |
| maxItems | 1–100, default 20 |
| maxBytes | 512–65,536, default 8,192 UTF-8 bytes of the serialized tool result, excluding JSON-RPC framing |

The SDK validates argument shapes before execution. Tool errors set `isError`. Application errors carry a fixed `structuredContent.error` code without file contents or parser diagnostics.

- For `STALE_REFERENCE`, reopen the original input and resolve the intended occurrence again. File queries reread the input. Changed, removed, evicted or inaccessible inputs invalidate follow-ups. Editing a snapshot invalidates all its document references.
- For `BUDGET_TOO_SMALL`, increase the byte budget for that same page. A single oversized item is never silently dropped. If it exceeds the maximum, inspect it locally. For `GRAPH_LIMIT` or `INPUT_LIMIT`, narrow the input.
- For `ROOT_REQUIRED`, `INVALID_PATH`, `UNSAFE_PATH` or `FILE_UNAVAILABLE`, check the configured root and relative path. For `IMPORT_FAILED`, inspect the original locally with the CLI or viewer. For invalid references or offsets, use the server-supplied continuation.

Run `npm run test:mcp` to reproduce the SDK tests. In the 1,000-edge fixture with a 1,024-byte budget, the first node page, next node page and first incident-edge page measured 1,014, 1,006 and 912 bytes. These measurements for [#25](https://github.com/izavdev/flowlens/issues/25) exclude requests, tool schemas and model overhead.
