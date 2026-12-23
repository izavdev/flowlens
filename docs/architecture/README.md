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

## Advisory PR evidence

Open **Actions → Architecture evidence → Summary** on a pull request. The [workflow](../../.github/workflows/architecture-evidence.yml) runs alongside CI. It uses read-only permissions, writes no PR comments and leaves the Orders demonstration independent. Keep this pilot out of required checks.

The base revision supplies the Action, CLI, [route rules](routes.json) and [scope reporter](../../scripts/architecture-evidence.mjs). On the PR that introduces the pilot, the base can only report the diagram comparison. The full report starts once the reporter and rules are on the base branch.

- Read the CLI delta and warnings first. A route warning is advisory. Missing input or an incomplete import leaves coverage uncertain.
- Review the changed paths against the call sites above. The reporter shows up to 20 paths, treats both sides of a rename separately and uses broad hints until [#24](https://github.com/izavdev/flowlens/issues/24). A source file may be unrelated to the indicated component.
- Verify source changes separately. A passing CLI result with zero diagram changes says nothing about whether a caller was updated. Record any agent judgment separately in the PR.

The pilot checks reachability from the Action to the CLI and from the CLI to Core. A direct Action → Core bypass that loses the CLI route produces a warning. These checks cannot require a direct edge or prove which path executes.

### Pilot measurements for [#25](https://github.com/izavdev/flowlens/issues/25)

Run `npm run test:action` from the checkout. The fixtures use local Git commits and the actual Action runner. One local run measured the combined Markdown from the Action and scope reporter with tiktoken's `o200k_base` encoding.

| Fixture | CLI status | UTF-8 bytes | Tokens |
| --- | --- | ---: | ---: |
| Missing base view | input-error | 681 | 174 |
| Code change only | passed | 897 | 245 |
| Added edge, routes preserved | passed | 1,102 | 315 |
| Action bypasses CLI | warning | 1,189 | 339 |
| Partial import | warning | 1,427 | 356 |

After building the CLI and Core, use `FLOWLENS_MEASURE=1 node tests/architecture-evidence.mjs` to emit one JSON string per case in table order. Decode each string before counting. Commit IDs vary across runs. This measures the cost of reading a report once. It excludes agent prompts, tool calls and retries. Review actual PRs for missed changes and noisy hints before considering enforcement.
