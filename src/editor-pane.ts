const widthKey = "flowlens.editor.width";
const expandedKey = "flowlens.editor.expanded";

function savePreference(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Editing still works when browser storage is unavailable.
  }
}

export function showEditor() {
  const pane = document.getElementById("editor");
  if (pane?.hidden) setExpanded(true);
}

function setExpanded(expanded: boolean) {
  const toggle = document.getElementById("toggle-editor")!;
  document.getElementById("editor")!.hidden = !expanded;
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.title = expanded ? "Hide source editor" : "Show source editor";
}

export function initEditorPane(persist = true) {
  const pane = document.getElementById("editor")!;
  const toggle = document.getElementById("toggle-editor")!;
  const divider = document.getElementById("editor-divider")!;
  const main = pane.parentElement!;

  let expanded = true;
  try {
    const width = persist ? Number(localStorage.getItem(widthKey)) : 0;
    if (Number.isFinite(width) && width > 0) pane.style.setProperty("--editor-width", width + "px");
    expanded = !persist || localStorage.getItem(expandedKey) !== "false";
  } catch {
    // Use the default layout if storage is blocked.
  }
  setExpanded(expanded);
  toggle.onclick = () => {
    setExpanded(pane.hidden);
    if (persist) savePreference(expandedKey, String(!pane.hidden));
  };

  function bounds() {
    const style = getComputedStyle(pane);
    return {
      min: parseFloat(style.minWidth),
      max: Math.round(main.clientWidth * parseFloat(style.maxWidth) / 100),
    };
  }
  const observer = new ResizeObserver(() => {
    if (!divider.offsetWidth) return;
    const { min, max } = bounds();
    divider.setAttribute("aria-valuemin", String(min));
    divider.setAttribute("aria-valuemax", String(max));
    divider.setAttribute("aria-valuenow", String(pane.offsetWidth));
  });
  observer.observe(pane);
  observer.observe(main);

  function resize(width: number) {
    const { min, max } = bounds();
    pane.style.setProperty("--editor-width", Math.max(min, Math.min(max, width)) + "px");
  }
  let offset = 0;
  divider.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    offset = event.clientX - pane.offsetWidth;
    divider.setPointerCapture(event.pointerId);
  };
  divider.onpointermove = event => {
    if (divider.hasPointerCapture(event.pointerId)) resize(event.clientX - offset);
  };
  function saveWidth() {
    const width = pane.style.getPropertyValue("--editor-width");
    if (persist && width) savePreference(widthKey, String(parseFloat(width)));
  }
  divider.onlostpointercapture = saveWidth;
  divider.ondblclick = () => {
    pane.style.removeProperty("--editor-width");
    if (persist) savePreference(widthKey, null);
  };
  divider.onkeydown = event => {
    switch (event.key) {
      case "ArrowLeft": resize(pane.offsetWidth - 16); break;
      case "ArrowRight": resize(pane.offsetWidth + 16); break;
      case "Home": resize(bounds().min); break;
      case "End": resize(bounds().max); break;
      default: return;
    }
    saveWidth();
    event.preventDefault();
  };
}
