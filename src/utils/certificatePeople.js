const PRINCIPAL_ALIASES = [
  "principal",
  "director",
  "directora",
  "director academico",
  "directora academica",
  "firmante principal",
  "primary signer",
  "academic director",
];

export const RECEPTION_MANAGER_TYPE = "reception_manager";

const RECEPTION_MANAGER_ALIASES = [
  "reception manager",
  "encargado de recepcion",
  "encargada de recepcion",
  "encargado recepcion",
  "encargada recepcion",
];

const TEACHER_ALIASES = [
  "teacher",
  "maestro",
  "maestra",
  "docente",
  "profesor",
  "profesora",
  "instructor",
  "instructora",
];

export function normalizeCertificatePersonText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("es-MX")
    .replace(/[_/-]+/g, " ")
    .replace(/\s+/g, " ");
}

export function normalizeCertificateSignerType(...values) {
  const candidates = values
    .flat()
    .map(normalizeCertificatePersonText)
    .filter(Boolean);

  // Se evalúa primero: el cargo de recepción no debe caer en Principal/Teacher por palabras sueltas.
  if (candidates.some((value) => RECEPTION_MANAGER_ALIASES.includes(value))) return RECEPTION_MANAGER_TYPE;

  if (candidates.some((value) => PRINCIPAL_ALIASES.includes(value))) return "Principal";
  if (candidates.some((value) => TEACHER_ALIASES.includes(value))) return "Teacher";

  if (candidates.some((value) => /(^|\s)(director|directora|principal)(\s|$)/.test(value))) {
    return "Principal";
  }
  if (candidates.some((value) => /(^|\s)(teacher|maestr[oa]|docente|profesor[ae]?|instructor[ae]?)(\s|$)/.test(value))) {
    return "Teacher";
  }

  return "";
}

export const CERTIFICATE_SIGNER_TYPES = ["Principal", "Teacher", RECEPTION_MANAGER_TYPE];

// Categoría de firmante exigida por espacio de firma de una plantilla (solo solicitudes internas).
// Ausente = comportamiento histórico (sin restricción). Solo se guardan elecciones explícitas.
export function normalizeSignatureSlotCategories(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const result = {};
  Object.entries(source).forEach(([slot, type]) => {
    if (/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(slot) && /Signature$/.test(slot) && CERTIFICATE_SIGNER_TYPES.includes(type)) result[slot] = type;
  });
  return result;
}

/** ¿Puede este firmante ocupar el espacio? Sin categoría configurada, cualquiera (conducta previa). */
export function signerMatchesSlotCategory(signer, category) {
  if (!category) return true;
  return normalizeCertificateSignerType(signer?.type, signer?.category, signer?.signerType) === category;
}

export function getDefaultCertificateSignerRole(type) {
  if (type === "Principal") return "Principal";
  if (type === RECEPTION_MANAGER_TYPE) return "Encargado de recepción";
  return "Teacher";
}

export function getCertificateSignerTypeLabel(type) {
  return type === RECEPTION_MANAGER_TYPE ? "Encargado de recepción" : String(type || "");
}

export function isActiveCertificatePerson(person) {
  const activeValue = person?.active ?? person?.isActive ?? person?.activo;
  const active = activeValue === true || normalizeCertificatePersonText(activeValue) === "activo";
  return active && person?.deleted !== true && person?.isDeleted !== true && person?.archived !== true;
}

export function normalizeCertificatePersonRecord(person = {}) {
  const type = normalizeCertificateSignerType(
    person?.type,
    person?.category,
    person?.categoria,
    person?.signerType,
    person?.role,
    person?.rol,
    person?.cargo
  );

  return {
    id: String(person?.sourceId || person?.id || "").trim(),
    projectionId: String(person?.id || "").trim(),
    name: String(person?.name || person?.displayName || person?.fullName || person?.nombre || "").trim(),
    type,
    active: isActiveCertificatePerson(person),
  };
}

export function buildActiveCertificatePeople(people = []) {
  return dedupeCertificatePeople(
    (Array.isArray(people) ? people : [])
      .map(normalizeCertificatePersonRecord)
      .filter((person) => person.active && person.id && person.name && person.type)
  ).sort((a, b) => a.name.localeCompare(b.name, "es-MX", { sensitivity: "base" }));
}

export function dedupeCertificatePeople(people) {
  const seenIds = new Set();
  const seenNames = new Set();

  return people.filter((person) => {
    const id = String(person?.id || person?.sourceId || "").trim();
    const type = normalizeCertificateSignerType(person?.type, person?.category, person?.role);
    const name = normalizeCertificatePersonText(person?.name);
    if (!id || !type || !name || seenIds.has(id)) return false;

    const nameKey = `${type}:${name}`;
    if (seenNames.has(nameKey)) return false;

    seenIds.add(id);
    seenNames.add(nameKey);
    return true;
  });
}

export function findDefaultCertificateSigner(signers, category, campus) {
  const candidates = signers.filter((signer) =>
    signer.type === category && (signer.signatureStoragePath || signer.storagePath || signer.signatureDataUrl || signer.signatureUrl)
  );
  const campusKey = normalizeCertificatePersonText(campus);
  const local = campusKey ? candidates.filter((signer) => normalizeCertificatePersonText(signer.campus) === campusKey) : [];
  const eligible = local.length ? local : candidates;
  return eligible.length === 1 ? eligible[0] : null;
}
