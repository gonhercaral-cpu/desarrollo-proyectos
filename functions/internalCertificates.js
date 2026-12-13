const { createHash, randomBytes } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const {
  findDefaultCertificateSigner,
  getSignerCategoryLabel,
  isActiveCertificateSigner,
  normalizeCertificateSignerType,
  normalizeSignatureSlotCategories,
} = require("./certificatePeople");
const {
  assertActor,
  buildFolio,
  buildValidationUrl,
  removeUndefinedValues,
} = require("./certificatePersonOperations");

const MAX_GROUPS = 30;
const MAX_RECIPIENTS_PER_GROUP = 300;
const MAX_RECIPIENTS_TOTAL = 500;
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 900000;
const FOLIO_CHUNK_SIZE = 100;
const PRIORITIES = ["Baja", "Normal", "Alta", "Urgente"];
const SIGNATURE_MODES = ["registered", "custom", "default", "none"];
const IMAGE_TYPES = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };
const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DRAFTS = "internalCertificateDrafts";
const STORAGE_ROOT = "printshop/internal-certificates";

function invalid(message) {
  throw new HttpsError("invalid-argument", message);
}

function cleanText(value, label, max, required = false) {
  if (value === undefined || value === null || value === "") {
    if (required) invalid(`${label} es obligatorio.`);
    return "";
  }
  if (typeof value !== "string") invalid(`${label} debe ser texto.`);
  const clean = Array.from(value)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join("")
    .trim();
  if (required && !clean) invalid(`${label} es obligatorio.`);
  if (clean.length > max) invalid(`${label} excede ${max} caracteres.`);
  return clean;
}

// Solo recorta y colapsa espacios: no altera acentos, mayúsculas ni caracteres especiales.
function cleanName(value, label) {
  return cleanText(typeof value === "string" ? value.replace(/\s+/g, " ") : value, label, 160, true);
}

function cleanDate(value, label, required = false) {
  const clean = cleanText(value, label, 10, required);
  if (!clean) return "";
  if (!DATE_PATTERN.test(clean) || Number.isNaN(Date.parse(`${clean}T00:00:00Z`))
    || new Date(`${clean}T00:00:00Z`).toISOString().slice(0, 10) !== clean) {
    invalid(`${label} inválida.`);
  }
  return clean;
}

function cleanId(value, label, fallback = "") {
  const clean = cleanText(value, label, 100) || fallback;
  if (!ID_PATTERN.test(clean)) invalid(`${label} no es válido.`);
  return clean;
}

function normalizeNameKey(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function sha(value, length = 40) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, length);
}

function tijuanaDate(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Tijuana", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(date).map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function normalizeDeliveryType(value) {
  const text = normalizeNameKey(value);
  if (text === "digital") return "Digital";
  if (text === "ambos" || text === "ambas") return "Ambos";
  return "Impreso";
}

// ---------------------------------------------------------------------------
// Visibilidad de plantillas
// ---------------------------------------------------------------------------

// Ausente = elegible (legado); solo `false` explícito excluye.
function isTemplatePubliclyAvailable(template) {
  return Boolean(template) && template.active === true && template.deleted !== true && template.publicAvailable !== false;
}

function isTemplateInternallyAvailable(template) {
  return Boolean(template) && template.active !== false && template.deleted !== true && template.internalAvailable !== false;
}

function getTemplateSignatureSlots(template) {
  const slots = new Set(["principalSignature", "teacherSignature"]);
  const positions = template?.positions && typeof template.positions === "object" ? template.positions : {};
  Object.keys(positions).forEach((key) => {
    if (/Signature$/.test(key) && KEY_PATTERN.test(key)) slots.add(key);
  });
  return [...slots];
}

// Sin categoría configurada para el espacio, cualquier firmante activo es válido (conducta histórica).
function signerMatchesTemplateSlot(template, slotKey, signer) {
  const category = normalizeSignatureSlotCategories(template?.signatureSlotCategories)[slotKey];
  return !category || signer?.type === category;
}

// ---------------------------------------------------------------------------
// Borrador
// ---------------------------------------------------------------------------

function parseImageDataUrl(dataUrl) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!match) invalid("La imagen de firma debe ser PNG, JPEG o WebP.");
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > MAX_SIGNATURE_BYTES) invalid("La imagen de firma excede 2 MB o está vacía.");
  const type = match[1];
  const signatures = { png: [0x89, 0x50, 0x4e, 0x47], jpeg: [0xff, 0xd8, 0xff], webp: [0x52, 0x49, 0x46, 0x46] };
  if (!signatures[type].every((byte, index) => buffer[index] === byte)) invalid("El contenido de la imagen de firma no es válido.");
  return { type, contentType: IMAGE_TYPES[type], buffer };
}

function cleanFields(source, label) {
  const fields = source && typeof source === "object" && !Array.isArray(source) ? source : {};
  return {
    program: cleanText(fields.program, `${label}: programa`, 120),
    level: cleanText(fields.level, `${label}: nivel`, 80),
    title: cleanText(fields.title, `${label}: título`, 200),
  };
}

function cleanSignatures(source, label) {
  const signatures = source && typeof source === "object" && !Array.isArray(source) ? source : {};
  const result = {};
  Object.keys(signatures).forEach((key) => {
    if (!KEY_PATTERN.test(key)) invalid(`${label}: elemento de firma inválido.`);
    const item = signatures[key] || {};
    const mode = cleanText(item.mode, `${label}: modo de firma`, 20) || "default";
    if (!SIGNATURE_MODES.includes(mode)) invalid(`${label}: modo de firma inválido.`);
    const storagePath = cleanText(item.imageStoragePath, `${label}: imagen de firma`, 300);
    if (storagePath && !storagePath.startsWith(`${STORAGE_ROOT}/`)) invalid(`${label}: ruta de firma inválida.`);
    result[key] = {
      mode,
      signerId: mode === "registered" ? cleanId(item.signerId, `${label}: firmante`) : "",
      name: mode === "custom" ? cleanText(item.name, `${label}: nombre del firmante`, 160) : "",
      role: mode === "custom" ? cleanText(item.role, `${label}: cargo del firmante`, 160) : "",
      imageDataUrl: mode === "custom" ? cleanText(item.imageDataUrl, `${label}: imagen de firma`, 3 * 1024 * 1024) : "",
      imageStoragePath: mode === "custom" ? storagePath : "",
    };
  });
  return result;
}

/**
 * Normaliza el borrador del cliente. `strict` (envío) exige datos completos; el borrador es tolerante.
 * No modifica nombres más allá de recortar/colapsar espacios.
 */
function sanitizeDraft(raw, { strict = false, today = tijuanaDate() } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid("Faltan datos de la solicitud.");
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > 8 * 1024 * 1024) invalid("La solicitud excede el tamaño permitido.");
  const draft = {
    id: cleanId(raw.id, "Identificador del borrador"),
    title: cleanText(raw.title, "Título", 160, strict),
    requesterName: cleanText(raw.requesterName, "Solicitante", 160, strict),
    requestDate: cleanDate(raw.requestDate, "Fecha de solicitud") || today,
    issueDate: cleanDate(raw.issueDate, "Fecha de emisión", strict),
    dueDate: cleanDate(raw.dueDate, "Fecha requerida"),
    priority: PRIORITIES.includes(raw.priority) ? raw.priority : "Normal",
    notes: cleanText(raw.notes, "Observaciones", 2000),
    campus: cleanText(raw.campus, "Plantel", 80),
    department: cleanText(raw.department, "Departamento", 120),
    groups: [],
  };
  const groups = Array.isArray(raw.groups) ? raw.groups : [];
  if (groups.length > MAX_GROUPS) invalid(`Máximo ${MAX_GROUPS} grupos por solicitud.`);
  if (strict && groups.length === 0) invalid("Agrega al menos un grupo.");
  const seenGroups = new Set();
  let total = 0;
  groups.forEach((rawGroup, groupIndex) => {
    const label = `Grupo ${groupIndex + 1}`;
    if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) invalid(`${label} inválido.`);
    const id = cleanId(rawGroup.id, `${label}: identificador`);
    if (seenGroups.has(id)) invalid(`${label}: identificador repetido.`);
    seenGroups.add(id);
    const templateId = cleanText(rawGroup.templateId, `${label}: plantilla`, 128, strict);
    if (templateId && (!ID_PATTERN.test(templateId))) invalid(`${label}: plantilla inválida.`);
    const recipients = Array.isArray(rawGroup.recipients) ? rawGroup.recipients : [];
    if (recipients.length > MAX_RECIPIENTS_PER_GROUP) invalid(`${label}: máximo ${MAX_RECIPIENTS_PER_GROUP} destinatarios.`);
    if (strict && recipients.length === 0) invalid(`${label}: agrega al menos un destinatario.`);
    const seenRecipients = new Set();
    const normalizedRecipients = recipients.map((rawRecipient, index) => {
      const recipientLabel = `${label}, destinatario ${index + 1}`;
      if (!rawRecipient || typeof rawRecipient !== "object" || Array.isArray(rawRecipient)) invalid(`${recipientLabel} inválido.`);
      const recipientId = cleanId(rawRecipient.id, `${recipientLabel}: identificador`, `r${index + 1}`);
      if (seenRecipients.has(recipientId)) invalid(`${recipientLabel}: identificador repetido.`);
      seenRecipients.add(recipientId);
      return {
        id: recipientId,
        name: strict ? cleanName(rawRecipient.name, `${recipientLabel}: nombre`) : cleanText(typeof rawRecipient.name === "string" ? rawRecipient.name.replace(/\s+/g, " ") : "", `${recipientLabel}: nombre`, 160),
        issueDate: cleanDate(rawRecipient.issueDate, `${recipientLabel}: fecha`),
        fields: cleanFields(rawRecipient.fields, recipientLabel),
      };
    });
    total += normalizedRecipients.length;
    const allowDuplicateNames = rawGroup.allowDuplicateNames === true;
    if (strict && !allowDuplicateNames) {
      const names = new Set();
      normalizedRecipients.forEach((recipient) => {
        const key = normalizeNameKey(recipient.name);
        if (names.has(key)) invalid(`${label}: nombre duplicado «${recipient.name}». Confirma los duplicados para continuar.`);
        names.add(key);
      });
    }
    draft.groups.push({
      id,
      templateId,
      issueDate: cleanDate(rawGroup.issueDate, `${label}: fecha de emisión`) || draft.issueDate,
      deliveryType: normalizeDeliveryType(rawGroup.deliveryType),
      fields: cleanFields(rawGroup.fields, label),
      signatures: cleanSignatures(rawGroup.signatures, label),
      recipients: normalizedRecipients,
      allowDuplicateNames,
    });
  });
  if (total > MAX_RECIPIENTS_TOTAL) invalid(`Máximo ${MAX_RECIPIENTS_TOTAL} documentos por solicitud.`);
  return draft;
}

// ---------------------------------------------------------------------------
// Identificadores determinísticos (idempotencia)
// ---------------------------------------------------------------------------

function draftKey(uid, draftId) {
  return `draft-${sha(`${uid}:${draftId}`)}`;
}

function internalRequestId(uid, draftId) {
  return `internal-${sha(`${uid}:${draftId}`)}`;
}

function internalRequestFolio(requestId, requestDate) {
  return `IMP-INT-${String(requestDate).slice(0, 4)}-${sha(requestId, 10).toUpperCase()}`;
}

function studentIdFor(requestId, groupId, recipientId) {
  return `st-${sha(`${requestId}:${groupId}:${recipientId}`, 20)}`;
}

function certificateIdFor(requestId, studentId) {
  return `cert-${sha(`${requestId}:${studentId}`, 24)}`;
}

function resolveRequestType(templatesById, groups) {
  const types = new Set(groups.map((group) => templatesById.get(group.templateId)?.certificateType));
  return types.size === 1 && types.has("Diploma") ? "Diploma" : "Certificado";
}

function summarizeStudents(students) {
  const printedQuantity = students.filter((item) => ["Impreso", "Ambos"].includes(item.deliveryType)).length;
  const digitalQuantity = students.filter((item) => ["Digital", "Ambos"].includes(item.deliveryType)).length;
  return {
    printedQuantity,
    digitalQuantity,
    deliveryType: printedQuantity && digitalQuantity ? "Ambas" : digitalQuantity ? "Digital" : "Impresa",
  };
}

function buildStudent({ requestId, group, recipient, template }) {
  const id = studentIdFor(requestId, group.id, recipient.id);
  const fields = {
    program: recipient.fields.program || group.fields.program,
    level: recipient.fields.level || group.fields.level,
    title: recipient.fields.title || group.fields.title,
  };
  return {
    id,
    studentId: id,
    name: recipient.name,
    recipientId: recipient.id,
    groupId: group.id,
    templateId: group.templateId,
    certificateType: template.certificateType || "Certificado",
    issueDate: recipient.issueDate || group.issueDate,
    fields,
    deliveryType: group.deliveryType,
    status: "Pendiente",
    certificateFolio: "",
    validationCode: "",
    validationUrl: "",
    qrDataUrl: "",
    qrGenerated: false,
    internalRecipient: true,
  };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function createInternalCertificateHandlers({
  db,
  FieldValue,
  bucket,
  assertAdmin,
  getPrintshopAssignmentIds = () => ({}),
  createAssignedPrintRequest,
  logger = console,
}) {
  const serverTimestamp = () => FieldValue.serverTimestamp();
  const data = (value) => removeUndefinedValues(value);

  function actorOf(profile) {
    return {
      uid: profile.uid,
      name: String(profile.name || profile.displayName || profile.email || "Usuario").trim(),
      email: String(profile.email || "").trim(),
    };
  }

  async function saveImage(path, buffer, contentType) {
    try {
      await bucket.file(path).save(buffer, {
        contentType, resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { cacheControl: "private, max-age=0" },
      });
    } catch (error) {
      if (Number(error.code) !== 412) throw error;
    }
  }

  function extensionFor(contentType) {
    return contentType === "image/jpeg" ? "jpg" : contentType === "image/webp" ? "webp" : "png";
  }

  // Obtiene bytes desde un data URL o desde una ruta privada de Storage (sin tokens públicos).
  async function readImage({ dataUrl, storagePath }) {
    if (dataUrl) {
      const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (match) return { contentType: match[1], buffer: Buffer.from(match[2], "base64") };
    }
    if (storagePath && storagePath.startsWith("printshop/") && !storagePath.includes("..")) {
      const file = bucket.file(storagePath);
      const [exists] = await file.exists();
      if (exists) {
        const [buffer] = await file.download();
        const [metadata] = await file.getMetadata();
        const contentType = Object.values(IMAGE_TYPES).includes(metadata.contentType) ? metadata.contentType : "image/png";
        return { contentType, buffer };
      }
    }
    return null;
  }

  // Los archivos del snapshot quedan en Storage privado y la transacción conserva su ruta.
  async function snapshotImage(source, destinationBase) {
    const image = await readImage(source);
    if (!image) return { dataUrl: "", storagePath: "" };
    const storagePath = `${destinationBase}-${sha(image.buffer.toString("base64"), 32)}.${extensionFor(image.contentType)}`;
    await saveImage(storagePath, image.buffer, image.contentType);
    return { dataUrl: "", storagePath };
  }

  async function loadTemplates(groups) {
    const ids = [...new Set(groups.map((group) => group.templateId))];
    const snapshots = await Promise.all(ids.map((id) => db.collection("certificateTemplates").doc(id).get()));
    const templates = new Map();
    snapshots.forEach((snapshot) => {
      const template = snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
      if (!isTemplateInternallyAvailable(template)) {
        throw new HttpsError("failed-precondition", "Una plantilla seleccionada no existe, está inactiva o no está disponible para solicitudes internas.");
      }
      templates.set(snapshot.id, template);
    });
    return templates;
  }

  function readSigner(snapshot) {
    const signer = snapshot.data();
    const name = String(signer?.name || signer?.displayName || signer?.fullName || signer?.nombre || "").trim();
    if (!isActiveCertificateSigner(signer) || !name) return null;
    return {
      id: snapshot.id,
      name,
      role: String(signer.role || signer.position || signer.title || signer.cargo || "").trim(),
      type: normalizeCertificateSignerType(signer),
      campus: signer.campus || "",
      signatureUrl: String(signer.signatureUrl || ""),
      signatureDataUrl: String(signer.signatureDataUrl || ""),
      signatureStoragePath: String(signer.signatureStoragePath || signer.storagePath || ""),
    };
  }

  function getConfiguredDefaultSlots(template, signatures = {}) {
    const categories = normalizeSignatureSlotCategories(template.signatureSlotCategories);
    return Object.entries(categories).filter(([slot]) =>
      getTemplateSignatureSlots(template).includes(slot)
      && template.positions?.[slot]?.active !== false
      && (signatures[slot]?.mode ?? "default") === "default"
    );
  }

  async function loadDefaultSigners(categories) {
    if (!categories.length) return [];
    const snapshot = await db.collection("certificateSigners").where("type", "in", [...new Set(categories)]).get();
    return snapshot.docs.map(readSigner).filter(Boolean);
  }

  async function loadSigners(groups) {
    const ids = new Set();
    groups.forEach((group) => Object.values(group.signatures).forEach((item) => item.mode === "registered" && ids.add(item.signerId)));
    const signers = await Promise.all([...ids].map(async (id) => {
      const signer = readSigner(await db.collection("certificateSigners").doc(id).get());
      if (!signer) {
        throw new HttpsError("failed-precondition", "Una firma registrada no existe o no está activa.");
      }
      return [id, signer];
    }));
    return new Map(signers);
  }

  async function snapshotRegisteredSigner(signer, requestId, groupId, slot, requireImage = false) {
    const copy = await snapshotImage(
      { dataUrl: signer.signatureDataUrl, storagePath: signer.signatureStoragePath },
      `${STORAGE_ROOT}/requests/${requestId}/signatures/${groupId}-${slot}`
    );
    if (requireImage && !copy.dataUrl && !copy.storagePath && !signer.signatureUrl) {
      throw new HttpsError("failed-precondition", `La imagen del firmante predeterminado del espacio «${slot}» no está disponible.`);
    }
    return {
      mode: "registered",
      signerId: signer.id,
      name: signer.name,
      role: signer.role,
      signatureUrl: copy.dataUrl || copy.storagePath ? "" : signer.signatureUrl,
      signatureDataUrl: copy.dataUrl,
      signatureStoragePath: copy.storagePath,
    };
  }

  async function resolveDefaultSignatures(template, signatures, candidates, campus, requestId, groupId) {
    return Object.fromEntries(await Promise.all(getConfiguredDefaultSlots(template, signatures).map(async ([slot, category]) => {
      const signer = findDefaultCertificateSigner(candidates, category, campus);
      if (!signer) {
        throw new HttpsError("failed-precondition", `No se pudo determinar la firma de la categoría «${getSignerCategoryLabel(category)}» en la plantilla «${template.name || "sin nombre"}». Selecciona un firmante registrado en ese espacio.`);
      }
      return [slot, await snapshotRegisteredSigner(signer, requestId, groupId, slot, true)];
    })));
  }

  async function persistDraftSignatures(uid, key, draft) {
    for (const group of draft.groups) {
      for (const [elementKey, item] of Object.entries(group.signatures)) {
        if (item.mode !== "custom" || !item.imageDataUrl) continue;
        const image = parseImageDataUrl(item.imageDataUrl);
        const path = `${STORAGE_ROOT}/drafts/${uid}/${key}/${group.id}-${elementKey}-${sha(image.buffer.toString("base64"), 12)}.${extensionFor(image.contentType)}`;
        await saveImage(path, image.buffer, image.contentType);
        item.imageStoragePath = path;
        item.imageDataUrl = "";
      }
    }
  }

  async function saveDraft(request) {
    const profile = await assertAdmin(request);
    const draft = sanitizeDraft(request.data?.draft, { strict: false });
    const uid = profile.uid;
    const key = draftKey(uid, draft.id);
    const reference = db.collection(DRAFTS).doc(key);
    const existing = await reference.get();
    if (existing.exists && existing.data().ownerUid !== uid) throw new HttpsError("permission-denied", "El borrador pertenece a otro usuario.");
    if (existing.exists && existing.data().status === "submitted") {
      throw new HttpsError("failed-precondition", "El borrador ya fue enviado a Imprenta.");
    }
    await persistDraftSignatures(uid, key, draft);
    const recipientCount = draft.groups.reduce((sum, group) => sum + group.recipients.length, 0);
    const document = {
      ownerUid: uid,
      ownerName: actorOf(profile).name,
      draftId: draft.id,
      status: "draft",
      title: draft.title,
      groupCount: draft.groups.length,
      recipientCount,
      draft,
      updatedAt: serverTimestamp(),
      ...(existing.exists ? {} : { createdAt: serverTimestamp() }),
    };
    if (Buffer.byteLength(JSON.stringify(draft), "utf8") > MAX_DOCUMENT_BYTES) invalid("El borrador es demasiado grande.");
    await db.runTransaction(async (transaction) => {
      const latest = await transaction.get(reference);
      if (latest.exists && latest.data().status === "submitted") {
        throw new HttpsError("failed-precondition", "El borrador ya fue enviado a Imprenta.");
      }
      transaction.set(reference, data(document), { merge: true });
    });
    return { draft, draftKey: key, groupCount: draft.groups.length, recipientCount };
  }

  async function deleteDraft(request) {
    const profile = await assertAdmin(request);
    const draftId = cleanId(request.data?.draftId, "Identificador del borrador");
    const reference = db.collection(DRAFTS).doc(draftKey(profile.uid, draftId));
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) return { deleted: false };
      if (snapshot.data().status === "submitted") {
        throw new HttpsError("failed-precondition", "El borrador ya fue enviado.");
      }
      transaction.delete(reference);
      return { deleted: true };
    });
  }

  async function snapshotTemplateLayout(requestId, groupId, template) {
    const baseDestination = `${STORAGE_ROOT}/requests/${requestId}/templates/${groupId}`;
    const privateTemplate = template.publicAvailable === false;
    const image = await snapshotImage(
      { dataUrl: template.templateImageDataUrl, storagePath: template.storagePath },
      `${baseDestination}-base`
    );
    const customImages = [];
    const sourceImages = Array.isArray(template.customImages) ? template.customImages : [];
    for (let index = 0; index < sourceImages.length; index += 1) {
      const item = sourceImages[index] || {};
      const copy = await snapshotImage(
        { dataUrl: item.imageDataUrl, storagePath: item.storagePath },
        `${baseDestination}-image-${index}`
      );
      customImages.push({
        ...item,
        file: undefined,
        imageUrl: privateTemplate ? "" : String(item.imageUrl || ""),
        imageDataUrl: copy.dataUrl,
        storagePath: copy.storagePath || (copy.dataUrl ? "" : String(item.storagePath || "")),
      });
    }
    return {
      name: String(template.name || ""),
      level: String(template.level || "No aplica"),
      programName: String(template.programName || ""),
      audience: String(template.audience || ""),
      certificateType: template.certificateType === "Diploma" ? "Diploma" : "Certificado",
      bodyText: String(template.bodyText || ""),
      bodySegments: Array.isArray(template.bodySegments) ? template.bodySegments : [],
      customTexts: Array.isArray(template.customTexts) ? template.customTexts : [],
      customImages,
      positions: template.positions && typeof template.positions === "object" ? template.positions : {},
      positionsVersion: Number(template.positionsVersion || 0),
      ...(template.sheet && typeof template.sheet === "object" ? { sheet: template.sheet } : {}),
      ...(Array.isArray(template.layerOrder) ? { layerOrder: template.layerOrder } : {}),
      ...(template.layerLocks && typeof template.layerLocks === "object" ? { layerLocks: template.layerLocks } : {}),
      backgroundVisible: template.backgroundVisible !== false,
      signatureSlotCategories: normalizeSignatureSlotCategories(template.signatureSlotCategories),
      imageDataUrl: image.dataUrl,
      imageStoragePath: image.storagePath,
    };
  }

  async function buildGroupSnapshot({ requestId, group, order, template, signers, defaultSigners, campus, profileUid, key }) {
    const slots = getTemplateSignatureSlots(template);
    const signatures = {};
    for (const [elementKey, item] of Object.entries(group.signatures)) {
      if (!slots.includes(elementKey)) invalid(`La plantilla no tiene el elemento de firma «${elementKey}».`);
      if (item.mode === "registered") {
        const signer = signers.get(item.signerId);
        if (!signerMatchesTemplateSlot(template, elementKey, signer)) {
          invalid(`El elemento de firma «${elementKey}» exige un firmante de la categoría configurada en la plantilla.`);
        }
        signatures[elementKey] = await snapshotRegisteredSigner(signer, requestId, group.id, elementKey);
      } else if (item.mode === "custom") {
        if (!item.name) invalid(`Firma personalizada «${elementKey}»: indica el nombre del firmante.`);
        let source = { dataUrl: item.imageDataUrl, storagePath: "" };
        if (!item.imageDataUrl && item.imageStoragePath) {
          const owned = `${STORAGE_ROOT}/drafts/${profileUid}/${key}/`;
          if (!item.imageStoragePath.startsWith(owned)) invalid("La imagen de la firma personalizada no pertenece a este borrador.");
          source = { dataUrl: "", storagePath: item.imageStoragePath };
        }
        if (source.dataUrl) parseImageDataUrl(source.dataUrl);
        const copy = await snapshotImage(source, `${STORAGE_ROOT}/requests/${requestId}/signatures/${group.id}-${elementKey}`);
        if (!copy.dataUrl && !copy.storagePath) invalid(`Firma personalizada «${elementKey}»: falta la imagen.`);
        signatures[elementKey] = {
          mode: "custom",
          signerId: "",
          name: item.name,
          role: item.role,
          signatureUrl: "",
          signatureDataUrl: copy.dataUrl,
          signatureStoragePath: copy.storagePath,
        };
      } else {
        signatures[elementKey] = { mode: item.mode, signerId: "", name: "", role: "", signatureUrl: "", signatureDataUrl: "", signatureStoragePath: "" };
      }
    }
    Object.assign(signatures, await resolveDefaultSignatures(template, group.signatures, defaultSigners, campus, requestId, group.id));
    const snapshot = {
      groupId: group.id,
      requestId,
      order,
      templateId: template.id,
      templateVersion: typeof template.updatedAt?.toMillis === "function" ? template.updatedAt.toMillis() : 0,
      issueDate: group.issueDate,
      deliveryType: group.deliveryType,
      fields: group.fields,
      allowDuplicateNames: group.allowDuplicateNames,
      recipientCount: group.recipients.length,
      signatureSlots: slots,
      signatures,
      template: await snapshotTemplateLayout(requestId, group.id, template),
    };
    snapshot.templateHash = sha(JSON.stringify({ ...snapshot.template, imageDataUrl: sha(snapshot.template.imageDataUrl) }), 16);
    const cleaned = data(snapshot);
    if (Buffer.byteLength(JSON.stringify(cleaned), "utf8") > MAX_DOCUMENT_BYTES) {
      throw new HttpsError("failed-precondition", "La configuración de una plantilla excede el tamaño permitido para la solicitud.");
    }
    return { ...cleaned, createdAt: serverTimestamp() };
  }

  async function submit(request) {
    const profile = await assertAdmin(request);
    const actor = actorOf(profile);
    const draft = sanitizeDraft(request.data?.draft, { strict: true });
    const requestId = internalRequestId(actor.uid, draft.id);
    const key = draftKey(actor.uid, draft.id);
    const requestRef = db.collection("printRequests").doc(requestId);
    const draftRef = db.collection(DRAFTS).doc(key);

    const existing = await requestRef.get();
    const respond = (snapshotData, duplicate) => ({
      requestId,
      folio: String(snapshotData.folio || ""),
      groupCount: snapshotData.internalCertificateSummary?.groupCount || 0,
      documentCount: snapshotData.requestedQuantity || 0,
      duplicate,
    });
    const groupCollection = requestRef.collection("certificateGroups");
    if (existing.exists) {
      if (existing.data().createdByUid !== actor.uid) throw new HttpsError("permission-denied", "La solicitud pertenece a otro usuario.");
      return respond(existing.data(), true);
    }

    const [templates, signers] = await Promise.all([loadTemplates(draft.groups), loadSigners(draft.groups)]);
    const defaultSigners = await loadDefaultSigners(draft.groups.flatMap((group) =>
      getConfiguredDefaultSlots(templates.get(group.templateId), group.signatures).map(([, category]) => category)
    ));
    await persistDraftSignatures(actor.uid, key, draft);

    const snapshots = [];
    const students = [];
    for (let index = 0; index < draft.groups.length; index += 1) {
      const group = draft.groups[index];
      const template = templates.get(group.templateId);
      snapshots.push(await buildGroupSnapshot({ requestId, group, order: index, template, signers, defaultSigners, campus: draft.campus, profileUid: actor.uid, key }));
      group.recipients.forEach((recipient) => students.push(buildStudent({ requestId, group, recipient, template })));
    }

    const totals = summarizeStudents(students);
    const uniqueRecipients = new Set(students.map((student) => normalizeNameKey(student.name))).size;
    const requestType = resolveRequestType(templates, draft.groups);
    const payload = {
      folio: internalRequestFolio(requestId, draft.requestDate),
      requestKind: "internal-certificates",
      internalCertificateRequest: true,
      requestSource: "internal-certificates",
      publicTrackingEnabled: false,
      productId: "",
      productName: draft.title,
      title: draft.title,
      requestType,
      requesterName: draft.requesterName,
      requesterArea: draft.department || "Imprenta",
      campus: draft.campus || "Sin plantel",
      priority: draft.priority,
      requestedQuantity: students.length,
      deliveredQuantity: 0,
      status: "Solicitud recibida",
      statusLabel: "Solicitud recibida",
      requestDate: draft.requestDate,
      dueDate: draft.dueDate,
      requestedDeliveryDate: draft.dueDate,
      certificateIssueDate: draft.issueDate,
      notes: draft.notes,
      level: "No aplica",
      group: "Certificados y reconocimientos internos",
      teacherName: "Varios",
      schedule: "No aplica",
      ...totals,
      students,
      internalDraftId: draft.id,
      internalCertificateSummary: {
        groupCount: draft.groups.length,
        templateCount: new Set(draft.groups.map((group) => group.templateId)).size,
        documentCount: students.length,
        uniqueRecipientCount: uniqueRecipients,
        groups: snapshots.map((snapshot) => ({
          groupId: snapshot.groupId,
          order: snapshot.order,
          templateId: snapshot.templateId,
          templateName: snapshot.template.name,
          certificateType: snapshot.template.certificateType,
          recipientCount: snapshot.recipientCount,
          issueDate: snapshot.issueDate,
          sheet: snapshot.template.sheet || null,
        })),
      },
      createdBy: "internal-certificates",
      createdByUid: actor.uid,
      createdByName: actor.name,
      createdByEmail: actor.email,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedByEmail: actor.email,
    };
    if (Buffer.byteLength(JSON.stringify(data(payload)), "utf8") > MAX_DOCUMENT_BYTES) {
      throw new HttpsError("failed-precondition", "La solicitud excede el tamaño permitido.");
    }

    const logRef = db.collection("printshopLogs").doc();
    const result = await createAssignedPrintRequest(db, payload, {
      createdAt: new Date(),
      configuredIds: getPrintshopAssignmentIds(),
      fieldValue: FieldValue,
      idempotent: true,
      requestId,
      writeRelatedDocuments(transaction) {
        snapshots.forEach((snapshot) => transaction.create(groupCollection.doc(snapshot.groupId), snapshot));
        transaction.set(draftRef, data({
          ownerUid: actor.uid,
          ownerName: actor.name,
          draftId: draft.id,
          status: "submitted",
          title: draft.title,
          requestId,
          updatedAt: serverTimestamp(),
        }), { merge: true });
        transaction.set(logRef, data({
          type: "INTERNAL_CERTIFICATE_REQUEST_SUBMITTED",
          module: "certificates",
          title: "Solicitud interna de certificados enviada",
          description: `${actor.name} envió «${draft.title}» con ${draft.groups.length} grupo(s) y ${students.length} documento(s).`,
          referenceType: "printRequest",
          referenceId: requestId,
          requestId,
          requestFolio: payload.folio,
          productName: draft.title,
          performedByUid: actor.uid,
          performedByName: actor.name,
          performedByEmail: actor.email,
          createdAt: serverTimestamp(),
        }));
      },
    });
    return respond(result.requestData, Boolean(result.duplicate));
  }

  function buildCertificateRecord({ requestId, requestData, group, student, folio, validationCode, certificateId, actor }) {
    const template = group.template || {};
    const issueYear = String(student.issueDate || requestData.certificateIssueDate || "").slice(0, 4) || String(new Date().getFullYear());
    const principal = group.signatures?.principalSignature;
    const teacher = group.signatures?.teacherSignature;
    return {
      folio,
      validationCode,
      validationUrl: buildValidationUrl(validationCode),
      studentId: student.id,
      studentName: student.name,
      studentDeliveryType: student.deliveryType || "Impreso",
      campus: String(requestData.campus || "Sin plantel"),
      group: String(requestData.group || ""),
      requestId,
      requestFolio: String(requestData.folio || ""),
      groupId: group.groupId,
      generationMode: "request",
      generationStatus: "pending",
      active: true,
      deleted: false,
      internalCertificate: true,
      requestType: template.certificateType || requestData.requestType || "Certificado",
      productId: "",
      productName: student.fields?.title || String(requestData.productName || ""),
      responsibleUid: String(requestData.responsibleUid || requestData.assignedUserId || ""),
      responsibleName: String(requestData.responsibleName || requestData.assignedUserName || ""),
      responsibleEmail: String(requestData.responsibleEmail || ""),
      level: student.fields?.level || template.level || "No aplica",
      programName: student.fields?.program || template.programName || "",
      templateId: group.templateId,
      templateName: template.name || "",
      issueDate: student.issueDate,
      issueYear,
      generatedYear: issueYear,
      principalName: principal?.name || "",
      teacherName: teacher?.name || "",
      status: "Pendiente",
      pdfFileName: "",
      pdfStoragePath: "",
      generatedAt: new Date(),
      generatedByUid: actor.uid,
      generatedByName: actor.name,
      generatedByEmail: actor.email,
      updatedAt: new Date(),
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedByEmail: actor.email,
      certificateId,
    };
  }

  async function addRecipients(request) {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión para agregar destinatarios.");
    const requestId = cleanId(request.data?.requestId, "Solicitud");
    const groupId = cleanId(request.data?.groupId, "Grupo");
    const operationId = cleanId(request.data?.operationId, "Operación");
    const input = request.data?.recipients;
    if (!Array.isArray(input) || !input.length || input.length > MAX_RECIPIENTS_PER_GROUP) {
      invalid(`Indica entre 1 y ${MAX_RECIPIENTS_PER_GROUP} destinatarios.`);
    }
    const recipients = input.map((item) => ({
      id: cleanId(item?.id, "Destinatario"),
      name: cleanName(item?.name, "Nombre"),
      deliveryType: normalizeDeliveryType(item?.deliveryType),
      fields: {},
    }));
    if (new Set(recipients.map((item) => item.id)).size !== recipients.length) invalid("Hay identificadores repetidos.");
    const allowDuplicate = request.data?.allowDuplicate === true;
    const fingerprint = sha(JSON.stringify({ groupId, recipients }));
    const requestRef = db.collection("printRequests").doc(requestId);
    const groupRef = requestRef.collection("certificateGroups").doc(groupId);
    const operationRef = requestRef.collection("recipientAdditions").doc(operationId);
    const auditRef = db.collection("printshopLogs").doc();

    return db.runTransaction(async (transaction) => {
      const [snapshot, groupSnapshot, operation] = await transaction.getAll(requestRef, groupRef, operationRef);
      const current = snapshot.data();
      const group = groupSnapshot.data();
      if (current?.internalCertificateRequest !== true || !group) {
        throw new HttpsError("not-found", "No se encontró el grupo de esta solicitud interna.");
      }
      const actor = await assertActor(db, requestId, current, request.auth);
      if (operation.exists) {
        const committed = operation.data();
        if (committed.fingerprint !== fingerprint) throw new HttpsError("already-exists", "La operación ya se usó con otros destinatarios.");
        return { studentIds: committed.studentIds };
      }
      if (current.status === "Cancelada") throw new HttpsError("failed-precondition", "La solicitud está cancelada.");
      const previous = current.students || [];
      const groupRoster = previous.filter((student) => student.groupId === groupId);
      const existingIds = new Set(previous.map((student) => student.id));
      const namesInGroup = new Set(groupRoster.map((student) => normalizeNameKey(student.name)));
      const added = recipients.map((recipient) => {
        const nameKey = normalizeNameKey(recipient.name);
        if (!allowDuplicate && namesInGroup.has(nameKey)) {
          throw new HttpsError("failed-precondition", `«${recipient.name}» ya aparece en el grupo.`, { duplicateName: true });
        }
        namesInGroup.add(nameKey);
        const student = buildStudent({
          requestId, group: { ...group, id: groupId }, recipient, template: group.template,
        });
        if (existingIds.has(student.id)) invalid("El identificador ya está en uso.");
        return { ...student, deliveryType: recipient.deliveryType };
      });
      const students = [...previous, ...added];
      if (students.length > MAX_RECIPIENTS_TOTAL || groupRoster.length + added.length > MAX_RECIPIENTS_PER_GROUP) {
        throw new HttpsError("failed-precondition", "La solicitud o el grupo alcanzó su límite de destinatarios.");
      }
      const summary = current.internalCertificateSummary || {};
      const groups = (summary.groups || []).filter((item) => item.groupId !== groupId);
      groups.push({
        groupId, order: group.order, templateId: group.templateId, templateName: group.template.name,
        certificateType: group.template.certificateType, recipientCount: groupRoster.length + added.length,
        issueDate: group.issueDate, sheet: group.template.sheet || null,
      });
      groups.sort((first, second) => first.order - second.order);
      const updates = {
        students,
        ...summarizeStudents(students),
        requestedQuantity: students.length,
        certificateRosterRevision: Number(current.certificateRosterRevision || 0) + 1,
        internalCertificateSummary: {
          ...summary, groups, groupCount: groups.length, templateCount: new Set(groups.map((item) => item.templateId)).size,
          documentCount: students.length, uniqueRecipientCount: new Set(students.map((student) => normalizeNameKey(student.name))).size,
        },
        updatedAt: serverTimestamp(), updatedByUid: actor.uid, updatedByName: actor.name, updatedByEmail: actor.email,
      };
      if (Buffer.byteLength(JSON.stringify(data({ ...current, ...updates })), "utf8") > MAX_DOCUMENT_BYTES) {
        throw new HttpsError("failed-precondition", "La solicitud excede el tamaño permitido.");
      }
      const studentIds = added.map((student) => student.id);
      transaction.update(requestRef, data(updates));
      transaction.create(operationRef, { fingerprint, studentIds, createdAt: serverTimestamp() });
      transaction.create(auditRef, data({
        type: "INTERNAL_CERTIFICATE_RECIPIENTS_ADDED", module: "certificates",
        title: "Destinatarios agregados", description: `Se agregaron ${added.length} destinatario(s) al grupo «${group.template.name}».`,
        referenceType: "request", referenceId: requestId, requestId, requestFolio: current.folio || "",
        performedByUid: actor.uid, performedByName: actor.name, performedByEmail: actor.email, createdAt: serverTimestamp(),
      }));
      return { studentIds };
    });
  }

  async function refreshGroupLayout(request) {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión para actualizar la plantilla.");
    const requestId = cleanId(request.data?.requestId, "Solicitud");
    const groupId = cleanId(request.data?.groupId, "Grupo");
    const requestRef = db.collection("printRequests").doc(requestId);
    const groupRef = requestRef.collection("certificateGroups").doc(groupId);
    const initial = (await requestRef.get()).data();
    if (initial?.internalCertificateRequest !== true) throw new HttpsError("not-found", "No se encontró la solicitud interna.");
    const actor = await assertActor(db, requestId, initial, request.auth);
    const groupSnapshot = await groupRef.get();
    const group = groupSnapshot.data();
    if (!group) throw new HttpsError("not-found", "No se encontró el grupo de la solicitud.");
    const templateId = group.templateId;
    const templateRef = db.collection("certificateTemplates").doc(templateId);
    const template = await templateRef.get();
    if (!isTemplateInternallyAvailable(template.data())) {
      throw new HttpsError("failed-precondition", "La plantilla original debe estar activa y disponible para solicitudes internas.");
    }
    const updated = await snapshotTemplateLayout(requestId, groupId, template.data());
    const signatureSlots = [...new Set([...getTemplateSignatureSlots(template.data()), ...Object.keys(group.signatures || {})])];
    // La reemisión explícita puede resolver los defaults que quedaron vacíos antes de la corrección.
    const defaultSigners = await loadDefaultSigners(getConfiguredDefaultSlots(template.data(), group.signatures).map(([, category]) => category));
    const repairedSignatures = await resolveDefaultSignatures(template.data(), group.signatures, defaultSigners, initial.campus, requestId, groupId);
    const repairedDefaults = Object.keys(repairedSignatures).length > 0;
    // Las firmas que ya tienen un firmante o se eligieron manualmente conservan su snapshot.
    const nextTemplate = {
      ...updated,
      name: group.template.name,
      level: group.template.level,
      programName: group.template.programName,
      audience: group.template.audience,
      certificateType: group.template.certificateType,
    };
    const templateHash = sha(JSON.stringify({ ...nextTemplate, imageDataUrl: sha(nextTemplate.imageDataUrl) }), 16);
    const logRef = db.collection("printshopLogs").doc();

    return db.runTransaction(async (transaction) => {
      const [currentRequest, currentGroup, currentTemplate] = await Promise.all([
        transaction.get(requestRef), transaction.get(groupRef), transaction.get(templateRef),
      ]);
      const requestData = currentRequest.data();
      const previous = currentGroup.data();
      if (!requestData || !previous) throw new HttpsError("not-found", "La solicitud o el grupo ya no existen.");
      await assertActor(db, requestId, requestData, request.auth);
      if (["Cancelada", "Entregada"].includes(requestData.status)) {
        throw new HttpsError("failed-precondition", "Solo se puede actualizar la plantilla de una solicitud abierta.");
      }
      if (!currentTemplate.updateTime?.isEqual(template.updateTime)) {
        throw new HttpsError("aborted", "La plantilla cambió durante la actualización. Vuelve a intentarlo.");
      }
      if (repairedDefaults && !currentGroup.updateTime?.isEqual(groupSnapshot.updateTime)) {
        throw new HttpsError("aborted", "El grupo cambió durante la actualización. Vuelve a intentarlo.");
      }
      const revision = Number(previous.layoutRevision || 0);
      if (!repairedDefaults && previous.templateHash === templateHash) return { revision, changed: false };
      const nextGroup = data({
        ...previous,
        template: nextTemplate,
        templateHash,
        signatures: { ...previous.signatures, ...repairedSignatures },
        signatureSlots,
        templateVersion: template.data().updatedAt?.toMillis?.() || 0,
        layoutRevision: revision + 1,
      });
      if (Buffer.byteLength(JSON.stringify(nextGroup), "utf8") > MAX_DOCUMENT_BYTES) {
        throw new HttpsError("failed-precondition", "La configuración de la plantilla excede el tamaño permitido.");
      }
      transaction.create(groupRef.collection("layoutRevisions").doc(String(revision)), previous);
      transaction.set(groupRef, { ...nextGroup, layoutUpdatedAt: serverTimestamp() });
      transaction.create(logRef, data({
        type: "INTERNAL_CERTIFICATE_LAYOUT_UPDATED",
        module: "certificates",
        title: "Plantilla actualizada para reemisión",
        description: `Se actualizó el diseño del grupo «${nextTemplate.name}» para la solicitud ${requestData.folio || requestId}.`,
        referenceType: "request",
        referenceId: requestId,
        requestId,
        requestFolio: requestData.folio || "",
        groupId,
        layoutRevision: revision + 1,
        performedByUid: actor.uid,
        performedByName: actor.name,
        performedByEmail: actor.email,
        createdAt: serverTimestamp(),
      }));
      return { revision: revision + 1, changed: true };
    });
  }

  /**
   * Reserva folios, códigos de validación y registros para los documentos pendientes.
   * Idempotente: un alumno con folio nunca se vuelve a numerar; los lotes fallidos pueden reintentarse.
   */
  async function generateFolios(request) {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión para generar folios.");
    const requestId = cleanId(request.data?.requestId, "Solicitud");
    const groupFilter = request.data?.groupId ? cleanId(request.data.groupId, "Grupo") : "";
    const studentFilter = Array.isArray(request.data?.studentIds)
      ? new Set(request.data.studentIds.map((id) => cleanId(id, "Documento")))
      : null;
    const requestRef = db.collection("printRequests").doc(requestId);
    const initial = await requestRef.get();
    if (!initial.exists || initial.data().internalCertificateRequest !== true) {
      throw new HttpsError("not-found", "No se encontró la solicitud interna.");
    }
    const actor = await assertActor(db, requestId, initial.data(), request.auth);
    const groupSnapshots = await requestRef.collection("certificateGroups").get();
    const groups = new Map(groupSnapshots.docs.map((snapshot) => [snapshot.id, snapshot.data()]));

    const pendingIds = (initial.data().students || [])
      .filter((student) => !student.certificateFolio)
      .filter((student) => !groupFilter || student.groupId === groupFilter)
      .filter((student) => !studentFilter || studentFilter.has(student.id))
      .map((student) => student.id);
    const alreadyAssigned = (initial.data().students || []).length - pendingIds.length;
    const assigned = [];
    const failed = [];

    for (let offset = 0; offset < pendingIds.length; offset += FOLIO_CHUNK_SIZE) {
      const chunk = new Set(pendingIds.slice(offset, offset + FOLIO_CHUNK_SIZE));
      try {
        const done = await db.runTransaction(async (transaction) => {
          const requestSnapshot = await transaction.get(requestRef);
          const requestData = requestSnapshot.data();
          const batchRef = db.collection("certificateHistoryBatches").doc(requestId);
          const batchSnapshot = await transaction.get(batchRef);
          const students = requestData.students || [];
          let sequence = Math.max(Number(requestData.certificateFolioSequence || 0), students.reduce((max, item) => {
            const match = String(item.certificateFolio || "").match(/-(\d{3,})$/);
            return Math.max(max, match ? Number(match[1]) : 0);
          }, 0));
          const created = [];
          const nextStudents = students.map((student) => {
            if (!chunk.has(student.id) || student.certificateFolio) return student;
            const group = groups.get(student.groupId);
            if (!group) throw new HttpsError("failed-precondition", "Falta la configuración de un grupo de la solicitud.");
            sequence += 1;
            const folio = buildFolio(requestId, {
              ...requestData,
              requestType: group.template?.certificateType || requestData.requestType,
              level: [student.fields?.level, group.template?.level].find((value) => value && value !== "No aplica") || "NA",
              certificateIssueDate: student.issueDate,
            }, sequence);
            const validationCode = `${folio}-${randomBytes(12).toString("hex").toUpperCase()}`;
            const certificateId = student.certificateId || certificateIdFor(requestId, student.id);
            const next = {
              ...student,
              certificateId,
              certificateRecordId: certificateId,
              certificateFolio: folio,
              folio,
              validationCode,
              validationUrl: buildValidationUrl(validationCode),
              generationStatus: "pending",
            };
            created.push({ student: next, group, folio, validationCode, certificateId });
            return next;
          });
          if (created.length === 0) return [];
          const previousIds = Array.isArray(batchSnapshot.data()?.certificateIds) ? batchSnapshot.data().certificateIds : [];
          const certificateIds = [...new Set([...previousIds, ...created.map((item) => item.certificateId)])];
          created.forEach(({ student, group, folio, validationCode, certificateId }) => {
            const record = buildCertificateRecord({ requestId, requestData, group, student, folio, validationCode, certificateId, actor });
            transaction.set(db.collection("generatedCertificates").doc(certificateId), data(record), { merge: true });
            transaction.set(db.collection("publicCertificateValidations").doc(validationCode), data({
              validationCode,
              folio,
              validationUrl: student.validationUrl,
              studentName: student.name,
              level: record.level,
              programName: record.programName,
              requestType: record.requestType,
              productName: record.productName,
              templateName: record.templateName,
              issueDate: record.issueDate,
              issueYear: record.issueYear,
              campus: record.campus,
              teacherName: record.teacherName,
              status: "Pendiente",
              generationStatus: "pending",
              internalCertificate: true,
              active: true,
              deleted: false,
              institution: "Active English School",
              requestId,
              generationMode: "request",
              updatedAt: serverTimestamp(),
            }), { merge: true });
            transaction.create(db.collection("certificateFolioReservations").doc(folio.replace(/[^a-zA-Z0-9_-]/g, "-")), data({
              folio,
              requestId,
              studentId: student.id,
              certificateId,
              createdAt: serverTimestamp(),
            }));
          });
          transaction.update(requestRef, data({
            students: nextStudents,
            certificateFolioSequence: sequence,
            ...(["Solicitud recibida", "Datos incompletos", "En revisión", "Aprobada"].includes(requestData.status) ? {
              status: "En producción",
              statusLabel: "En producción",
              productionStartedAt: requestData.productionStartedAt || serverTimestamp(),
            } : {}),
            updatedAt: serverTimestamp(),
            updatedByUid: actor.uid,
            updatedByName: actor.name,
            updatedByEmail: actor.email,
          }));
          transaction.set(batchRef, data({
            requestId,
            loteId: requestId,
            requestFolio: String(requestData.folio || ""),
            certificateIds,
            certificateCount: certificateIds.length,
            status: "Generado",
            updatedAt: serverTimestamp(),
            updatedByUid: actor.uid,
            updatedByName: actor.name,
            updatedByEmail: actor.email,
          }), { merge: true });
          return created.map((item) => ({ studentId: item.student.id, folio: item.folio, validationCode: item.validationCode, certificateId: item.certificateId }));
        });
        assigned.push(...done);
      } catch (error) {
        logger.error("internal-certificate-folios", { requestId, code: error?.code || "unknown", message: error?.message || String(error) });
        chunk.forEach((studentId) => failed.push({ studentId, message: "No se pudieron asignar los folios de este lote; vuelve a intentarlo." }));
      }
    }
    if (assigned.length > 0) {
      await db.collection("printshopLogs").doc().set(data({
        type: "INTERNAL_CERTIFICATE_FOLIOS_ASSIGNED",
        module: "certificates",
        title: "Folios asignados",
        description: `Se asignaron ${assigned.length} folio(s) a la solicitud ${initial.data().folio || requestId}.`,
        referenceType: "printRequest",
        referenceId: requestId,
        requestId,
        requestFolio: String(initial.data().folio || ""),
        performedByUid: actor.uid,
        performedByName: actor.name,
        performedByEmail: actor.email,
        createdAt: serverTimestamp(),
      }));
    }
    return { requestId, assigned, alreadyAssigned, failed, pendingCount: failed.length };
  }

  return { saveDraft, deleteDraft, submit, generateFolios, refreshGroupLayout, addRecipients };
}

module.exports = {
  DRAFTS,
  MAX_GROUPS,
  MAX_RECIPIENTS_PER_GROUP,
  MAX_RECIPIENTS_TOTAL,
  STORAGE_ROOT,
  certificateIdFor,
  createInternalCertificateHandlers,
  draftKey,
  getTemplateSignatureSlots,
  internalRequestFolio,
  internalRequestId,
  isTemplateInternallyAvailable,
  isTemplatePubliclyAvailable,
  normalizeNameKey,
  parseImageDataUrl,
  sanitizeDraft,
  signerMatchesTemplateSlot,
  studentIdFor,
};
