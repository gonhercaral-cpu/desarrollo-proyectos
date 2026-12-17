// Centro de Accesos · Desarrollo de Proyectos. Contrato: docs/centro-accesos/proyectos.md.
const { HttpsError } = require("firebase-functions/v2/https");
const { UID_PATTERN, canManageAccess } = require("./accessCenter");
const { DEVICE_PREFIX, revisionOf, isAdminUser, userName, normalizedRole, stageAudit } = require("./accessCenterAudit");

const MODULE_ID = "development-projects";
const PROJECT_LIMIT = 500;
const MEMBER_LIMIT = 100;
// functions/projectSupervision.js (allowedRecipients) rechaza proyectos con más de 20 destinatarios.
const MAX_RECIPIENTS = 20;
const noop = () => {};
const isPlain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const invalid = message => new HttpsError("invalid-argument", message);
const exactKeys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key));
const stale = () => new HttpsError("aborted", "La pertenencia cambió mientras la editabas. Recarga e inténtalo de nuevo.");
const stringList = value => (Array.isArray(value) ? value.filter(item => typeof item === "string") : []);
const failed = message => new HttpsError("failed-precondition", message);

// Copias de los campos que leen firestore.rules (projectMatches*) y storage.rules (isCollaboratorInProject); la prueba de deriva las compara.
const ASSIGNEE_FIELDS = ["assignedToUid", "assignedToId", "assignedTo", "responsibleUid", "responsibleId"];
const CREATOR_FIELDS = ["createdByUid", "createdBy"];
const CANONICAL_LISTS = ["collaboratorIds", "collaboratorUids"]; // las leen Firestore y Storage
const LEGACY_LISTS = ["collaboratorsIds", "collaborators"]; // solo las lee Firestore
const HISTORICAL_STATUSES = ["Eliminado", "Finalizado", "Terminado", "Cancelado", "Archivado"];

const isHistorical = project => project.deleted === true || project.archived === true || HISTORICAL_STATUSES.includes(project.status);
const isDeleted = project => project.deleted === true || project.status === "Eliminado";
const isAssignee = (project, uid) => ASSIGNEE_FIELDS.some(field => project[field] === uid);
const isCreator = (project, uid) => CREATOR_FIELDS.some(field => project[field] === uid);
const listIncludes = (project, field, uid) => Array.isArray(project[field]) && project[field].includes(uid);

function stateOf(project, uid) {
  if (CANONICAL_LISTS.some(field => listIncludes(project, field, uid))) return "member";
  return LEGACY_LISTS.some(field => listIncludes(project, field, uid)) ? "legacy" : "none";
}

// Las listas canónicas que no son arreglo las ignoran las reglas; reescribirlas sería un efecto colateral.
// `collaboratorNames/Emails` se alinean por posición con `collaboratorIds`.
function listsProblem(project) {
  if (CANONICAL_LISTS.some(field => project[field] != null && !Array.isArray(project[field]))) return "Las listas de colaboradores del proyecto están dañadas y no se pueden editar.";
  const length = Array.isArray(project.collaboratorIds) ? project.collaboratorIds.length : 0;
  const misaligned = ["collaboratorNames", "collaboratorEmails"].some(field => project[field] != null && (!Array.isArray(project[field]) || project[field].length !== length));
  return misaligned ? "Los nombres o correos de colaboradores no coinciden con la lista de colaboradores y no se pueden editar." : "";
}

function recipientsOf(project, extraUid) {
  return new Set([project.assignedToUid, project.assignedToId, ...stringList(project.collaboratorIds), extraUid].filter(Boolean));
}

function describeMember({ uid, user, project }) {
  const active = user?.active === true;
  const state = stateOf(project, uid);
  const assignee = isAssignee(project, uid);
  const creator = isCreator(project, uid);
  const admin = Boolean(user) && isAdminUser(user);
  const base = { uid, name: user ? userName(user) : uid, email: String(user?.email || ""), role: normalizedRole(user) || "collaborator", active, state, member: state !== "none" };
  const problem = listsProblem(project);
  const revision = revisionOf({ state, lists: [...CANONICAL_LISTS, ...LEGACY_LISTS].map(field => listIncludes(project, field, uid)), assignee, creator, admin, problem });
  const protectedBy = assignee ? "assignee" : creator ? "creator" : admin ? "admin" : null;
  const hasWorkMetadata = ["deleted", "archived", "status"].every(key => Object.hasOwn(project, key));
  const work = active && hasWorkMetadata && !isHistorical(project);
  // Rol admin o responsable/creador: acceso por su propia vía; las listas no lo cambian.
  const direct = admin || assignee || creator;
  const capabilities = { read: active && (direct || state !== "none"), work: work && (direct || state !== "none"), evidence: active && (direct || state === "member") };
  let reason;
  if (protectedBy === "assignee") reason = "Responsable del proyecto: su acceso no depende de las listas de colaboradores.";
  else if (protectedBy === "creator") reason = "Creador del proyecto: su acceso no depende de las listas de colaboradores.";
  else if (protectedBy === "admin") reason = "Administrador: acceso completo, no editable.";
  else if (problem) reason = problem;
  else if (state === "legacy") reason = "Pertenece por una lista heredada: Firestore le da acceso, pero Storage no (no sube ni lee evidencias). Guardar «miembro» lo normaliza.";
  else if (state === "member" && !active) reason = "Usuario inactivo.";
  else if (state === "member" && !hasWorkMetadata) reason = "El expediente histórico no tiene los campos necesarios para actualizar avances.";
  return { ...base, protected: protectedBy, enforced: state !== "legacy", capabilities, editable: !protectedBy && !problem, revision, ...(reason ? { reason } : {}) };
}

function createProjectAccessHandlers({ db, getProfile, timestamp, logger = {}, projectLimit = PROJECT_LIMIT }) {
  const log = { info: logger.info || noop, warn: logger.warn || noop, error: logger.error || noop };

  async function authorize(request, action) {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
    let profile;
    try { profile = await getProfile(uid); } catch (error) { log.warn("projectAccess.denied", { action, uid, code: error?.code || "profile" }); throw error; }
    if (!canManageAccess(profile)) {
      log.warn("projectAccess.denied", { action, uid });
      throw new HttpsError("permission-denied", "Solo administradores activos pueden gestionar accesos.");
    }
    return { uid, name: userName(profile) };
  }

  const checkId = (value, message) => {
    if (typeof value !== "string" || !UID_PATTERN.test(value) || value.startsWith(DEVICE_PREFIX)) throw invalid(message);
    return value;
  };

  const summary = (id, project) => ({ id, title: String(project.title || "").slice(0, 200), status: String(project.status || ""), historical: isHistorical(project) });

  async function list(request) {
    await authorize(request, "list");
    const data = request.data ?? {};
    if (!isPlain(data) || !exactKeys(data, ["projectId", "uid"]) || (data.uid != null && data.projectId == null)) throw invalid("Consulta inválida.");
    const limits = { maxRecipients: MAX_RECIPIENTS };
    if (data.projectId == null) {
      const snapshot = await db.collection("projects").limit(projectLimit + 1).get();
      const projects = snapshot.docs.slice(0, projectLimit).filter(doc => !isDeleted(doc.data())).map(doc => {
        const project = doc.data();
        const members = new Set(CANONICAL_LISTS.flatMap(field => stringList(project[field])));
        return { ...summary(doc.id, project), memberCount: members.size };
      }).sort((a, b) => a.title.localeCompare(b.title, "es"));
      return { limits, projects, truncated: snapshot.docs.length > projectLimit };
    }
    const projectId = checkId(data.projectId, "Proyecto inválido.");
    const snapshot = await db.collection("projects").doc(projectId).get();
    if (!snapshot.exists || isDeleted(snapshot.data())) throw new HttpsError("not-found", "Proyecto no encontrado.");
    const project = snapshot.data();
    const known = [...ASSIGNEE_FIELDS, ...CREATOR_FIELDS].map(field => project[field]).concat(...[...CANONICAL_LISTS, ...LEGACY_LISTS].map(field => stringList(project[field])));
    const wanted = data.uid != null ? [checkId(data.uid, "Colaborador inválido.")] : [...new Set(known.filter(uid => typeof uid === "string" && UID_PATTERN.test(uid) && !uid.startsWith(DEVICE_PREFIX)))];
    const uids = wanted.slice(0, MEMBER_LIMIT);
    const users = await Promise.all(uids.map(async uid => { const doc = await db.collection("users").doc(uid).get(); return doc.exists ? { ...doc.data(), uid } : null; }));
    const members = uids.map((uid, index) => describeMember({ uid, user: users[index], project }));
    const rank = member => (member.protected === "assignee" ? 0 : member.protected === "creator" ? 1 : member.state === "member" ? 2 : 3);
    members.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "es"));
    return { limits, project: summary(projectId, project), members, truncated: wanted.length > uids.length };
  }

  function parse(data) {
    if (!isPlain(data) || !exactKeys(data, ["projectId", "uid", "member", "revision"]) || !["projectId", "uid", "member", "revision"].every(key => key in data)) throw invalid("Solicitud inválida.");
    const projectId = checkId(data.projectId, "Proyecto inválido.");
    const uid = checkId(data.uid, "Colaborador inválido.");
    if (typeof data.member !== "boolean") throw invalid("Pertenencia inválida.");
    if (typeof data.revision !== "string" || !data.revision || data.revision.length > 128) throw invalid("Revisión inválida.");
    return { projectId, uid, member: data.member, revision: data.revision };
  }

  // Calcula solo los campos que cambian; el resto del proyecto (responsable, creador, sede, área, estado) no se toca.
  function planChanges(project, user, uid, member) {
    const changes = {};
    if (member) {
      const ids = Array.isArray(project.collaboratorIds) ? project.collaboratorIds : [];
      for (const field of CANONICAL_LISTS) {
        const current = Array.isArray(project[field]) ? project[field] : [];
        if (!current.includes(uid)) changes[field] = [...current, uid];
      }
      if (!ids.includes(uid)) {
        if (Array.isArray(project.collaboratorNames)) changes.collaboratorNames = [...project.collaboratorNames, user.name || ""];
        if (Array.isArray(project.collaboratorEmails)) changes.collaboratorEmails = [...project.collaboratorEmails, user.email || ""];
      }
      return changes;
    }
    const index = Array.isArray(project.collaboratorIds) ? project.collaboratorIds.indexOf(uid) : -1;
    for (const field of [...CANONICAL_LISTS, ...LEGACY_LISTS]) {
      if (listIncludes(project, field, uid)) changes[field] = project[field].filter(item => item !== uid);
    }
    if (index >= 0) {
      for (const field of ["collaboratorNames", "collaboratorEmails"]) {
        if (Array.isArray(project[field])) changes[field] = project[field].filter((_, position) => position !== index);
      }
    }
    return changes;
  }

  async function save(request) {
    const actor = await authorize(request, "save");
    let row;
    try { row = parse(request.data); } catch (error) { log.warn("projectAccess.rejected", { actorUid: actor.uid, code: error.code }); throw error; }
    let updated = 0;
    try {
      await db.runTransaction(async tx => {
        updated = 0;
        const now = timestamp();
        const projectRef = db.collection("projects").doc(row.projectId);
        const [actorSnapshot, projectSnapshot, userSnapshot] = await Promise.all([
          tx.get(db.collection("users").doc(actor.uid)), tx.get(projectRef), tx.get(db.collection("users").doc(row.uid)),
        ]);
        const actorData = actorSnapshot.exists ? actorSnapshot.data() : null;
        if (!canManageAccess(actorData)) throw new HttpsError("permission-denied", "Solo administradores activos pueden gestionar accesos.");
        if (!projectSnapshot.exists || isDeleted(projectSnapshot.data())) throw new HttpsError("not-found", "Proyecto no encontrado.");
        if (!userSnapshot.exists) throw new HttpsError("not-found", "Colaborador no encontrado.");
        const project = projectSnapshot.data();
        const user = { ...userSnapshot.data(), uid: row.uid };
        const view = describeMember({ uid: row.uid, user, project });
        if (view.protected === "assignee") throw failed("El responsable del proyecto conserva su acceso y no se edita aquí.");
        if (view.protected === "creator") throw failed("El creador del proyecto conserva su acceso y no se edita aquí.");
        if (view.protected === "admin") throw failed("Los administradores conservan acceso completo y no se editan aquí.");
        const problem = listsProblem(project);
        if (problem) throw failed(problem);
        if (view.revision !== row.revision) throw stale();
        const after = row.member ? "member" : "none";
        if (view.state === after) return;
        if (row.member) {
          if (user.active !== true || user.archived === true || user.deleted === true) throw failed("Solo se puede añadir a colaboradores activos.");
          if (recipientsOf(project, row.uid).size > MAX_RECIPIENTS) throw failed(`El proyecto no admite más de ${MAX_RECIPIENTS} responsables y colaboradores.`);
        }
        updated = 1;
        tx.update(projectRef, {
          ...planChanges(project, user, row.uid, row.member),
          updatedAt: now, updatedBy: actor.uid, updatedByUid: actor.uid, updatedByName: actor.name, updatedByEmail: String(actorData.email || ""),
        });
        stageAudit(tx, db, { moduleId: MODULE_ID, uid: row.uid, collaboratorName: userName(user), actorUid: actor.uid, actorName: actor.name, key: "membership", before: view.state, after, origin: "central", now, projectId: row.projectId, projectName: project.title });
      });
    } catch (error) {
      log.warn("projectAccess.failed", { actorUid: actor.uid, projectId: row.projectId, code: error?.code || "internal" });
      if (error instanceof HttpsError) throw error;
      log.error("projectAccess.error", { detail: String(error?.message || error).slice(0, 200) });
      throw new HttpsError("internal", "No se pudo guardar el cambio.");
    }
    log.info("projectAccess.saved", { actorUid: actor.uid, projectId: row.projectId, uid: row.uid, updated });
    return { updated };
  }

  return { list, save };
}

module.exports = { createProjectAccessHandlers, MAX_RECIPIENTS, ASSIGNEE_FIELDS, CREATOR_FIELDS, CANONICAL_LISTS, LEGACY_LISTS, HISTORICAL_STATUSES };
