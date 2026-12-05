const { HttpsError } = require("firebase-functions/v2/https");
const { requireClassroom } = require("./activeClassroomPermissions");
const { isGoogleSlides, officeExtension, processingFingerprint, readyProcessing } = require("./activeClassroomProcessingModel");

const validId = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const invalid = message => { throw new HttpsError("invalid-argument", message); };
const conflict = message => { throw new HttpsError("aborted", message); };
const pending = (processing, now) => ["pending", "processing"].includes(processing?.state) && processing.leaseUntil > now;
const numericFields = { x: [-60000000, 60000000], y: [-60000000, 60000000], width: [1, 60000000], height: [1, 60000000], fontSize: [100, 10000], lineSpacing: [50, 300] };
const formatFields = {
  color: value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value),
  alignment: value => ["left", "center", "right", "justify"].includes(value),
  fontFamily: value => typeof value === "string" && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()'-]{0,119}$/u.test(value) && value.trim() === value,
};
const exportPptx = { exported: true, deliveredMimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
const mediaTypes = new Set(["image/png", "image/jpeg", "image/gif"]);
const maxImage = 15 * 1024 * 1024;

function normalizeStudioEdits(value) {
  if (!Array.isArray(value) || value.length > 100) invalid("El borrador admite hasta 100 correcciones.");
  const seen = new Set();
  let totalText = 0;
  return value.map(edit => {
    if (!edit || typeof edit !== "object" || Array.isArray(edit)) invalid("Corrección inválida.");
    const { slideIndex, id, ...changes } = edit;
    if (!Number.isInteger(slideIndex) || slideIndex < 0 || slideIndex > 199 || typeof id !== "string" || !/^[0-9]{1,10}$/.test(id)) invalid("Elemento de diapositiva inválido.");
    const key = `${slideIndex}:${id}`;
    if (seen.has(key) || Object.keys(changes).length === 0) invalid("Cada elemento debe tener una sola corrección.");
    seen.add(key);
    for (const [field, entry] of Object.entries(changes)) {
      if (field === "text") {
        // eslint-disable-next-line no-control-regex
        if (typeof entry !== "string" || entry.length > 3000 || /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\ud800-\udfff\ufffe\uffff]/u.test(entry)) invalid("Usa texto de hasta 3000 caracteres, con saltos de línea pero sin tabulaciones ni otros caracteres de control.");
        totalText += entry.length;
        if (totalText > 24000) invalid("El texto de las correcciones supera el límite del borrador.");
      } else if (["joinLines", "removeImage", "removeElement", "addImage"].includes(field)) {
        if (entry !== true) invalid("Corrección inválida.");
      } else if (field === "mediaId") {
        if (!validId(entry)) invalid("Imagen inválida.");
      } else if (Object.hasOwn(formatFields, field)) {
        if (!formatFields[field](entry)) invalid("Formato de texto inválido.");
      } else {
        const bounds = Object.hasOwn(numericFields, field) && numericFields[field];
        if (!bounds || !Number.isInteger(entry) || entry < bounds[0] || entry > bounds[1]) invalid("Propiedad de Studio inválida.");
      }
    }
    if (changes.removeImage && Object.keys(changes).length !== 1) invalid("Quitar una imagen no admite otras correcciones.");
    if (changes.removeElement && Object.keys(changes).length !== 1) invalid("Quitar un objeto no admite otras correcciones.");
    if (changes.addImage && (!changes.mediaId || !["x", "y", "width", "height"].every(field => Object.hasOwn(changes, field)))) invalid("La imagen nueva necesita una posición y tamaño.");
    if (changes.mediaId && Object.keys(changes).some(field => !["addImage", "mediaId", "x", "y", "width", "height"].includes(field))) invalid("Corrección de imagen inválida.");
    return { slideIndex, id, ...changes };
  });
}

function studioRef(db, resourceId) {
  // This collection is accessible only through the authorized server handlers.
  return db.collection("activeClassroomStudioDrafts").doc(resourceId);
}

async function studioImages(db, unitId, edits, transaction) {
  const ids = [...new Set(edits.map(edit => edit.mediaId).filter(Boolean))];
  if (ids.length > 12) invalid("El borrador admite hasta doce imágenes nuevas o reemplazadas.");
  if (!ids.length) return [];
  const refs = ids.map(id => db.collection("activeClassroomResources").doc(id));
  const snapshots = await (transaction ? transaction.getAll(...refs) : db.getAll(...refs));
  const images = snapshots.map((snapshot, index) => {
    const image = snapshot.data();
    if (image?.folderId !== unitId || image.archived || !image.storagePath || image.source === "drive" || !mediaTypes.has(image.mimeType) || !Number.isInteger(image.sizeBytes) || image.sizeBytes < 1 || image.sizeBytes > maxImage) invalid("Usa una imagen PNG, JPG o GIF subida a esta unidad y de hasta 15 MiB.");
    return { ...image, id: ids[index] };
  });
  if (images.reduce((sum, image) => sum + image.sizeBytes, 0) > 60 * 1024 * 1024) invalid("Las imágenes de Studio superan 60 MiB.");
  return images;
}

async function prepareStudioImages(db, unitId, edits, profile, prepareResource) {
  const images = await studioImages(db, unitId, edits);
  return Object.fromEntries(await Promise.all(images.map(async image => {
    const download = await prepareResource(profile, image);
    if (download.mimeType !== image.mimeType || download.sizeBytes !== image.sizeBytes) invalid("La imagen cambió. Vuelve a seleccionarla.");
    return [image.id, download];
  })));
}

function createStudioHandlers({ db, getProfile, prepareResource, previewSource, readDriveSnapshot, verifyDownload, inspect, renderPreview, timestamp, clock = Date.now }) {
  async function authorize(request, action) {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
    const profile = requireClassroom(await getProfile(uid), action);
    const { unitId, resourceId } = request.data || {};
    if (!validId(unitId) || !validId(resourceId)) invalid("Presentación de Studio inválida.");
    const resourceRef = db.collection("activeClassroomResources").doc(resourceId);
    return { uid, profile, unitId, resourceId, resourceRef, draftRef: studioRef(db, resourceId) };
  }

  function verifyResource(resource, unitId) {
    if (!resource || resource.folderId !== unitId || resource.archived || (!isGoogleSlides(resource) && officeExtension(resource) !== "pptx")) {
      throw new HttpsError("not-found", "La presentación no está disponible en esta unidad.");
    }
    return processingFingerprint(resource);
  }

  function visibleDraft(saved, fingerprint) {
    const sameSource = saved?.sourceFingerprint === fingerprint;
    return {
      sourceFingerprint: fingerprint,
      ...(saved?.edits?.length && !sameSource ? { conflictedEditCount: saved.edits.length } : {}),
      revision: saved?.revision || 0,
      reviewRevision: saved?.reviewRevision || 0,
      appliedRevision: sameSource ? saved.appliedRevision || 0 : 0,
      edits: sameSource ? saved.edits : [],
      appliedEdits: sameSource ? saved.appliedEdits || [] : [],
      status: sameSource ? saved.status || "pending" : "pending",
      priority: sameSource ? saved.priority || "normal" : "normal",
      assigneeUid: sameSource ? saved.assigneeUid || "" : "",
      assigneeName: sameSource ? saved.assigneeName || "" : "",
      notes: sameSource ? saved.notes || "" : "",
      updatedAt: sameSource ? saved.updatedAtIso || null : null,
    };
  }

  async function openSlide(request, expectedProcessingRevision) {
    const { profile, unitId, resourceRef, resourceId } = await authorize(request, "orderMaterial");
    const { slideIndex } = request.data;
    if (!Number.isInteger(slideIndex) || slideIndex < 0 || slideIndex > 199) invalid("Diapositiva inválida.");
    const resource = { id: resourceId, ...(await resourceRef.get()).data() };
    verifyResource(resource, unitId);
    if (!readyProcessing(resource) || !resource.processing.pages?.[slideIndex]) throw new HttpsError("failed-precondition", "Convierte la presentación antes de editar sus elementos.");
    if (expectedProcessingRevision !== undefined && resource.processing.revision !== expectedProcessingRevision) conflict("La conversión cambió. Recarga el editor.");
    const google = isGoogleSlides(resource);
    const sourceChanged = resource.source === "drive" && await previewSource(profile, resource);
    let original;
    if (!google && resource.source === "drive") {
      original = await verifyDownload(resource.processing.original);
    } else if (google) {
      original = await readDriveSnapshot(resource, exportPptx);
      if (!original) {
        if (sourceChanged) throw new HttpsError("failed-precondition", "Esta conversión solo conserva imágenes. Actualiza desde Nube AES para obtener los elementos editables.");
        original = await prepareStudioSource(prepareResource, profile, resource);
      }
    } else {
      original = await prepareResource(profile, resource);
      if (original.generation !== resource.processing.original?.generation) conflict("El archivo original cambió. Actualiza la conversión.");
    }
    return { original, slideIndex, sourceChanged, profile, unitId };
  }

  return {
    async get(request) {
      const { unitId, resourceRef, draftRef } = await authorize(request, "access");
      const [resource, saved] = await Promise.all([resourceRef.get(), draftRef.get()]);
      return visibleDraft(saved.data(), verifyResource(resource.data(), unitId));
    },
    async inspect(request) {
      const { original, slideIndex, sourceChanged } = await openSlide(request);
      try { return { ...await inspect(original, slideIndex), ...(sourceChanged ? { sourceChanged: true } : {}) }; }
      catch (error) {
        if (error instanceof HttpsError) throw error;
        throw new HttpsError("failed-precondition", "El procesador no pudo leer los elementos editables de esta diapositiva.");
      }
    },
    async preview(request) {
      const { processingRevision, slideIndex, hideId } = request.data || {};
      if (!validId(processingRevision)) invalid("Revisión de la conversión inválida.");
      if (hideId !== undefined && (typeof hideId !== "string" || !/^[0-9]{1,10}$/.test(hideId))) invalid("Elemento de vista previa inválido.");
      const edits = normalizeStudioEdits(request.data.edits);
      if (edits.some(edit => edit.slideIndex !== slideIndex)) invalid("La vista previa solo admite cambios en la diapositiva abierta.");
      const { original, profile, unitId } = await openSlide(request, processingRevision);
      const studioMedia = await prepareStudioImages(db, unitId, edits, profile, prepareResource);
      try { return await renderPreview(original, slideIndex, edits, { hideId, studioMedia }); }
      catch (error) {
        if (error instanceof HttpsError) throw error;
        throw new HttpsError("failed-precondition", "No se pudo generar la vista previa del cambio.");
      }
    },
    async save(request) {
      const { uid, unitId, resourceRef, draftRef } = await authorize(request, "orderMaterial");
      const { expectedRevision, sourceFingerprint } = request.data;
      const edits = normalizeStudioEdits(request.data.edits);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) invalid("Revisión de Studio inválida.");
      return db.runTransaction(async transaction => {
        const resource = (await transaction.get(resourceRef)).data();
        const saved = (await transaction.get(draftRef)).data();
        const fingerprint = verifyResource(resource, unitId);
        if ((saved?.revision || 0) !== expectedRevision) conflict("El borrador de Studio cambió. Recarga para continuar.");
        if ((sourceFingerprint && sourceFingerprint !== fingerprint) || (!sourceFingerprint && saved && saved.sourceFingerprint !== fingerprint)) {
          conflict("La presentación de origen cambió. Recarga y revisa los elementos de la nueva versión.");
        }
        if (!readyProcessing(resource) || pending(resource.processing, clock())) conflict("Espera a que termine la conversión antes de guardar.");
        if (edits.some(edit => !resource.processing.pages?.[edit.slideIndex])) invalid("La diapositiva ya no existe.");
        await studioImages(db, unitId, edits, transaction);
        const sameSource = saved?.sourceFingerprint === fingerprint;
        if (sameSource && JSON.stringify(saved.edits) === JSON.stringify(edits)) return visibleDraft(saved, fingerprint);
        const draft = {
          unitId, sourceFingerprint: fingerprint, revision: expectedRevision + 1, edits,
          reviewRevision: (saved?.reviewRevision || 0) + 1,
          appliedRevision: sameSource ? saved.appliedRevision || 0 : 0,
          status: "in-review", notes: sameSource ? saved.notes || "" : "",
          priority: sameSource ? saved.priority || "normal" : "normal",
          assigneeUid: sameSource ? saved.assigneeUid || "" : "",
          assigneeName: sameSource ? saved.assigneeName || "" : "",
          updatedByUid: uid, updatedAt: timestamp(), updatedAtIso: new Date(clock()).toISOString(),
        };
        if (sameSource && saved.baseline) draft.baseline = saved.baseline;
        if (sameSource && saved.appliedEdits) draft.appliedEdits = saved.appliedEdits;
        if (!sameSource && saved?.edits?.length) {
          transaction.create(draftRef.collection("sourceRevisions").doc(String(saved.revision)), saved);
        }
        transaction.set(draftRef, draft);
        return visibleDraft(draft, fingerprint);
      });
    },
    async review(request) {
      const { status, notes, expectedRevision, expectedReviewRevision, priority, assigneeUid } = request.data || {};
      if (!["in-review", "changes-requested", "approved"].includes(status) || typeof notes !== "string" || notes.length > 280 || !Number.isSafeInteger(expectedRevision) || !Number.isSafeInteger(expectedReviewRevision)) invalid("Revisión inválida.");
      const { uid, profile, unitId, resourceRef, draftRef } = await authorize(request, status === "approved" ? "publishVersions" : "orderMaterial");
      if (priority !== undefined && !["low", "normal", "high"].includes(priority)) invalid("Prioridad inválida.");
      let assigneeName = "";
      if (assigneeUid !== undefined) {
        requireClassroom(profile, "managePermissions");
        if (assigneeUid) {
          if (!validId(assigneeUid) || assigneeUid.startsWith("ac-device-")) invalid("Revisor inválido.");
          const assignee = requireClassroom(await getProfile(assigneeUid), "orderMaterial");
          assigneeName = assignee.name || assignee.email || "Colaborador";
        }
      }
      return db.runTransaction(async transaction => {
        const resource = (await transaction.get(resourceRef)).data();
        const saved = (await transaction.get(draftRef)).data();
        const fingerprint = verifyResource(resource, unitId);
        if ((saved?.revision || 0) !== expectedRevision || (saved?.reviewRevision || 0) !== expectedReviewRevision || (saved && saved.sourceFingerprint !== fingerprint)) conflict("El borrador cambió. Recarga antes de revisar.");
        if (status === "approved" && (!readyProcessing(resource) || (saved?.revision && saved.appliedRevision !== saved.revision))) {
          throw new HttpsError("failed-precondition", "Genera la conversión del borrador antes de aprobarla.");
        }
        if (status === "approved" && resource.processing.pages?.some(page => page.warnings?.length) && !notes.trim()) {
          throw new HttpsError("failed-precondition", "Justifica las advertencias de conversión en las notas antes de aprobar.");
        }
        const review = {
          ...saved,
          ...(priority === undefined ? {} : { priority }),
          ...(assigneeUid === undefined ? {} : { assigneeUid, assigneeName }),
          unitId, sourceFingerprint: fingerprint, revision: expectedRevision, reviewRevision: expectedReviewRevision + 1, edits: saved?.edits || [], appliedRevision: saved?.appliedRevision || 0, status, notes: notes.trim(), updatedByUid: uid, updatedAt: timestamp(), updatedAtIso: new Date(clock()).toISOString() };
        transaction.set(draftRef, review);
        return visibleDraft(review, fingerprint);
      });
    },
  };
}

function prepareStudioSource(prepareResource, profile, resource) {
  if (!isGoogleSlides(resource)) return prepareResource(profile, resource);
  return prepareResource(profile, resource, { deliveryOverride: { ...exportPptx, deliveredName: `${resource.name.replace(/\.pptx$/i, "").slice(0, 140)}.pptx` } });
}

module.exports = { createStudioHandlers, normalizeStudioEdits, prepareStudioSource, prepareStudioImages, studioRef };
