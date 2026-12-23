# FlowLens architecture

## How do the viewer, CLI, MCP server and GitHub Action reach Core?

Load the [component diagram](overview.mmd) in FlowLens. This L1 view records calls observed in the repository. Arrows point from a caller to the component it uses. Labels identify a representative operation. The stable IDs below can be used in route checks.

| Route | Evidence |
| --- | --- |
| `Viewer → Core` | The [viewer](../../src/main.ts) builds an index with `indexGraph` and calls `traceFlow` for the selected node. |
| `CLI → Core` | The [CLI](../../cli/flowlens.mjs) calls `analyzeSource` for analysis and `reviewChanges` for diffs through the [Core entry point](../../src/core.ts). |
| `MCP → Core` | The [stdio server](../../mcp/server.mjs) calls `importGraph` from the ESM bundle. The [Core build](../../scripts/build-core.mjs) produces it from the same entry point. |
| `GitHubAction → CLI → Core` | The [composite Action](../../action.yml) builds the CLI and starts the [review script](../../scripts/action.mjs), which runs `diff` on the two committed diagrams. |

### Review a change

From a FlowLens checkout with dependencies installed, run:

```sh
npm run build:cli
node dist/cli/flowlens.mjs analyze docs/architecture/overview.mmd
```

Expect five nodes, four edges and no cyclic groups. Check the paths as well as the counts. For example, replacing the Action’s CLI call with a direct Core call would preserve reachability to Core while changing the integration. Check the intermediate hop against the review script.

When changing an entry point, verify its call site and update this view if the route or operation changes. Use the [authoring guide](../diagram-authoring.md) for PR evidence. The diagram covers selected calls only. It cannot establish that all code uses Core, rule out other dependencies or verify execution in a deployed environment.
