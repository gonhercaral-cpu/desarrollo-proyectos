import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  GROUP_SOURCES, PRODUCTION_VIEWS, VIEWS, activeGroups, readStoredView, sourceNames, storeView,
} from "../src/print-production/views.js";
import { presetLibrary, searchProduction } from "../src/print-production/search.js";
import { DEFAULT_QUEUE_FILTERS, QUICK_STATES } from "../src/print-production/queueFilters.js";
import { scopedKey } from "../src/print-production/viewState.js";

function installStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  globalThis.window = { sessionStorage: {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  } };
  return data;
}

afterEach(() => { delete globalThis.window; });

describe("Gestor de Impresiones: grupos de escuchas", () => {
  it("expone las ocho subpestañas esperadas", () => {
    assert.deepEqual(PRODUCTION_VIEWS, ["queue", "history", "stats", "reports", "inventory", "catalog", "templates", "settings"]);
    assert.equal(VIEWS.queue[0], "Trabajos");
  });

  it("mantiene solo la cola activa en Trabajos, Historial, Estadísticas, Reportes e Inventario", () => {
    for (const view of ["queue", "history", "stats", "reports", "inventory"]) {
      assert.deepEqual(activeGroups(view, true), ["core"]);
    }
  });

  it("activa Materiales y Plantillas con su grupo y suelta los agentes", () => {
    assert.deepEqual(activeGroups("catalog", true), ["core", "library"]);
    assert.deepEqual(activeGroups("templates", false), ["core", "library"]);
  });

  it("escucha agentes solo en Configuración y solo para administradores", () => {
    assert.deepEqual(activeGroups("settings", true), ["core", "agents"]);
    assert.deepEqual(activeGroups("settings", false), ["core"]);
    assert.deepEqual(sourceNames(["agents"], false), []);
    assert.deepEqual(sourceNames(["agents"], true), ["agents"]);
  });

  it("no mezcla fuentes entre grupos", () => {
    assert.deepEqual(sourceNames(["core"], true), GROUP_SOURCES.core);
    assert.deepEqual(sourceNames(["library"], true), ["materials", "productionTemplates"]);
    assert.deepEqual(sourceNames(["unknown"], true), []);
  });
});

describe("Gestor de Impresiones: filtros de la cola", () => {
  it("las cuatro tarjetas de estado usan estados reales de trabajo", () => {
    assert.deepEqual(QUICK_STATES.map(([key]) => key), ["printing", "queued", "paused", "completed"]);
    assert.deepEqual(DEFAULT_QUEUE_FILTERS, { search: "", status: "all", type: "all", printer: "all" });
  });
});

describe("Gestor de Impresiones: persistencia de la subpestaña", () => {
  it("restaura una subpestaña válida", () => {
    installStorage({ k: "history" });
    assert.equal(readStoredView("k"), "history");
  });

  it("vuelve a Trabajos con valores inválidos o sin almacenamiento", () => {
    installStorage({ k: "otra" });
    assert.equal(readStoredView("k"), "queue");
    delete globalThis.window;
    assert.equal(readStoredView("k"), "queue");
  });

  it("no restaura Reportes sin permiso", () => {
    installStorage({ k: "reports" });
    assert.equal(readStoredView("k", false), "queue");
    assert.equal(readStoredView("k", true), "reports");
  });

  it("guarda la subpestaña y tolera almacenamiento bloqueado", () => {
    const data = installStorage();
    storeView("k", "stats");
    assert.equal(data.get("k"), "stats");
    globalThis.window = { sessionStorage: { setItem() { throw new Error("bloqueado"); } } };
    assert.doesNotThrow(() => storeView("k", "queue"));
  });
});

describe("Gestor de Impresiones: buscador del encabezado", () => {
  const data = {
    jobs: [{ id: "job-1", title: "Libro de lectura", createdByName: "Ana" }],
    printers: [{ id: "p1", name: "Taller HP" }],
    products: [{ id: "prod-1", name: "Libro 3", sku: "L3" }, { id: "prod-2", name: "Libro borrado", deleted: true }],
    productionTemplates: [{ id: "tpl-1", name: "Plantilla de libro" }],
  };
  const calls = [];
  const go = {
    view: (view) => calls.push(["view", view]),
    job: (job) => calls.push(["job", job.id]),
    library: (...args) => calls.push(["library", ...args]),
  };

  it("no devuelve resultados con una consulta vacía", () => {
    assert.deepEqual(searchProduction("  ", data, go), []);
  });

  it("encuentra trabajos, impresoras, materiales y plantillas ya cargados", () => {
    const results = searchProduction("libro", data, go);
    const ids = results.map((result) => result.id);
    assert.ok(ids.includes("job-job-1"));
    assert.ok(ids.includes("product-prod-1"));
    assert.ok(ids.includes("template-tpl-1"));
    assert.ok(!ids.includes("product-prod-2"), "los productos eliminados no aparecen");
    assert.deepEqual(searchProduction("hp", data, go).map((result) => result.id), ["printer-p1"]);
  });

  it("devuelve acciones que navegan al destino correcto", () => {
    searchProduction("libro", data, go).forEach((result) => result.onClick());
    assert.deepEqual(calls.find(([kind]) => kind === "job"), ["job", "job-1"]);
    assert.deepEqual(calls.find(([kind, view]) => kind === "library" && view === "catalog"), ["library", "catalog", "Libro 3", "prod-1"]);
    assert.deepEqual(calls.find(([kind, view]) => kind === "library" && view === "templates"), ["library", "templates", "Plantilla de libro", "t-tpl-1"]);
  });

  it("oculta Reportes sin permiso y limita el número de resultados", () => {
    assert.ok(searchProduction("reportes", data, go).some((result) => result.id === "view-reports"));
    assert.ok(!searchProduction("reportes", { ...data, reportAllowed: false }, go).some((result) => result.id === "view-reports"));
    const many = { jobs: Array.from({ length: 30 }, (_, index) => ({ id: `j${index}`, title: "Lote" })) };
    assert.equal(searchProduction("lote", many, go).length, 8);
  });

  it("precarga la búsqueda y selección de la biblioteca", () => {
    const store = new Map();
    presetLibrary(store, "catalog", "Libro 3", "prod-1");
    assert.equal(store.get(scopedKey("catalog", "query")), "Libro 3");
    assert.equal(store.get(scopedKey("catalog", "selection")), "prod-1");
    assert.equal(store.get(scopedKey("catalog", "favorites")), false);
  });
});
