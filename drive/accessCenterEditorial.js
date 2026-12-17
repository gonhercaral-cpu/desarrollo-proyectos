// Centro de Accesos · Editor Editorial. Contrato: docs/centro-accesos/editorial.md.
const { HttpsError } = require("firebase-functions/v2/https");
const { UID_PATTERN, canManageAccess } = require("./accessCenter");
const { DEVICE_PREFIX, revisionOf, isAdminUser, userName, normalizedRole, stageAudit } = require("./accessCenterAudit");

const MODULE_ID = "editorial-projects";
const PROJECT_LIMIT = 500;
// Solo los niveles que firestore.rules y storage.rules distinguen de forma equivalente (ver el contrato).
const LEVELS = Object.freeze([
  { value: "viewer", label: "Lector", capabilities: ["read"] },
  { value: "commenter", label: "Comentarista", capabilities: ["read", "comment"] },
  { value: "content_editor", label: "Editor de contenido", capabilities: ["read", "comment", "edit"] },
]);
const LEVEL_VALUES = LEVELS.map(level => level.value);
const noop = () => {};
const isPlain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const invalid = message => new HttpsError("invalid-argument", message);
const exactKeys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key));
const stale = () => new HttpsError("aborted", "Los permisos cambiaron mientras los editabas. Recarga e inténtalo de nuevo.");
const stringList = value => (Array.isArray(value) ? value.filter(item => typeof item === "string") : []);

// Copia de editorialUserLevel/canEditEditorialContent/comentarios/publicaciones de firestore.rules (la prueba de deriva las compara).
// Si `editorialPermissions` o `users` no son mapas, las reglas fallan y niegan comentar, editar y publicar.
function aclOf(project) {
  if (project.editorialPermissions === undefined) return { users: {}, valid: true };
  if (!isPlain(project.editorialPermissions)) return { users: {}, valid: false };
  const { users } = project.editorialPermissions;
  if (users === undefined) return { users: {}, valid: true };
  return isPlain(users) ? { users, valid: true } : { users: {}, valid: false };
}

// `resources` = plantillas, recursos, metadatos del proyecto y borrado en Storage: solo se bloquean a viewer/commenter
// cuando el Centro dejó la marca `centralEditorialRestrictions` (las ACL históricas sin marca conservan su acceso).
function capabilitiesOf(level, { active, valid, restricted = false }) {
  if (!active) return { read: false, comment: false, edit: false, publish: false, resources: false };
  if (!valid) return { read: true, comment: false, edit: false, publish: false, resources: false };
  const lowLevel = level === "viewer" || level === "commenter";
  return {
    read: true,
    comment: level !== "viewer",
    edit: !lowLevel,
    publish: level === "publisher" || level === "manager",
    resources: !(restricted && lowLevel),
  };
}

function effectiveLevelOf(capabilities, { active, valid }) {
  if (!active) return "none";
  if (!valid) return "blocked";
  if (capabilities.publish) return "publisher";
  if (capabilities.edit) return "content_editor";
  return capabilities.comment ? "commenter" : "viewer";
}

const configuredOf = stored => (stored === undefined ? null : typeof stored === "string" ? stored : "invalid");

function describeMember({ uid, user, project, acl }) {
  const isOwner = project.ownerUid === uid;
  const member = isOwner || stringList(project.collaboratorUids).includes(uid);
  const active = user?.active === true;
  const stored = Object.hasOwn(acl.users, uid) ? acl.users[uid] : undefined;
  const configured = configuredOf(stored);
  const base = { uid, name: user ? userName(user) : uid, email: String(user?.email || ""), role: normalizedRole(user) || "collaborator", active, member };
  const centralRestriction = project.centralEditorialRestrictions?.[uid] === true;
  const revision = revisionOf({ level: configured, member, centralRestriction });
  const exposed = configured === null || LEVEL_VALUES.includes(configured);
  const common = { configured, exposed, inherited: configured === null, revision };
  const full = { read: active, comment: active, edit: active, publish: active, resources: active };
  if (isOwner) return { ...base, ...common, protected: "owner", capabilities: full, effectiveLevel: active ? "publisher" : "none", editable: false, reason: "Propietario del proyecto: control total, no editable." };
  if (user && isAdminUser(user)) return { ...base, ...common, protected: "admin", capabilities: full, effectiveLevel: active ? "publisher" : "none", editable: false, reason: "Administrador: acceso completo, no editable." };
  const effectiveContext = { active, valid: acl.valid, restricted: centralRestriction };
  const capabilities = member ? capabilitiesOf(typeof stored === "string" ? stored : stored === undefined ? "" : "invalid", effectiveContext) : { read: false, comment: false, edit: false, publish: false, resources: false };
  const effectiveLevel = member ? effectiveLevelOf(capabilities, effectiveContext) : "none";
  // `enforced: false` = lector/comentarista local sin restricción central: aún escribe plantillas, recursos y metadatos.
  const enforced = !(member && active && acl.valid && (configured === "viewer" || configured === "commenter") && !centralRestriction);
  let reason;
  if (!member) reason = "No es colaborador del proyecto: un nivel no sustituye la membresía.";
  else if (!acl.valid) reason = "La lista de permisos del proyecto está dañada y no se puede editar.";
  else if (!active) reason = "Usuario inactivo.";
  else if (!enforced) reason = "Nivel local sin restricción central: aún puede escribir plantillas, recursos y metadatos. Guárdalo desde el Centro para aplicarlo en todas las capas.";
  return { ...base, ...common, protected: null, capabilities, effectiveLevel, enforced, editable: member && acl.valid, ...(reason ? { reason } : {}) };
}

function createEditorialAccessHandlers({ db, getProfile, timestamp, deleteField, logger = {}, projectLimit = PROJECT_LIMIT }) {
  const log = { info: logger.info || noop, warn: logger.warn || noop, error: logger.error || noop };

  async function authorize(request, action) {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
    let profile;
    try { profile = await getProfile(uid); } catch (error) { log.warn("editorialAccess.denied", { action, uid, code: error?.code || "profile" }); throw error; }
    if (!canManageAccess(profile)) {
      log.warn("editorialAccess.denied", { action, uid });
      throw new HttpsError("permission-denied", "Solo administradores activos pueden gestionar accesos.");
    }
    return { uid, name: userName(profile) };
  }

  const checkProjectId = value => {
    if (typeof value !== "string" || !UID_PATTERN.test(value)) throw invalid("Proyecto inválido.");
    return value;
  };

  async function list(request) {
    await authorize(request, "list");
    const data = request.data ?? {};
    if (!isPlain(data) || !exactKeys(data, ["projectId"])) throw invalid("Consulta inválida.");
    if (data.projectId == null) {
      const snapshot = await db.collection("editorialProjects").limit(projectLimit + 1).get();
      const projects = snapshot.docs.slice(0, projectLimit).map(doc => {
        const project = doc.data();
        return { id: doc.id, name: String(project.name || "").slice(0, 200), ownerUid: String(project.ownerUid || ""), memberCount: stringList(project.collaboratorUids).length, archived: project.archived === true };
      }).sort((a, b) => a.name.localeCompare(b.name, "es"));
      return { levels: LEVELS, projects, truncated: snapshot.docs.length > projectLimit };
    }
    const projectId = checkProjectId(data.projectId);
    const snapshot = await db.collection("editorialProjects").doc(projectId).get();
    if (!snapshot.exists) throw new HttpsError("not-found", "Proyecto no encontrado.");
    const project = snapshot.data();
    const acl = aclOf(project);
    const uids = [...new Set([project.ownerUid, ...stringList(project.collaboratorUids), ...Object.keys(acl.users)].filter(uid => typeof uid === "string" && UID_PATTERN.test(uid) && !uid.startsWith(DEVICE_PREFIX)))];
    const users = await Promise.all(uids.map(async uid => { const doc = await db.collection("users").doc(uid).get(); return doc.exists ? { ...doc.data(), uid } : null; }));
    const members = uids.map((uid, index) => describeMember({ uid, user: users[index], project, acl }));
    const rank = member => (member.protected === "owner" ? 0 : member.member ? 1 : 2);
    members.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "es"));
    return { levels: LEVELS, project: { id: projectId, name: String(project.name || ""), ownerUid: String(project.ownerUid || "") }, members };
  }

  function parse(data) {
    if (!isPlain(data) || !exactKeys(data, ["projectId", "uid", "level", "revision"]) || !["projectId", "uid", "level", "revision"].every(key => key in data)) throw invalid("Solicitud inválida.");
    const projectId = checkProjectId(data.projectId);
    if (typeof data.uid !== "string" || !UID_PATTERN.test(data.uid) || data.uid.startsWith(DEVICE_PREFIX)) throw invalid("Colaborador inválido.");
    if (data.level !== null && !LEVEL_VALUES.includes(data.level)) throw invalid("Nivel inválido.");
    if (typeof data.revision !== "string" || !data.revision || data.revision.length > 128) throw invalid("Revisión inválida.");
    return { projectId, uid: data.uid, level: data.level, revision: data.revision };
  }

  async function save(request) {
    const actor = await authorize(request, "save");
    let row;
    try { row = parse(request.data); } catch (error) { log.warn("editorialAccess.rejected", { actorUid: actor.uid, code: error.code }); throw error; }
    let updated = 0;
    try {
      await db.runTransaction(async tx => {
        updated = 0;
        const now = timestamp();
        const projectRef = db.collection("editorialProjects").doc(row.projectId);
        const [actorSnapshot, projectSnapshot, userSnapshot] = await Promise.all([
          tx.get(db.collection("users").doc(actor.uid)), tx.get(projectRef), tx.get(db.collection("users").doc(row.uid)),
        ]);
        const actorData = actorSnapshot.exists ? actorSnapshot.data() : null;
        if (!canManageAccess(actorData)) throw new HttpsError("permission-denied", "Solo administradores activos pueden gestionar accesos.");
        if (!projectSnapshot.exists) throw new HttpsError("not-found", "Proyecto no encontrado.");
        if (!userSnapshot.exists) throw new HttpsError("not-found", "Colaborador no encontrado.");
        const project = projectSnapshot.data();
        const user = { ...userSnapshot.data(), uid: row.uid };
        const acl = aclOf(project);
        const view = describeMember({ uid: row.uid, user, project, acl });
        if (view.protected === "owner") throw new HttpsError("failed-precondition", "El propietario conserva el control total y no se edita aquí.");
        if (view.protected === "admin") throw new HttpsError("failed-precondition", "Los administradores conservan acceso completo y no se editan aquí.");
        if (!view.member) throw new HttpsError("failed-precondition", "Solo se puede asignar un nivel a colaboradores del proyecto; un nivel no sustituye la membresía.");
        if (!acl.valid) throw new HttpsError("failed-precondition", "La lista de permisos del proyecto está dañada y no se puede editar.");
        if (view.revision !== row.revision) throw stale();
        const strict = row.level === "viewer" || row.level === "commenter";
        if (view.configured === row.level) return;
        updated = 1;
        tx.update(projectRef, {
          [`editorialPermissions.users.${row.uid}`]: row.level === null ? deleteField() : row.level,
          [`centralEditorialRestrictions.${row.uid}`]: strict ? true : deleteField(),
          updatedAt: now,
          updatedBy: { uid: actor.uid, name: actor.name, email: String(actorData.email || "") },
        });
        stageAudit(tx, db, { moduleId: MODULE_ID, uid: row.uid, collaboratorName: userName(user), actorUid: actor.uid, actorName: actor.name, key: "level", before: view.configured, after: row.level, origin: "central", now, projectId: row.projectId, projectName: project.name });
      });
    } catch (error) {
      log.warn("editorialAccess.failed", { actorUid: actor.uid, projectId: row.projectId, code: error?.code || "internal" });
      if (error instanceof HttpsError) throw error;
      log.error("editorialAccess.error", { detail: String(error?.message || error).slice(0, 200) });
      throw new HttpsError("internal", "No se pudo guardar el cambio.");
    }
    log.info("editorialAccess.saved", { actorUid: actor.uid, projectId: row.projectId, uid: row.uid, updated });
    return { updated };
  }

  return { list, save };
}

module.exports = { createEditorialAccessHandlers, aclOf, capabilitiesOf, LEVELS, MODULE_ID };
