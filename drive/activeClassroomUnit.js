const { studioRef } = require("./activeClassroomStudio");
const { canClassroom, requireClassroom } = require("./activeClassroomPermissions");
const { createHash } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { resourceKind } = require("./activeClassroom");
const { needsDocumentProcessing, isGoogleSlides, isRasterSlides, validPageObjectId, slideResourceId, readyProcessing, requireReady, pdfSlides } = require("./activeClassroomProcessingModel");
const { addPublishedAnimations } = require("./activeClassroomAnimations");

const MAX_RESOURCES = 200;
const { normalizeUnitMusic, selectedTrack, catalogResource } = require("./activeClassroomUnitMusic");
const { normalizeBackgroundMusic, validateMusicResources, freezeBackgroundMusic } = require("./activeClassroomBackgroundMusic");
const { normalizeInteraction, interactionResourceIds } = require("./activeClassroomInteraction");
const MAX_SLIDES = 200;
function fail(message, code = "invalid-argument") { throw new HttpsError(code, message); }
function text(value, max, required = false) {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) fail("Texto inválido o demasiado largo.");
  return value.trim();
}
function id(value) { if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(value)) fail("Identificador inválido."); return value; }
function ids(value, max = MAX_RESOURCES) {
  if (!Array.isArray(value) || value.length > max) fail(`Máximo ${max} elementos.`);
  const result = value.map(id);
  if (new Set(result).size !== result.length) fail("Hay identificadores duplicados.");
  return result;
}
function integer(value, min, max) { if (!Number.isInteger(value) || value < min || value > max) fail("Número fuera de rango."); return value; }

function normalizeDraft(input) {
  if (!input || typeof input !== "object") fail("Borrador inválido.");
  if (!["active", "inactive"].includes(input.status)) fail("Estado inválido.");
  if (!Array.isArray(input.slides) || input.slides.length > MAX_SLIDES) fail(`Máximo ${MAX_SLIDES} diapositivas.`);
  const metadata = input.metadata || {};
  const backgroundMusic = normalizeBackgroundMusic(input.backgroundMusic);
  const slides = input.slides.map((slide, index) => ({
    slideId: id(slide.slideId), index, title: text(slide.title || "", 160),
    metadata: { pageNumber: slide.metadata?.pageNumber == null ? null : integer(slide.metadata.pageNumber, 1, MAX_SLIDES), notes: text(slide.metadata?.notes || "", 1000), ...(slide.metadata?.pageObjectId ? { pageObjectId: validPageObjectId(slide.metadata.pageObjectId) ? slide.metadata.pageObjectId : fail("Identificador Google Slides inválido."), presentationResourceId: id(slide.metadata.presentationResourceId) } : {}) },
    resourceIds: ids(slide.resourceIds || []),
    ...normalizeInteraction(slide),
  }));
  ids(slides.map(({ slideId }) => slideId), MAX_SLIDES);
  const draft = {
    name: text(input.name, 56, true), description: text(input.description || "", 4000),
    levelId: id(input.levelId), status: input.status,
    metadata: {
      code: text(metadata.code || "", 80), language: text(metadata.language || "", 40),
      estimatedMinutes: integer(metadata.estimatedMinutes ?? 0, 0, 10000),
      tags: (Array.isArray(metadata.tags ?? []) && (metadata.tags || []).length <= 20 ? (metadata.tags || []) : fail("Máximo 20 etiquetas.")).map((tag) => text(tag, 60)).filter(Boolean),
    },
    mainPresentationId: input.mainPresentationId ? id(input.mainPresentationId) : null,
    generalResourceIds: ids(input.generalResourceIds || []), slides,
    excludedResourceIds: ids(input.excludedResourceIds || []),
    ...(backgroundMusic.length ? { backgroundMusic } : {}),
    ...(input.unitMusic === undefined ? {} : { unitMusic: normalizeUnitMusic(input.unitMusic) }),
  };
  if (draft.generalResourceIds.includes(draft.mainPresentationId)) fail("La presentación principal debe estar separada de recursos generales.");
  if (resourceIds(draft).length > MAX_RESOURCES) fail(`Máximo ${MAX_RESOURCES} recursos por Unit.`);
  if (resourceIds(draft).some(resourceId => draft.excludedResourceIds.includes(resourceId))) fail("Un archivo quitado no puede seguir asociado al borrador.");
  return draft;
}

function resourceIds(draft) {
  return [...new Set([draft.mainPresentationId, ...(draft.backgroundMusic || []).map(track => track.resourceId), ...draft.generalResourceIds, ...draft.slides.flatMap((slide) => [...slide.resourceIds, ...interactionResourceIds(slide)])].filter(Boolean))];
}
function isMainPresentation(resource) {
  if (resource?.storagePath && /\.pptx$/i.test(resource.name || "")) return true;
  return resource?.source === "drive" && (resource.kind === "presentation" || resource.mimeType === "application/pdf" || /\.pdf$/i.test(resource.name));
}
function fileReference(resource) {
  return resource.source === "drive" ? {
    provider: "drive", fileId: resource.driveFileId, modifiedTime: resource.driveModifiedTime || "",
    version: resource.driveVersion || "", checksums: { md5: resource.driveMd5Checksum || null },
    originalName: resource.sourceName || resource.name,
  } : { provider: "storage", path: resource.storagePath, checksums: { md5: resource.storageMd5Hash || null } };
}
function snapshotResource(resourceId, resource) {
  const iso = (value) => value?.toDate ? value.toDate().toISOString() : typeof value === "string" ? value : null;
  const processing = readyProcessing(resource) ? resource.processing : null;
  return { resourceId, name: resource.name, mimeType: resource.mimeType, originalMime: resource.mimeType, deliveryMime: processing?.download.mimeType || resource.mimeType, kind: resource.kind, sizeBytes: resource.sizeBytes ?? null, file: fileReference(resource),
    ...(isGoogleSlides(resource) ? { sourceType: "google-slides" } : {}),
    ...(processing ? {
      original: { ...fileReference(resource), name: resource.sourceName || resource.name, mimeType: resource.mimeType, ...(isGoogleSlides(resource) ? {} : { snapshot: processing.original }) },
      derivative: { revision: processing.revision, processorVersion: processing.processorVersion, sourceFingerprint: processing.sourceFingerprint, pageCount: processing.pageCount, processedAt: processing.completedAt, textExtraction: null, file: processing.download, ...(isRasterSlides(resource) ? { pages: processing.pages } : {}) },
    } : {}),
    timestamps: { createdAt: iso(resource.createdAt), updatedAt: iso(resource.updatedAt), sourceCheckedAt: iso(resource.sourceCheckedAt) } };
}
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function contentHash(value) { return createHash("sha256").update(stableStringify(value)).digest("hex"); }
function driveChanged(resource, file) {
  return (resource.driveModifiedTime || "") !== (file.modifiedTime || "")
    || (resource.driveVersion || "") !== String(file.version || "")
    || (resource.driveMd5Checksum || "") !== (file.md5Checksum || "")
    || (resource.sourceName || resource.name) !== file.name || resource.mimeType !== file.mimeType;
}

function createUnitHandlers({ db, getProfile, resolveFile, prepareResource, verifyDownload, timestamp, now = () => new Date().toISOString() }) {
  async function authorize(request, action = "access") {
    if (!request.auth?.uid) fail("Debes iniciar sesión.", "unauthenticated");
    const profile = await getProfile(request.auth.uid);
    requireClassroom(profile, action);
    return profile;
  }
  const unitRef = (unitId) => db.collection("activeClassroomUnits").doc(id(unitId));
  const folderRef = (unitId) => db.collection("activeClassroomFolders").doc(id(unitId));
  const resourceRef = (resourceId) => db.collection("activeClassroomResources").doc(id(resourceId));
  function revision(data, expected) {
    integer(expected, 0, Number.MAX_SAFE_INTEGER);
    if ((data?.draftRevision || 0) !== expected) fail("Otro administrador modificó el borrador. Recarga antes de guardar.", "aborted");
  }
  async function studioPublicationIssue(get, resource) {
    if (!resource.processing?.studioRevision) return "";
    const review = (await get(studioRef(db, resource.id))).data();
    if (review?.revision !== resource.processing.studioRevision || review?.appliedRevision !== review.revision || review.status !== "approved") return `Aprueba la conversión vigente de ${resource.name} en Studio.`;
    return "";
  }
  async function readResources(transaction, draft, unitId, publishing = false) {
    const result = [];
    for (const resourceId of resourceIds(draft)) {
      const snapshot = await transaction.get(resourceRef(resourceId));
      if (!snapshot.exists || snapshot.data().folderId !== unitId || snapshot.data().archived) fail("Un recurso ya no pertenece a esta Unit o fue eliminado.", "failed-precondition");
      const resource = { id: resourceId, ...snapshot.data() };
      const issue = publishing && await studioPublicationIssue(ref => transaction.get(ref), resource);
      if (issue) fail(issue, "failed-precondition");
      result.push(resource);
    }
    for (const assetId of draft.slides.flatMap(interactionResourceIds)) {
      if (!["image/png", "image/jpeg", "image/webp"].includes(result.find(resource => resource.id === assetId)?.mimeType)) fail("Los assets de revelado deben ser imágenes PNG, JPEG o WebP.");
    }
    if (draft.mainPresentationId && !isMainPresentation(result.find((resource) => resource.id === draft.mainPresentationId))) fail("Elige PPT/PPTX, Google Slides o PDF de Nube AES como presentación principal.");
    validateMusicResources(draft.backgroundMusic, result);
    if (draft.unitMusic) {
      const catalog = (await transaction.get(db.doc("activeClassroomAmbientMusic/catalog"))).data();
      const track = selectedTrack(catalog, draft.unitMusic);
      if (track && publishing) result.push(catalogResource(track, unitId));
    }
    if (result.length > MAX_RESOURCES) fail(`Máximo ${MAX_RESOURCES} recursos por Unit, incluida música.`, "resource-exhausted");
    return result;
  }
  async function validateFolders(transaction, unitId, draft) {
    const folder = await transaction.get(folderRef(unitId));
    if (!folder.exists || folder.data().kind !== "unit") fail("Unit no encontrada.", "not-found");
    const level = await transaction.get(folderRef(draft.levelId));
    if (!level.exists || level.data().kind !== "level" || (level.data().active !== true && folder.data().parentId !== draft.levelId)) fail("Selecciona un Nivel activo.", "failed-precondition");
    return folder;
  }

  async function save(request) {
    const profile = await authorize(request);
    if (!canClassroom(profile, "editUnits") && !canClassroom(profile, "orderMaterial")) fail("No tienes permiso para editar el borrador.", "permission-denied");
    const unitId = id(request.data?.unitId);
    const draft = normalizeDraft(request.data?.draft);
    if (Buffer.byteLength(JSON.stringify(draft), "utf8") > 700000) fail("El borrador supera 700 KB.", "resource-exhausted");
    return db.runTransaction(async (transaction) => {
      const stored = (await transaction.get(unitRef(unitId))).data();
      revision(stored, request.data.expectedRevision);
      const before = stored?.draft || {};
      const different = keys => keys.some(key => contentHash(before[key] ?? null) !== contentHash(draft[key] ?? null));
      if (!canClassroom(profile, "editUnits") && different(["name", "description", "levelId", "status", "metadata"])) fail("No tienes permiso para editar datos de la Unit.", "permission-denied");
      if (!canClassroom(profile, "orderMaterial") && different(["mainPresentationId", "slides", "generalResourceIds", "excludedResourceIds", "backgroundMusic", "unitMusic"])) fail("No tienes permiso para ordenar o asociar material.", "permission-denied");
      if (stored?.draft?.mainPresentationId && stored.draft.mainPresentationId !== draft.mainPresentationId) draft.slides = [];
      await validateFolders(transaction, unitId, draft);
      const resources = await readResources(transaction, draft, unitId);
      const main = resources.find((resource) => resource.id === draft.mainPresentationId);
      if (needsDocumentProcessing(main) && readyProcessing(main)) draft.slides = pdfSlides(main, draft.slides);
      const draftRevision = (stored?.draftRevision || 0) + 1;
      transaction.set(unitRef(unitId), {
        schemaVersion: 1, draft, draftRevision, publishedVersion: stored?.publishedVersion || 0,
        publishedDraftRevision: stored?.publishedDraftRevision || 0,
        updatedAt: timestamp(), updatedByUid: request.auth.uid, updatedByName: profile.name || profile.email || "",
      }, { merge: true });
      // Keep the existing library's IDs and catalog in sync without migrating resources.
      transaction.update(folderRef(unitId), {
        name: draft.name, parentId: draft.levelId, active: draft.status === "active",
        updatedAt: timestamp(), updatedByUid: request.auth.uid,
      });
      return { draftRevision, draft, updatedByName: profile.name || "Administrador" };
    });
  }

  async function remove(request) {
    const profile = await authorize(request, "editUnits");
    const unitId = id(request.data?.unitId);
    const libraryRef = folderRef(unitId);
    const editorRef = unitRef(unitId);
    return db.runTransaction(async (transaction) => {
      const folder = await transaction.get(libraryRef);
      const stored = (await transaction.get(editorRef)).data();
      if (!folder.exists && stored?.deletedAt) return { deleted: true };
      if (folder.data()?.kind !== "unit") fail("Unit no encontrada.", "not-found");
      if (stored?.publishedVersion > 0) requireClassroom(profile, "publishVersions");
      if (["pending", "publishing"].includes(stored?.publicationJob?.state)) {
        fail("Cancela la publicación programada o espera a que termine antes de eliminar la unidad.", "failed-precondition");
      }
      // Keep immutable publications and their resources for audit. The tombstone
      // withdraws the unit from Desktop and frees the active draft's level.
      transaction.set(editorRef, {
        deletedAt: timestamp(), deletedByUid: request.auth.uid,
        deletedDraft: stored?.draft ?? null, draft: null, draftRevision: (stored?.draftRevision || 0) + 1,
      }, { merge: true });
      transaction.delete(libraryRef);
      return { deleted: true };
    });
  }

  async function preparePublish(request) {
    await authorize(request, "publishVersions");
    const unitId = id(request.data?.unitId);
    // Network/file IO must stay outside retriable Firestore transactions.
    return db.runTransaction(async (transaction) => {
      const stored = (await transaction.get(unitRef(unitId))).data();
      if (!stored?.draft) fail("Guarda el borrador antes de publicar.", "failed-precondition");
      revision(stored, request.data.expectedRevision);
      const draft = normalizeDraft(stored.draft);
      if (draft.status !== "active" || !draft.mainPresentationId || !draft.slides.length) fail("Publicar requiere Unit activa, presentación principal y diapositivas.", "failed-precondition");
      const level = await transaction.get(folderRef(draft.levelId));
      if (level.data()?.active !== true) fail("Activa el Nivel o reasigna la Unit antes de publicar.", "failed-precondition");
      await validateFolders(transaction, unitId, draft);
      const resources = await readResources(transaction, draft, unitId, true);
      for (const resource of resources) requireReady(resource);
      const main = resources.find((resource) => resource.id === draft.mainPresentationId);
      if (needsDocumentProcessing(main) && contentHash(draft.slides) !== contentHash(pdfSlides(main, draft.slides))) fail("Aplica las diapositivas procesadas antes de publicar.", "failed-precondition");
      return resources;
    });
  }

  async function publish(request, { preparedFiles, expectedResources, jobId } = {}) {
    const profile = await authorize(request, "publishVersions");
    const unitId = id(request.data?.unitId);
    const prepared = await preparePublish(request);
    if (expectedResources && contentHash(prepared.map((resource) => snapshotResource(resource.id, resource))) !== contentHash(expectedResources.map((resource) => snapshotResource(resource.id, resource)))) fail("Los recursos cambiaron durante la publicación. Reintenta.", "aborted");
    const files = new Map();
    for (const resource of prepared) {
      const download = preparedFiles ? preparedFiles[resource.id] : await prepareResource(profile, resource);
      if (!download) fail("Faltan archivos de la publicación.", "data-loss");
      files.set(resource.id, download);
    }
    return db.runTransaction(async (transaction) => {
      const stored = (await transaction.get(unitRef(unitId))).data();
      if (jobId && stored?.publicationJob?.jobId !== jobId) fail("Publicación reemplazada.", "aborted");
      if (!stored?.draft) fail("Guarda el borrador antes de publicar.", "failed-precondition");
      revision(stored, request.data.expectedRevision);
      const draft = normalizeDraft(stored.draft);
      if (draft.status !== "active" || !draft.mainPresentationId || !draft.slides.length) fail("Publicar requiere Unit activa, presentación principal y diapositivas.", "failed-precondition");
      const level = await transaction.get(folderRef(draft.levelId));
      if (level.data()?.active !== true) fail("Activa el Nivel o reasigna la Unit antes de publicar.", "failed-precondition");
      await validateFolders(transaction, unitId, draft);
      const resources = await readResources(transaction, draft, unitId, true);
      for (const resource of resources) requireReady(resource);
      if (contentHash(resources.map((resource) => snapshotResource(resource.id, resource))) !== contentHash(prepared.map((resource) => snapshotResource(resource.id, resource)))) fail("Los recursos cambiaron durante la publicación. Reintenta.", "aborted");
      const deliveredIds = (references) => [...new Set(references.flatMap((resourceId) => {
        const resource = resources.find((item) => item.id === resourceId);
        return isRasterSlides(resource) ? resource.processing.pages.map((page, index) => index === 0 ? resourceId : slideResourceId(resourceId, page.pageObjectId)) : [resourceId];
      }))];
      const content = {
        schemaVersion: 2, unit: { unitId, name: draft.name, description: draft.description, levelId: draft.levelId, status: draft.status, metadata: draft.metadata },
        mainPresentationId: draft.mainPresentationId, generalResourceIds: deliveredIds(draft.generalResourceIds),
        ...(draft.unitMusic ? { unitMusic: draft.unitMusic, backgroundMusic: freezeBackgroundMusic(resources.filter(resource => resource.source === "ambient").map(resource => ({ id: resource.id, resourceId: resource.id, title: resource.name, sourceType: "file", order: 0 })), files) } : draft.backgroundMusic?.length ? { backgroundMusic: freezeBackgroundMusic(draft.backgroundMusic, files) } : {}),
        slides: draft.slides.map((draftSlide) => {
          const slide = { ...draftSlide, resourceIds: deliveredIds(draftSlide.resourceIds) };
          const main = resources.find((resource) => resource.id === draft.mainPresentationId);
          const download = files.get(draft.mainPresentationId);
          const page = isRasterSlides(main) ? main.processing.pages[slide.index] : null;
          const staticFinal = page?.builds?.length && slide.interaction?.source === "manual" && slide.interaction.mode === "static" ? page.builds[page.builds.length - 1] : null;
          const delivered = staticFinal?.download || page?.download || download;
          return needsDocumentProcessing(main) ? { ...slide, metadata: { ...slide.metadata, ...(page ? { pageObjectId: page.pageObjectId, storagePath: delivered.path, size: delivered.sizeBytes, sha256: delivered.checksums.sha256, width: staticFinal?.width || page.width, height: staticFinal?.height || page.height } : {}), delivery: { resourceId: page ? slide.metadata.presentationResourceId : main.id, revision: main.processing.revision, generation: delivered.generation, mimeType: delivered.mimeType, sizeBytes: delivered.sizeBytes, checksum: delivered.checksums.sha256 } } } : slide;
        }), resources: resources.flatMap((resource) => {
          const snapshot = snapshotResource(resource.id, resource);
          if (!isRasterSlides(resource)) return [{ ...snapshot, deliveryMime: files.get(resource.id).mimeType, download: files.get(resource.id) }];
          const derivative = { ...snapshot.derivative };
          delete derivative.pages;
          return resource.processing.pages.flatMap((page, index) => [page, ...(page.builds || [])].map((state, stateIndex) => ({ ...snapshot, resourceId: stateIndex ? slideResourceId(resource.id, `${page.pageObjectId}-build-${stateIndex}`) : index === 0 ? resource.id : slideResourceId(resource.id, page.pageObjectId), name: `${resource.name} · ${index + 1}`, deliveryMime: "image/png", pageObjectId: page.pageObjectId, index, width: state.width, height: state.height, derivative: { ...derivative, file: state.download }, download: state.download })));
        }),
      };
      // Manual overrides do not ship unused automatic states. Every referenced
      // base, step and image stays frozen; immutable processing objects stay intact.
      const used = new Set([content.mainPresentationId, ...(content.backgroundMusic || []).map(track => track.resourceId), ...content.generalResourceIds, ...content.slides.flatMap(slide => [slide.metadata.presentationResourceId, ...slide.resourceIds, ...slide.builds.map(build => build.resourceId), ...interactionResourceIds(slide)])].filter(Boolean));
      content.resources = content.resources.filter(resource => used.has(resource.resourceId));
      const animationCandidates = resources.flatMap(resource => isRasterSlides(resource) ? resource.processing.pages.flatMap((page, index) => page.animation ? [{ resourceId: index === 0 ? resource.id : slideResourceId(resource.id, page.pageObjectId), animation: page.animation }] : []) : []);
      content.resources = addPublishedAnimations(content.resources, animationCandidates, MAX_RESOURCES);
      for (const slide of content.slides) {
        const initialId = slide.interaction?.initialResourceId;
        if (initialId) {
          const initial = content.resources.find(resource => resource.resourceId === initialId);
          if (!initial) fail("Falta la imagen del estado inicial.", "data-loss");
          slide.interaction.initialAsset = { resourceId: initialId, mimeType: initial.download.mimeType, sizeBytes: initial.download.sizeBytes, sha256: initial.download.checksums.sha256, storagePath: initial.download.path, generation: initial.download.generation };
        }
        slide.builds = slide.builds.map(build => {
          const references = [...new Set([build.resourceId, ...(build.layers || []).map(layer => layer.resourceId)].filter(Boolean))];
          const assets = references.map(resourceId => {
            const resource = content.resources.find(item => item.resourceId === resourceId);
            if (!resource) fail("Falta un asset del revelado.", "data-loss");
            return { resourceId, mimeType: resource.download.mimeType, sizeBytes: resource.download.sizeBytes, sha256: resource.download.checksums.sha256, storagePath: resource.download.path, generation: resource.download.generation };
          });
          const frozen = { ...build, assets };
          return { ...frozen, sizeBytes: assets.reduce((size, asset) => size + asset.sizeBytes, 0), checksums: { sha256: contentHash(frozen) } };
        });
      }
      if (content.resources.length > MAX_RESOURCES) fail(`Máximo ${MAX_RESOURCES} archivos por publicación, incluyendo diapositivas PNG.`, "resource-exhausted");
      if (new Set(content.resources.map((resource) => resource.resourceId)).size !== content.resources.length) fail("Identificadores de archivos publicados duplicados.", "data-loss");
      const hash = contentHash(content);
      const primary = resources.find(resource => resource.id === draft.mainPresentationId);
      const studioNotes = primary?.processing?.studioRevision ? (await transaction.get(studioRef(db, primary.id))).data()?.notes || "" : "";
      const previous = stored.publishedVersion
        ? await transaction.get(unitRef(unitId).collection("publications").doc(String(stored.publishedVersion))) : null;
      if (previous?.data()?.contentHash === hash) {
        transaction.update(unitRef(unitId), { publishedDraftRevision: stored.draftRevision, ...(jobId ? { publicationJob: { ...stored.publicationJob, state: "ready", version: stored.publishedVersion, unchanged: true } } : {}) });
        if (jobId) transaction.update(db.collection("activeClassroomPublicationJobs").doc(jobId), { state: "ready", version: stored.publishedVersion, unchanged: true });
        return { version: stored.publishedVersion, unchanged: true };
      }
      const version = (stored.publishedVersion || 0) + 1;
      const manifest = { ...content, version, publishedAt: now(), integrity: { algorithm: "sha256", contentHash: hash } };
      if (Buffer.byteLength(JSON.stringify(manifest), "utf8") > 700000) fail("El manifest supera 700 KB. Reduce notas o asociaciones.", "resource-exhausted");
      transaction.create(unitRef(unitId).collection("publications").doc(String(version)), {
        version, manifest, contentHash: hash, draftRevision: stored.draftRevision,
        publishedAt: timestamp(), publishedByUid: request.auth.uid,
        ...(studioNotes ? { notes: studioNotes } : {}),
      });
      transaction.update(unitRef(unitId), { publishedVersion: version, publishedDraftRevision: stored.draftRevision, lastPublishedAt: manifest.publishedAt, lastPublishedByUid: request.auth.uid, lastPublishedByName: profile.name || profile.email || "", ...(jobId ? { publicationJob: { ...stored.publicationJob, state: "ready", version, unchanged: false } } : {}) });
      if (jobId) transaction.update(db.collection("activeClassroomPublicationJobs").doc(jobId), { state: "ready", version, unchanged: false });
      // Retain originals referenced by immutable publications. Never alter their publication flags.
      for (const resource of resources) if (resource.source !== "ambient" && !resource.retainedByPublication) transaction.update(resourceRef(resource.id), { retainedByPublication: true });
      return { version, unchanged: false };
    });
  }

  async function checkDrive(request) {
    const profile = await authorize(request);
    const unitId = id(request.data?.unitId);
    const selectedIds = ids(request.data?.resourceIds);
    const results = [];
    for (const resourceId of selectedIds) {
      try {
        const resource = (await resourceRef(resourceId).get()).data();
        if (!resource || resource.folderId !== unitId || resource.source !== "drive") fail("Referencia Drive no válida.");
        const file = await resolveFile(profile, resource.driveFileId);
        if (file.trashed || file.capabilities?.canDownload === false) fail("El archivo original ya no está disponible en Nube AES", "not-found");
        results.push({ resourceId, status: driveChanged(resource, file) ? "changed" : "current", observedVersion: String(file.version || ""), modifiedTime: file.modifiedTime || "" });
      } catch (error) {
        const missing = ["not-found", "permission-denied", 403, 404].includes(error.code) || [403, 404].includes(error.response?.status);
        results.push({ resourceId, status: missing ? "unavailable" : "error", message: missing ? "El archivo original ya no está disponible en Nube AES" : "No se pudo comprobar este archivo. Reintenta." });
      }
    }
    return { results, checkedAt: now() };
  }

  async function refreshDrive(request) {
    const profile = await authorize(request, "importDrive");
    const unitId = id(request.data?.unitId);
    const ref = resourceRef(request.data?.resourceId);
    const before = (await ref.get()).data();
    if (!before || before.folderId !== unitId || before.source !== "drive") fail("Referencia Drive no válida.");
    let file;
    try { file = await resolveFile(profile, before.driveFileId); }
    catch (error) {
      if (["not-found", "permission-denied", 403, 404].includes(error.code) || [403, 404].includes(error.response?.status)) fail("El archivo original ya no está disponible en Nube AES", "not-found");
      fail("No se pudo consultar Nube AES. Reintenta cuando se restablezca la conexión.", "unavailable");
    }
    if (file.trashed || file.capabilities?.canDownload === false) fail("El archivo original ya no está disponible en Nube AES", "failed-precondition");
    const kind = resourceKind(file);
    if (!kind) fail("El nuevo formato del original no es compatible.");
    return db.runTransaction(async (transaction) => {
      const stored = (await transaction.get(unitRef(unitId))).data();
      revision(stored, request.data.expectedRevision);
      if (!stored?.draft) fail("Guarda el borrador antes de actualizar archivos.", "failed-precondition");
      const current = (await transaction.get(ref)).data();
      if (!current || current.folderId !== unitId || current.driveFileId !== before.driveFileId) fail("La referencia cambió. Recarga el borrador.", "aborted");
      if (current.driveVersion !== before.driveVersion || current.driveModifiedTime !== before.driveModifiedTime) fail("Otro administrador actualizó el original. Recarga.", "aborted");
      if (!driveChanged(current, file)) return { draftRevision: stored.draftRevision, resource: { id: ref.id, ...current }, unchanged: true };
      const updated = {
        name: text(file.name, 160, true), sourceName: file.name, mimeType: file.mimeType, kind,
        sizeBytes: file.size == null || file.size === "" ? null : Number(file.size),
        driveModifiedTime: file.modifiedTime || "", driveVersion: String(file.version || ""),
        driveMd5Checksum: file.md5Checksum || "", driveParentIds: file.parents || [],
        sourceCheckedAt: timestamp(), version: (current.version || 1) + 1,
        ...(current.processing ? { processing: { state: "pending", sourceFingerprint: null } } : {}),
        updatedAt: timestamp(), updatedByUid: request.auth.uid, updatedByName: profile.name || "Administrador",
      };
      if (stored.draft.mainPresentationId === ref.id && !isMainPresentation({ ...current, ...updated })) fail("El original ya no es una presentación compatible.");
      const draftRevision = stored.draftRevision + 1;
      transaction.update(ref, updated);
      transaction.update(unitRef(unitId), { draftRevision, updatedAt: timestamp(), updatedByUid: request.auth.uid });
      return { draftRevision, resource: { id: ref.id, ...current, ...updated, sourceCheckedAt: now(), updatedAt: now() } };
    });
  }
  async function restore(request) {
    const profile = await authorize(request, "publishVersions");
    const unitId = id(request.data?.unitId);
    const { sourceVersion, expectedVersion, expectedRevision } = request.data;
    integer(sourceVersion, 1, Number.MAX_SAFE_INTEGER);
    integer(expectedVersion, 1, Number.MAX_SAFE_INTEGER);
    integer(expectedRevision, 1, Number.MAX_SAFE_INTEGER);
    const ref = unitRef(unitId);
    const versionRef = ref.collection("publications").doc(String(sourceVersion));
    const source = (await versionRef.get()).data();
    if (!source?.manifest || source.manifest.unit?.unitId !== unitId || source.manifest.version !== sourceVersion) fail("Versión de origen no disponible.", "not-found");
    if (!verifyDownload) fail("Verificación de versiones no disponible.", "failed-precondition");
    const { integrity, ...content } = source.manifest;
    delete content.version;
    delete content.publishedAt;
    const hash = contentHash(content);
    if (hash !== source.contentHash || hash !== integrity?.contentHash || !content.resources?.length) fail("El manifiesto histórico no conserva su integridad.", "data-loss");
    for (const resource of content.resources) await verifyDownload(resource.download);
    return db.runTransaction(async transaction => {
      const stored = (await transaction.get(ref)).data();
      const historical = (await transaction.get(versionRef)).data();
      const level = (await transaction.get(folderRef(content.unit.levelId))).data();
      const folder = (await transaction.get(folderRef(unitId))).data();
      revision(stored, expectedRevision);
      if (stored.publishedVersion !== expectedVersion || historical?.contentHash !== hash) fail("La publicación cambió. Recarga antes de restaurar.", "aborted");
      if (sourceVersion === expectedVersion) return { version: expectedVersion, unchanged: true };
      if (stored.draft?.status !== "active" || level?.active !== true || folder?.kind !== "unit" || content.unit.status !== "active") fail("Activa el nivel y la Unit antes de restaurar.", "failed-precondition");
      if (["pending", "publishing"].includes(stored.publicationJob?.state)) fail("Espera a que termine la publicación en curso.", "failed-precondition");
      const version = expectedVersion + 1;
      const manifest = { ...content, version, publishedAt: now(), integrity };
      transaction.create(ref.collection("publications").doc(String(version)), {
        version, manifest, contentHash: hash, restoredFromVersion: sourceVersion,
        publishedAt: timestamp(), publishedByUid: request.auth.uid,
      });
      // A fresh version number lets Desktop accept the rollback and reuse SHA-256 cache entries.
      transaction.update(ref, {
        publishedVersion: version, draftRevision: expectedRevision + 1,
        publishedDraftRevision: null, lastPublishedAt: manifest.publishedAt,
        lastPublishedByUid: request.auth.uid, lastPublishedByName: profile.name || profile.email || "",
      });
      return { version, restoredFromVersion: sourceVersion, draftRevision: expectedRevision + 1 };
    });
  }

  async function validatePublication(request) {
    await authorize(request, "publishVersions");
    const stored = (await unitRef(request.data?.unitId).get()).data();
    revision(stored, request.data?.expectedRevision);
    if (!stored?.draft) fail("Guarda el borrador antes de publicar.", "failed-precondition");
    const draft = normalizeDraft(stored.draft);
    const issues = [];
    if (!draft.mainPresentationId) issues.push("Selecciona una presentación principal.");
    if (!draft.slides.length) issues.push("La presentación todavía no tiene diapositivas.");
    if (draft.status !== "active") issues.push("Activa la Unit antes de publicar.");
    const level = (await folderRef(draft.levelId).get()).data();
    if (level?.active !== true) issues.push("Activa el Nivel o reasigna la Unit antes de publicar.");
    const driveIds = [];
    for (const resourceId of resourceIds(draft)) {
      const resource = (await resourceRef(resourceId).get()).data();
      if (!resource || resource.archived || resource.folderId !== request.data.unitId) { issues.push("Un archivo del borrador ya no está disponible. Selecciona un reemplazo o quítalo."); continue; }
      if (needsDocumentProcessing(resource) && !readyProcessing(resource)) issues.push(`Completa el procesamiento de ${resource.name}.`);
      if (resourceId === draft.mainPresentationId && needsDocumentProcessing(resource) && readyProcessing(resource) && contentHash(draft.slides) !== contentHash(pdfSlides({ ...resource, id: resourceId }, draft.slides))) issues.push("Aplica las diapositivas procesadas de la presentación antes de publicar.");
      const issue = await studioPublicationIssue(ref => ref.get(), { ...resource, id: resourceId });
      if (issue) issues.push(issue);
      if (resource.source === "drive") driveIds.push(resourceId);
    }
    const checked = await checkDrive({ ...request, data: { ...request.data, resourceIds: driveIds } });
    return { ...checked, issues, ready: issues.length === 0 && checked.results.every(result => result.status === "current"), canPublishCurrent: false };
  }
  return { save, remove, publish, preparePublish, checkDrive, refreshDrive, validatePublication, restore };
}

module.exports = { createUnitHandlers, normalizeDraft, resourceIds, isMainPresentation, snapshotResource, stableStringify, contentHash, driveChanged };
