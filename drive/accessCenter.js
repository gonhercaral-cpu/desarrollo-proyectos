const { HttpsError } = require("firebase-functions/v2/https");
const { createAdapters } = require("./accessCenterAdapters");
const { AUDIT_COLLECTION, DEVICE_PREFIX, normalizedRole, isAdminUser, userName, stageAudit, toIso } = require("./accessCenterAudit");

const MAX_CHANGES = 25;
const HISTORY_LIMIT = 100;
const UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const noop = () => {};
const isPlain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const invalid = message => new HttpsError("invalid-argument", message);
const canManageAccess = profile => profile?.active === true && profile.role === "admin"
  && profile.archived !== true && profile.deleted !== true;
const exactKeys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key));

function createAccessCenterHandlers({ db, getProfile, timestamp, logger = {}, adapters = createAdapters() }) {
  const log = { info: logger.info || noop, warn: logger.warn || noop, error: logger.error || noop };
  const byId = new Map(adapters.map(adapter => [adapter.id, adapter]));

  // Solo un administrador activo con rol escrito exactamente "admin" (misma exigencia que el resto de drive/).
  async function authorize(request, action) {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
    let profile;
    try { profile = await getProfile(uid); } catch (error) { log.warn("accessCenter.denied", { action, uid, code: error?.code || "profile" }); throw error; }
    if (!canManageAccess(profile)) {
      log.warn("accessCenter.denied", { action, uid });
      throw new HttpsError("permission-denied", "Solo administradores activos pueden gestionar accesos.");
    }
    return { uid, name: userName(profile) };
  }

  function catalog(adapter) {
    return { id: adapter.id, label: adapter.label, description: adapter.description, mode: adapter.mode, ...(adapter.governance ? { governance: adapter.governance } : {}), permissions: adapter.permissions };
  }

  function historyEntry(doc) {
    const entry = doc.data();
    return { id: doc.id, moduleId: entry.moduleId, uid: entry.uid, collaboratorName: entry.collaboratorName, actorUid: entry.actorUid, actorName: entry.actorName, key: entry.key, before: entry.before ?? null, after: entry.after ?? null, changedAt: toIso(entry.changedAt), origin: entry.origin, result: entry.result, ...(entry.projectId ? { projectId: entry.projectId, projectName: entry.projectName || "" } : {}) };
  }

  async function listHistory(request) {
    await authorize(request, "history");
    const data = request.data ?? {};
    if (!isPlain(data) || !exactKeys(data, ["cursor", "filters"])) throw invalid("Consulta de historial inválida.");
    const { cursor, filters = {} } = data;
    if (!isPlain(filters) || !exactKeys(filters, ["uid", "moduleId", "actorUid", "since", "until"])) throw invalid("Filtros de historial inválidos.");
    if (cursor != null && (typeof cursor !== "string" || !UID_PATTERN.test(cursor))) throw invalid("Página de historial inválida.");
    for (const [key, value] of Object.entries(filters)) {
      if (value == null || value === "") continue;
      if (typeof value !== "string" || value.length > 128) throw invalid("Filtros de historial inválidos.");
      if (["since", "until"].includes(key) && !Number.isFinite(Date.parse(value))) throw invalid("Periodo de historial inválido.");
    }

    const collection = db.collection(AUDIT_COLLECTION);
    const since = filters.since ? new Date(filters.since) : null;
    const until = filters.until ? new Date(filters.until) : null;
    if (since && until && since > until) throw invalid("El inicio del periodo debe preceder al fin.");
    let query = collection.orderBy("changedAt", "desc");
    if (since) query = query.where("changedAt", ">=", since);
    if (until) query = query.where("changedAt", "<=", until);
    if (cursor) {
      const previous = await collection.doc(cursor).get();
      if (!previous.exists) throw invalid("La página ya no está disponible. Reinicia la consulta.");
      query = query.startAfter(previous);
    }
    const page = (await query.limit(HISTORY_LIMIT + 1).get()).docs;
    const history = page.slice(0, HISTORY_LIMIT).map(historyEntry).filter(entry =>
      ["uid", "moduleId", "actorUid"].every(key => !filters[key] || entry[key] === filters[key])
    );
    return { history, nextCursor: page.length > HISTORY_LIMIT ? page[HISTORY_LIMIT - 1].id : null };
  }

  async function list(request) {
    await authorize(request, "list");
    const [usersSnapshot, history] = await Promise.all([
      db.collection("users").get(),
      db.collection(AUDIT_COLLECTION).orderBy("changedAt", "desc").limit(HISTORY_LIMIT).get(),
    ]);
    const contexts = await Promise.all(adapters.map(adapter => adapter.load({ db })));
    const collaborators = usersSnapshot.docs.filter(doc => !doc.id.startsWith(DEVICE_PREFIX)).map(doc => {
      const user = { ...doc.data(), uid: doc.id };
      const modules = {};
      adapters.forEach((adapter, index) => {
        const view = adapter.describe(user, contexts[index]);
        if (view) modules[adapter.id] = view;
      });
      return { uid: doc.id, name: userName(user), email: String(user.email || ""), role: normalizedRole(user) || "collaborator", active: user.active === true, modules };
    });
    return {
      modules: adapters.map(catalog),
      collaborators,
      history: history.docs.map(historyEntry),
    };
  }

  function parse(data) {
    if (!isPlain(data) || !exactKeys(data, ["changes"]) || !Array.isArray(data.changes)) throw invalid("Solicitud inválida.");
    if (data.changes.length < 1 || data.changes.length > MAX_CHANGES) throw invalid(`Envía entre 1 y ${MAX_CHANGES} cambios.`);
    const seen = new Set();
    return data.changes.map(change => {
      if (!isPlain(change) || !exactKeys(change, ["uid", "moduleId", "revision", "permissions"])) throw invalid("Cambio inválido: campos desconocidos.");
      const { uid, moduleId, revision, permissions } = change;
      const adapter = typeof moduleId === "string" ? byId.get(moduleId) : null;
      if (typeof uid !== "string" || !UID_PATTERN.test(uid) || uid.startsWith(DEVICE_PREFIX)) throw invalid("Colaborador inválido.");
      if (!adapter || adapter.mode !== "editable") throw invalid("Módulo inválido o de solo consulta.");
      if (typeof revision !== "string" || !revision || revision.length > 128) throw invalid("Revisión inválida.");
      if (!isPlain(permissions) || !Object.keys(permissions).length) throw invalid("Permisos inválidos.");
      for (const [key, value] of Object.entries(permissions)) {
        if (!adapter.keys.includes(key) || (value !== null && typeof value !== "boolean")) throw invalid("Permisos inválidos.");
      }
      const id = `${moduleId}/${uid}`;
      if (seen.has(id)) throw invalid("Hay cambios repetidos para el mismo colaborador y módulo.");
      seen.add(id);
      return { uid, adapter, revision, permissions: { ...permissions } };
    });
  }

  async function save(request) {
    const actor = await authorize(request, "save");
    let rows;
    try { rows = parse(request.data); } catch (error) { log.warn("accessCenter.rejected", { actorUid: actor.uid, code: error.code }); throw error; }
    let updated = 0;
    try {
      await db.runTransaction(async tx => {
        updated = 0;
        const now = timestamp();
        // Todas las lecturas primero: el actor se revalida dentro de la transacción.
        const actorSnapshot = await tx.get(db.collection("users").doc(actor.uid));
        const actorData = actorSnapshot.exists ? actorSnapshot.data() : null;
        if (!canManageAccess(actorData)) throw new HttpsError("permission-denied", "Solo administradores activos pueden gestionar accesos.");
        const snapshots = await Promise.all(rows.map(row => tx.get(db.collection("users").doc(row.uid))));
        const users = new Map();
        rows.forEach((row, index) => {
          const snapshot = snapshots[index];
          if (!snapshot.exists) throw new HttpsError("not-found", "Colaborador no encontrado.");
          const data = snapshot.data();
          if (isAdminUser(data)) throw new HttpsError("failed-precondition", "Los administradores conservan acceso completo y no se editan aquí.");
          users.set(row.uid, { ...data, uid: row.uid });
        });
        const groups = new Map();
        for (const row of rows) groups.set(row.adapter.id, [...(groups.get(row.adapter.id) || []), { uid: row.uid, user: users.get(row.uid), revision: row.revision, permissions: row.permissions }]);
        const staged = [];
        for (const [moduleId, items] of groups) staged.push({ moduleId, items, result: await byId.get(moduleId).stage(tx, items, { db, actor: { uid: actor.uid, name: actor.name }, now }) });
        for (const { moduleId, items, result } of staged) {
          result.write(tx);
          for (const entry of result.entries) {
            if (!entry.changes.length) continue;
            updated += 1;
            const user = items.find(item => item.uid === entry.uid).user;
            for (const change of entry.changes) stageAudit(tx, db, { moduleId, uid: entry.uid, collaboratorName: userName(user), actorUid: actor.uid, actorName: actor.name, key: change.key, before: change.before, after: change.after, origin: "central", now });
          }
        }
      });
    } catch (error) {
      log.warn("accessCenter.failed", { actorUid: actor.uid, rows: rows.length, code: error?.code || "internal" });
      if (error instanceof HttpsError) throw error;
      log.error("accessCenter.error", { detail: String(error?.message || error).slice(0, 200) });
      throw new HttpsError("internal", "No se pudieron guardar los cambios.");
    }
    log.info("accessCenter.saved", { actorUid: actor.uid, rows: rows.length, updated, modules: [...new Set(rows.map(row => row.adapter.id))] });
    return { updated };
  }

  return { list, listHistory, save };
}

module.exports = { createAccessCenterHandlers, MAX_CHANGES, UID_PATTERN, canManageAccess };
