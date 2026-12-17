const { createHash } = require("crypto");

const AUDIT_COLLECTION = "accessCenterAudit";
const DEVICE_PREFIX = "ac-device-";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value === undefined ? null : value;
}

// Revisión determinista del estado configurado; solo contiene booleanos/null, nunca secretos.
function revisionOf(value) {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex").slice(0, 32);
}

function normalizedRole(user) {
  return typeof user?.role === "string" ? user.role.trim().toLowerCase() : "";
}

function isAdminUser(user) {
  return normalizedRole(user) === "admin";
}

function userName(user) {
  return String(user?.name || user?.displayName || user?.email || "Colaborador").slice(0, 200);
}

// Una fila por cambio, creada dentro de la misma transacción que la concesión.
function stageAudit(tx, db, { moduleId, uid, collaboratorName, actorUid, actorName, key, before, after, origin, now, projectId, projectName }) {
  tx.create(db.collection(AUDIT_COLLECTION).doc(), {
    moduleId, uid, collaboratorName, actorUid, actorName, key,
    ...(projectId ? { projectId, projectName: String(projectName || "").slice(0, 200) } : {}),
    before: before === undefined ? null : before,
    after: after === undefined ? null : after,
    changedAt: now, origin, result: "success",
  });
}

function toIso(value) {
  const date = typeof value?.toDate === "function" ? value.toDate() : value instanceof Date ? value : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : "";
}

module.exports = { AUDIT_COLLECTION, DEVICE_PREFIX, revisionOf, normalizedRole, isAdminUser, userName, stageAudit, toIso };
