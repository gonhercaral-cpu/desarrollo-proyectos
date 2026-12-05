const { prepareStudioImages, studioRef } = require("./activeClassroomStudio");
const { canClassroom } = require("./activeClassroomPermissions");
const { createHash, randomUUID } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { PROCESSOR_VERSION, PPTX_PROCESSOR_VERSION, isRasterSlides, rasterTargetPath, processingTargetPath, officeExtension, isGoogleSlides, processorVersion, needsDocumentProcessing, processingFingerprint, requireReady, readyProcessing, pdfSlides, validPageObjectId } = require("./activeClassroomProcessingModel");
const { processingError, googleErrorReason, safeProcessorError } = require("./activeClassroomDriveContent");
const { discardAnimation, verifyAnimation } = require("./activeClassroomAnimations");

const MAX_BYTES = 250 * 1024 * 1024;
const PERSISTED_STAGES = ["planning", "converting", "verifying"];
const validId = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const fail = (message, code = "failed-precondition") => { throw new HttpsError(code, message); };
// Every diagnostic value is chosen from a fixed list or validated against its real format; remote text
// (reasons, bodies, messages) is never echoed, even when it looks harmless.
const FAILURE_STAGES = new Set([
  "planning", "converting", "verifying", "original", "original-check", "presentation-read", "presentation-recheck",
  "export-download", "export-processor-auth", "export-storage-sign", "export-planning", "export-converting", "export-verifying",
  "processor-auth", "storage-sign", "thumbnail-fallback", "thumbnail-fetch", "thumbnail-storage", "verify-derivative", "commit",
]);
const FAILURE_REASONS = new Set([
  "exportSizeLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "downloadQuotaExceeded", "notFound", "forbidden",
  "insufficientPermissions", "insufficientFilePermissions", "backendError", "providerSizeLimitExceeded", "processorSourceSizeLimit", "processorRasterStateBudget",
]);
const knownValue = (allowed, value) => typeof value === "string" && allowed.has(value) ? value : "";
const safeId = (value) => validId(value) ? value : null;
const httpStatus = (value) => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
// Per-thumbnail position; kept in memory and written once, with the failure, never per slide.
function fineContext(context) {
  const slideIndex = Number.isInteger(context?.slideIndex) && context.slideIndex >= 0 && context.slideIndex <= 199 ? context.slideIndex : null;
  const pageObjectId = validPageObjectId(context?.pageObjectId) ? context.pageObjectId : null;
  return { slideIndex, pageObjectId };
}
// Fixed-shape diagnostics only: ids, stage, status and allow-listed codes. Never tokens, signed URLs,
// remote bodies, paths or educational content (error messages are not copied).
function failureDetails(error, nativeSlides, stage, attempt = {}, fine = null) {
  const safeError = processingError(error, nativeSlides);
  const position = fineContext(fine);
  const details = {
    jobId: safeId(attempt.jobId), resourceId: safeId(attempt.resourceId), unitId: safeId(attempt.unitId), fileId: safeId(attempt.fileId), processorVersion: attempt.processorVersion || null,
    stage: knownValue(FAILURE_STAGES, stage), code: safeError.code, sourceType: nativeSlides ? "google-slides" : "office",
    upstreamStatus: httpStatus(error?.response?.status ?? error?.status),
    reason: [googleErrorReason(error), error?.details?.reason].map(reason => knownValue(FAILURE_REASONS, reason)).find(Boolean) || "", processorError: safeProcessorError(error),
    slideIndex: position.slideIndex, pageObjectId: position.pageObjectId,
  };
  return { safeError, details };
}
function logFailure(error, nativeSlides, stage, attempt) {
  const { safeError, details } = failureDetails(error, nativeSlides, stage, attempt);
  console.error("Active Classroom document processing failed", details);
  return safeError;
}

function editedSlideIndices(review, previous) {
  const applied = previous.studioRevision ? review.appliedEdits : [];
  if (!Array.isArray(applied) || (previous.studioRevision && review.appliedRevision !== previous.studioRevision)) return [];
  const key = edit => `${edit.slideIndex}:${edit.id}`;
  const value = edit => JSON.stringify(Object.entries(edit).sort(([left], [right]) => left.localeCompare(right)));
  const before = new Map(applied.map(edit => [key(edit), value(edit)]));
  const after = new Map(review.edits.map(edit => [key(edit), value(edit)]));
  return [...new Set([...before.keys(), ...after.keys()].filter(id => before.get(id) !== after.get(id)).map(id => Number(id.split(":")[0])))].sort((left, right) => left - right);
}

function createDocumentProcessing({ db, bucket, getProfile, prepareResource, previewSource, convert, googleSlides, timestamp, clock = Date.now }) {
  const units = db.collection("activeClassroomUnits");
  const resources = db.collection("activeClassroomResources");
  const jobs = db.collection("activeClassroomProcessingJobs");

  async function verifyDerivative(result, attemptId) {
    if (result?.processorVersion === PPTX_PROCESSOR_VERSION) {
      if (result.revision !== attemptId || !Array.isArray(result.pages) || result.pageCount !== result.pages.length || !result.pages.length || result.pages.length > 200) fail("Estados PPTX incompletos.", "data-loss");
      const states = result.pages.flatMap(page => [page, ...(page.builds || [])].map(state => ({ state, revision: page.rasterRevision || attemptId })));
      // Structural bound only (200 slides x 50 builds + base); the number of animation states is not a quota.
      if (states.length > 200 * 51) fail("Demasiados estados PPTX.", "resource-exhausted");
      for (const [index, { state, revision }] of states.entries()) {
        const download = state.download;
        if (!/^[a-f0-9-]{36}$/.test(revision) || download?.path !== rasterTargetPath(revision, index) || !/^\d+$/.test(download.generation || "") || download.mimeType !== "image/png" || download.endpoint !== "activeClassroomPublicationFile" || !Number.isSafeInteger(download.sizeBytes) || download.sizeBytes < 24 || download.sizeBytes > MAX_BYTES || !/^[a-f0-9]{64}$/.test(download.checksums?.sha256 || "")) fail("Referencia de estado PPTX inválida.", "data-loss");
        const file = bucket.file(download.path, { generation: download.generation });
        const [metadata] = await file.getMetadata();
        if (String(metadata.generation) !== download.generation || metadata.contentType !== "image/png" || Number(metadata.size) !== download.sizeBytes || metadata.metadata?.sha256 !== download.checksums.sha256 || metadata.metadata?.processingRevision !== revision) fail("Estado PPTX no disponible.", "data-loss");
        if (revision !== attemptId) continue;
        const hash = createHash("sha256"); let size = 0; let header = Buffer.alloc(0);
        for await (const chunk of file.createReadStream()) {
          size += chunk.length;
          if (size > download.sizeBytes) fail("Estado PNG demasiado grande.", "data-loss");
          if (header.length < 24) header = Buffer.concat([header, chunk.subarray(0, 24 - header.length)]);
          hash.update(chunk);
        }
        if (size !== download.sizeBytes || hash.digest("hex") !== download.checksums.sha256 || header.length < 24 || header.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || header.readUInt32BE(16) !== state.width || header.readUInt32BE(20) !== state.height) fail("Estado PNG dañado.", "data-loss");
      }
      for (const [index, page] of result.pages.entries()) if (page.animation) {
        if (page.rasterRevision) { await verifyAnimation(bucket, page.animation, page.rasterRevision, index, page); continue; }
        try { await verifyAnimation(bucket, page.animation, attemptId, index, page, true); }
        catch {
          await discardAnimation(bucket, page.animation, attemptId, index);
          delete page.animation; page.warnings = [...(page.warnings || []), "gif-static-fallback"];
        }
      }
      return result.pages[0].download;
    }
    if (result?.processorVersion !== PROCESSOR_VERSION || result.revision !== attemptId || !Number.isInteger(result.pageCount) || result.pageCount < 1 || result.pageCount > 200) fail("Resultado PDF inválido.", "data-loss");
    const download = result.download;
    if (download?.path !== processingTargetPath(attemptId) || !/^\d+$/.test(download.generation || "") || download.endpoint !== "activeClassroomPublicationFile" || download.provider !== "storage" || typeof download.name !== "string" || download.name.length > 160 || download.mimeType !== "application/pdf" || !Number.isSafeInteger(download.sizeBytes) || download.sizeBytes < 5 || download.sizeBytes > MAX_BYTES || !/^[a-f0-9]{64}$/.test(download.checksums?.sha256 || "")) fail("Referencia PDF inválida.", "data-loss");
    const file = bucket.file(download.path, { generation: download.generation });
    const [metadata] = await file.getMetadata();
    if (String(metadata.generation) !== download.generation || metadata.contentType !== "application/pdf" || Number(metadata.size) !== download.sizeBytes || metadata.metadata?.sha256 !== download.checksums.sha256 || metadata.metadata?.processingRevision !== attemptId || Number(metadata.metadata?.pageCount) !== result.pageCount) fail("El derivado no corresponde a esta conversión.", "data-loss");
    let size = 0; let prefix = Buffer.alloc(0); const hash = createHash("sha256");
    for await (const chunk of file.createReadStream()) {
      size += chunk.length;
      if (size > MAX_BYTES) fail("PDF demasiado grande.", "resource-exhausted");
      if (prefix.length < 5) prefix = Buffer.concat([prefix, chunk.subarray(0, 5 - prefix.length)]);
      hash.update(chunk);
    }
    if (prefix.toString() !== "%PDF-" || size !== download.sizeBytes || hash.digest("hex") !== download.checksums.sha256) fail("PDF corrupto o checksum incorrecto.", "data-loss");
    return download;
  }

  function applyPresentation(draft, resource) {
    if (draft.mainPresentationId !== resource.id) return draft;
    const slides = pdfSlides(resource, draft.slides);
    const retained = new Set(slides.flatMap(slide => slide.resourceIds));
    const orphaned = draft.slides.flatMap(slide => slide.resourceIds).filter(id => id !== resource.id && !retained.has(id));
    return { ...draft, slides, generalResourceIds: [...new Set([...draft.generalResourceIds, ...orphaned])] };
  }

  async function applyReady(unitId, resourceId, expectedRevision) {
    return db.runTransaction(async (transaction) => {
      const unitRef = units.doc(unitId); const resourceRef = resources.doc(resourceId);
      const unit = (await transaction.get(unitRef)).data();
      const resource = { id: resourceId, ...(await transaction.get(resourceRef)).data() };
      if (!unit?.draft || unit.draftRevision !== expectedRevision) fail("El borrador cambió. Recarga y aplica el documento procesado.", "aborted");
      requireReady(resource);
      const draft = applyPresentation(unit.draft, resource);
      const draftRevision = unit.draftRevision + 1;
      transaction.update(unitRef, { draft, draftRevision, updatedAt: timestamp() });
      return { state: "ready", processing: resource.processing, draft, draftRevision };
    });
  }

  async function process(request) {
    if (!request.auth?.uid) fail("Debes iniciar sesión.", "unauthenticated");
    const profile = await getProfile(request.auth.uid);
    if (!canClassroom(profile, "processMaterial")) fail("No tienes permiso para procesar material.", "permission-denied");
    const { unitId, resourceId, expectedRevision, studioRevision } = request.data || {};
    const studio = studioRevision !== undefined;
    if (studio && (!canClassroom(profile, "orderMaterial") || !Number.isSafeInteger(studioRevision) || studioRevision < 1)) fail("Solicitud de Studio inválida o sin permiso.", "permission-denied");
    if (!validId(unitId) || !validId(resourceId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail("Solicitud de procesamiento inválida.", "invalid-argument");
    const resourceRef = resources.doc(resourceId);
    let resource = { id: resourceId, ...(await resourceRef.get()).data() };
    if (resource.folderId !== unitId || resource.archived || !needsDocumentProcessing(resource)) fail("El documento no pertenece a esta Unit.");
    if (["pending", "processing"].includes(resource.processing?.state) && resource.processing.leaseUntil > clock()) return { state: "processing" };
    if (resource.processing?.studioAttempt && resource.processing.leaseUntil <= clock()) {
      resource = await db.runTransaction(async transaction => {
        const current = (await transaction.get(resourceRef)).data();
        if (current?.processing?.jobId !== resource.processing.jobId) fail("La conversión cambió. Recarga la presentación.", "aborted");
        const ref = jobs.doc(current.processing.jobId);
        const previous = (await transaction.get(ref)).data()?.previousProcessing;
        if (!previous) fail("No se pudo recuperar la conversión anterior.", "data-loss");
        transaction.update(resourceRef, { processing: previous });
        transaction.update(ref, { state: "failed", errorCode: "deadline-exceeded", failedAt: timestamp() });
        return { ...current, id: resourceId, processing: previous };
      });
    }
    const reviewRef = studio ? studioRef(db, resourceId) : null;
    const review = studio ? (await reviewRef.get()).data() : null;
    const fingerprint = processingFingerprint(resource);
    if (studio && (!review || review.sourceFingerprint !== fingerprint || review.unitId !== unitId || review.revision !== studioRevision)) fail("El borrador de Studio cambió. Recarga antes de regenerar.", "aborted");
    const previousProcessing = studio && readyProcessing(resource) ? resource.processing : null;
    if (studio && !previousProcessing) fail("Convierte la presentación antes de regenerar cambios.");
    if (studio && review.appliedRevision === studioRevision && resource.processing.studioRevision === studioRevision) return applyReady(unitId, resourceId, expectedRevision);
    // Existing snapshot infrastructure checks Drive ACL/version before and after reading.
    const nativeSlides = isGoogleSlides(resource);
    let original;
    try { original = nativeSlides ? await googleSlides.original(profile, resource) : await prepareResource(profile, resource); }
    catch (error) { throw logFailure(error, nativeSlides, "original", { resourceId, unitId, fileId: resource.driveFileId, processorVersion: processorVersion(resource) }); }
    if (studio && !nativeSlides && (previousProcessing.original?.path !== original.path || previousProcessing.original.generation !== original.generation)) fail("El archivo original cambió. Actualiza la conversión.", "aborted");
    if (!studio && readyProcessing(resource) && resource.processing.processorVersion === processorVersion(resource)) {
      const saved = resource.processing.original;
      const matches = nativeSlides
        ? ["fileId", "name", "mimeType", "version", "modifiedTime"].every((key) => saved?.[key] === original[key])
        : saved?.path === original.path && saved.generation === original.generation && saved.checksums?.sha256 === original.checksums?.sha256;
      if (!matches) fail("El original cambió. Actualiza el borrador.");
      if (nativeSlides) await googleSlides.verify(resource.processing);
      return applyReady(unitId, resourceId, expectedRevision);
    }
    const attemptId = randomUUID(); const jobRef = jobs.doc(attemptId);
    const accepted = await db.runTransaction(async (transaction) => {
      const current = (await transaction.get(resourceRef)).data();
      const unit = (await transaction.get(units.doc(unitId))).data();
      if (!unit?.draft || unit.draftRevision !== expectedRevision) fail("El borrador cambió. Recarga antes de procesar.", "aborted");
      if (!current || current.folderId !== unitId || current.archived || processingFingerprint(current) !== fingerprint) fail("El original cambió durante la solicitud.", "aborted");
      if (studio) {
        const currentReview = (await transaction.get(reviewRef)).data();
        if (currentReview?.revision !== studioRevision || current.processing?.revision !== previousProcessing.revision) fail("La conversión o el borrador cambió. Recarga antes de regenerar.", "aborted");
      }
      if (["pending", "processing"].includes(current.processing?.state) && current.processing.leaseUntil > clock()) return false;
      const processing = { state: "pending", stage: "planning", jobId: attemptId, revision: attemptId, processorVersion: processorVersion(resource), sourceFingerprint: fingerprint, original, requestedAt: new Date(clock()).toISOString(), leaseUntil: clock() + 540000, requestedByUid: request.auth.uid, ...(studio ? { studioAttempt: true } : {}) };
      transaction.create(jobRef, { ...processing, unitId, resourceId, ...(studio ? { previousProcessing } : {}) });
      transaction.update(resourceRef, { processing });
      return true;
    });
    if (!accepted) return { state: "processing" };
    let rendered; let applied; let phase = "planning"; let fine = null;
    const attempt = { jobId: attemptId, resourceId, unitId, fileId: resource.driveFileId, processorVersion: processorVersion(resource) };
    try {
      await db.runTransaction(async (transaction) => {
        const current = (await transaction.get(resourceRef)).data();
        if (current?.processing?.jobId !== attemptId) fail("Solicitud reemplazada.", "aborted");
        transaction.update(jobRef, { state: "processing", startedAt: timestamp() });
        transaction.update(resourceRef, { "processing.state": "processing" });
      });
      let lastStage = "planning";
      const onStage = async (stage, context) => {
        phase = stage; // Finer labels (download, thumbnail, storage...) only reach diagnostics.
        fine = context ? fineContext(context) : null; // Memory only: no extra job writes per thumbnail.
        if (!PERSISTED_STAGES.includes(stage) || stage === lastStage) return;
        await db.runTransaction(async transaction => {
          const current = (await transaction.get(resourceRef)).data();
          if (current?.processing?.jobId !== attemptId) fail("Solicitud reemplazada.", "aborted");
          transaction.update(resourceRef, { "processing.stage": stage });
          transaction.update(jobRef, { stage });
        });
        lastStage = stage;
      };
      // Real progress: one write per completed render batch (never per state), visible as processing.animationProgress.
      const onProgress = async ({ done, total, retrying = false }) => {
        if (!Number.isSafeInteger(done) || !Number.isSafeInteger(total) || done < 0 || total < 1 || done > total) return;
        const animationProgress = { completed: done, total, retrying };
        await db.runTransaction(async transaction => {
          const current = (await transaction.get(resourceRef)).data();
          if (current?.processing?.jobId !== attemptId) fail("Solicitud reemplazada.", "aborted");
          transaction.update(resourceRef, { "processing.animationProgress": animationProgress });
          transaction.update(jobRef, { animationProgress });
        });
      };
      const edits = studio && review.edits.length ? { studioEdits: review.edits, studioMedia: await prepareStudioImages(db, unitId, review.edits, profile, prepareResource) } : {};
      const reuse = studio ? { previous: previousProcessing, editedSlides: editedSlideIndices(review, previousProcessing) } : {};
      const result = nativeSlides
        ? await googleSlides.render({ profile, resource, revision: attemptId, onStage, onProgress, ...reuse, ...edits })
        : await convert({ revision: attemptId, processorVersion: processorVersion(resource), extension: officeExtension(resource), original, ...edits }, { onStage, onProgress, ...reuse });
      await onStage("verifying");
      rendered = result;
      if (result?.processorVersion !== processorVersion(resource)) fail("Versión del procesador incompatible.", "data-loss");
      await onStage("verify-derivative");
      const download = nativeSlides ? await googleSlides.verify(result) : await verifyDerivative(result, attemptId);
      await onStage("commit");
      // Leave room under Firestore's 1 MiB document limit for the resource and field encoding.
      if (result.pages && Buffer.byteLength(JSON.stringify(result.pages)) > 850 * 1024) {
        fail("Los estados completos exceden el espacio de metadatos de esta presentación.", "resource-exhausted");
      }
      await db.runTransaction(async (transaction) => {
        const current = (await transaction.get(resourceRef)).data();
        if (current?.processing?.jobId !== attemptId || current.archived || processingFingerprint(current) !== fingerprint) fail("El original cambió durante el procesamiento. Reintenta desde el borrador actual.", "aborted");
        const processing = { ...current.processing, state: "ready", stage: "ready", download, pageCount: result.pageCount, completedAt: new Date(clock()).toISOString(), textExtraction: null, ...(result.pages ? { sourceType: nativeSlides ? "google-slides" : "pptx", pages: result.pages } : {}), ...(studio ? { studioRevision } : {}) };
        if (studio) {
          delete processing.studioAttempt;
          const unitRef = units.doc(unitId);
          const unit = (await transaction.get(unitRef)).data();
          const currentReview = (await transaction.get(reviewRef)).data();
          if (!unit?.draft || unit.draftRevision !== expectedRevision || currentReview?.revision !== studioRevision) fail("Cambió el borrador durante la conversión. Recarga y reintenta.", "aborted");
          if (result.pages?.length !== previousProcessing.pages?.length || result.pages.some((page, index) => page.pageObjectId !== previousProcessing.pages[index].pageObjectId)) fail("La regeneración cambió los identificadores de las diapositivas.", "data-loss");
          const draft = applyPresentation(unit.draft, { ...current, id: resourceId, processing });
          const draftRevision = expectedRevision + 1;
          const baseline = currentReview.baseline || previousProcessing.pages.map(page => ({
            pageObjectId: page.pageObjectId, download: page.download,
          }));
          transaction.update(reviewRef, { appliedRevision: studioRevision, appliedEdits: review.edits, reviewRevision: (currentReview.reviewRevision || 0) + 1, status: "in-review", baseline });
          transaction.update(unitRef, { draft, draftRevision, updatedAt: timestamp() });
          applied = { state: "ready", processing, draft, draftRevision };
        }
        transaction.update(resourceRef, { processing });
        transaction.update(jobRef, { state: "ready", download, pageCount: result.pageCount, completedAt: timestamp() });
      });
    } catch (error) {
      // Keep diagnostics fixed; converter stdout/paths and upstream credentials are never exposed.
      const { safeError, details } = failureDetails(error, nativeSlides, phase, attempt, fine);
      console.error("Active Classroom document processing failed", details);
      // Persist the real stage/code; processingError already yields the generic Slides message when unclassified.
      const diagnostics = { errorCode: safeError.code, errorStage: details.stage, errorReason: details.reason || details.processorError, upstreamStatus: details.upstreamStatus, errorSlideIndex: details.slideIndex, errorPageObjectId: details.pageObjectId };
      await db.runTransaction(async (transaction) => {
        const current = (await transaction.get(resourceRef)).data();
        const job = (await transaction.get(jobRef)).data();
        if (job?.state === "ready") return;
        transaction.update(jobRef, { state: "failed", ...diagnostics, failedAt: timestamp() });
        if (current?.processing?.jobId === attemptId && studio) transaction.update(resourceRef, { processing: previousProcessing });
        else if (current?.processing?.jobId === attemptId) transaction.update(resourceRef, { "processing.state": "failed", "processing.error": safeError.message, "processing.errorCode": diagnostics.errorCode, "processing.errorStage": diagnostics.errorStage, "processing.errorReason": diagnostics.errorReason, "processing.errorSlideIndex": diagnostics.errorSlideIndex, "processing.errorPageObjectId": diagnostics.errorPageObjectId });
      });
      // An uncertain commit may already be ready. Never delete a committed revision.
      const recordedState = (await jobRef.get()).data()?.state;
      if (rendered?.pages?.length && recordedState === "failed") {
        await Promise.allSettled((rendered.pages || []).flatMap(page => [page, ...(page.builds || [])]).map((state, index) => state.download?.path === rasterTargetPath(attemptId, index) ? bucket.file(state.download.path).delete({ ignoreNotFound: true }) : Promise.resolve()));
        await Promise.allSettled((rendered.pages || []).map((page, index) => discardAnimation(bucket, page.animation, attemptId, index)));
      }
      throw safeError;
    }
    return applied || applyReady(unitId, resourceId, expectedRevision);
  }

  async function prepareDelivery(profile, resource, options) {
    requireReady(resource);
    if (isGoogleSlides(resource)) {
      await googleSlides.original(profile, resource);
      return googleSlides.verify(resource.processing);
    }
    const original = await prepareResource(profile, resource, options);
    if (!officeExtension(resource)) return original;
    const processing = resource.processing;
    if (processing.original.path !== original.path || processing.original.generation !== original.generation || processing.original.checksums.sha256 !== original.checksums.sha256) fail("El original cambió. Procesa nuevamente el borrador.");
    if (isRasterSlides(resource)) {
      for (const state of processing.pages.flatMap(page => [page, ...(page.builds || [])])) {
        const [metadata] = await bucket.file(state.download.path, { generation: state.download.generation }).getMetadata();
        if (String(metadata.generation) !== state.download.generation || Number(metadata.size) !== state.download.sizeBytes || metadata.metadata?.sha256 !== state.download.checksums.sha256 || metadata.contentType !== "image/png") fail("Un estado de revelado no está disponible.", "data-loss");
      }
      for (const [index, page] of processing.pages.entries()) if (page.animation) await verifyAnimation(bucket, page.animation, page.rasterRevision || processing.revision, index, page);
      return processing.download;
    }
    // Generation is immutable. Full bytes/hash were verified when the processor completed.
    const [metadata] = await bucket.file(processing.download.path, { generation: processing.download.generation }).getMetadata();
    if (String(metadata.generation) !== processing.download.generation || Number(metadata.size) !== processing.download.sizeBytes || metadata.metadata?.sha256 !== processing.download.checksums.sha256 || metadata.contentType !== "application/pdf") fail("El PDF procesado no está disponible.", "data-loss");
    return processing.download;
  }
  async function preparePreviewSource(profile, resource) {
    if (resource.source === "drive") return previewSource(profile, resource);
    const original = await prepareResource(profile, resource);
    if (resource.processing.original.path !== original.path || resource.processing.original.generation !== original.generation || resource.processing.original.checksums.sha256 !== original.checksums.sha256) {
      fail("El original cambió. Procesa nuevamente el borrador.");
    }
    return false;
  }

  return { process, prepareDelivery, preparePreviewSource, verifyDerivative };
}
module.exports = { createDocumentProcessing, editedSlideIndices, failureDetails };
