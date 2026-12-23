import { execFileSync } from "node:child_process";

const limit = 4 * 1024 * 1024;

export class InputError extends Error {
  constructor(message, file, line) {
    super(message);
    this.file = file;
    this.line = line;
  }
}

export function readBlob(repo, sha, path, role, optional = false) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(sha ?? "")) {
    throw new InputError("Expected a full commit SHA for " + role + ".");
  }
  if (!path || /[\\\x00-\x1f]/.test(path) || path.split("/").some(p => !p || p === "." || p === "..")) {
    throw new InputError("Invalid repository path for " + role + ".");
  }
  function git(...args) {
    return execFileSync("git", ["--literal-pathspecs", ...args], {
      cwd: repo, stdio: ["ignore", "pipe", "pipe"], maxBuffer: limit, timeout: 15000,
    });
  }
  // Never dereference symlinks or execute a checkout filter on diagram data.
  let entry;
  try {
    entry = git("ls-tree", "-z", sha + "^{commit}", "--", path).toString();
  } catch {
    throw new InputError("Cannot read " + role + " revision. Fetch both commits.");
  }
  if (optional && !entry) return null;
  const match = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry);
  if (!match || entry.slice(match[0].length) !== path + "\0") {
    throw new InputError("Missing file or unsupported file type for " + role + ".");
  }
  if (Number(git("cat-file", "-s", match[1])) > limit) throw new InputError("File exceeds 4 MiB for " + role + ".");
  return git("cat-file", "blob", match[1]);
}
