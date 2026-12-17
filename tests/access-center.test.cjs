const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { createAccessCenterHandlers } = require("../drive/accessCenter");
const { createPermissionHandlers } = require("../drive/activeClassroomPermissions");
const { describeProduction, describeSignatures, PRODUCTION_KEYS, PRODUCTION_OPERATOR_DEFAULTS } = require("../drive/accessCenterAdapters");
const { canAccessPrintshopByRules, canCreatePrintProductByRules, PRINTSHOP_EXACT, PRODUCTION_EXACT } = require("../drive/accessCenterPrintshop");
const production = require("../functions/printProduction");

// Firestore en memoria con transacciones: lecturas antes de escrituras y escrituras diferidas hasta confirmar.
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([path, value]) => [path, structuredClone(value)]));
  let autoId = 0;
  const snapshot = path => ({ id: path.split("/").pop(), exists: store.has(path), data: () => structuredClone(store.get(path)) });
  const docRef = path => ({ path, id: path.split("/").pop(), get: async () => snapshot(path), collection: name => collectionRef(`${path}/${name}`) });
  const children = path => [...store.keys()].filter(key => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/")).map(key => ({ ...snapshot(key), ref: docRef(key) }));
  const collectionRef = path => ({
    doc: id => docRef(`${path}/${id ?? `auto${++autoId}`}`),
    get: async () => ({ docs: children(path) }),
    orderBy: (field, direction) => ({ limit: count => ({ get: async () => ({ docs: children(path).sort((a, b) => (direction === "desc" ? -1 : 1) * (a.data()[field] - b.data()[field])).slice(0, count) }) }) }),
  });
  const db = {
    store, collection: collectionRef, doc: docRef,
    runTransaction: async operation => {
      const writes = []; let wrote = false;
      const tx = {
        get: async ref => { assert.equal(wrote, false, "lectura después de una escritura"); return snapshot(ref.path); },
        set: (ref, value) => { wrote = true; writes.push(() => store.set(ref.path, structuredClone(value))); },
        create: (ref, value) => { wrote = true; writes.push(() => { assert.equal(store.has(ref.path), false); store.set(ref.path, structuredClone(value)); }); },
        delete: ref => { wrote = true; writes.push(() => store.delete(ref.path)); },
      };
      const result = await operation(tx);
      writes.forEach(apply => apply());
      return result;
    },
  };
  return db;
}

const admin = { role: "admin", active: true, name: "Ada Admin", email: "ada@x.test" };
const seedUsers = () => ({
  "users/admin": admin,
  "users/ana": { role: "collaborator", active: true, name: "Ana", email: "ana@x.test", department: "Imprenta" },
  "users/tec": { role: "collaborator", active: true, name: "Tec", department: "Soporte Técnico" },
  "users/otra": { role: "collaborator", active: true, name: "Otra", area: "Ventas" },
  "users/baja": { role: "collaborator", active: false, name: "Baja", department: "Imprenta" },
  "users/boss": { role: " Admin ", active: true, name: "Boss" },
  "users/ac-device-1": { role: "collaborator", active: true },
});
let clock = 0;
const timestamp = () => new Date(Date.UTC(2026, 11, 16, 12, 0, 0, ++clock));
function setup(seed = seedUsers(), actorUid = "admin") {
  const db = fakeDb(seed); const logs = [];
  const logger = { info: (...args) => logs.push(["info", ...args]), warn: (...args) => logs.push(["warn", ...args]), error: (...args) => logs.push(["error", ...args]) };
  const getProfile = async uid => { const value = db.store.get(`users/${uid}`); if (!value) throw Object.assign(new Error("sin perfil"), { code: "permission-denied" }); return { uid, ...value }; };
  const handlers = createAccessCenterHandlers({ db, getProfile, timestamp, logger });
  return { db, logs, handlers, request: (data, uid = actorUid) => ({ auth: uid ? { uid } : undefined, data }) };
}
const view = async (env, uid, moduleId) => (await env.handlers.list(env.request({}))).collaborators.find(item => item.uid === uid).modules[moduleId];
const change = (uid, moduleId, revision, permissions) => ({ uid, moduleId, revision, permissions });

test("solo un administrador activo entra al Centro y los intentos denegados se registran", async () => {
  const env = setup();
  await assert.rejects(env.handlers.list(env.request({}, null)), { code: "unauthenticated" });
  for (const uid of ["ana", "baja", "boss"]) await assert.rejects(env.handlers.list(env.request({}, uid)), { code: "permission-denied" });
  await assert.rejects(env.handlers.save(env.request({ changes: [] }, "ana")), { code: "permission-denied" });
  env.db.store.set("users/admin", { ...admin, active: false });
  await assert.rejects(env.handlers.list(env.request({})), { code: "permission-denied" });
  for (const status of ["archived", "deleted"]) {
    env.db.store.set("users/admin", { ...admin, [status]: true });
    await assert.rejects(env.handlers.list(env.request({})), { code: "permission-denied" });
  }
  assert.ok(env.logs.some(entry => entry[0] === "warn" && entry[1] === "accessCenter.denied"));
  assert.doesNotMatch(JSON.stringify(env.logs), /ana@x\.test|token/i);
});

test("listAccessCenter respeta el contrato, excluye dispositivos y no inventa estados", async () => {
  const env = setup();
  const result = await env.handlers.list(env.request({}));
  assert.deepEqual(Object.keys(result).sort(), ["collaborators", "history", "modules"]);
  assert.equal(result.collaborators.some(item => item.uid.startsWith("ac-device-")), false);
  const ids = result.modules.map(item => item.id);
  assert.deepEqual(ids.slice(0, 3), ["active-classroom", "printshop-signatures", "print-production"]);
  for (const module of result.modules) for (const permission of module.permissions) assert.ok(permission.key && permission.label && permission.group);
  assert.equal(result.modules.find(item => item.id === "technical-support").mode, "editable");
  const ana = result.collaborators.find(item => item.uid === "ana");
  assert.equal(ana.role, "collaborator");
  assert.equal(typeof ana.modules["active-classroom"].revision, "string");
  assert.deepEqual(ana.modules["active-classroom"].permissions.access, { configured: null, effective: false, inherited: true, editable: true });
  // Módulos de consulta sin cálculo fiel: no hay estado por colaborador.
  assert.equal(ana.modules["technical-support"].permissions.submit.effective, false);
  assert.equal(ana.modules["technical-support"].permissions.submit.editable, false);
  assert.equal(ana.modules["digital-signage"].permissions.view.effective, false);
  assert.equal(result.collaborators.find(item => item.uid === "admin").modules["digital-signage"].permissions.view.effective, true);
  // Rol heredado no canónico: las capas discrepan, no se afirma nada.
  assert.equal(result.collaborators.find(item => item.uid === "boss").modules["user-administration"], undefined);
});

test("Active Classroom: dependencia de access, herencia false, reset con null y auditoría atómica", async () => {
  const env = setup();
  const initial = await view(env, "ana", "active-classroom");
  assert.deepEqual(await env.handlers.save(env.request({ changes: [change("ana", "active-classroom", initial.revision, { uploadMaterial: true })] })), { updated: 1 });
  let ana = await view(env, "ana", "active-classroom");
  assert.equal(ana.permissions.uploadMaterial.configured, true);
  assert.equal(ana.permissions.uploadMaterial.effective, false);
  assert.match(ana.permissions.uploadMaterial.reason, /Acceder al módulo/);
  await env.handlers.save(env.request({ changes: [change("ana", "active-classroom", ana.revision, { access: true })] }));
  ana = await view(env, "ana", "active-classroom");
  assert.equal(ana.permissions.uploadMaterial.effective, true);
  assert.deepEqual(env.db.store.get("activeClassroomPermissions/ana").permissions, { uploadMaterial: true, access: true });
  await env.handlers.save(env.request({ changes: [change("ana", "active-classroom", ana.revision, { access: null, uploadMaterial: null })] }));
  assert.equal(env.db.store.has("activeClassroomPermissions/ana"), false);
  const history = (await env.handlers.list(env.request({}))).history;
  assert.equal(history.length, 4);
  assert.deepEqual(Object.keys(history[0]).sort(), ["actorName", "actorUid", "after", "before", "changedAt", "collaboratorName", "id", "key", "moduleId", "origin", "result", "uid"]);
  assert.equal(history[0].origin, "central");
  assert.match(history[0].changedAt, /^2026-12-16T12:00:00\.\d{3}Z$/);
  assert.ok(history.some(entry => entry.key === "uploadMaterial" && entry.before === null && entry.after === true));
});

test("usuario inactivo: lo configurado no es efectivo", async () => {
  const env = setup({ ...seedUsers(), "activeClassroomPermissions/baja": { permissions: { access: true } } });
  const baja = await view(env, "baja", "active-classroom");
  assert.equal(baja.permissions.access.configured, true);
  assert.equal(baja.permissions.access.effective, false);
});

test("validación estricta: campos desconocidos, lote, duplicados, tipos y objetivos protegidos", async () => {
  const env = setup();
  const { revision } = await view(env, "ana", "active-classroom");
  const row = (patch = {}) => ({ ...change("ana", "active-classroom", revision, { access: true }), ...patch });
  const bad = [
    {}, { changes: "x" }, { changes: [], extra: 1 }, { changes: [] },
    { changes: Array.from({ length: 26 }, (_, index) => row({ uid: `u${index}` })) },
    { changes: [row({ extra: 1 })] }, { changes: [row({ revision: "" })] }, { changes: [row({ permissions: {} })] },
    { changes: [row({ permissions: { access: "yes" } })] }, { changes: [row({ permissions: { role: true } })] },
    { changes: [row({ permissions: { __proto__x: true } })] }, { changes: [row({ moduleId: "protect-cameras" })] },
    { changes: [row({ moduleId: "nope" })] }, { changes: [row({ uid: "ac-device-1" })] }, { changes: [row({ uid: "../x" })] },
    { changes: [row(), row()] },
  ];
  for (const data of bad) await assert.rejects(env.handlers.save(env.request(data)), { code: "invalid-argument" });
  await assert.rejects(env.handlers.save(env.request({ changes: [row({ uid: "admin" })] })), { code: "failed-precondition" });
  await assert.rejects(env.handlers.save(env.request({ changes: [row({ uid: "boss" })] })), { code: "failed-precondition" });
  await assert.rejects(env.handlers.save(env.request({ changes: [row({ uid: "nadie" })] })), { code: "not-found" });
  assert.equal([...env.db.store.keys()].some(key => key.startsWith("activeClassroomPermissions/") || key.startsWith("accessCenterAudit/")), false);
});

test("lote atómico y control de revisión: ningún cambio parcial", async () => {
  const env = setup();
  const ana = await view(env, "ana", "active-classroom"); const otra = await view(env, "otra", "active-classroom");
  await assert.rejects(env.handlers.save(env.request({ changes: [change("ana", "active-classroom", ana.revision, { access: true }), change("otra", "active-classroom", "obsoleta", { access: true })] })), { code: "aborted" });
  assert.equal([...env.db.store.keys()].some(key => key.startsWith("activeClassroomPermissions/") || key.startsWith("accessCenterAudit/")), false);
  assert.deepEqual(await env.handlers.save(env.request({ changes: [change("ana", "active-classroom", ana.revision, { access: true }), change("otra", "active-classroom", otra.revision, { access: true })] })), { updated: 2 });
  await assert.rejects(env.handlers.save(env.request({ changes: [change("ana", "active-classroom", ana.revision, { editUnits: true })] })), { code: "aborted" });
  // Sin cambios reales: no se escribe ni se audita.
  const fresh = await view(env, "ana", "active-classroom");
  assert.deepEqual(await env.handlers.save(env.request({ changes: [change("ana", "active-classroom", fresh.revision, { access: true })] })), { updated: 0 });
  assert.equal((await env.handlers.list(env.request({}))).history.length, 2);
});

test("un administrador degradado durante la operación no puede guardar", async () => {
  const env = setup();
  const ana = await view(env, "ana", "active-classroom");
  const original = env.db.runTransaction;
  env.db.runTransaction = async operation => { env.db.store.set("users/admin", { ...admin, role: "collaborator" }); return original(operation); };
  await assert.rejects(env.handlers.save(env.request({ changes: [change("ana", "active-classroom", ana.revision, { access: true })] })), { code: "permission-denied" });
  assert.equal(env.db.store.has("activeClassroomPermissions/ana"), false);
});

test("Firmas: sin documento conserva el ACL histórico y el override solo restringe", async () => {
  const profiles = {
    admin, ana: seedUsers()["users/ana"], tec: seedUsers()["users/tec"], otra: seedUsers()["users/otra"], baja: seedUsers()["users/baja"],
    impresion: { role: "collaborator", active: true, departments: ["Impresión"] }, mayus: { role: "Collaborator", active: true, team: "IMPRENTA" },
    solicitante: { role: "requester", active: true, department: "Imprenta" }, posicion: { role: "collaborator", active: true, position: "Imprenta" },
  };
  for (const [uid, profile] of Object.entries(profiles)) {
    const user = { uid, ...profile };
    if (uid === "admin") continue;
    const result = describeSignatures(user, {});
    assert.equal(result.permissions.view.effective, canAccessPrintshopByRules(user), `view ${uid}`);
    assert.equal(result.permissions.manage.effective, canCreatePrintProductByRules(user), `manage ${uid}`);
    assert.equal(result.permissions.view.configured, null);
  }
  const ana = { uid: "ana", ...profiles.ana };
  assert.equal(describeSignatures(ana, { manage: false }).permissions.manage.effective, false);
  assert.equal(describeSignatures(ana, { view: false, manage: true }).permissions.manage.effective, false);
  const tec = { uid: "tec", ...profiles.tec };
  assert.equal(describeSignatures(tec, { manage: true }).permissions.manage.effective, false);
  assert.equal(describeSignatures(tec, {}).permissions.manage.editable, false);
  assert.equal(describeSignatures(tec, {}).permissions.view.effective, true);
  assert.equal(canAccessPrintshopByRules({ ...profiles.posicion }), false, "position no cuenta, como en las reglas");
});

test("Firmas: guardar crea y elimina el documento y rechaza a quien no cumple requisitos", async () => {
  const env = setup();
  const ana = await view(env, "ana", "printshop-signatures");
  await env.handlers.save(env.request({ changes: [change("ana", "printshop-signatures", ana.revision, { manage: false })] }));
  assert.deepEqual(env.db.store.get("printshopSignaturePermissions/ana").permissions, { manage: false });
  const after = await view(env, "ana", "printshop-signatures");
  assert.equal(after.permissions.manage.effective, false);
  assert.equal(after.permissions.view.effective, true);
  await env.handlers.save(env.request({ changes: [change("ana", "printshop-signatures", after.revision, { manage: null })] }));
  assert.equal(env.db.store.has("printshopSignaturePermissions/ana"), false);
  const tec = await view(env, "tec", "printshop-signatures");
  await assert.rejects(env.handlers.save(env.request({ changes: [change("tec", "printshop-signatures", tec.revision, { manage: true })] })), { code: "failed-precondition" });
  const otra = await view(env, "otra", "printshop-signatures");
  await assert.rejects(env.handlers.save(env.request({ changes: [change("otra", "printshop-signatures", otra.revision, { view: false })] })), { code: "failed-precondition" });
  assert.equal(env.db.store.has("printshopSignaturePermissions/otra"), false);
});

test("Gestor de Impresiones: la evaluación coincide con canDo de functions/ en toda la matriz", () => {
  assert.deepEqual([...PRODUCTION_KEYS], [...production.PERMISSION_KEYS]);
  assert.deepEqual({ ...PRODUCTION_OPERATOR_DEFAULTS }, { ...production.OPERATOR_DEFAULTS });
  for (const key of PRODUCTION_KEYS) for (const rule of [undefined, {}, { operator: true }, { operator: false }, { allowUids: ["u"] }, { denyUids: ["u"] }, { allowUids: ["u"], denyUids: ["u"] }, { operator: false, allowUids: ["u"] }, { operator: true, denyUids: ["u"] }, { allowUids: ["otro"] }]) {
    const user = { uid: "u", role: "collaborator", active: true, department: "Imprenta" };
    const rules = rule ? { [key]: rule } : {};
    const expected = production.canDo({ uid: "u", isAdmin: false, canAccessPrintshop: true }, { permissions: rules }, key);
    assert.equal(describeProduction(user, rules).permissions[key].effective, expected, `${key} ${JSON.stringify(rule)}`);
    assert.equal(describeProduction({ ...user, department: "Ventas" }, rules).permissions[key].effective, false);
    assert.equal(describeProduction({ ...user, active: false }, rules).permissions[key].effective, false);
    assert.equal(describeProduction({ ...user, archived: true }, rules).permissions[key].effective, false);
  }
});

test("Gestor de Impresiones: guarda solo el uid objetivo, conserva operador y listas ajenas y registra evento", async () => {
  const settings = { certificateEnabled: true, routing: { revision: 3 }, permissions: { inventory: { operator: false, allowUids: ["x"], denyUids: ["y"] }, create: { operator: true } } };
  const env = setup({ ...seedUsers(), "printSettings/production": settings });
  const ana = await view(env, "ana", "print-production");
  assert.equal(ana.permissions.inventory.effective, false);
  assert.equal(ana.permissions.create.effective, true);
  await env.handlers.save(env.request({ changes: [change("ana", "print-production", ana.revision, { inventory: true, create: false, manage: null })] }));
  const saved = env.db.store.get("printSettings/production");
  assert.deepEqual(saved.permissions.inventory, { operator: false, allowUids: ["x", "ana"], denyUids: ["y"] });
  assert.deepEqual(saved.permissions.create, { operator: true, denyUids: ["ana"] });
  assert.equal(saved.certificateEnabled, true); assert.deepEqual(saved.routing, { revision: 3 });
  assert.equal(saved.updatedByUid, "admin");
  const events = [...env.db.store.entries()].filter(([path]) => path.startsWith("printSettings/production/events/"));
  assert.equal(events.length, 1); assert.equal(events[0][1].type, "settings_updated");
  const after = await view(env, "ana", "print-production");
  assert.equal(after.permissions.inventory.effective, true); assert.equal(after.permissions.create.effective, false);
  await env.handlers.save(env.request({ changes: [change("ana", "print-production", after.revision, { inventory: null, create: null })] }));
  assert.deepEqual(env.db.store.get("printSettings/production").permissions, { inventory: { operator: false, allowUids: ["x"], denyUids: ["y"] }, create: { operator: true } });
  await assert.rejects(env.handlers.save(env.request({ changes: [change("ana", "print-production", after.revision, { quality: false })] })), { code: "aborted" });
  const otra = await view(env, "otra", "print-production");
  await assert.rejects(env.handlers.save(env.request({ changes: [change("otra", "print-production", otra.revision, { quality: true })] })), { code: "failed-precondition" });
});

test("Gestor de Impresiones: dos filas del mismo lote se acumulan en un único documento y un inactivo no se edita", async () => {
  const env = setup({ ...seedUsers(), "users/ben": { role: "collaborator", active: true, name: "Ben", departmentNames: ["Imprenta"] } });
  const ana = await view(env, "ana", "print-production"); const ben = await view(env, "ben", "print-production"); const baja = await view(env, "baja", "print-production");
  await assert.rejects(env.handlers.save(env.request({ changes: [change("baja", "print-production", baja.revision, { supplies: true })] })), { code: "failed-precondition" });
  assert.deepEqual(await env.handlers.save(env.request({ changes: [change("ana", "print-production", ana.revision, { supplies: true }), change("ben", "print-production", ben.revision, { supplies: true })] })), { updated: 2 });
  assert.deepEqual(env.db.store.get("printSettings/production").permissions.supplies.allowUids, ["ana", "ben"]);
  assert.equal([...env.db.store.keys()].filter(path => path.startsWith("printSettings/production/events/")).length, 1);
  assert.equal((await view(env, "ben", "print-production")).permissions.supplies.effective, true);
});

test("revisión de la gestión local de Active Classroom: atómica, auditada y compatible con clientes anteriores", async () => {
  const manager = { uid: "manager", active: true, role: "collaborator", name: "Gestora", activeClassroomPermissions: { access: true, managePermissions: true } };
  const db = fakeDb({ ...seedUsers(), "users/manager": manager,
    "activeClassroomPermissions/manager": { permissions: manager.activeClassroomPermissions } });
  const handlers = createPermissionHandlers({ db, getProfile: async () => manager, timestamp });
  const request = data => ({ auth: { uid: "manager" }, data });
  const first = (await handlers.list(request({}))).collaborators.find(item => item.uid === "ana");
  const saved = await handlers.save(request({ uid: "ana", permissions: { access: true, uploadMaterial: true }, revision: first.revision }));
  assert.equal(saved.permissions.publishVersions, false);
  assert.equal((await handlers.list(request({}))).collaborators.find(item => item.uid === "ana").revision, saved.revision);
  await assert.rejects(handlers.save(request({ uid: "ana", permissions: { access: false }, revision: first.revision })), { code: "aborted" });
  assert.equal(db.store.get("activeClassroomPermissions/ana").permissions.access, true);
  await assert.rejects(handlers.save(request({ uid: "ana", permissions: { access: false }, revision: 5 })), { code: "invalid-argument" });
  await handlers.save(request({ uid: "ana", permissions: { access: false } }));
  const audit = [...db.store.entries()].filter(([path]) => path.startsWith("accessCenterAudit/")).map(([, value]) => value);
  assert.deepEqual(audit.map(entry => [entry.key, entry.before, entry.after, entry.origin, entry.actorUid]).sort(), [["access", null, true, "local", "manager"], ["access", true, false, "local", "manager"], ["uploadMaterial", null, true, "local", "manager"], ["uploadMaterial", true, false, "local", "manager"]].sort());
  await assert.rejects(handlers.save(request({ uid: "admin", permissions: { access: true } })), { code: "failed-precondition" });
  db.store.delete("activeClassroomPermissions/manager");
  await assert.rejects(handlers.save(request({ uid: "ana", permissions: { access: true } })), { code: "permission-denied" });
});

test("el catálogo de Firmas está aplicado en reglas Firestore y Storage y la lista de Imprenta no deriva", () => {
  const firestore = readFileSync("firestore.rules", "utf8"); const storage = readFileSync("storage.rules", "utf8");
  assert.match(firestore, /printshopSignaturePermissions\/\$\(uid\)/);
  assert.match(firestore, /get\("view", true\) != false/); assert.match(firestore, /get\("manage", true\) != false/);
  assert.match(storage, /printshopSignaturePermissions\/\$\(request\.auth\.uid\)/);
  assert.match(storage, /allow create, update: if signedIn\(\)\s+&& canWritePrintshopSignatures\(\)/);
  assert.match(firestore, /match \/accessCenterAudit\/\{entryId\} \{\s+allow read, write: if false;/);
  for (const name of [...PRINTSHOP_EXACT, ...PRODUCTION_EXACT]) assert.ok(firestore.includes(`"${name}"`), name);
});

test("el historial exige autorización y pagina sin perder coincidencias después de una página vacía", async () => {
  const seed = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`accessCenterAudit/event${i}`, {
    uid: i === 0 ? "ana" : "otra", moduleId: "active-classroom", actorUid: "admin", changedAt: new Date(1000 * (i + 1)),
  }]));
  const env = setup({ ...seedUsers(), ...seed });
  const originalCollection = env.db.collection;
  env.db.collection = path => {
    const collection = originalCollection(path);
    if (path !== "accessCenterAudit") return collection;
    return { ...collection, orderBy: () => {
      let after = null;
      const range = [];
      const query = {
        startAfter: ref => { after = ref.id; return query; },
        where: (_, operator, bound) => { range.push([operator, bound]); return query; },
        limit: limit => ({ get: async () => {
          const { docs } = await collection.get();
          const ordered = docs.sort((a, b) => b.data().changedAt - a.data().changedAt);
          const start = after === null ? 0 : ordered.findIndex(doc => doc.id === after) + 1;
          return { docs: ordered.slice(start).filter(doc => range.every(([operator, bound]) =>
            operator === ">=" ? doc.data().changedAt >= bound : doc.data().changedAt <= bound
          )).slice(0, limit) };
        } }),
      };
      return query;
    } };
  };
  const filters = { uid: "ana", moduleId: "active-classroom", actorUid: "admin", since: new Date(0).toISOString() };
  await assert.rejects(env.handlers.listHistory(env.request({ filters }, "ana")), { code: "permission-denied" });
  const first = await env.handlers.listHistory(env.request({ filters }));
  assert.deepEqual(first, { history: [], nextCursor: "event1" });
  const next = await env.handlers.listHistory(env.request({ cursor: first.nextCursor, filters }));
  assert.deepEqual(next.history.map(entry => entry.id), ["event0"]);
  assert.equal(next.nextCursor, null);
});


test("Los registros operativos heredan el permiso y admiten revocaciones independientes", async () => {
  const env = setup();
  const modules = ["ideas-incubator", "bug-reports", "purchase-requests", "team-agenda"];
  const overrides = [];
  for (const moduleId of modules) {
    const initial = await view(env, "ana", moduleId);
    assert.deepEqual(initial.permissions.submit, { configured: null, effective: true, inherited: true, editable: true });
    overrides.push(change("ana", moduleId, initial.revision, { submit: false }));
  }
  assert.deepEqual(await env.handlers.save(env.request({ changes: overrides })), { updated: 4 });
  const revoked = await view(env, "ana", "ideas-incubator");
  assert.equal(revoked.permissions.submit.effective, false);
  await env.handlers.save(env.request({ changes: [change("ana", "ideas-incubator", revoked.revision, { submit: null })] }));
  assert.equal((await view(env, "ana", "ideas-incubator")).permissions.submit.effective, true);
  assert.equal((await view(env, "ana", "bug-reports")).permissions.submit.effective, false);
  assert.equal((await view(env, "ana", "purchase-requests")).permissions.submit.effective, false);
});

test("el permiso de comentar conserva el predicado histórico de Correcciones de material", () => {
  const { qualifiesForMaterialCorrections } = require("../drive/accessCenterAdapters");
  const { canProfileAccessMaterialCorrections } = require("../functions/materialCorrections");
  const profiles = [
    { role: "collaborator", departmentIds: ["desarrollo-de-material"] },
    { role: "collaborator", departmentNames: ["Desarrollo de Material"] },
    { role: "collaborator", department: "Contabilidad" },
    { role: "requester", departmentId: "desarrollo-de-material" },
  ];
  for (const profile of profiles) {
    assert.equal(qualifiesForMaterialCorrections(profile), canProfileAccessMaterialCorrections({ ...profile, active: true }));
  }
});
