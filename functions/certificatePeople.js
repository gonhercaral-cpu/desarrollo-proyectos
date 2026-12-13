function cleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeCertificatePersonText(value) {
  return cleanString(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_/-]+/g, " ")
    .replace(/\s+/g, " ");
}

function normalizeCertificateSignerType(data) {
  const candidates = [
    data?.type,
    data?.signerType,
    data?.category,
    data?.categoria,
    data?.role,
    data?.rol,
    data?.cargo,
  ].map(normalizeCertificatePersonText).filter(Boolean);

  if (candidates.some((value) => /(^|\s)(reception manager|encargad[oa] (de )?recepcion)(\s|$)/.test(value))) {
    return "reception_manager";
  }
  if (candidates.some((value) => /(^|\s)(principal|director|directora)(\s|$)/.test(value))) {
    return "Principal";
  }
  if (candidates.some((value) => /(^|\s)(teacher|maestr[oa]|docente|profesor[ae]?|instructor[ae]?)(\s|$)/.test(value))) {
    return "Teacher";
  }
  return "";
}

const CERTIFICATE_SIGNER_TYPES = ["Principal", "Teacher", "reception_manager"];

// Mantener alineado con src/utils/certificatePeople.js.
function normalizeSignatureSlotCategories(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const result = {};
  Object.entries(source).forEach(([slot, type]) => {
    if (/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(slot) && /Signature$/.test(slot) && CERTIFICATE_SIGNER_TYPES.includes(type)) {
      result[slot] = type;
    }
  });
  return result;
}

function isActiveCertificateSigner(data) {
  if (!data || data.deleted === true || data.isDeleted === true || data.archived === true) {
    return false;
  }

  const activeValues = [data.active, data.isActive, data.activo];
  const hasExplicitActiveValue = activeValues.some((value) => value !== undefined && value !== null);
  if (!hasExplicitActiveValue) return true;

  const activeValue = data.active ?? data.isActive ?? data.activo;
  return activeValue === true || normalizeCertificatePersonText(activeValue) === "activo";
}

function normalizePublicCertificatePerson(id, data) {
  return {
    id: cleanString(id),
    name: cleanString(data?.name || data?.displayName || data?.fullName || data?.nombre),
    type: normalizeCertificateSignerType(data),
    active: isActiveCertificateSigner(data),
  };
}

const PUBLIC_CERTIFICATE_SIGNER_TYPES = ["Principal", "Teacher"];

function buildPublicCertificatePeople(records) {
  const seenIds = new Set();
  const seenNames = new Set();

  return (Array.isArray(records) ? records : [])
    .map((record) => normalizePublicCertificatePerson(record?.id, record))
    .filter((person) => {
      // reception_manager es interno: nunca se expone en el formulario público.
      if (!person.active || !person.id || !person.name || !PUBLIC_CERTIFICATE_SIGNER_TYPES.includes(person.type) || seenIds.has(person.id)) {
        return false;
      }

      const nameKey = `${person.type}:${normalizeCertificatePersonText(person.name)}`;
      if (seenNames.has(nameKey)) return false;

      seenIds.add(person.id);
      seenNames.add(nameKey);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));
}

function findDefaultCertificateSigner(signers, category, campus) {
  const candidates = signers.filter((signer) =>
    signer.type === category && (signer.signatureStoragePath || signer.storagePath || signer.signatureDataUrl || signer.signatureUrl)
  );
  const campusKey = normalizeCertificatePersonText(campus);
  const local = campusKey ? candidates.filter((signer) => normalizeCertificatePersonText(signer.campus) === campusKey) : [];
  const eligible = local.length ? local : candidates;
  return eligible.length === 1 ? eligible[0] : null;
}

function getSignerCategoryLabel(category) {
  return category === "reception_manager" ? "Encargado de recepción" : category;
}

module.exports = {
  findDefaultCertificateSigner,
  getSignerCategoryLabel,
  buildPublicCertificatePeople,
  isActiveCertificateSigner,
  normalizeCertificateSignerType,
  normalizeSignatureSlotCategories,
};
