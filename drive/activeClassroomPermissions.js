const { HttpsError } = require("firebase-functions/v2/https");
const permissions = require("./activeClassroomPermissions.json");
const { revisionOf, userName, stageAudit } = require("./accessCenterAudit");
const storedPermissions = value => Object.fromEntries(Object.keys(permissions).filter(key => typeof value?.[key] === "boolean").map(key => [key, value[key]]));
function canClassroom(profile, action = "access") {
  return profile?.active === true && (profile.role === "admin" ||
    (profile.activeClassroomPermissions?.access === true && profile.activeClassroomPermissions?.[action] === true));
}
function requireClassroom(profile, action = "access") {
  if (!canClassroom(profile, action)) throw new HttpsError("permission-denied", "No tienes permiso para esta operación de Active Classroom.");
  return profile;
}
function createPermissionHandlers({ db, getProfile, timestamp }) {
  async function authorize(request) {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
    return requireClassroom(await getProfile(request.auth.uid), "managePermissions");
  }
  return {
    async list(request) {
      await authorize(request);
      const [users, grants] = await Promise.all([db.collection("users").get(), db.collection("activeClassroomPermissions").get()]);
      const map = new Map(grants.docs.map(doc => [doc.id, doc.data().permissions || {}]));
      return { collaborators: users.docs.filter(doc => !doc.id.startsWith("ac-device-")).map(doc => {
        const user = doc.data();
        return { uid: doc.id, name: user.name || user.email || "Colaborador", email: user.email || "", role: user.role || "collaborator", active: user.active === true, permissions: Object.fromEntries(Object.keys(permissions).map(key => [key, user.role === "admin" || map.get(doc.id)?.[key] === true])), revision: revisionOf(storedPermissions(map.get(doc.id))) };
      }) };
    },
    async save(request) {
      const actor = await authorize(request);
      const { uid, permissions: incoming, revision } = request.data || {};
      if (typeof uid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid) || uid.startsWith("ac-device-") || !incoming || Array.isArray(incoming) || Object.keys(incoming).some(key => !Object.hasOwn(permissions, key) || typeof incoming[key] !== "boolean") || (revision !== undefined && (typeof revision !== "string" || !revision || revision.length > 128))) throw new HttpsError("invalid-argument", "Permisos inválidos.");
      const values = Object.fromEntries(Object.keys(permissions).map(key => [key, incoming[key] === true]));
      const userRef = db.collection("users").doc(uid), grantRef = db.collection("activeClassroomPermissions").doc(uid);
      // Transacción: revisión, concesión y auditoría son atómicas. Sin `revision` (clientes anteriores) se conserva el comportamiento previo.
      await db.runTransaction(async tx => {
        const actorId = request.auth.uid;
        const [user, current, actorUser, actorGrant] = await Promise.all([
          tx.get(userRef),
          tx.get(grantRef),
          tx.get(db.collection("users").doc(actorId)),
          tx.get(db.collection("activeClassroomPermissions").doc(actorId)),
        ]);
        requireClassroom({
          ...actorUser.data(),
          activeClassroomPermissions: actorGrant.data()?.permissions || {},
        }, "managePermissions");
        if (!user.exists) throw new HttpsError("not-found", "Colaborador no encontrado.");
        if (user.data().role === "admin") throw new HttpsError("failed-precondition", "Los administradores conservan acceso completo.");
        const before = storedPermissions(current.exists ? current.data().permissions : {});
        if (revision !== undefined && revision !== revisionOf(before)) throw new HttpsError("aborted", "Los permisos cambiaron mientras los editabas. Recarga e inténtalo de nuevo.");
        const now = timestamp();
        tx.set(grantRef, { schemaVersion: 1, permissions: values, updatedAt: now, updatedByUid: request.auth.uid });
        for (const key of Object.keys(permissions)) {
          if ((before[key] === true) === values[key]) continue;
          stageAudit(tx, db, { moduleId: "active-classroom", uid, collaboratorName: userName(user.data()), actorUid: request.auth.uid, actorName: userName(actor), key, before: typeof before[key] === "boolean" ? before[key] : null, after: values[key], origin: "local", now });
        }
      });
      return { uid, permissions: values, revision: revisionOf(values) };
    },
  };
}
module.exports = { permissions, canClassroom, requireClassroom, createPermissionHandlers };
