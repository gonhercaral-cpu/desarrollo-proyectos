const assert = require("node:assert/strict");
const { test } = require("node:test");
const { officeExtension, processingFingerprint, readyProcessing, pdfSlides, PROCESSOR_VERSION } = require("../drive/activeClassroomProcessingModel");
const { snapshotResource } = require("../drive/activeClassroomUnit");
const { createProcessorClient } = require("../drive/activeClassroomProcessorClient");
const resource = { id: "main", source: "drive", name: "Clase.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", driveFileId: "original", driveVersion: "1" };

test("límite real de proveedor HTTP 413 devuelve error explícito", () => {
  const { processingError } = require("../drive/activeClassroomDriveContent");
  const error = processingError({ response: { status: 413 } });
  assert.equal(error.code, "resource-exhausted");
  assert.equal(error.details.reason, "providerSizeLimitExceeded");
});

test("reconoce Office binario y exportaciones Google sin cambiar originales", () => {
  assert.equal(officeExtension(resource), "pptx");
  assert.equal(officeExtension({ mimeType: "application/vnd.google-apps.presentation" }), null);
  assert.equal(officeExtension({ mimeType: "application/vnd.google-apps.document" }), "docx");
  assert.equal(officeExtension({ name: "A.DOC", mimeType: "application/octet-stream" }), "doc");
  assert.equal(officeExtension({ mimeType: "application/pdf" }), null);
});
test("slides reales conservan IDs y asociaciones por página; derivado tiene revisión propia", () => {
  const main = { ...resource, processing: { state: "ready", processorVersion: PROCESSOR_VERSION, sourceFingerprint: processingFingerprint(resource), pageCount: 3, revision: "revision1", download: { mimeType: "application/pdf" }, original: { mimeType: resource.mimeType } } };
  const previous = [{ slideId: "keep", index: 0, title: "Inicio", metadata: { pageNumber: 1, notes: "Nota" }, resourceIds: ["audio"] }];
  const slides = pdfSlides(main, previous);
  assert.deepEqual(slides.map(s => s.metadata.pageNumber), [1, 2, 3]);
  assert.equal(slides[0].slideId, "keep"); assert.deepEqual(slides[0].resourceIds, ["audio"]);
  assert.equal(readyProcessing({ ...main, driveVersion: "2" }), false);
  const snapshot = snapshotResource(main.id, main);
  assert.equal(snapshot.originalMime, resource.mimeType); assert.equal(snapshot.deliveryMime, "application/pdf");
  assert.equal(snapshot.file.fileId, "original"); assert.equal(snapshot.derivative.revision, "revision1");
  assert.equal(snapshot.derivative.textExtraction, null);
});
test("estado web distingue pendiente, procesamiento, PDF y error", async () => {
  const { needsOfficeProcessing, documentProcessingLabel } = await import("../src/active-classroom/utils/unitDraft.js");
  assert.equal(needsOfficeProcessing(resource), true);
  assert.match(documentProcessingLabel(resource), /Pendiente/);
  assert.match(documentProcessingLabel({ ...resource, processing: { state: "processing" } }), /Procesando/);
  assert.match(documentProcessingLabel({ ...resource, kind: "presentation", processing: { state: "ready", processorVersion: "pptx-builds-png-v1", pageCount: 18 } }), /18 diapositivas/);
  assert.match(documentProcessingLabel({ ...resource, processing: { state: "failed" } }), /Reintentar/);
});
test("procesador privado usa audiencia OIDC y capacidades firmadas limitadas a objeto/generación", async () => {
  const calls=[]; const data={revision:"a".repeat(36),processorVersion:PROCESSOR_VERSION,original:{path:"source",generation:"7",name:"Original.pptx"}};
  let metadata;
  const convert=createProcessorClient({clock:()=>1000,getUrl:()=>"https://office-abc-uc.a.run.app",getClient:async(audience)=>{
    assert.equal(audience,"https://office-abc-uc.a.run.app"); return {request:async(request)=>{assert.equal(request.timeout,420000);assert.ok(request.data.sourceUrl);assert.ok(request.data.uploadUrl);return {data:{revision:data.revision,processorVersion:PROCESSOR_VERSION,pageCount:18,sizeBytes:10,sha256:"b".repeat(64)}};}};
  },bucket:{file:(path)=>({getSignedUrl:async(options)=>{calls.push({path,options});return ["private-capability"];},setMetadata:async(value)=>{metadata=value;},getMetadata:async()=>[{generation:"9",contentType:"application/pdf",size:10,metadata:metadata.metadata}]})}});
  const result=await convert(data);
  assert.equal(calls[0].options.queryParams.generation,"7"); assert.equal(calls[0].options.expires,601000);
  assert.equal(calls[1].options.extensionHeaders["x-goog-if-generation-match"],"0");
  assert.equal(result.download.mimeType,"application/pdf"); assert.equal(result.download.generation,"9");
  assert.doesNotMatch(JSON.stringify(result),/private-capability/);
});
test("PPTX reales A/B (397967772 y 314467031 bytes) se rechazan antes de firmar o llamar al procesador", async () => {
  // sizeBytes medidos por Codex en los snapshots Nube AES de A (level-2-unit-07) y B (level-2-unit-09).
  for (const processorVersion of ["pptx-builds-png-v2", PROCESSOR_VERSION]) for (const sizeBytes of [397967772, 314467031, 250 * 1024 * 1024 + 1]) {
    const touched = [];
    const convert = createProcessorClient({ getUrl: () => "https://office-abc-uc.a.run.app", getClient: async () => { touched.push("auth"); return { request: async () => { touched.push("request"); } }; }, bucket: { file: () => ({ getSignedUrl: async () => { touched.push("sign"); return ["capability"]; } }) } });
    await assert.rejects(convert({ revision: "a".repeat(36), processorVersion, extension: "pptx", original: { path: "source", generation: "1", sizeBytes, name: "Real.pptx" } }), (error) => {
      assert.equal(error.code, "resource-exhausted"); assert.deepEqual(error.details, { reason: "processorSourceSizeLimit", sizeBytes, limitBytes: 262144000 });
      assert.doesNotMatch(error.message, /capability|source/); return true;
    });
    assert.deepEqual(touched, []);
  }
});
test("tamaño exactamente en el límite sigue la ruta normal y errores del procesador conservan código seguro", async () => {
  const { processingError } = require("../drive/activeClassroomDriveContent");
  const touched = []; const sentinel = Object.assign(new Error("remote"), { response: { status: 422, data: { error: "file-too-large" } } });
  const convert = createProcessorClient({ getUrl: () => "https://office-abc-uc.a.run.app", getClient: async () => ({ request: async (request) => { touched.push(request.url.split("/").pop()); throw sentinel; } }), bucket: { file: () => ({ getSignedUrl: async () => { touched.push("sign"); return ["capability"]; } }) } });
  const stages = [];
  await assert.rejects(convert({ revision: "a".repeat(36), processorVersion: "pptx-builds-png-v2", extension: "pptx", original: { path: "source", generation: "1", sizeBytes: 250 * 1024 * 1024, name: "Edge.pptx" } }, { onStage: async (stage) => { stages.push(stage); } }), (error) => error === sentinel);
  assert.deepEqual(touched, ["sign", "sign", "plan"]); assert.deepEqual(stages, ["processor-auth", "storage-sign", "planning"]);
  assert.equal(processingError(sentinel, true).message, "La presentación supera el tamaño permitido para conversión.");
  assert.equal(processingError({ response: { data: { error: "source-integrity-mismatch" } } }).code, "data-loss");
  assert.equal(processingError({ response: { status: 422, data: { error: "unknown https://secret" } } }).message, "No se pudo procesar el documento. Reintenta o revisa el original.");
});

// Simulate the private HTTP processor and the object store, including the
// create-only precondition used by signed PNG capabilities.
const { rasterTargetPath, PPTX_PROCESSOR_VERSION } = require("../drive/activeClassroomProcessingModel");
const { createHash } = require("node:crypto");
const revision = "a".repeat(36);
const source = { revision, processorVersion: PPTX_PROCESSOR_VERSION, extension: "pptx", original: { path: "source", generation: "1", sizeBytes: 1024, name: "Native.pptx" } };

function batchFixture(stateCount, injectFailure) {
  const count = Math.ceil(stateCount / 3);
  const plan = { stateCount, slides: Array.from({ length: count }, (_value, index) => ({
    index, steps: Array.from({ length: Math.min(2, stateCount - index * 3 - 1) }, (_, reveal) => [String(reveal + 1)]), warnings: [],
  })) };
  const buckets = new Map(), requests = [], progress = [];
  const digest = index => createHash("sha256").update(String(index)).digest("hex");
  const run = createProcessorClient({
    getUrl: () => "https://office-abc-uc.a.run.app",
    retryWait: async () => {},
    getClient: async () => ({
      async request({ url, data }) {
        if (url.endsWith("/plan")) return { data: plan };
        const states = data.stateUploadUrls.map((path, index) => path && ({ index, path }));
        const wanted = states.filter(Boolean);
        requests.push(wanted.map(state => state.index));
        const fault = injectFailure?.(requests.length);
        for (const state of fault ? wanted.slice(0, 2) : wanted) {
          assert.equal(state.path, rasterTargetPath(revision, state.index));
          assert.equal(buckets.has(state.path), false, "subida idempotente sin archivos duplicados");
          buckets.set(state.path, { contentType: "image/png", size: 45, generation: "100" });
        }
        if (fault) throw fault;
        return { data: { revision, processorVersion: PPTX_PROCESSOR_VERSION, pageCount: count, slides: plan.slides,
          states: states.map(state => state && ({ sha256: digest(state.index), sizeBytes: 45, width: 10, height: 10 })),
        } };
      },
    }),
    bucket: { file: path => ({
      name: path,
      getSignedUrl: async () => [path],
      setMetadata: async ({ metadata }) => { buckets.get(path).metadata = metadata; },
      getMetadata: async () => [buckets.get(path)],
      delete: async () => { buckets.delete(path); },
    }) },
  });
  return { buckets, requests, progress, digest, run: () => run(source, { onProgress: async event => { progress.push(event); } }) };
}

for (const stateCount of [40, 100, 101, 150, 300, 360]) {
  test(`conversión por bloques conserva ${stateCount} estados completos y en orden`, async () => {
    const f = batchFixture(stateCount);
    const result = await f.run();
    const states = result.pages.flatMap(page => {
      assert.deepEqual(page.builds.map(build => build.order), page.builds.map((_, index) => index + 1));
      return [page, ...page.builds];
    });
    assert.deepEqual(states.map(state => state.download.checksums.sha256), Array.from({ length: stateCount }, (_, index) => f.digest(index)));
    assert.equal(f.buckets.size, stateCount);
    assert.ok(f.requests.every(block => block.length <= 51));
    assert.deepEqual(f.requests.flat(), Array.from({ length: stateCount }, (_, index) => index));
    assert.deepEqual(f.progress[0], { done: 0, total: stateCount, retrying: false });
    assert.deepEqual(f.progress.at(-1), { done: stateCount, total: stateCount, retrying: false });
  });
}

test("un fallo recuperable reintenta el bloque parcial sin duplicar estados ni repetir bloques verificados", async () => {
  const f = batchFixture(150, request => request === 2 && Object.assign(new Error("unavailable"), { response: { status: 503 } }));
  await f.run();
  assert.deepEqual(f.requests[1], f.requests[2]);
  assert.equal(f.requests.filter(block => block.includes(0)).length, 1);
  assert.equal(f.buckets.size, 150);
  assert.ok(f.progress.some(item => item.done === 51 && item.retrying));
});

test("si agota tiempo divide el bloque y un fallo definitivo elimina incluso los sub-bloques completados", async () => {
  const failure = Object.assign(new Error("permanent"), { response: { status: 403 } });
  const f = batchFixture(150, request => {
    if (request === 2) return Object.assign(new Error("timeout"), { response: { status: 422, data: { error: "conversion-timeout" } } });
    return request === 4 && failure;
  });
  await assert.rejects(f.run(), error => error === failure);
  assert.deepEqual([...f.requests[2], ...f.requests[3]], f.requests[1]);
  assert.equal(f.buckets.size, 0);
  assert.ok(f.progress.every(item => item.done < item.total));
});
