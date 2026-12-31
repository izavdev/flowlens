import type { Core } from "cytoscape";

export function initEditorControls(cy: Core) {
  const analysis = document.getElementById("analysis-menu")!;
  const tools = document.querySelectorAll<HTMLButtonElement>("[data-tool]");
  const direction = document.getElementById("direction")!;
  const directions = document.getElementById("directions")!;
  const focus = document.querySelector<HTMLDetailsElement>("#focus")!;
  const scale = document.getElementById("scale")!;

  function showDirections(visible: boolean) {
    directions.hidden = !visible;
    direction.setAttribute("aria-expanded", String(visible));
  }
  direction.onclick = () => showDirections(directions.hidden);
  showDirections(false);
  focus.addEventListener("toggle", () => showDirections(focus.open));

  for (const button of tools) {
    const panel = document.getElementById(button.dataset.tool!) as HTMLDetailsElement;
    button.setAttribute("aria-controls", panel.id);
    button.onclick = () => {
      analysis.hidePopover();
      panel.open = true;
      panel.querySelector("summary")!.focus();
    };
    panel.addEventListener("toggle", () => {
      if (!panel.open && panel.contains(document.activeElement)) {
        document.getElementById("analysis")!.focus();
      }
    });
  }
  function syncTools() {
    for (const button of tools) {
      const panel = document.getElementById(button.dataset.tool!) as HTMLDetailsElement;
      button.hidden = panel.hidden;
      button.setAttribute("aria-expanded", String(panel.open));
    }
    document.getElementById("no-analysis")!.hidden = Array.from(tools).some(b => !b.hidden);
  }
  new MutationObserver(syncTools).observe(document.querySelector(".tools")!, {
    subtree: true, attributes: true, attributeFilter: ["hidden", "open"],
  });
  syncTools();

  for (const trigger of document.querySelectorAll<HTMLButtonElement>("[popovertarget]")) {
    const menu = document.getElementById(trigger.getAttribute("popovertarget")!)!;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      menu.style.top = rect.bottom + 6 + "px";
      menu.style.right = Math.max(8, innerWidth - rect.right) + "px";
    };
    menu.addEventListener("beforetoggle", place);
    window.addEventListener("resize", place);
  }
  const exports = document.getElementById("exports")!;
  exports.onclick = event => {
    if (event.target instanceof HTMLButtonElement) exports.hidePopover();
  };

  function zoom(factor: number) {
    cy.zoom({
      level: cy.zoom() * factor,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }
  document.getElementById("zoom-in")!.onclick = () => zoom(1.25);
  document.getElementById("zoom-out")!.onclick = () => zoom(0.8);
  const updateScale = () => { scale.textContent = Math.round(cy.zoom() * 100) + "%"; };
  cy.on("zoom", updateScale);
  updateScale();
  return { trace: (active: boolean) => showDirections(active || focus.open) };
}
