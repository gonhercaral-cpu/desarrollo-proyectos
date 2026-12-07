import { getCertificatePage } from "./certificatePage.js";

export const INTERNAL_CERTIFICATE_REQUEST_KIND = "internal-certificates";

// La versión inicial tenía el desajuste de línea base del exportador.
export const INTERNAL_CERTIFICATE_PDF_RENDER_VERSION = 1;

export function needsInternalCertificatePdfRefresh(student, layoutRevision, hasPdf) {
  if (Number(student?.internalLayoutRevision || 0) < Number(layoutRevision || 0)) return true;
  return hasPdf && Number(student?.internalPdfRenderVersion || 0) < INTERNAL_CERTIFICATE_PDF_RENDER_VERSION;
}

// Slots con campos planos heredados por el motor de render actual (principal*/teacher*).
const LEGACY_SIGNATURE_SLOTS = {
  principalSignature: "principal",
  teacherSignature: "teacher",
};

export function isInternalCertificateRequest(request) {
  return request?.internalCertificateRequest === true || request?.requestKind === INTERNAL_CERTIFICATE_REQUEST_KIND;
}

export function indexInternalGroups(groups = []) {
  return new Map((groups || []).filter((group) => group?.groupId).map((group) => [group.groupId, group]));
}

export function getStudentsOfGroup(request, groupId) {
  return (request?.students || []).filter((student) => student?.groupId === groupId);
}

/** Clave de impresión por hoja física (ancho x alto en pt) de la plantilla del grupo. */
export function getInternalGroupPrintFormat(group) {
  const page = getCertificatePage(group?.template?.sheet || null);
  return {
    key: `${Math.round(page.widthPt)}x${Math.round(page.heightPt)}-${page.orientation}`,
    page,
  };
}

/** Agrupa alumnos por `sheet` (tamaño+orientación), `template` o `group` conservando orden estable. */
export function groupInternalStudentsForPrint(request, groups, by = "sheet") {
  const index = indexInternalGroups(groups);
  const buckets = new Map();
  (request?.students || []).forEach((student) => {
    const group = index.get(student.groupId);
    if (!group) return;
    const key = by === "template"
      ? `template:${group.templateId}`
      : by === "group"
        ? `group:${group.groupId}`
        : `sheet:${getInternalGroupPrintFormat(group).key}`;
    if (!buckets.has(key)) buckets.set(key, { key, groupIds: new Set(), students: [] });
    const bucket = buckets.get(key);
    bucket.groupIds.add(group.groupId);
    bucket.students.push(student);
  });
  return [...buckets.values()].map((bucket) => ({ ...bucket, groupIds: [...bucket.groupIds] }));
}

function signerFields(prefix, signature) {
  if (!signature || signature.mode === "none" || signature.mode === "default") {
    return {
      [`${prefix}SignerId`]: "",
      [`${prefix}SignerName`]: "",
      [`${prefix}SignerRole`]: "",
      [`${prefix}SignatureUrl`]: "",
      [`${prefix}SignatureDataUrl`]: "",
    };
  }
  return {
    [`${prefix}SignerId`]: signature.signerId || "",
    [`${prefix}SignerName`]: signature.name || "",
    [`${prefix}SignerRole`]: signature.role || "",
    [`${prefix}SignatureUrl`]: signature.signatureUrl || "",
    [`${prefix}SignatureDataUrl`]: signature.signatureDataUrl || "",
  };
}

/**
 * Objeto con la forma de `request` que consume el motor de render actual, resuelto para UN alumno:
 * plantilla/firmas/fecha/campos salen del snapshot de su grupo, no de la plantilla viva ni de otros grupos.
 * `group` debe venir hidratado (ver hydrateInternalGroupAssets) para que existan los data URL de imágenes.
 */
export function resolveInternalCertificateContext(request, student, groups) {
  const group = groups instanceof Map ? groups.get(student?.groupId) : indexInternalGroups(groups).get(student?.groupId);
  if (!group) return null;
  const template = group.template || {};
  const signatures = group.signatures || {};
  const positions = JSON.parse(JSON.stringify(template.positions || {}));
  const extraSignatures = {};
  (group.signatureSlots || []).forEach((slot) => {
    const signature = signatures[slot];
    if (signature?.mode === "none") {
      positions[slot] = { ...positions[slot], active: false };
      const relatedName = slot.replace(/Signature$/, "Name");
      if (relatedName !== slot) positions[relatedName] = { ...positions[relatedName], active: false };
    }
    if (!LEGACY_SIGNATURE_SLOTS[slot] && signature && signature.mode !== "none" && signature.mode !== "default") {
      extraSignatures[slot] = {
        signerId: signature.signerId || "",
        name: signature.name || "",
        role: signature.role || "",
        signatureUrl: signature.signatureUrl || "",
        signatureDataUrl: signature.signatureDataUrl || "",
      };
    }
  });
  const fields = student?.fields || {};
  const expand = (value = "") => String(value)
    .replaceAll("{title}", fields.title || "")
    .replaceAll("{level}", fields.level || template.level || "");
  const expandSegments = (segments = []) => segments.map((segment) => ({ ...segment, text: expand(segment.text) }));
  return {
    ...request,
    ...signerFields("principal", signatures.principalSignature),
    ...signerFields("teacher", signatures.teacherSignature),
    extraSignatures,
    productName: fields.title || template.name || request?.productName || "",
    requestType: template.certificateType || request?.requestType || "Certificado",
    level: fields.level || template.level || "No aplica",
    certificateIssueDate: student?.issueDate || group.issueDate || request?.certificateIssueDate || "",
    certificateTemplateId: group.templateId,
    certificateTemplateName: template.name || "",
    certificateTemplateLevel: template.level || "",
    certificateTemplateProgramName: fields.program || template.programName || "",
    certificateTemplateAudience: template.audience || "",
    certificateTemplateBodyText: expand(template.bodyText),
    certificateTemplateBodySegments: expandSegments(template.bodySegments),
    certificateTemplateCustomTexts: (template.customTexts || []).map((item) => ({
      ...item, segments: expandSegments(item.segments),
    })),
    certificateTemplateCustomImages: template.customImages || [],
    certificateTemplateImageUrl: "",
    certificateTemplateImageDataUrl: template.imageDataUrl || "",
    certificateTemplateStoragePath: template.imageStoragePath || "",
    certificateTemplatePositions: positions,
    certificateTemplatePositionsVersion: template.positionsVersion || 0,
    ...(template.sheet ? { certificateTemplateSheet: template.sheet } : {}),
    ...(template.layerOrder ? { certificateTemplateLayerOrder: template.layerOrder } : {}),
    certificateTemplateBackgroundVisible: template.backgroundVisible !== false,
    internalGroupId: group.groupId,
    internalLayoutRevision: Number(group.layoutRevision || 0),
    internalStudentId: student?.id || "",
    internalFields: { program: fields.program || "", level: fields.level || "", title: fields.title || "" },
  };
}
