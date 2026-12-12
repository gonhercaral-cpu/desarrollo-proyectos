import { VIEWS } from "./views.js";
import { scopedKey } from "./viewState.js";

const MAX_RESULTS = 8;
const normalize = (value) => String(value ?? "").toLowerCase();

// Busca solo en los datos que el Gestor ya cargó; no genera lecturas ni descargas adicionales.
export function searchProduction(query, { jobs = [], printers = [], products = [], productionTemplates = [], reportAllowed = true }, go) {
  const needle = normalize(query).trim();
  if (!needle) return [];
  const has = (...fields) => fields.some((field) => normalize(field).includes(needle));
  const results = [];

  for (const [view, [label]] of Object.entries(VIEWS)) {
    if (view === "reports" && reportAllowed === false) continue;
    if (has(label)) results.push({ id: `view-${view}`, label, detail: "Subpestaña del Gestor", onClick: () => go.view(view) });
  }
  for (const job of jobs) {
    if (has(job.id, job.title, job.createdByName)) {
      results.push({ id: `job-${job.id}`, label: job.title || "Trabajo sin título", detail: `Trabajo · ${job.id}`, onClick: () => go.job(job) });
    }
  }
  for (const printer of printers) {
    const name = printer.settings?.name || printer.name || printer.queue || printer.id;
    if (has(name, printer.queue)) results.push({ id: `printer-${printer.id}`, label: name, detail: "Impresora · Configuración", onClick: () => go.view("settings") });
  }
  for (const product of products) {
    if (!product.deleted && has(product.name, product.sku)) {
      results.push({ id: `product-${product.id}`, label: product.name, detail: "Material · Catálogo", onClick: () => go.library("catalog", product.name, product.id) });
    }
  }
  for (const template of productionTemplates) {
    if (has(template.name)) {
      results.push({ id: `template-${template.id}`, label: template.name, detail: "Plantilla de producción", onClick: () => go.library("templates", template.name, `t-${template.id}`) });
    }
  }
  return results.slice(0, MAX_RESULTS);
}

// Precarga la búsqueda y selección de Materiales/Plantillas en el almacén de estado ligero.
export function presetLibrary(store, view, query, selection) {
  store.set(scopedKey(view, "query"), query);
  store.set(scopedKey(view, "type"), "");
  store.set(scopedKey(view, "favorites"), false);
  store.set(scopedKey(view, "selection"), selection);
}
