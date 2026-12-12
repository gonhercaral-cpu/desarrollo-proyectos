// Subpestañas del Gestor: [descripción del panel, etiqueta, icono].
export const VIEWS = {
  queue: ["Trabajos", "printer"],
  history: ["Historial", "history"],
  stats: ["Estadísticas", "chart"],
  reports: ["Reportes", "file"],
  inventory: ["Inventario", "box"],
  catalog: ["Materiales", "layers"],
  templates: ["Plantillas", "book"],
  settings: ["Configuración", "settings"],
};

export const PRODUCTION_VIEWS = Object.keys(VIEWS);

// Escuchas por grupo: "core" sostiene la cola; el resto solo se activa en su subpestaña.
export const GROUP_SOURCES = {
  core: ["jobs", "printers"],
  library: ["materials", "productionTemplates"],
  agents: ["agents"],
};
export const LIBRARY_VIEWS = ["catalog", "templates"];

export function sourceNames(groups, isAdmin) {
  return groups.flatMap((group) => (group === "agents" && !isAdmin ? [] : GROUP_SOURCES[group] || []));
}

// Grupos que deben estar escuchando para la subpestaña activa.
export function activeGroups(view, isAdmin) {
  return ["core", ...(LIBRARY_VIEWS.includes(view) ? ["library"] : []), ...(isAdmin && view === "settings" ? ["agents"] : [])];
}

export function readStoredView(key, reportsAllowed = true) {
  try {
    const stored = window.sessionStorage.getItem(key);
    if (PRODUCTION_VIEWS.includes(stored) && (stored !== "reports" || reportsAllowed)) return stored;
  } catch {
    // Sin almacenamiento disponible se inicia en Trabajos.
  }
  return "queue";
}

export function storeView(key, view) {
  try {
    window.sessionStorage.setItem(key, view);
  } catch {
    // La subpestaña activa se conserva en memoria aunque el navegador bloquee el almacenamiento.
  }
}
