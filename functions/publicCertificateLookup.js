const { HttpsError } = require("firebase-functions/v2/https");

const LOOKUP_LIMIT = 20;

function isInternalRequest(data) {
  return data?.internalCertificateRequest === true || data?.requestSource === "internal-certificate";
}

function getPriority(record) {
  const status = String(record?.status || "").trim().toLowerCase();
  if (record.deleted === true || record.active === false || ["eliminado", "anulado", "revocado"].includes(status)) {
    return 4;
  }
  if (status === "cancelado") return 3;
  if (status === "entregado") return 2;
  return 1;
}

function sanitizeDocumentId(code) {
  return code.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 140);
}

async function findPublicCertificate(db, rawCode) {
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!code || code.length > 180 || /[\r\n]/.test(code)) {
    throw new HttpsError("invalid-argument", "Indica un folio o código de validación válido.");
  }

  const collection = db.collection("publicCertificateValidations");
  const identifiers = [...new Set([code, sanitizeDocumentId(code)])].filter((id) =>
    id && !id.includes("/") && id !== "." && id !== ".."
  );
  const reports = await Promise.all([
    ...identifiers.map((id) => collection.doc(id).get()),
    collection.where("validationCode", "==", code).limit(LOOKUP_LIMIT).get(),
    collection.where("folio", "==", code).limit(LOOKUP_LIMIT).get(),
  ]);
  const matches = new Map();
  for (const report of reports) {
    for (const document of report.docs || (report.exists ? [report] : [])) {
      matches.set(document.id, document.data());
    }
  }

  const candidates = [...matches.values()]
    .filter((record) => record.generationStatus !== "pending")
    .sort((first, second) => getPriority(second) - getPriority(first));
  const parentIds = [...new Set(candidates.map((record) => record.requestId))]
    .filter((id) => typeof id === "string" && id && !id.includes("/"));
  const parents = parentIds.length
    ? await db.getAll(...parentIds.map((id) => db.collection("printRequests").doc(id)))
    : [];
  const internalIds = new Set(parents.filter((document) => isInternalRequest(document.data())).map((document) => document.id));

  for (const record of candidates) {
    const internal = record.internalCertificate === true || isInternalRequest(record) || internalIds.has(record.requestId);
    if (internal && code !== record.validationCode) continue;

    return {
      validationCode: record.validationCode,
      folio: record.folio,
      studentName: record.studentName,
      level: record.level,
      programName: record.programName,
      ...(internal ? {} : { productName: record.productName, campus: record.campus }),
      issueDate: record.issueDate,
      institution: record.institution,
      status: record.status,
      active: record.active,
      deleted: record.deleted,
    };
  }

  return null;
}

module.exports = { findPublicCertificate };
