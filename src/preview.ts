import type { WorkspaceDocument } from "./workspace";
import type { Ref } from "./entity-matching";
import { restoreSession, type Session } from "./session";

// The token identifies a single transfer within this browser tab. Neither
// sources nor workspace metadata belong in the URL or cross-frame messages.
const prefix = "flowlens.preview.";
const origin = location.protocol === "file:" ? "*" : location.origin;

const returnKey = prefix + "home:" + location.pathname.replace(/editor(?:\/index\.html|\/)?$/, "");

interface Source {
  projectId: string;
  doc: WorkspaceDocument;
  draft?: string;
}

// Carry only the active file to the landing page, never the full workspace.
export function saveForHome(session: Session, view: unknown, linked: boolean) {
  const { active, project } = session;
  const doc = project.documents.find(item => item.id === active);
  if (!active || !doc) return;
  const drafts = session.drafts.filter(([id]) => id === active);
  const single: Session = {
    active, tabs: [active], drafts,
    project: { schemaVersion: "1.0", id: project.id, name: project.name,
      nextDocumentNumber: project.nextDocumentNumber, documents: [doc] },
  };
  const source: Source | undefined = linked ? { projectId: project.id, doc, draft: drafts[0]?.[1] } : undefined;
  sessionStorage.setItem(returnKey, JSON.stringify({ session: single, view, source }));
}

export function clearHomePreview() {
  try { sessionStorage.removeItem(returnKey); } catch { /* Storage may be disabled. */ }
}

export function enablePreview(snapshot: () => Session, capture: () => unknown, source?: Source) {
  const original = JSON.stringify(snapshot());
  window.addEventListener("message", event => {
    if (event.source !== parent || event.origin !== (location.protocol === "file:" ? "null" : location.origin)) return;
    if (event.data !== "open-editor" && event.data !== "continue-preview") return;
    const session = snapshot();
    if (!source && event.data === "open-editor" && original === JSON.stringify(session)) {
      parent.postMessage({ type: "open-editor" }, origin);
      return;
    }
    try {
      const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
      sessionStorage.setItem(prefix + token, JSON.stringify({ session, view: capture(), source }));
      parent.postMessage({ type: "open-editor", token }, origin);
    } catch {
      parent.postMessage({ type: "transfer-failed" }, origin);
    }
  });
  parent.postMessage({ type: "preview-ready", returning: !!source }, origin);
}

export function receivePreview<T>(preview: boolean) {
  const url = new URL(location.href);
  const token = url.searchParams.get("continue");
  if (!token && !preview) return;
  const key = preview ? returnKey : prefix + token;
  let data;
  try { data = sessionStorage.getItem(key); } catch { return; }
  if (!data) return;
  const { session, view, source } = JSON.parse(data) as { session: Session; view: T; source?: Source };
  const incoming = restoreSession(session);
  return {
    incoming, view, source,
    finish() {
      sessionStorage.removeItem(key);
      if (preview) return;
      url.searchParams.delete("continue");
      history.replaceState(history.state, "", url);
    },
  };
}

// IDs are local to each project. Remap every reference, including decisions
// about entities in closed files, without replacing any existing document.
export function appendPreview(current: Session | undefined, incoming: ReturnType<typeof restoreSession>, source?: Source) {
  if (!current) return { session: incoming, remap: (id: string) => id };
  const session = restoreSession(current);
  const { project } = session;
  const ids = new Map<string, string>();
  for (const { document } of incoming.project.documents) {
    const old = project.get(document.id)?.document;
    const draft = current.drafts.find(([id]) => id === document.id)?.[1];
    // A concurrent edit must survive the round trip. Fall back to a copy.
    if (source && source.projectId === project.id && incoming.project.id === project.id &&
        document.id === source.doc.id && old && old.name === source.doc.name &&
        old.source === source.doc.source && old.format === source.doc.format && draft === source.draft) {
      project.update(document.id, { ...document, format: document.format ?? null });
      session.drafts = session.drafts.filter(([id]) => id !== document.id);
      ids.set(document.id, document.id);
    } else {
      ids.set(document.id, project.add(document).document.id);
    }
  }
  const remap = (id: string) => ids.get(id)!;
  const ref = ([id, ...rest]: Ref): Ref => [remap(id), ...rest];
  project.matching.restore([
    ...project.matching.decisions,
    ...incoming.project.matching.decisions.map(record => record.type === "alias"
      ? { ...record, left: ref(record.left) }
      : { ...record, left: ref(record.left), right: ref(record.right) }),
  ]);
  if (incoming.project.lifecycles.all.length) {
    project.lifecycles.restore([
      ...project.lifecycles.all,
      ...incoming.project.lifecycles.all.map(binding => ({
        owner: ref(binding.owner), stateDocumentId: remap(binding.stateDocumentId),
      })),
    ]);
  }
  session.tabs = [...new Set([...session.tabs, ...incoming.tabs.map(remap)])];
  if (incoming.active) session.active = remap(incoming.active);
  for (const [id, source] of incoming.drafts) session.drafts.push([remap(id), source]);
  return { session, remap };
}
