const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const projects = require("../drive/accessCenterProjects");

const { createProjectAccessHandlers } = projects;

// Firestore en memoria: lecturas antes de escrituras y `update` con campos de primer nivel.
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([path, value]) => [path, structuredClone(value)]));
  let autoId = 0;
  const snapshot = path => ({ id: path.split("/").pop(), exists: store.has(path), data: () => structuredClone(store.get(path)) });
  const docRef = path => ({ path, get: async () => snapshot(path) });
  const children = path => [...store.keys()].filter(key => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/")).map(snapshot);
  return {
    store,
    collection: path => ({
      doc: id => docRef(`${path}/${id ?? `auto${++autoId}`}`),
      limit: count => ({ get: async () => ({ docs: children(path).slice(0, count) }) }),
    }),
    runTransaction: async operation => {
      const writes = []; let wrote = false;
      const tx = {
        get: async ref => { assert.equal(wrote, false, "lectura después de una escritura"); return snapshot(ref.path); },
        update: (ref, changes) => { wrote = true; writes.push(() => { assert.equal(store.has(ref.path), true); store.set(ref.path, { ...store.get(ref.path), ...structuredClone(changes) }); }); },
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
  "users/resp": { role: "collaborator", active: true, name: "Resp" },
  "users/crea": { role: "collaborator", active: true, name: "Crea" },
  "users/ana": { role: "collaborator", active: true, name: "Ana", email: "ana@x.test" },
  "users/beto": { role: "collaborator", active: true, name: "Beto", email: "beto@x.test" },
  "users/cris": { role: "collaborator", active: true, name: "Cris", email: "cris@x.test" },
  "users/baja": { role: "collaborator", active: false, name: "Baja" },
  "users/ac-device-1": { role: "collaborator", active: true },
  "projects/p1": {
    title: "Plan anual", status: "En proceso", deleted: false, archived: false, assignedToUid: "resp", assignedToId: "resp", createdByUid: "crea",
    requesterArea: "Operación", campus: "Norte", departmentIds: ["d1"],
    collaboratorIds: ["ana"], collaboratorUids: ["ana"], collaboratorNames: ["Ana"], collaboratorEmails: ["ana@x.test"],
    collaboratorsIds: ["beto"], progress: 40, history: [{ id: "h1" }],
  },
  "projects/p2": { title: "Cerrado", status: "Finalizado", assignedToUid: "resp", collaboratorIds: ["ana"], collaboratorUids: ["ana"] },
  "projects/p3": { title: "Borrado", status: "Eliminado", deleted: true, assignedToUid: "resp" },
  "projects/p4": { title: "Nombres rotos", status: "En proceso", assignedToUid: "resp", collaboratorIds: ["ana"], collaboratorUids: ["ana"], collaboratorNames: [] },
  "projects/p5": { title: "Lista rota", status: "En proceso", assignedToUid: "resp", collaboratorIds: "ana" },
  "projects/p6": { title: "Heredado", status: "En proceso", assignedToUid: "resp", collaborators: ["beto", "cris"] },
});

let clock = 0;
function setup(data = seed(), actorUid = "admin") {
  const db = fakeDb(data); const logs = [];
  const logger = { info: (...args) => logs.push(["info", ...args]), warn: (...args) => logs.push(["warn", ...args]), error: (...args) => logs.push(["error", ...args]) };
  const getProfile = async uid => { const value = db.store.get(`users/${uid}`); if (!value) throw Object.assign(new Error("sin perfil"), { code: "permission-denied" }); return { uid, ...value }; };
  const handlers = createProjectAccessHandlers({ db, getProfile, timestamp: () => new Date(Date.UTC(2026, 11, 16, 12, 0, 0, ++clock)), logger });
  return { db, logs, handlers, request: (data, uid = actorUid) => ({ auth: uid ? { uid } : undefined, data }) };
}
const find = async (env, projectId, uid) => (await env.handlers.list(env.request({ projectId, uid }))).members[0];
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code);
const project = (env, id = "p1") => env.db.store.get(`projects/${id}`);
const audit = env => [...env.db.store.entries()].filter(([path]) => path.startsWith("accessCenterAudit/")).map(([, value]) => value);
const save = async (env, projectId, uid, member, revision) => env.handlers.save(env.request({ projectId, uid, member, revision: revision ?? (await find(env, projectId, uid)).revision }));

test("lista proyectos sin los eliminados y con su número de colaboradores", async () => {
  const env = setup();
  const result = await env.handlers.list(env.request({}));
  assert.deepEqual(result.projects.map(item => [item.title, item.memberCount, item.historical]), [["Cerrado", 1, true], ["Heredado", 0, false], ["Lista rota", 0, false], ["Nombres rotos", 1, false], ["Plan anual", 1, false]]);
  assert.deepEqual(result.limits, { maxRecipients: 20 });
  assert.equal(result.truncated, false);
});

test("describe pertenencia, vías protegidas y capacidades reales", async () => {
  const env = setup();
  const detail = await env.handlers.list(env.request({ projectId: "p1" }));
  assert.deepEqual(detail.members.map(item => [item.uid, item.state, item.protected]), [["resp", "none", "assignee"], ["crea", "none", "creator"], ["ana", "member", null], ["beto", "legacy", null]]);
  const byUid = Object.fromEntries(detail.members.map(item => [item.uid, item]));
  assert.deepEqual(byUid.ana.capabilities, { read: true, work: true, evidence: true });
  assert.equal(byUid.ana.editable, true);
  // lista heredada: Firestore sí, Storage no
  assert.deepEqual(byUid.beto.capabilities, { read: true, work: true, evidence: false });
  assert.equal(byUid.beto.enforced, false);
  assert.equal(byUid.beto.editable, true);
  assert.match(byUid.beto.reason, /Storage/);
  // responsable y creador: acceso propio, no editable
  assert.deepEqual(byUid.resp.capabilities, { read: true, work: true, evidence: true });
  assert.equal(byUid.resp.editable, false);
  assert.equal(byUid.crea.editable, false);
  // proyecto histórico: se lee, no se trabaja
  const closed = await find(setup(), "p2", "ana");
  assert.deepEqual(closed.capabilities, { read: true, work: false, evidence: true });
  // candidato sin pertenencia: devuelve solo a ese usuario
  const candidate = await find(env, "p1", "cris");
  assert.deepEqual([candidate.state, candidate.member, candidate.capabilities], ["none", false, { read: false, work: false, evidence: false }]);
  assert.equal((await find(env, "p1", "baja")).capabilities.read, false);
  assert.equal((await find(env, "p1", "boss")).protected, "admin");
});

test("añade un colaborador tocando solo las listas, nombres, correos y la huella de edición", async () => {
  const env = setup();
  const before = structuredClone(project(env));
  assert.deepEqual(await save(env, "p1", "cris", true), { updated: 1 });
  const after = project(env);
  assert.deepEqual(after.collaboratorIds, ["ana", "cris"]);
  assert.deepEqual(after.collaboratorUids, ["ana", "cris"]);
  assert.deepEqual(after.collaboratorNames, ["Ana", "Cris"]);
  assert.deepEqual(after.collaboratorEmails, ["ana@x.test", "cris@x.test"]);
  assert.equal(after.updatedBy, "admin");
  assert.equal(after.updatedByUid, "admin");
  assert.equal(after.updatedByName, "Ada");
  assert.equal(after.updatedByEmail, "ada@x.test");
  const touched = ["collaboratorIds", "collaboratorUids", "collaboratorNames", "collaboratorEmails", "updatedAt", "updatedBy", "updatedByUid", "updatedByName", "updatedByEmail"];
  for (const key of Object.keys(before)) if (!touched.includes(key)) assert.deepEqual(after[key], before[key], key);
  assert.deepEqual(Object.keys(after).filter(key => !(key in before)).sort(), ["updatedAt", "updatedBy", "updatedByEmail", "updatedByName", "updatedByUid"]);
  const [row, ...rest] = audit(env);
  assert.equal(rest.length, 0);
  assert.deepEqual([row.moduleId, row.uid, row.key, row.before, row.after, row.origin, row.projectId, row.projectName, row.actorUid], ["development-projects", "cris", "membership", "none", "member", "central", "p1", "Plan anual", "admin"]);
  assert.equal((await find(env, "p1", "cris")).capabilities.evidence, true);
});

test("quita al colaborador de todas las listas y de los nombres alineados sin tocar a los demás", async () => {
  const data = seed();
  Object.assign(data["projects/p1"], { collaboratorIds: ["cris", "ana"], collaboratorUids: ["ana", "cris"], collaboratorNames: ["Cris", "Ana"], collaboratorEmails: ["cris@x.test", "ana@x.test"], collaboratorsIds: ["cris", "beto"], collaborators: ["cris"] });
  const env = setup(data);
  assert.deepEqual(await save(env, "p1", "cris", false), { updated: 1 });
  const after = project(env);
  assert.deepEqual([after.collaboratorIds, after.collaboratorUids, after.collaboratorsIds, after.collaborators], [["ana"], ["ana"], ["beto"], []]);
  assert.deepEqual([after.collaboratorNames, after.collaboratorEmails], [["Ana"], ["ana@x.test"]]);
  assert.equal(after.assignedToUid, "resp");
  assert.equal(audit(env)[0].before, "member");
  assert.equal(audit(env)[0].after, "none");
  assert.deepEqual((await find(env, "p1", "cris")).capabilities, { read: false, work: false, evidence: false });
});

test("un colaborador heredado se normaliza o se retira por completo", async () => {
  const env = setup();
  assert.deepEqual(await save(env, "p1", "beto", true), { updated: 1 });
  assert.deepEqual(project(env).collaboratorIds, ["ana", "beto"]);
  assert.deepEqual(project(env).collaboratorsIds, ["beto"]);
  assert.equal((await find(env, "p1", "beto")).capabilities.evidence, true);
  assert.deepEqual([audit(env)[0].before, audit(env)[0].after], ["legacy", "member"]);
  const legacy = setup();
  assert.deepEqual(await save(legacy, "p1", "beto", false), { updated: 1 });
  assert.deepEqual(project(legacy).collaboratorsIds, []);
  assert.equal((await find(legacy, "p1", "beto")).state, "none");
  // proyecto con solo la lista heredada `collaborators`: no se crea ninguna lista nueva al quitar
  const onlyLegacy = setup();
  await save(onlyLegacy, "p6", "cris", false);
  assert.deepEqual(project(onlyLegacy, "p6").collaborators, ["beto"]);
  assert.equal("collaboratorIds" in project(onlyLegacy, "p6"), false);
});

test("sin cambios reales no escribe ni audita", async () => {
  const env = setup();
  const before = structuredClone(project(env));
  assert.deepEqual(await save(env, "p1", "ana", true), { updated: 0 });
  assert.deepEqual(await save(env, "p1", "cris", false), { updated: 0 });
  assert.deepEqual(project(env), before);
  assert.equal(audit(env).length, 0);
});

test("una revisión obsoleta aborta sin escribir", async () => {
  const env = setup();
  const { revision } = await find(env, "p1", "cris");
  await save(env, "p1", "cris", true);
  const snapshot = structuredClone(project(env));
  await rejects(save(env, "p1", "cris", false, revision), "aborted");
  assert.deepEqual(project(env), snapshot);
  assert.equal(audit(env).length, 1);
});

test("rechaza responsable, creador, administradores, dispositivos y usuarios inexistentes", async () => {
  const env = setup();
  for (const uid of ["resp", "crea", "boss"]) {
    await rejects(save(env, "p1", uid, true, (await find(env, "p1", uid)).revision), "failed-precondition");
    await rejects(save(env, "p1", uid, false, (await find(env, "p1", uid)).revision), "failed-precondition");
  }
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "ac-device-1", member: true, revision: "x" })), "invalid-argument");
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "nadie", member: true, revision: "x" })), "not-found");
  await rejects(env.handlers.save(env.request({ projectId: "nada", uid: "cris", member: true, revision: "x" })), "not-found");
  await rejects(env.handlers.save(env.request({ projectId: "p3", uid: "cris", member: true, revision: "x" })), "not-found");
  await rejects(env.handlers.list(env.request({ projectId: "p3" })), "not-found");
  assert.equal(audit(env).length, 0);
});

test("no añade usuarios inactivos pero sí permite retirarlos", async () => {
  const data = seed();
  data["projects/p1"].collaboratorIds.push("baja");
  data["projects/p1"].collaboratorUids.push("baja");
  data["projects/p1"].collaboratorNames.push("Baja");
  data["projects/p1"].collaboratorEmails.push("");
  const env = setup(data);
  await rejects(save(env, "p6", "baja", true), "failed-precondition");
  assert.deepEqual(await save(env, "p1", "baja", false), { updated: 1 });
  assert.deepEqual(project(env).collaboratorIds, ["ana"]);
  assert.deepEqual(project(env).collaboratorNames, ["Ana"]);
});

test("no toca proyectos con listas o nombres dañados", async () => {
  const env = setup();
  for (const id of ["p4", "p5"]) {
    const view = await find(env, id, "cris");
    assert.equal(view.editable, false);
    assert.ok(view.reason);
    await rejects(save(env, id, "cris", true, view.revision), "failed-precondition");
  }
  assert.deepEqual(project(env, "p4").collaboratorNames, []);
  assert.equal(project(env, "p5").collaboratorIds, "ana");
});

test("respeta el límite de 20 destinatarios de la supervisión", async () => {
  const data = seed();
  const ids = Array.from({ length: 19 }, (_, index) => `u${index}`);
  for (const id of ids) data[`users/${id}`] = { role: "collaborator", active: true, name: id };
  data["projects/p1"].collaboratorIds = ids;
  data["projects/p1"].collaboratorUids = ids;
  data["projects/p1"].collaboratorNames = ids.map(String);
  data["projects/p1"].collaboratorEmails = ids.map(String);
  const env = setup(data);
  // responsable (1) + 19 colaboradores = 20: un colaborador más excede el límite
  await rejects(save(env, "p1", "cris", true), "failed-precondition");
  assert.deepEqual(await save(env, "p1", "u0", false), { updated: 1 });
  assert.deepEqual(await save(env, "p1", "cris", true), { updated: 1 });
});

test("solo administradores activos con rol exacto, con campos exactos", async () => {
  const env = setup();
  await rejects(env.handlers.list(env.request({}, "ana")), "permission-denied");
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "cris", member: true, revision: "x" }, "ana")), "permission-denied");
  await rejects(env.handlers.save(env.request({ projectId: "p1", uid: "cris", member: true, revision: "x" }, "boss")), "permission-denied");
  await rejects(env.handlers.list(env.request({}, null)), "unauthenticated");
  const { revision } = await find(env, "p1", "cris");
  for (const data of [
    { projectId: "p1", uid: "cris", member: "true", revision }, { projectId: "p1", uid: "cris", member: true },
    { projectId: "p1", uid: "cris", member: true, revision, extra: 1 }, { projectId: "p1", uid: "../x", member: true, revision },
    { projectId: "p1", uid: "cris", member: true, revision: "" }, null,
  ]) await rejects(env.handlers.save(env.request(data)), "invalid-argument");
  await rejects(env.handlers.list(env.request({ uid: "cris" })), "invalid-argument");
  await rejects(env.handlers.list(env.request({ projectId: "p1", otro: 1 })), "invalid-argument");
  assert.equal(audit(env).length, 0);
});

// Deriva: la pertenencia que se informa y se escribe debe ser la que leen firestore.rules y storage.rules.
test("los campos de pertenencia coinciden con las reglas de Firestore y Storage", () => {
  const firestore = readFileSync("firestore.rules", "utf8");
  const storage = readFileSync("storage.rules", "utf8");
  const squash = text => text.replace(/\s+/g, " ");
  const fn = (text, name) => squash(text.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}`))[0]);
  const fields = (text, pattern) => [...text.matchAll(pattern)].map(match => match[1]);
  assert.deepEqual(fields(fn(firestore, "projectMatchesAssignment"), /"(\w+)"/g), projects.ASSIGNEE_FIELDS);
  assert.deepEqual(fields(fn(firestore, "projectMatchesCreator"), /"(\w+)"/g), projects.CREATOR_FIELDS);
  assert.deepEqual(fields(fn(firestore, "projectMatchesCollaboration"), /"(\w+)"/g), [...projects.CANONICAL_LISTS, ...projects.LEGACY_LISTS]);
  assert.deepEqual(fields(fn(firestore, "isHistoricalProjectData"), /status == "(\w+)"/g), projects.HISTORICAL_STATUSES);
  assert.match(fn(firestore, "isHistoricalProjectData"), /deleted == true.*archived == true/);
  assert.match(fn(firestore, "canWorkOnProject"), /!\(isHistoricalProjectData\(resource\.data\)\)/);
  assert.match(fn(firestore, "canWorkOnProject"), /isAssignedToProject\(\) \|\| isCollaboratorInProject\(\) \|\| isCreatorOfProject\(\)/);
  // Storage solo lee las dos listas canónicas, las asignaciones y el creador
  const storageCollab = fn(storage, "isCollaboratorInProject");
  assert.deepEqual(fields(storageCollab, /projectData\(projectId\)\.(\w+) is list/g), projects.CANONICAL_LISTS);
  for (const field of projects.LEGACY_LISTS) assert.doesNotMatch(storageCollab, new RegExp(field));
  assert.deepEqual(fields(fn(storage, "isAssignedToProject"), /"(\w+)" in projectData/g), projects.ASSIGNEE_FIELDS);
  assert.match(fn(storage, "canAccessProject"), /isAdmin\(\) \|\| isAssignedToProject\(projectId\) \|\| isCollaboratorInProject\(projectId\) \|\| isCreatorOfProject\(projectId\)/);
  assert.match(squash(storage), /match \/evidence\/\{projectId\}\/\{userUid\}\/\{fileName\} \{ allow read: if canAccessProject\(projectId\);/);
  // la supervisión limita los destinatarios a 20 contando responsables y colaboradores
  const supervision = readFileSync("functions/projectSupervision.js", "utf8");
  assert.match(supervision, /ids\.length > 20/);
  assert.match(supervision, /project\.assignedToUid, project\.assignedToId, \.\.\.\(Array\.isArray\(project\.collaboratorIds\)/);
  assert.equal(projects.MAX_RECIPIENTS, 20);
});
