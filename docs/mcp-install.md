# Review a service removal with the packed MCP server

Use Node.js 24 and npm on macOS or Linux. From a trusted FlowLens checkout run `npm ci` and `npm run test:mcp:install`. This builds Core, packs the server and dependencies, then exercises the archive twice from fresh directories with empty npm caches. The archive version follows package.json. The examples below use the current development version 0.7.0. No registry publication is needed.

## Run from a clean directory

From the checkout, copy the archive and [sample inputs](../examples/removal/) to an isolated directory.

```sh
demo=$(mktemp -d)
cp dist/release/flowlens-mcp-0.7.0.tgz "$demo/"
mkdir "$demo/views"
cp examples/removal/base.flowlens.json examples/removal/head.mmd "$demo/views/"
chmod 444 "$demo/views/"*
chmod 555 "$demo/views"
cd "$demo"
pwd -P
FLOWLENS_ROOT="$PWD/views" npx --offline --yes --ignore-scripts --package="$PWD/flowlens-mcp-0.7.0.tgz" flowlens-mcp
```

The server waits for stdio messages. Stop it with Ctrl+C before connecting a client. In the client configuration replace /absolute/demo with the directory printed above. Keep the archive outside the read-only input directory. Every connected client can inspect supported files there. Verify downloaded assets against the release checksums before running them.

```json
{
  "mcpServers": {
    "flowlens": {
      "command": "npx",
      "args": ["--offline", "--yes", "--ignore-scripts", "--package=/absolute/demo/flowlens-mcp-0.7.0.tgz", "flowlens-mcp"],
      "env": { "FLOWLENS_ROOT": "/absolute/demo/views" }
    }
  }
}
```

## Review question

> Will removing PaymentService in checkout.mmd disconnect Checkout from Billing? Check confirmed views, exclude namesakes, cite paths and gaps, then verify checkout against head.mmd.

Use [the tool contracts](mcp.md) and returned references. Only the initial snapshot and the proposed replacement need file names. The [SDK replay](../tests/mcp-install.mjs) checks these five calls.

1. Call `workspace_search` with path `base.flowlens.json` and query `PaymentService`. Select checkout.mmd by name and ID. Decision 0 confirms Pay in fallback.mmd. The legacy.mmd namesake is rejected.
2. Call `graph_query` with the selected documentId as ref, mode path, start Checkout and target Billing. The baseline is Checkout → PaymentService → Billing at checkout.mmd lines 2–3.
3. Call `removal_impact` with the selected occurrenceId as ref, the same endpoints and maxItems 6. The first page lacks a bypass witness. Do not conclude the review here.
4. Pass next unchanged to `removal_impact`. Checkout loses its route. The separate fallback view preserves Checkout → Backup → Billing at fallback.mmd lines 4–5. inventory.mmd failed to import, so overall coverage is incomplete.
5. Call `revision_diff` with before set to the checkout document ref object, after set to `{"path":"head.mmd"}` and the same endpoints. The proposed view removes PaymentService and retains both endpoints without a connection. This confirms the checkout finding only. The fallback view cannot establish a runtime failover.

## Reproduce the measurement

Run `npm run test:mcp:install` before another viewer build clears dist. In a Python environment with `tiktoken==0.9.0`, run `python3 scripts/measure-review.py`. First use may download the o200k_base vocabulary. Only synthetic fixture data enters the transcripts. The large variant adds 20 unrelated views of 100 edges each. Both variants include the same identity decisions and head diagram.

| Serialized payload | Small bytes | Small tokens | Large bytes | Large tokens |
| --- | ---: | ---: | ---: | ---: |
| Shared prompt | 180 | 34 | 180 | 34 |
| Full snapshot (compact JSON) and head text | 850 | 224 | 45,656 | 12,604 |
| Tool list response once | 6,512 | 1,721 | 6,512 | 1,721 |
| Five tool requests | 699 | 230 | 699 | 226 |
| Five tool responses | 7,126 | 2,347 | 7,126 | 2,313 |
| MCP total excluding shared prompt | 14,337 | 4,298 | 14,337 | 4,260 |

Including schemas, MCP adds 13,487 bytes on the small fixture and saves 31,319 bytes (69%) on the large one. For a tiny view, send the source directly when practical. Different snapshot IDs tokenize differently. Each JSON payload is counted once, including the continuation. No retries. Excludes initialization, list request framing, JSON-RPC envelopes, repeated model context and final prose. Requests approximate agent output and schemas plus responses approximate input. Actual model usage, latency and full-source answer quality are unmeasured.

Both replays passed all five evidence checks (identity, baseline citations, local loss, surviving bypass and revised route), with zero rejected occurrences propagated and one explicit import gap each. These are deterministic SDK assertions. [#25](https://github.com/izavdev/flowlens/issues/25) tracks the broader comparison of agent answers and costs. No CI cost threshold is implied.

Independent user feedback is pending. Record the client and version, first setup failure if any, whether the reviewer followed next and which citations they used in the [release checklist](release.md).
