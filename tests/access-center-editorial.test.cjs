const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { createEditorialAccessHandlers, aclOf, capabilitiesOf, LEVELS } = require("../drive/accessCenterEditorial");
const { createAccessCenterHandlers } = require("../drive/accessCenter");

const DELETE = Symbol("delete");

// Firestore en memoria: lecturas antes de escrituras, `update` con rutas con puntos y centinela de borrado.
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([path, value]) => [path, structuredClone(value)]));
  let autoId = 0;
  const snapshot = path => ({ id: path.split("/").pop(), exists: store.has(path), data: () => structuredClone(store.get(path)) });
  const docRef = path => ({ path, get: async () => snapshot(path) });
  const children = path => [...store.keys()].filter(key => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/")).map(snapshot);
  const collectionRef = path => ({
    doc: id => docRef(`${path}/${id ?? `auto${++autoId}`}`),
    limit: count => ({ get: async () => ({ docs: children(path).slice(0, count) }) }),
  });
  function applyUpdate(path, changes) {
    const target = structuredClone(store.get(path));
    for (const [field, value] of Object.entries(changes)) {
      const parts = field.split(".");
      let node = target;
      for (const part of parts.slice(0, -1)) {
        if (value === DELETE && !node?.[part]) { node = null; break; }
        node = node[part] = node[part] ?? {};
      }
      if (value === DELETE) { if (node) delete node[parts.at(-1)]; } else node[parts.at(-1)] = value;
    }
    store.set(path, target);
  }
  return {
    store, collection: collectionRef,
    runTransaction: async operation => {
      const writes = []; let wrote = false;
      const tx = {
        get: async ref => { assert.equal(wrote, false, "lectura después de una escritura"); return snapshot(ref.path); },
        update: (ref, changes) => { wrote = true; writes.push(() => { assert.equal(store.has(ref.path), true); applyUpdate(ref.path, changes); }); },
        create: (ref, value) => { wrote = true; writes.push(() => { assert.equal(store.has(ref.path), false); store.set(ref.path, structuredClone(value)); }); },
      };
      const result = await operation(tx);
      writes.forEach(apply => apply());
      return result;
    },
  };
}

const seed = () => ({
  "users/admin": { role: "admin", active: true, name: "Ada", email: "ada@x.test" },
  "users/boss": { role: " Admin ", active: true, name: "Boss" },
  "users/dueno": { role: "collaborator", active: true, name: "Dueño" },
  "users/ana": { role: "collaborator", active: true, name: "Ana", email: "ana@x.test" },
  "users/beto": { role: "collaborator", active: true, name: "Beto" },
  "users/cris": { role: "collaborator", active: true, name: "Cris" },
  "users/baja": { role: "collaborator", active: false, name: "Baja" },
  "users/ajeno": { role: "collaborator", active: true, name: "Ajeno" },
  "users/ac-device-1": { role: "collaborator", active: true },
  "editorialProjects/p1": {
    name: "Libro", ownerUid: "dueno", collaboratorUids: ["ana", "beto", "cris", "baja", "boss"],
    editorialPermissions: { users: { ana: "viewer", beto: "publisher", ajeno: "viewer" }, departments: { d1: "manager" } },
    centralEditorialRestrictions: { ana: true },
    createdAt: "t0", updatedAt: "t0",
  },
  // ACL histórica: lector sin marca (conserva su acceso a plantillas/recursos) y comentarista ya restringido desde el Centro.
  "editorialProjects/p3": { name: "Histórica", ownerUid: "dueno", collaboratorUids: ["ana", "beto"], editorialPermissions: { users: { ana: "viewer", beto: "commenter" } }, centralEditorialRestrictions: { beto: true } },
  "editorialProjects/p2": { name: "Sin ACL", ownerUid: "dueno", collaboratorUids: ["ana"] },
  "editorialProjects/rota": { name: "Rota", ownerUid: "dueno", collaboratorUids: ["ana"], editorialPermissions: { users: "viewer" } },
});

let clock = 0;
function setup(data = seed(), actorUid = "admin") {
  const db = fakeDb(data); const logs = [];
  const logger = { info: (...args) => logs.push(["info", ...args]), warn: (...args) => logs.push(["warn", ...args]), error: (...args) => logs.push(["error", ...args]) };
  const getProfile = async uid => { const value = db.store.get(`users/${uid}`); if (!value) throw Object.assign(new Error("sin perfil"), { code: "permission-denied" }); return { uid, ...value }; };
  const handlers = createEditorialAccessHandlers({ db, getProfile, timestamp: () => new Date(Date.UTC(2026, 11, 16, 12, 0, 0, ++clock)), deleteField: () => DELETE, logger });
  return { db, logs, handlers, request: (data, uid = actorUid) => ({ auth: uid ? { uid } : undefined, data }) };
}
const member = async (env, projectId, uid) => (await env.handlers.list(env.request({ projectId }))).members.find(item => item.uid === uid);
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code);
const acl = (env, id = "p1") => env.db.store.get(`editorialProjects/${id}`).editorialPermissions;
const audit = env => [...env.db.store.entries()].filter(([path]) => path.startsWith("accessCenterAudit/")).map(([, value]) => value);

test("solo expone lector, comentarista y editor de contenido", async () => {
  const env = setup();
  assert.deepEqual(LEVELS.map(level => level.value), ["viewer", "commenter", "content_editor"]);
  assert.deepEqual((await env.handlers.list(env.request({}))).levels, LEVELS);
  const current = await member(env, "p1", "ana");
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "ana", level: "publisher", revision: current.revision })), "invalid-argument");
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "ana", level: "manager", revision: current.revision })), "invalid-argument");
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "ana", level: "designer", revision: current.revision })), "invalid-argument");
  assert.equal(acl(env).users.ana, "viewer");
});

test("lista proyectos y miembros con el efecto real de cada nivel", async () => {
  const env = setup();
  const projects = await env.handlers.list(env.request({}));
  assert.deepEqual(projects.projects.map(item => [item.name, item.memberCount]), [["Histórica", 2], ["Libro", 5], ["Rota", 1], ["Sin ACL", 1]]);
  assert.equal(projects.truncated, false);
  const detail = await env.handlers.list(env.request({ projectId: "p1" }));
  assert.equal(detail.members[0].uid, "dueno");
  assert.equal(detail.members[0].protected, "owner");
  assert.equal(detail.members[0].editable, false);
  const byUid = Object.fromEntries(detail.members.map(item => [item.uid, item]));
  assert.deepEqual(byUid.ana.capabilities, { read: true, comment: false, edit: false, publish: false, resources: false });
  assert.equal(byUid.ana.effectiveLevel, "viewer");
  assert.equal(byUid.ana.enforced, true);
  assert.equal(byUid.ana.editable, true);
  // publisher guardado: se muestra con su efecto real, pero no es un nivel ofrecido
  assert.equal(byUid.beto.configured, "publisher");
  assert.equal(byUid.beto.exposed, false);
  assert.equal(byUid.beto.capabilities.publish, true);
  assert.equal(byUid.beto.effectiveLevel, "publisher");
  // sin entrada = editor heredado (compatibilidad), sin publicar
  assert.equal(byUid.cris.configured, null);
  assert.equal(byUid.cris.inherited, true);
  assert.equal(byUid.cris.effectiveLevel, "content_editor");
  assert.equal(byUid.baja.effectiveLevel, "none");
  assert.equal(byUid.baja.capabilities.read, false);
  assert.equal(byUid.boss.protected, "admin");
  assert.equal(byUid.boss.editable, false);
  // entrada sin membresía: visible, inerte, no editable
  assert.equal(byUid.ajeno.member, false);
  assert.equal(byUid.ajeno.editable, false);
  assert.equal(byUid.ajeno.effectiveLevel, "none");
  assert.deepEqual(detail.members.map(item => item.member).join(), "true,true,true,true,true,true,false");
});

test("guarda un nivel preservando membresía, departamentos, propietario y el resto de la ACL", async () => {
  const env = setup();
  const before = structuredClone(env.db.store.get("editorialProjects/p1"));
  const { revision } = await member(env, "p1", "cris");
  assert.deepEqual(await env.handlers.save(env.request({ projectId: "p1", uid: "cris", level: "commenter", revision })), { updated: 1 });
  const project = env.db.store.get("editorialProjects/p1");
  assert.deepEqual(project.editorialPermissions.users, { ...before.editorialPermissions.users, cris: "commenter" });
  assert.deepEqual(project.editorialPermissions.departments, before.editorialPermissions.departments);
  assert.deepEqual(project.collaboratorUids, before.collaboratorUids);
  assert.equal(project.ownerUid, "dueno");
  assert.equal(project.name, "Libro");
  assert.equal(project.createdAt, "t0");
  assert.equal(project.updatedBy.uid, "admin");
  assert.equal((await member(env, "p1", "cris")).effectiveLevel, "commenter");
  // la restricción de lector/comentarista queda marcada (y solo la de cris); el cliente no puede tocar la marca
  assert.deepEqual(project.centralEditorialRestrictions, { ana: true, cris: true });
  const [entry] = audit(env);
  assert.deepEqual({ moduleId: entry.moduleId, uid: entry.uid, key: entry.key, before: entry.before, after: entry.after, origin: entry.origin, projectId: entry.projectId, projectName: entry.projectName, actorUid: entry.actorUid }, { moduleId: "editorial-projects", uid: "cris", key: "level", before: null, after: "commenter", origin: "central", projectId: "p1", projectName: "Libro", actorUid: "admin" });
});

test("crea la ACL cuando no existe y `null` quita la entrada sin tocar el resto", async () => {
  const env = setup();
  const created = await member(env, "p2", "ana");
  await env.handlers.save(env.request({ projectId: "p2", uid: "ana", level: "viewer", revision: created.revision }));
  assert.deepEqual(acl(env, "p2"), { users: { ana: "viewer" } });
  assert.deepEqual(env.db.store.get("editorialProjects/p2").centralEditorialRestrictions, { ana: true });
  const { revision } = await member(env, "p1", "ana");
  await env.handlers.save(env.request({ projectId: "p1", uid: "ana", level: null, revision }));
  assert.deepEqual(acl(env).users, { beto: "publisher", ajeno: "viewer" });
  assert.deepEqual(env.db.store.get("editorialProjects/p1").centralEditorialRestrictions, {});
  assert.equal((await member(env, "p1", "ana")).effectiveLevel, "content_editor");
  assert.equal(audit(env)[1].before, "viewer");
  assert.equal(audit(env)[1].after, null);
});

test("sustituir un nivel no ofrecido por uno ofrecido es un cambio auditado", async () => {
  const env = setup();
  const { revision } = await member(env, "p1", "beto");
  await env.handlers.save(env.request({ projectId: "p1", uid: "beto", level: "content_editor", revision }));
  assert.equal(acl(env).users.beto, "content_editor");
  assert.equal((await member(env, "p1", "beto")).capabilities.publish, false);
  assert.deepEqual(audit(env).map(entry => [entry.before, entry.after]), [["publisher", "content_editor"]]);
});

test("una ACL histórica sin marca conserva su acceso hasta que el Centro la guarda", async () => {
  const env = setup();
  const legacy = await member(env, "p3", "ana");
  assert.equal(legacy.configured, "viewer");
  assert.equal(legacy.enforced, false);
  assert.equal(legacy.capabilities.resources, true);
  assert.equal(legacy.capabilities.edit, false);
  assert.match(legacy.reason, /sin restricción central/);
  assert.equal(legacy.editable, true);
  const marked = await member(env, "p3", "beto");
  assert.equal(marked.enforced, true);
  assert.deepEqual(marked.capabilities, { read: true, comment: true, edit: false, publish: false, resources: false });
  // Cambiar explícitamente el nivel activa la restricción (la revisión incluye la marca).
  assert.deepEqual(await env.handlers.save(env.request({ projectId: "p3", uid: "ana", level: "commenter", revision: legacy.revision })), { updated: 1 });
  const after = await member(env, "p3", "ana");
  assert.equal(after.enforced, true);
  assert.equal(after.capabilities.resources, false);
  assert.deepEqual(env.db.store.get("editorialProjects/p3").centralEditorialRestrictions, { ana: true, beto: true });
  // pasar a editor retira solo la marca de ese uid; la entrada del otro no cambia
  await env.handlers.save(env.request({ projectId: "p3", uid: "beto", level: "content_editor", revision: marked.revision }));
  assert.deepEqual(env.db.store.get("editorialProjects/p3").centralEditorialRestrictions, { ana: true });
  assert.equal(acl(env, "p3").users.ana, "commenter");
  assert.equal((await member(env, "p3", "beto")).capabilities.resources, true);
});

test("un cambio sin efecto no escribe ni audita", async () => {
  const env = setup();
  const { revision } = await member(env, "p1", "ana");
  assert.deepEqual(await env.handlers.save(env.request({ projectId: "p1", uid: "ana", level: "viewer", revision })), { updated: 0 });
  assert.equal(audit(env).length, 0);
  assert.equal(env.db.store.get("editorialProjects/p1").updatedAt, "t0");
});

test("protege propietario, administradores, dispositivos y a quien no es colaborador", async () => {
  const env = setup();
  const attempt = (uid, extra = {}) => env.handlers.save(env.request({ projectId: "p1", uid, level: "viewer", revision: "x", ...extra }));
  await rejects(attempt("dueno"), "failed-precondition");
  await rejects(attempt("boss"), "failed-precondition");
  await rejects(attempt("admin"), "failed-precondition");
  await rejects(attempt("ajeno"), "failed-precondition");
  await rejects(attempt("ac-device-1"), "invalid-argument");
  await rejects(attempt("fantasma"), "not-found");
  await rejects(attempt("ana", { projectId: "noexiste" }), "not-found");
  assert.deepEqual(acl(env).users, { ana: "viewer", beto: "publisher", ajeno: "viewer" });
  assert.equal(audit(env).length, 0);
  // otorgar un nivel nunca añade membresía
  assert.deepEqual(env.db.store.get("editorialProjects/p1").collaboratorUids, ["ana", "beto", "cris", "baja", "boss"]);
});

test("rechaza revisiones obsoletas y cambios concurrentes sin escribir", async () => {
  const env = setup();
  const { revision } = await member(env, "p1", "cris");
  await env.handlers.save(env.request({ projectId: "p1", uid: "cris", level: "viewer", revision }));
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "cris", level: "commenter", revision })), "aborted");
  // un cambio local del propietario sobre el mismo uid también invalida la revisión
  const current = await member(env, "p1", "ana");
  env.db.store.get("editorialProjects/p1").editorialPermissions.users.ana = "commenter";
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "ana", level: "content_editor", revision: current.revision })), "aborted");
  assert.equal(acl(env).users.ana, "commenter");
  assert.equal(audit(env).length, 1);
});

test("una ACL ilegible bloquea la edición y se informa como bloqueada", async () => {
  const env = setup();
  const view = await member(env, "rota", "ana");
  assert.equal(view.effectiveLevel, "blocked");
  assert.equal(view.editable, false);
  assert.equal(view.capabilities.read, true);
  assert.equal(view.capabilities.edit, false);
  await rejects(env.handlers.save(env.request({ projectId: "rota", uid: "ana", level: "viewer", revision: view.revision })), "failed-precondition");
  assert.equal(acl(env, "rota").users, "viewer");
});

test("solo administradores activos con rol exacto; valida la forma de las solicitudes", async () => {
  const data = seed();
  data["users/vicio"] = { role: "Admin", active: true };
  data["users/inactivo"] = { role: "admin", active: false };
  const env = setup(data);
  const ok = { projectId: "p1", uid: "ana", level: "viewer", revision: "x" };
  await rejects(env.handlers.list(env.request({}, null)), "unauthenticated");
  await rejects(env.handlers.save(env.request(ok, null)), "unauthenticated");
  for (const uid of ["dueno", "ana", "inactivo", "vicio"]) {
    await rejects(env.handlers.list(env.request({}, uid)), "permission-denied");
    await rejects(env.handlers.save(env.request(ok, uid)), "permission-denied");
  }
  await rejects(env.handlers.save(env.request(ok, "fantasma")), "permission-denied");
  await rejects(env.handlers.list(env.request({ projectId: "../x" })), "invalid-argument");
  await rejects(env.handlers.list(env.request({ otro: 1 })), "invalid-argument");
  for (const bad of [undefined, null, [], { ...ok, extra: 1 }, { projectId: "p1", uid: "ana", level: "viewer" }, { ...ok, level: undefined }, { ...ok, level: "" }, { ...ok, revision: "" }, { ...ok, uid: "a/b" }, { ...ok, projectId: 7 }]) {
    await rejects(env.handlers.save(env.request(bad)), "invalid-argument");
  }
  assert.equal(audit(env).length, 0);
});

test("respeta el límite de proyectos y avisa que se truncó", async () => {
  const data = seed();
  const env = setup(data);
  const limited = createEditorialAccessHandlers({ db: env.db, getProfile: async uid => ({ uid, ...env.db.store.get(`users/${uid}`) }), timestamp: () => new Date(), deleteField: () => DELETE, projectLimit: 2 });
  const result = await limited.list(env.request({}));
  assert.equal(result.projects.length, 2);
  assert.equal(result.truncated, true);
});

test("el historial central devuelve el proyecto de la fila", async () => {
  const env = setup();
  const { revision } = await member(env, "p1", "cris");
  await env.handlers.save(env.request({ projectId: "p1", uid: "cris", level: "viewer", revision }));
  const docs = [...env.db.store.keys()].filter(path => path.startsWith("accessCenterAudit/")).map(path => ({ id: path.split("/").pop(), data: () => env.db.store.get(path) }));
  const center = createAccessCenterHandlers({
    db: { collection: () => ({ orderBy: () => ({ limit: () => ({ get: async () => ({ docs }) }) }), get: async () => ({ docs: [] }) }) },
    getProfile: async uid => ({ uid, ...env.db.store.get(`users/${uid}`) }), timestamp: () => new Date(), adapters: [],
  });
  const { history } = await center.list(env.request({}));
  assert.equal(history[0].projectId, "p1");
  assert.equal(history[0].projectName, "Libro");
  assert.equal(history[0].after, "viewer");
});

// Deriva: las capacidades que se informan deben ser las que implementan firestore.rules y storage.rules.
test("las capacidades replican las reglas de Firestore y Storage", () => {
  const firestore = readFileSync("firestore.rules", "utf8");
  const storage = readFileSync("storage.rules", "utf8");
  const squash = text => text.replace(/\s+/g, " ");
  const fn = (text, name) => squash(text.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}`))[0]);
  const rule = squash(firestore);
  // edición = acceso ∧ (propietario/admin ∨ nivel ∉ {viewer, commenter}); el contenido usa la misma función
  assert.match(fn(firestore, "canEditEditorialProject"), /centralEditorialWriteAllowed/);
  assert.match(fn(firestore, "canEditEditorialContent"), /editorialUserLevel.*viewer.*commenter/);
  assert.match(fn(storage, "canWriteEditorialStorage"), /canAccessEditorialProject\(projectId\) && \( isAdmin\(\) \|\| editorialProjectData\(projectId\)\.ownerUid == request\.auth\.uid \|\| \(editorialStorageUserLevel\(projectId\) != "viewer" && editorialStorageUserLevel\(projectId\) != "commenter"\) \)/);
  // comentarios: solo viewer bloqueado; publicaciones: publisher o manager
  assert.match(rule, /match \/comments\/\{commentId\} \{ allow read: if canAccessEditorialProject\(projectId\); allow create, update, delete: if \(canAccessEditorialProject\(\(projectId\)\) && \(isEditorialOwnerOrAdmin\(\(projectId\)\) \|\| editorialUserLevel\(\(projectId\)\) != "viewer"\)\);/);
  assert.match(rule, /match \/publications\/\{publicationId\} \{ allow read: if canAccessEditorialProject\(projectId\); allow create, update: if \(canAccessEditorialProject\(\(projectId\)\) && \( isEditorialOwnerOrAdmin\(\(projectId\)\) \|\| editorialUserLevel\(\(projectId\)\) == "publisher" \|\| editorialUserLevel\(\(projectId\)\) == "manager" \)\);/);
  // documento del proyecto: el colaborador solo edita metadatos si no es viewer/commenter
  assert.match(rule, /centralEditorialWriteAllowed\(resource\.data\) && changesOnly/);
  // plantillas y borrado en Storage también dependen del nivel
  assert.match(fn(storage, "canEditEditorialTemplate"), /centralEditorialStorageWriteAllowed/);
  assert.match(squash(storage), /allow delete: if centralEditorialStorageWriteAllowed\(projectId\)/);
  // el modelo del backend coincide con esas reglas
  const caps = (level, restricted = false) => capabilitiesOf(level, { active: true, valid: true, restricted });
  // sin marca (histórico) lector y comentarista conservan plantillas/recursos; con marca los pierden
  assert.deepEqual(caps("viewer"), { read: true, comment: false, edit: false, publish: false, resources: true });
  assert.deepEqual(caps("viewer", true), { read: true, comment: false, edit: false, publish: false, resources: false });
  assert.deepEqual(caps("commenter"), { read: true, comment: true, edit: false, publish: false, resources: true });
  assert.deepEqual(caps("commenter", true), { read: true, comment: true, edit: false, publish: false, resources: false });
  for (const restricted of [false, true]) {
    for (const level of ["", "content_editor", "designer", "reviewer", "otro"]) assert.deepEqual(caps(level, restricted), { read: true, comment: true, edit: true, publish: false, resources: true });
    for (const level of ["publisher", "manager"]) assert.deepEqual(caps(level, restricted), { read: true, comment: true, edit: true, publish: true, resources: true });
  }
  assert.deepEqual(capabilitiesOf("viewer", { active: false, valid: true, restricted: true }), { read: false, comment: false, edit: false, publish: false, resources: false });
  assert.deepEqual(aclOf({ editorialPermissions: { users: [] } }), { users: {}, valid: false });
  assert.deepEqual(aclOf({}), { users: {}, valid: true });
});

// Deriva con el cliente: los niveles ofrecidos existen y significan lo mismo en la UI del editor.
test("los niveles ofrecidos son niveles del editor y sus capacidades coinciden con la UI", async () => {
  const { EDITORIAL_LEVELS, levelCapabilities } = await import("../src/editorial/models/editorialPermissions.js");
  const labels = Object.fromEntries(EDITORIAL_LEVELS);
  for (const level of LEVELS) {
    assert.equal(level.label, labels[level.value]);
    const ui = levelCapabilities(level.value);
    assert.equal(ui.includes("comment"), level.capabilities.includes("comment"));
    assert.equal(ui.includes("edit_content"), level.capabilities.includes("edit"));
    assert.equal(ui.includes("publish"), false);
  }
});
