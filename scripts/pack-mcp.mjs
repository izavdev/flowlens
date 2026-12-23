import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import pkg from "../package.json" with { type: "json" };
import lock from "../package-lock.json" with { type: "json" };

// Stage only the stdio server, Core and their installed runtime dependencies.
const stage = mkdtempSync(join(tmpdir(), "flowlens-pack-"));
const output = resolve("dist/release");
try {
  mkdirSync(output, { recursive: true });
  cpSync("mcp", join(stage, "mcp"), { recursive: true, filter: file => file === "mcp" || file.endsWith(".mjs") });
  const bin = "mcp/server.mjs";
  writeFileSync(join(stage, bin), "#!/usr/bin/env node\n" + readFileSync(bin, "utf8"), { mode: 0o755 });
  mkdirSync(join(stage, "dist/core"), { recursive: true });
  for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.txt", "dist/core/flowlens.mjs"]) {
    copyFileSync(file, join(stage, file));
  }
  const bundledDependencies = ["@modelcontextprotocol/sdk", "zod"];
  const dependencies = Object.fromEntries(bundledDependencies.map(name => [name, lock.packages["node_modules/" + name].version]));
  writeFileSync(join(stage, "package.json"), JSON.stringify({
    name: "flowlens-mcp", private: true, version: pkg.version, license: pkg.license, type: "module",
    files: ["mcp", "dist/core", "THIRD_PARTY_NOTICES.txt"], bin: { "flowlens-mcp": bin }, engines: { node: ">=24" }, dependencies, bundledDependencies,
  }));
  symlinkSync(resolve("node_modules"), join(stage, "node_modules"), "dir");
  execFileSync("npm", ["pack", "--ignore-scripts", "--loglevel=error", "--cache", join(stage, ".cache"), "--pack-destination", output],
    { cwd: stage, stdio: "inherit" });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
