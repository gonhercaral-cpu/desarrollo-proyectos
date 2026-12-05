import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createServer } from "vite";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "../active-classroom-desktop/node_modules/jsdom/lib/api.js";
import {
  ANIMATION_FALLBACK_NOTICE, createSingleFlightGuard, guardedSubscription, importProgressLabel, pageWarningNotices,
  processingProgressMessage, processingResourceFromSnapshot, processingStageLabel, usableAnimation,
} from "../src/active-classroom/utils/processingProgress.js";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const SLIDES = "application/vnd.google-apps.presentation";
const processing = (stage, mimeType = PPTX, name = "Clase.pptx") => ({ name, mimeType, processing: { state: "processing", stage } });

describe("processingProgress", () => {
  test("etapas reales por tipo y sin inventar etapas", () => {
    assert.match(processingStageLabel(processing("planning")), /Descargando y analizando/);
    assert.match(processingStageLabel(processing("converting")), /convirtiendo y guardando/i);
    assert.match(processingStageLabel(processing("converting", SLIDES, "Deck")), /Descargando, convirtiendo y almacenando diapositivas/);
    assert.match(processingStageLabel(processing("verifying")), /Verificando archivos/);
    assert.equal(processingStageLabel(processing("ready")), "");
    assert.equal(processingStageLabel(processing("inventada")), "");
    assert.equal(processingStageLabel(processing(undefined)), "");
    assert.equal(processingStageLabel({ ...processing("converting"), processing: { state: "failed", stage: "converting" } }), "");
    assert.equal(processingProgressMessage(processing(undefined)), "Procesando Clase.pptx…");
    assert.match(processingProgressMessage(processing("verifying")), /^Procesando Clase\.pptx… · Verificando archivos$/);
    assert.doesNotMatch(processingProgressMessage(processing("converting")), /\d+\s?%/);
  });

  test("avance de animaciones, reintento y verificación usan datos reales del conversor", () => {
    const resource = processing("converting", SLIDES, "Unit 07");
    resource.processing.animationProgress = { completed: 125, total: 150, retrying: true };
    assert.match(processingProgressMessage(resource), /125 de 150 estados [(]83%[)] · Reintentando/);
    resource.processing.animationProgress = { completed: 150, total: 150 };
    assert.match(processingProgressMessage(resource), /150 de 150 estados [(]100%[)]/);
    resource.processing.stage = "verifying";
    assert.match(processingProgressMessage(resource), /Verificando archivos/);
    resource.processing = { state: "failed", error: "No se pudo almacenar un estado." };
    assert.equal(processingProgressMessage(resource), "No se pudo almacenar un estado.");
    resource.processing = { state: "processing", stage: "converting", animationProgress: { completed: 151, total: 150 } };
    assert.doesNotMatch(processingProgressMessage(resource), /%/);
  });

  test("importación cuenta archivos terminados, no porcentaje, y cede a la conversión", () => {
    const file = { name: "b.pdf" };
    assert.equal(importProgressLabel({ completed: 1, total: 3, file }), "Importando archivo 2 de 3: b.pdf");
    assert.equal(importProgressLabel({ completed: 3, total: 3, file }), "Importando archivo 3 de 3: b.pdf");
    assert.equal(importProgressLabel({ completed: 1, total: 3, file }, "Procesando b.pdf…"), "Procesando b.pdf…");
    assert.equal(importProgressLabel(null), "");
  });

  test("avisos de GIF no prometen animación universal y se deduplican", () => {
    const notices = pageWarningNotices(["gif-fallback", { code: "gif-fallback" }, "gif-unsupported", "otra"]);
    assert.equal(notices.length, 3);
    assert.ok(notices.some(text => /respaldo/.test(text) && /no está garantizada/.test(text)));
    assert.ok(notices.some(text => /no es compatible/.test(text)));
    assert.deepEqual(pageWarningNotices([]), []);
    assert.deepEqual(pageWarningNotices(undefined), []);
  });

  test("guarda sincrónica rechaza el segundo acceso hasta liberar", () => {
    const guard = createSingleFlightGuard();
    assert.equal(guard.tryAcquire(), true);
    assert.equal(guard.tryAcquire(), false);
    guard.release();
    assert.equal(guard.held, false);
    assert.equal(guard.tryAcquire(), true);
  });

  test("snapshot solo se acepta si folderId coincide con la Unit", () => {
    const snap = data => ({ exists: () => !!data, data: () => data });
    assert.deepEqual(processingResourceFromSnapshot("u1", "r1", snap({ folderId: "u1", name: "A" })), { id: "r1", folderId: "u1", name: "A" });
    assert.equal(processingResourceFromSnapshot("u1", "r1", snap({ folderId: "u2" })), null);
    assert.equal(processingResourceFromSnapshot("u1", "r1", snap(null)), null);
    assert.equal(processingResourceFromSnapshot("u1", "r1", undefined), null);
  });

  test("suscripción ignora callbacks posteriores a unsubscribe", () => {
    let push, fail, unsubscribed = 0;
    const seen = [], errors = [];
    const stop = guardedSubscription((next, error) => { push = next; fail = error; return () => { unsubscribed++; }; }, value => seen.push(value), error => errors.push(error));
    push(1); stop(); push(2); fail(new Error("tarde"));
    assert.deepEqual(seen, [1]); assert.equal(errors.length, 0); assert.equal(unsubscribed, 1);
  });

  test("animación solo se usa con descriptor completo y geometría válida", () => {
    const good = { background: { url: "https://a/bg.png", mimeType: "image/png" }, images: [{ url: "https://a/g.gif", mimeType: "image/gif", x: 10, y: 20, width: 30, height: 40 }] };
    assert.ok(usableAnimation(good));
    assert.equal(usableAnimation(undefined), null);
    assert.equal(usableAnimation({ ...good, images: [] }), null);
    assert.equal(usableAnimation({ ...good, background: { url: "https://a/bg.png", mimeType: "image/jpeg" } }), null);
    assert.equal(usableAnimation({ ...good, images: [{ ...good.images[0], x: 80 }] }), null);
    assert.equal(usableAnimation({ ...good, images: [{ ...good.images[0], mimeType: "image/png" }] }), null);
    assert.equal(usableAnimation({ ...good, images: [{ ...good.images[0], width: 0 }] }), null);
  });
});

const HEAVY_CHILDREN = /\/(SlideInteractionEditor|SlideThumbnail|BackgroundMusicEditor|UnitMusicPanel|UnitResourcePanel|UnitResourceDetails)\.jsx$/;

async function harness(t, mock, stubs = /^$/) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  const previous = { window: globalThis.window, document: globalThis.document, Image: globalThis.Image, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.confirm = () => true;
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  globalThis.__multimediaMock = mock;
  const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, ws: false }, plugins: [{ name: "multimedia-test-services", enforce: "pre", load(id) {
    const path = id.replaceAll("\\", "/");
    if (/services\/(unitEditorService|activeClassroomService)\.js$/.test(path)) return Object.keys(mock).map(name => `export const ${name} = (...args) => globalThis.__multimediaMock.${name}(...args);`).join("\n");
    if (stubs.test(path)) return "export default function Stub() { return null; }";
  } }] });
  const root = createRoot(dom.window.document.querySelector("#root"));
  t.after(async () => { await act(async () => root.unmount()); await server.close(); dom.window.close(); Object.assign(globalThis, previous); delete globalThis.__multimediaMock; });
  const text = () => dom.window.document.body.textContent;
  const button = label => [...dom.window.document.querySelectorAll("button")].find(item => item.textContent.trim() === label);
  // Condition-based wait: yields one macrotask per attempt and fails loudly instead of sleeping a fixed time.
  const waitFor = async (condition, description = "condición") => {
    for (let attempt = 0; attempt < 500; attempt++) {
      if (condition()) return;
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    }
    throw new Error(`No se cumplió: ${description}`);
  };
  return { dom, server, root, text, button, waitFor };
}

test("processInto: etapa real vía suscripción, una sola ejecución por doble clic y guardas liberadas", async t => {
  const resource = { id: "main", folderId: "unit", name: "Clase.pptx", source: "drive", mimeType: PPTX, kind: "presentation" };
  const draft = { name: "Unit", levelId: "level-1", status: "active", metadata: {}, mainPresentationId: "main", generalResourceIds: [], slides: [] };
  let calls = 0, release, unsubscribed = 0;
  const subscriptions = [];
  const mock = {
    subscribeUnitPublication: () => () => {}, loadUnitPublications: async () => [], loadUnitEditor: async () => null, loadUnitResources: async () => [resource],
    saveUnitDraft: async () => { throw new Error("no debe guardar"); }, refreshUnitDriveResource: async () => {}, checkUnitDriveChanges: async () => ({ results: [] }),
    validateUnitPublication: async () => ({ ready: true, results: [], issues: [] }), publishUnit: async () => {},
    processUnitDocument: () => { calls++; return new Promise(resolve => { release = resolve; }); },
    subscribeUnitProcessing: (unitId, resourceId, onChange, onError) => { subscriptions.push({ unitId, resourceId, onChange, onError }); return () => { unsubscribed++; }; },
    listClassroomDriveFiles: async () => ({ rootFolderId: "root", files: [] }),
  };
  const h = await harness(t, mock, HEAVY_CHILDREN);
  const { UnitEditorForm } = await h.server.ssrLoadModule("/src/active-classroom/components/UnitEditor.jsx");
  const profile = { uid: "u", active: true, role: "admin" };
  // The summary tab (default) already contains the "Presentación" card with the process action.
  await act(async () => h.root.render(React.createElement(UnitEditorForm, { unit: { id: "unit", name: "Unit" }, folders: [{ id: "level-1", kind: "level", name: "N", active: true }], resources: [resource], profile, initial: { editor: { draft, draftRevision: 1 }, publications: [] }, onDirtyChange() {}, onBack() {}, onUpload: async () => [], onImport: async () => ({ imported: [], failed: [] }) })));
  const target = () => h.button("Procesar presentación");
  assert.ok(target(), "acción de procesamiento visible para un perfil autorizado");
  // Two clicks inside the same act: the ref guard must hold even if the busy state has not re-rendered.
  await act(async () => { target().click(); target().click(); });
  assert.equal(calls, 1);
  assert.equal(subscriptions.length, 1);
  assert.deepEqual([subscriptions[0].unitId, subscriptions[0].resourceId], ["unit", "main"]);
  assert.match(h.text(), /Procesando Clase\.pptx…/);
  assert.doesNotMatch(h.text(), /Convirtiendo/);
  await act(async () => subscriptions[0].onChange({ ...resource, processing: { state: "processing", stage: "converting" } }));
  assert.match(h.text(), /Procesando Clase\.pptx… · Convirtiendo y guardando en el servicio/);
  assert.doesNotMatch(h.text(), /\d+\s?%/);
  assert.ok(h.dom.window.document.querySelector(".ac-unit-feedback progress:not([value])"), "progreso indeterminado");
  // The callable reports another process still running: inform, do not fail silently or start another conversion.
  await act(async () => { release({ state: "processing" }); });
  await h.waitFor(() => /sigue procesándose en otro proceso\. No se inició otra conversión/.test(h.text()), "aviso de proceso en curso");
  assert.match(h.text(), /Clase\.pptx sigue procesándose/);
  await h.waitFor(() => unsubscribed === 1 && !target()?.disabled, "suscripción liberada y guarda libre");
  // A late snapshot from the released listener is discarded.
  await act(async () => subscriptions[0].onChange({ ...resource, processing: { state: "processing", stage: "verifying" } }));
  assert.doesNotMatch(h.text(), /Verificando archivos/);
  // Guards released after the exception: a new attempt reaches the callable.
  await act(async () => target().click());
  assert.equal(calls, 2);
  assert.equal(subscriptions.length, 2);
  await act(async () => { release({ state: "processing" }); });
  await h.waitFor(() => unsubscribed === 2, "segunda suscripción liberada");
});

test("processInto: desmontar libera el listener y descarta etapas tardías", async t => {
  const resource = { id: "main", folderId: "unit", name: "Clase.pptx", source: "drive", mimeType: PPTX, kind: "presentation" };
  const draft = { name: "Unit", levelId: "level-1", status: "active", metadata: {}, mainPresentationId: "main", generalResourceIds: [], slides: [] };
  let unsubscribed = 0, onChange;
  const mock = {
    subscribeUnitPublication: () => () => {}, loadUnitPublications: async () => [], loadUnitEditor: async () => null, loadUnitResources: async () => [resource],
    saveUnitDraft: async () => { throw new Error("no debe guardar"); }, refreshUnitDriveResource: async () => {}, checkUnitDriveChanges: async () => ({ results: [] }),
    validateUnitPublication: async () => ({ ready: true, results: [], issues: [] }), publishUnit: async () => {},
    processUnitDocument: () => new Promise(() => {}),
    subscribeUnitProcessing: (_unit, _resource, callback) => { onChange = callback; return () => { unsubscribed++; }; },
    listClassroomDriveFiles: async () => ({ rootFolderId: "root", files: [] }),
  };
  const h = await harness(t, mock, HEAVY_CHILDREN);
  const { UnitEditorForm } = await h.server.ssrLoadModule("/src/active-classroom/components/UnitEditor.jsx");
  await act(async () => h.root.render(React.createElement(UnitEditorForm, { unit: { id: "unit", name: "Unit" }, folders: [{ id: "level-1", kind: "level", name: "N", active: true }], resources: [resource], profile: { uid: "u", active: true, role: "admin" }, initial: { editor: { draft, draftRevision: 1 }, publications: [] }, onDirtyChange() {}, onBack() {}, onUpload: async () => [], onImport: async () => ({ imported: [], failed: [] }) })));
  await act(async () => h.button("Procesar presentación").click());
  assert.equal(unsubscribed, 0);
  await act(async () => h.root.render(null));
  assert.equal(unsubscribed, 1, "el listener se libera al desmontar");
  await act(async () => onChange({ ...resource, processing: { state: "processing", stage: "verifying" } }));
  assert.doesNotMatch(h.text(), /Verificando archivos/);
});

test("diálogo de importación: doble envío bloqueado, progreso por archivo y guarda liberada tras error", async t => {
  const file = { id: "f1", name: "Clase.pdf", mimeType: "application/pdf", modifiedTime: "2026-01-01T00:00:00Z" };
  const mock = {
    listClassroomDriveFiles: async folderId => folderId ? { files: [file] } : { rootFolderId: "root" },
    loadUnitEditor: async () => null, subscribeUnitProcessing: () => () => {},
  };
  const h = await harness(t, mock);
  const { default: Dialog } = await h.server.ssrLoadModule("/src/active-classroom/components/DriveResourceImportDialog.jsx");
  let calls = 0, report, rejectFirst;
  const onImport = (_files, _folder, progress) => { calls++; report = progress; return calls === 1 ? new Promise((_resolve, reject) => { rejectFirst = reject; }) : Promise.resolve({ imported: [], failed: [] }); };
  const props = { unit: { id: "unit", name: "Unit" }, resources: [], draft: { generalResourceIds: [] }, onImport, onClose() {} };
  await act(async () => h.root.render(React.createElement(Dialog, props)));
  await h.waitFor(() => h.dom.window.document.querySelector(".ac-drive-choice input"), "archivo listado");
  await act(async () => h.dom.window.document.querySelector(".ac-drive-choice input").click());
  const submit = () => h.button("Importar (1)");
  await act(async () => { const target = submit(); target.click(); target.click(); });
  assert.equal(calls, 1);
  await act(async () => report({ completed: 1, total: 3, file }));
  assert.match(h.text(), /Importando archivo 2 de 3: Clase\.pdf/);
  await act(async () => h.root.render(React.createElement(Dialog, { ...props, processingMessage: "Procesando Clase.pdf… · Verificando archivos" })));
  assert.match(h.text(), /Procesando Clase\.pdf… · Verificando archivos/);
  assert.doesNotMatch(h.text(), /Importando archivo 2 de 3/);
  assert.ok(h.dom.window.document.querySelector("dialog form progress:not([value])"));
  await act(async () => { rejectFirst(Object.assign(new Error("fallo controlado"), { code: "x" })); });
  await h.waitFor(() => /fallo controlado/.test(h.text()) && h.button("Importar (1)") && !h.button("Importar (1)").disabled, "error mostrado y guarda libre");
  await act(async () => submit().click());
  assert.equal(calls, 2, "la guarda se libera tras la excepción");
});

test("Studio edita texto en el lienzo, limita los atajos y conserva el borrador al recargar", async t => {
  const image = { id: "1", image: true, text: "", x: 0, y: 0, width: 600, height: 500 };
  const box = { id: "2", shape: true, editable: true, text: "Respuesta", x: 50, y: 50, width: 500, height: 300 };
  const figure = { id: "3", shape: true, text: "", x: 0, y: 600, width: 100, height: 100 };
  let draft = { revision: 0, appliedRevision: 0, edits: [] };
  let converted;
  const mock = {
    getStudioDraft: async () => draft,
    inspectStudioSlide: async () => ({ width: 1000, height: 1000, elements: [image, box, figure] }),
    getBuildPreview: async () => ({ url: "https://cdn.test/full.png" }),
    previewStudioSlide: async () => ({ png: "iVBORw0KGgo" }),
    saveStudioEdits: async (_unit, _resource, revision, edits) => {
      assert.equal(revision, draft.revision);
      draft = { ...draft, revision: revision + 1, edits };
      return draft;
    },
    loadStudioReviewers: async () => [],
    reviewStudioDraft: async () => {},
    getActiveClassroomResourceUrl: async () => "",
  };
  const h = await harness(t, mock, HEAVY_CHILDREN);
  const { default: Studio } = await h.server.ssrLoadModule("/src/active-classroom/components/ConversionStudio.jsx");
  const page = { index: 0, pageObjectId: "pptx-0", builds: [{ order: 1 }], warnings: [] };
  const resource = { id: "main", name: "Clase.pptx", mimeType: PPTX, processing: { state: "ready", revision: "raster", pages: [page] } };
  const props = { resources: [resource], publications: [], unitId: "unit", initialResourceId: "main", canEdit: true, canProcess: true,
    onDirtyChange() {}, onConvert: async (...args) => { converted = args; } };
  const mount = async key => { await act(async () => h.root.render(React.createElement(Studio, { ...props, key }))); };
  const doc = h.dom.window.document;
  // React probes input support before JSDOM is installed in this test process.
  h.dom.window.HTMLElement.prototype.attachEvent = () => {};
  h.dom.window.HTMLElement.prototype.detachEvent = () => {};
  const element = id => doc.querySelector(`.ac-studio-element[data-element-id="${id}"]`);
  const inline = () => doc.querySelector(".ac-studio-inline-text");
  const key = (target, value, extra = {}) => act(async () => target.dispatchEvent(new h.dom.window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra })));
  const click = target => act(async () => target.click());
  const enterText = async value => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(h.dom.window.HTMLTextAreaElement.prototype, "value").set.call(inline(), value);
      inline().dispatchEvent(new h.dom.window.InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: value }));
    });
  };
  await mount("first");
  await h.waitFor(() => element("2"), "elementos del editor");
  assert.deepEqual([...doc.querySelectorAll(".ac-studio-element")].map(node => node.dataset.elementId), ["1", "2", "3"]);
  await act(async () => element("2").dispatchEvent(new h.dom.window.MouseEvent("dblclick", { bubbles: true })));
  assert.ok(inline());
  await key(inline(), "Delete");
  await key(inline(), "Backspace");
  assert.ok(element("2"));
  await enterText("Cambios descartados");
  await key(inline(), "Escape");
  assert.equal(inline(), null);
  assert.equal(element("2").getAttribute("aria-label"), "Respuesta");

  await click(h.button("Editar texto"));
  await enterText("¡Respuesta corregida!\nSegunda línea");
  await act(async () => doc.querySelector(".ac-studio-canvas").dispatchEvent(new h.dom.window.MouseEvent("pointerdown", { bubbles: true })));
  assert.equal(inline(), null);
  await key(element("2"), "z", { ctrlKey: true });
  assert.equal(element("2").getAttribute("aria-label"), "Respuesta");
  await key(element("2"), "Z", { ctrlKey: true, shiftKey: true });
  assert.equal(element("2").getAttribute("aria-label"), "¡Respuesta corregida!\nSegunda línea");

  await click(element("1"));
  await key(doc.querySelector('select[aria-label="Elemento de la diapositiva"]'), "Delete");
  assert.ok(element("1"));
  await key(element("1"), "Delete");
  assert.equal(element("1"), null);
  assert.ok(element("2"));
  await key(doc.querySelector(".ac-studio-zoom"), "z", { ctrlKey: true });
  assert.ok(element("1"));
  await key(doc.querySelector(".ac-studio-zoom"), "y", { ctrlKey: true });
  assert.equal(element("1"), null);
  await click(element("3"));
  await click(h.button("Eliminar elemento"));
  assert.equal(element("3"), null);
  await click(h.button("Guardar borrador"));
  assert.deepEqual(draft.edits, [
    { slideIndex: 0, id: "2", text: "¡Respuesta corregida!\nSegunda línea" },
    { slideIndex: 0, id: "1", removeElement: true },
    { slideIndex: 0, id: "3", removeElement: true },
  ]);
  await mount("reload");
  await h.waitFor(() => element("2") && !element("1") && !element("3"), "correcciones recargadas");
  assert.equal(element("2").getAttribute("aria-label"), "¡Respuesta corregida!\nSegunda línea");
  await click(h.button("Regenerar conversión"));
  assert.deepEqual(converted, [resource, draft.revision]);
});

describe("SlideInteractionEditor vista previa híbrida", () => {
  const animated = ({ gifUrl = "https://cdn.test/a.gif", backgroundUrl = "https://cdn.test/bg.png" } = {}) => ({ url: "https://cdn.test/full.png", mimeType: "image/png", animation: { background: { url: backgroundUrl, mimeType: "image/png" }, images: [{ url: gifUrl, mimeType: "image/gif", x: 10, y: 20, width: 30, height: 40 }] } });
  async function mount(t, preview, page = { pageObjectId: "p", builds: [], warnings: [] }, holdImages = false) {
    const mock = { getBuildPreview: async () => preview };
    const h = await harness(t, mock);
    const pending = [];
    globalThis.Image = class { constructor() { this.naturalWidth = 1600; this.naturalHeight = 900; } set src(value) { const ready = () => /bad/.test(value) ? this.onerror?.() : this.onload?.(); if (holdImages) pending.push(ready); else queueMicrotask(ready); } };
    const { default: Editor } = await h.server.ssrLoadModule("/src/active-classroom/components/SlideInteractionEditor.jsx");
    const srcs = () => [...h.dom.window.document.querySelectorAll(".ac-build-preview img")].map(image => image.getAttribute("src"));
    await act(async () => h.root.render(React.createElement(Editor, { unitId: "unit", slide: { slideId: "s", index: 0, metadata: { pageNumber: 1, pageObjectId: "p" } }, main: { id: "main", processing: { pages: [page] } }, resources: [], onChange() {} })));
    return { ...h, srcs, pending, async releaseImages() { await act(async () => { for (const ready of pending.splice(0)) ready(); }); } };
  }
  const same = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);

  test("conserva el PNG completo hasta cargar y luego sustituye por fondo y overlay GIF sin duplicar", async t => {
    const h = await mount(t, animated(), undefined, true);
    await h.waitFor(() => same(h.srcs(), ["https://cdn.test/full.png"]), "PNG completo visible");
    await h.waitFor(() => h.pending.length === 2, "precarga de fondo y GIF iniciada");
    assert.deepEqual(h.srcs(), ["https://cdn.test/full.png"], "el PNG sigue hasta que todo cargue");
    await h.releaseImages();
    await h.waitFor(() => same(h.srcs(), ["https://cdn.test/bg.png", "https://cdn.test/a.gif"]), "fondo y GIF superpuestos");
    const overlay = h.dom.window.document.querySelectorAll(".ac-build-animation img")[1];
    assert.equal(overlay.style.left, "10%"); assert.equal(overlay.style.top, "20%");
    assert.equal(overlay.style.width, "30%"); assert.equal(overlay.style.height, "40%");
    assert.equal(overlay.style.objectFit, "fill");
    assert.equal(h.srcs().filter(src => /\.gif$/.test(src)).length, 1);
    assert.doesNotMatch(h.text(), /Animación no disponible/);
  });

  test("si falla la carga del GIF mantiene el PNG completo e informa sin romper", async t => {
    const h = await mount(t, animated({ gifUrl: "https://cdn.test/bad.gif" }));
    await h.waitFor(() => h.text().includes(ANIMATION_FALLBACK_NOTICE), "aviso de respaldo");
    assert.deepEqual(h.srcs(), ["https://cdn.test/full.png"]);
  });

  test("si falla el fondo del overlay mantiene el PNG completo e informa", async t => {
    const h = await mount(t, animated({ backgroundUrl: "https://cdn.test/bad-bg.png" }));
    await h.waitFor(() => h.text().includes(ANIMATION_FALLBACK_NOTICE), "aviso de respaldo");
    assert.deepEqual(h.srcs(), ["https://cdn.test/full.png"]);
  });

  test("descriptor inválido cae al PNG completo con aviso", async t => {
    const preview = animated(); preview.animation.images[0].x = 90;
    const h = await mount(t, preview);
    await h.waitFor(() => h.text().includes(ANIMATION_FALLBACK_NOTICE), "aviso de respaldo");
    assert.deepEqual(h.srcs(), ["https://cdn.test/full.png"]);
  });

  test("sin animación no hay aviso y se muestran advertencias de GIF de la página", async t => {
    const h = await mount(t, { url: "https://cdn.test/full.png", mimeType: "image/png" }, { pageObjectId: "p", builds: [], warnings: ["gif-fallback"] });
    await h.waitFor(() => same(h.srcs(), ["https://cdn.test/full.png"]), "PNG completo visible");
    assert.doesNotMatch(h.text(), /Animación no disponible/);
    assert.match(h.text(), /imagen estática de respaldo; la animación no está garantizada/);
  });
});
