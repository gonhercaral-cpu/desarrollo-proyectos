const assert = require("node:assert/strict");
const { test } = require("node:test");
const { normalizeInteraction, interactionResourceIds } = require("../drive/activeClassroomInteraction");
const { normalizeDraft, contentHash, resourceIds } = require("../drive/activeClassroomUnit");
const { pdfSlides, PPTX_PROCESSOR_VERSION, processingFingerprint, slideResourceId } = require("../drive/activeClassroomProcessingModel");
const { createBuildPreview } = require("../drive/activeClassroomBuildPreview");
const { createPublicationFiles } = require("../drive/activeClassroomFiles");
const { createStudioHandlers, normalizeStudioEdits, prepareStudioImages } = require("../drive/activeClassroomStudio");
const { createProcessorClient } = require("../drive/activeClassroomProcessorClient");
const { rasterTargetPath } = require("../drive/activeClassroomProcessingModel");
const layer = { type: "answer", text: "Respuesta", x: 10, y: 20, width: 40, height: 10, color: "#102954", fontSize: 3 };
const steps = [{ order: 1, layers: [layer] }, { order: 2, layers: [{ type: "image", resourceId: "answer-image", x: 30, y: 40, width: 20, height: 10 }] }];

test("modelo manual normaliza estática, pasos, orden y assets sin alterar recursos asociados", () => {
  assert.equal(normalizeInteraction({}).interaction.mode, "static");
  const interaction = normalizeInteraction({ interactionMode: "builds", builds: steps });
  assert.equal(interaction.buildCount, 2); assert.deepEqual(interactionResourceIds(interaction), ["answer-image"]);
  const draft = normalizeDraft({ name: "Unit", status: "active", levelId: "level", mainPresentationId: "main", generalResourceIds: [], slides: [{ slideId: "slide", title: "", resourceIds: ["audio"], metadata: {}, ...interaction }] });
  assert.deepEqual(resourceIds(draft), ["main", "audio", "answer-image"]);
  const hash = contentHash(draft); draft.slides[0].builds[0].layers[0].text = "Nueva respuesta"; assert.notEqual(contentHash(draft), hash);
});

test("rechaza paths, HTML como tipo, posición fuera del slide y orden inválido", () => {
  for (const mutate of [value => { value.builds[0].order = 2; }, value => { value.builds[0].layers[0].x = 80; }, value => { value.builds[0].layers[0].type = "html"; }, value => { value.builds[1].layers[0].resourceId = "../../secret"; }]) {
    const value = { interactionMode: "builds", builds: structuredClone(steps) }; mutate(value); assert.throws(() => normalizeInteraction(value), { code: "invalid-argument" });
  }
});

test("PPTX genera IDs estables, conserva edición manual y desactivar revela estado final", () => {
  const resource = { id: "main", source: "drive", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", driveFileId: "pptx", driveVersion: "1", name: "Class.pptx" };
  resource.processing = { state: "ready", processorVersion: PPTX_PROCESSOR_VERSION, sourceFingerprint: processingFingerprint(resource), pageCount: 1, download: { mimeType: "image/png" }, pages: [{ pageObjectId: "pptx-0", builds: [{ order: 1 }, { order: 2 }] }] };
  const [slide] = pdfSlides(resource); assert.equal(slide.buildCount, 2); assert.equal(slide.builds[1].resourceId, slideResourceId("main", "pptx-0-build-2"));
  const manual = { ...slide, ...normalizeInteraction({ interactionMode: "builds", builds: steps }) };
  assert.deepEqual(pdfSlides(resource, [manual])[0].builds, steps);
  const disabled = { ...slide, ...normalizeInteraction({ interactionMode: "static", interaction: { source: "manual" } }) };
  assert.equal(pdfSlides(resource, [disabled])[0].metadata.presentationResourceId, slide.builds[1].resourceId);
});

test("edición web previsualiza acumulativamente y reordena pasos sin perder posición", async () => {
  const { manualInteraction, moveBuild, visibleBuildLayers } = await import("../src/active-classroom/utils/slideInteraction.js");
  const first = manualInteraction(steps); assert.deepEqual(visibleBuildLayers(first.builds, 0), []); assert.equal(visibleBuildLayers(first.builds, 2).length, 2);
  const moved = moveBuild(first.builds, 1, -1); assert.equal(moved[0].layers[0].resourceId, "answer-image"); assert.deepEqual(moved.map(step => step.order), [1, 2]);
  assert.equal(manualInteraction([], "static").buildCount, 0);
});

test("preview exige admin y recurso de Unit; nunca acepta paths del cliente", async () => {
  let signed = 0;
  const preview = createBuildPreview({ getProfile: async uid => ({ active: true, role: uid }), db: { collection: () => ({ doc: () => ({ get: async () => ({ data: () => ({ folderId: "unit", source: "storage", mimeType: "image/png", kind: "image" }) }) }) }) }, prepareResource: async () => ({ path: "private/frozen", generation: "7", mimeType: "image/png", sizeBytes: 10, checksums: { sha256: "a".repeat(64) } }), bucket: { file(path) { assert.equal(path, "private/frozen"); return { async getSignedUrl(options) { signed++; assert.equal(options.queryParams.generation, "7"); return ["https://storage.googleapis.com/signed"]; } }; } } });
  await assert.rejects(preview({ auth: { uid: "teacher" }, data: { unitId: "unit", resourceId: "asset" } }), { code: "permission-denied" });
  await assert.rejects(preview({ auth: { uid: "admin" }, data: { unitId: "other", resourceId: "asset" } }), { code: "not-found" });
  await assert.rejects(preview({ auth: { uid: "admin" }, data: { unitId: "unit", resourceId: "../../secret" } }), { code: "invalid-argument" });
  assert.equal((await preview({ auth: { uid: "admin" }, data: { unitId: "unit", resourceId: "asset", path: "arbitrary" } })).sha256, "a".repeat(64)); assert.equal(signed, 1);
});

test("una revisión de Nube AES posterior permite abrir la copia de Studio sin habilitar publicación", async () => {
  const mimeType = "application/vnd.google-apps.presentation";
  const editableMime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  const resource = { id: "deck", folderId: "unit", source: "drive", mimeType, driveFileId: "file", driveVersion: "1", name: "Original" };
  const reference = (name, type) => ({
    path: `active-classroom/publications/files/${name}`, generation: "7", mimeType: type, sizeBytes: 20, checksums: { sha256: "a".repeat(64) },
  });
  const download = reference("slide", "image/png");
  const snapshot = reference("original", editableMime);
  resource.processing = {
    state: "ready", processorVersion: "google-slides-builds-png-v2", sourceFingerprint: processingFingerprint(resource),
    pageCount: 1, download, pages: [{ pageObjectId: "p1", download }],
  };
  const snapshotKey = contentHash({ provider: "drive", id: "file", version: "1", modifiedTime: "", md5: "", mimeType, name: "Original", exportMimeType: editableMime });
  let driveAllowed = true, retainedSnapshot = true, signatures = 0;
  const bucket = { file(path, options) {
    const stored = [download, snapshot].find(item => item.path === path);
    assert.ok(stored);
    return {
      async getMetadata() {
        assert.equal(options.generation, stored.generation);
        return [{ size: stored.sizeBytes, generation: stored.generation, contentType: stored.mimeType, metadata: { sha256: stored.checksums.sha256 } }];
      },
      async getSignedUrl({ queryParams }) { assert.equal(queryParams.generation, download.generation); signatures++; return ["https://storage.googleapis.com/signed"]; },
    };
  } };
  const db = { collection: name => ({ doc: key => ({ async get() {
    if (name === "activeClassroomFileSnapshots") {
      assert.equal(key, snapshotKey);
      return { data: () => retainedSnapshot ? { download: snapshot } : undefined };
    }
    assert.equal(name, "activeClassroomResources");
    return { data: () => resource };
  } }) }) };
  const files = createPublicationFiles({ db, bucket, async resolveFile() {
    if (!driveAllowed) throw Object.assign(new Error("Sin acceso a Nube AES"), { code: "permission-denied" });
    return { id: "file", name: "Renombrado", mimeType, version: "2" };
  } });
  const getProfile = async () => ({ role: "admin", active: true });
  const preview = createBuildPreview({ db, bucket, getProfile, preparePreviewSource: files.previewSource, verifyDownload: files.verifyDownload });
  const studio = createStudioHandlers({ db, getProfile, ...files, async inspect(original, index) {
    assert.equal(original.path, snapshot.path);
    assert.equal(index, 0);
    return { elements: [{ id: "1", text: "Texto de la conversión guardada" }] };
  } });
  const query = { auth: { uid: "admin" }, data: { unitId: "unit", resourceId: "deck", pageObjectId: "p1", slideIndex: 0 } };
  assert.equal((await preview(query)).sourceChanged, true);
  assert.deepEqual(await studio.inspect(query), { elements: [{ id: "1", text: "Texto de la conversión guardada" }], sourceChanged: true });
  await assert.rejects(files.prepareResource({}, resource), { code: "failed-precondition", message: /versión más reciente/ });
  retainedSnapshot = false;
  await assert.rejects(studio.inspect(query), { code: "failed-precondition", message: /solo conserva imágenes/ });
  driveAllowed = false;
  await assert.rejects(preview(query), { code: "permission-denied" });
  await assert.rejects(studio.inspect(query), { code: "permission-denied" });
  assert.equal(signatures, 1);
});

test("Studio exporta imágenes subidas de la misma unidad y no acepta rutas ni mezcla operaciones", async () => {
  const resource = { folderId: "unit", storagePath: "active-classroom/resources/picture/reveal.gif", mimeType: "image/gif", sizeBytes: 256 };
  const db = {
    collection: name => ({ doc: id => { assert.equal(name, "activeClassroomResources"); return id; } }),
    getAll: async (...ids) => ids.map(id => ({ data: () => ({ ...resource, folderId: id === "outside" ? "another" : resource.folderId }) })),
  };
  const patch = { slideIndex: 0, id: "3211111111", addImage: true, x: 10, y: 20, width: 25, height: 25, mediaId: "picture" };
  const source = { path: "private", mimeType: "image/gif", sizeBytes: 256 };
  assert.deepEqual(await prepareStudioImages(db, "unit", normalizeStudioEdits([patch]), {}, async (_profile, image) => {
    assert.equal(image.id, "picture");
    return source;
  }), { picture: source });
  await assert.rejects(prepareStudioImages(db, "unit", [{ ...patch, mediaId: "outside" }], {}, () => assert.fail("No debe leer otra unidad")), { code: "invalid-argument" });
  for (const edit of [{ ...patch, mediaId: "../image" }, { ...patch, removeImage: true }, { ...patch, text: "inválido" }]) {
    assert.throws(() => normalizeStudioEdits([edit]), { code: "invalid-argument" });
  }
});

for (const failed of [false, true]) test(`cliente privado firma estados exactos y limpia fallo parcial: ${failed}`, async () => {
  const revision = "a".repeat(36); const signed = [], deleted = [];
  const metadata = new Map();
  const bucket = { file(path) { return {
    async getSignedUrl(options) { signed.push({ path, options }); return [`https://storage.googleapis.com/private/${path}?X-Goog-Signature=test`]; },
    async setMetadata(value) { metadata.set(path, { contentType: "image/png", size: "30", generation: "7", ...value }); },
    async getMetadata() { return [metadata.get(path)]; }, async delete() { deleted.push(path); },
  }; } };
  const plan = { stateCount: 2, slides: [{ index: 0, steps: [["2"]], warnings: [] }] };
  const convert = createProcessorClient({ bucket, retryWait: async () => {}, getUrl: () => "https://processor-abc-uc.a.run.app", getClient: async () => ({ async request(request) {
    if (request.url.endsWith("/plan")) return { data: plan };
    assert.equal(request.data.stateUploadUrls.length, 2);
    if (failed) throw new Error("transfer-interrupted");
    return { data: { revision, processorVersion: PPTX_PROCESSOR_VERSION, pageCount: 1, slides: plan.slides, states: Array.from({ length: 2 }, () => ({ sizeBytes: 30, sha256: "b".repeat(64), width: 1, height: 1 })) } };
  } }) });
  const request = { revision, processorVersion: PPTX_PROCESSOR_VERSION, extension: "pptx", original: { path: "original", generation: "1", name: "Unit.pptx" } };
  if (failed) { await assert.rejects(convert(request), /transfer-interrupted/); assert.deepEqual(deleted, Array.from({ length: 3 }, () => [rasterTargetPath(revision, 0), rasterTargetPath(revision, 1)]).flat()); }
  else { const result = await convert(request); assert.equal(result.pages[0].builds[0].download.generation, "7"); assert.equal(deleted.length, 0); }
  for (const grant of signed.filter(item => item.options.contentType === "image/png")) { assert.equal(grant.options.extensionHeaders["x-goog-if-generation-match"], "0"); assert.ok([0, 1].some(index => grant.path === rasterTargetPath(revision, index))); }
});

test("Studio firma solo los estados editados y conserva las generaciones de los demás", async () => {
  const revision = "a".repeat(36), prior = "b".repeat(36), unsigned = [], signed = [];
  const metadata = new Map();
  const bucket = { file(path) { return {
    async getSignedUrl(options) { if (options.contentType === "image/png") signed.push(path); return [`https://storage.googleapis.com/private/${path}?X-Goog-Signature=test`]; },
    async setMetadata(value) { metadata.set(path, { contentType: "image/png", size: "30", generation: "7", ...value }); },
    async getMetadata() { return [metadata.get(path)]; }, async delete() { unsigned.push(path); },
  }; } };
  const plan = { selectiveRaster: true, stateCount: 3, slides: [{ index: 0, steps: [["2"]], warnings: [] }, { index: 1, steps: [], warnings: [] }] };
  const converted = { sizeBytes: 30, sha256: "b".repeat(64), width: 1, height: 1 };
  const convert = createProcessorClient({ bucket, getUrl: () => "https://processor-abc-uc.a.run.app", getClient: async () => ({ async request(request) {
    if (request.url.endsWith("/plan")) return { data: plan };
    assert.deepEqual(request.data.studioRenderSlides, [1]);
    assert.deepEqual(request.data.stateUploadUrls.slice(0, 2), [null, null]);
    return { data: { revision, processorVersion: PPTX_PROCESSOR_VERSION, pageCount: 2, slides: plan.slides, states: [null, null, converted] } };
  } }) });
  const state = index => ({ download: { path: rasterTargetPath(prior, index), generation: "30", checksums: { sha256: "e".repeat(64) } } });
  const previous = { revision: prior, pages: [{ ...state(0), builds: [state(1)] }, state(2)] };
  const result = await convert({ revision, processorVersion: PPTX_PROCESSOR_VERSION, extension: "pptx", original: { path: "source", generation: "1", name: "Prueba.pptx" } }, { previous, editedSlides: [1] });
  assert.deepEqual(signed, [rasterTargetPath(revision, 2)]);
  assert.deepEqual(result.pages[0], { ...previous.pages[0], rasterRevision: prior });
  assert.equal(result.pages[1].download.path, rasterTargetPath(revision, 2));
  assert.equal(result.download.generation, "30");
  assert.deepEqual(unsigned, []);
});

test("estado inicial manual forma parte de assets del draft y no acepta rutas ni fuente automática", () => {
  const interaction = normalizeInteraction({ interactionMode: "builds", interaction: { source: "manual", initialResourceId: "initial-image" }, builds: steps });
  assert.deepEqual(interactionResourceIds(interaction), ["initial-image", "answer-image"]);
  assert.equal(interaction.interaction.initialResourceId, "initial-image");
  assert.throws(() => normalizeInteraction({ interactionMode: "builds", interaction: { source: "manual", initialResourceId: "../outside" }, builds: steps }), { code: "invalid-argument" });
  const staticImage = normalizeInteraction({ interactionMode: "static", interaction: { source: "manual", initialResourceId: "initial-image" } });
  assert.deepEqual(interactionResourceIds(staticImage), ["initial-image"]);
});
