// Adaptadores del Centro de Accesos. Contrato y guía para añadir uno: docs/centro-accesos/adaptadores.md.
const { HttpsError } = require("firebase-functions/v2/https");
const classroomCatalog = require("./activeClassroomPermissions.json");
const { revisionOf, isAdminUser } = require("./accessCenterAudit");
const { canAccessPrintshopByRules, canCreatePrintProductByRules, qualifiesAsProductionActor, canAccessTechnicalSupportByRules } = require("./accessCenterPrintshop");

const ADMIN_REASON = "Administrador: acceso completo, no editable.";
const stale = () => new HttpsError("aborted", "Los permisos cambiaron mientras los editabas. Recarga e inténtalo de nuevo.");
const state = (configured, effective, editable, reason) => ({ configured, effective, inherited: configured === null, editable, ...(reason ? { reason } : {}) });
const booleanEntries = (source, keys) => Object.fromEntries(keys.filter(key => typeof source?.[key] === "boolean").map(key => [key, source[key]]));

/* ---------- Adaptador genérico: un documento de concesión por uid ---------- */
function createPerUserAdapter({ id, label, description, permissions, collection, describeUser }) {
  const keys = permissions.map(item => item.key);
  const storedOf = snapshot => booleanEntries(snapshot?.exists ? snapshot.data()?.permissions : {}, keys);
  return {
    id, label, description, mode: "editable", permissions, keys,
    async load({ db }) {
      const snapshot = await db.collection(collection).get();
      return new Map(snapshot.docs.map(doc => [doc.id, storedOf(doc)]));
    },
    describe: (user, ctx) => describeUser(user, ctx.get(user.uid) || {}),
    async stage(tx, items, { db, actor, now }) {
      const snapshots = await Promise.all(items.map(item => tx.get(db.collection(collection).doc(item.uid))));
      const staged = items.map((item, index) => {
        const stored = storedOf(snapshots[index]);
        const view = describeUser(item.user, stored);
        if (view.revision !== item.revision) throw stale();
        const next = { ...stored };
        const changes = [];
        for (const [key, value] of Object.entries(item.permissions)) {
          const current = view.permissions[key];
          if (value === current.configured) continue;
          if (value !== null && !current.editable) throw new HttpsError("failed-precondition", current.reason || "Este permiso no se puede editar.");
          if (value === null) delete next[key]; else next[key] = value;
          changes.push({ key, before: current.configured, after: value });
        }
        return { item, next, changes };
      });
      return {
        entries: staged.map(({ item, changes }) => ({ uid: item.uid, changes })),
        write(tx2) {
          for (const { item, next, changes } of staged) {
            if (!changes.length) continue;
            const ref = db.collection(collection).doc(item.uid);
            if (Object.keys(next).length) tx2.set(ref, { schemaVersion: 1, permissions: next, updatedAt: now, updatedByUid: actor.uid });
            else tx2.delete(ref);
          }
        },
      };
    },
  };
}

/* ---------- Active Classroom (activeClassroomPermissions/{uid}) ---------- */
const CLASSROOM_GROUPS = { access: "Acceso", editUnits: "Contenido", uploadMaterial: "Contenido", orderMaterial: "Contenido", importDrive: "Contenido", processMaterial: "Contenido", publishVersions: "Publicación", manageLevels: "Administración", manageDevices: "Administración", managePermissions: "Administración" };
const CLASSROOM_SENSITIVE = new Set(["manageDevices", "managePermissions"]);
const classroomPermissions = Object.entries(classroomCatalog).map(([key, label]) => ({
  key, label, group: CLASSROOM_GROUPS[key] || "Otros", ...(key === "access" ? {} : { requires: "access" }), ...(CLASSROOM_SENSITIVE.has(key) ? { sensitive: true } : {}),
}));

function describeClassroom(user, stored) {
  const keys = Object.keys(classroomCatalog);
  if (isAdminUser(user)) return { permissions: Object.fromEntries(keys.map(key => [key, state(null, true, false, ADMIN_REASON)])), revision: revisionOf({}) };
  const active = user.active === true;
  const accessGranted = stored.access === true;
  const result = {};
  for (const key of keys) {
    const configured = typeof stored[key] === "boolean" ? stored[key] : null;
    const effective = active && accessGranted && configured === true;
    let reason;
    if (!active) reason = "Usuario inactivo: no puede usar el módulo.";
    else if (key !== "access" && configured === true && !accessGranted) reason = "Requiere el permiso «Acceder al módulo».";
    result[key] = state(configured, effective, true, reason);
  }
  return { permissions: result, revision: revisionOf(stored) };
}

/* ---------- Firmas (printshopSignaturePermissions/{uid}) ---------- */
// Solo restringe a quien ya cumple los requisitos históricos del módulo: nunca transfiere permisos.
const SIGNATURE_PERMISSIONS = [
  { key: "view", label: "Consultar el catálogo de firmas", group: "Firmas" },
  { key: "manage", label: "Crear, editar y cargar firmas", group: "Firmas", requires: "view", sensitive: true },
];

function describeSignatures(user, stored) {
  if (isAdminUser(user)) return { permissions: { view: state(null, true, false, ADMIN_REASON), manage: state(null, true, false, ADMIN_REASON) }, revision: revisionOf({}) };
  const baseView = canAccessPrintshopByRules(user);
  const baseManage = canCreatePrintProductByRules(user);
  const view = typeof stored.view === "boolean" ? stored.view : null;
  const manage = typeof stored.manage === "boolean" ? stored.manage : null;
  const viewEffective = baseView && view !== false;
  const manageEffective = baseManage && manage !== false && viewEffective;
  const inactive = user.active !== true;
  const viewReason = inactive ? "Usuario inactivo." : !baseView ? "No cumple los requisitos de acceso a Imprenta." : undefined;
  let manageReason = inactive ? "Usuario inactivo." : !baseManage ? "Solo colaboradores de Imprenta pueden gestionar firmas." : undefined;
  if (!manageReason && baseManage && !viewEffective) manageReason = "Requiere consultar el catálogo de firmas.";
  else if (!manageReason && manage === true && view === false) manageReason = "Requiere consultar el catálogo de firmas.";
  return { permissions: { view: state(view, viewEffective, baseView, viewReason), manage: state(manage, manageEffective, baseManage, manageReason) }, revision: revisionOf(stored) };
}

/* ---------- Gestor de Impresiones (printSettings/production.permissions) ---------- */
// Copia de functions/printProduction.js (PERMISSION_KEYS, OPERATOR_DEFAULTS, canDo); la prueba de deriva las compara.
const PRODUCTION_KEYS = Object.freeze(["create", "manage", "quality", "reprint", "reconcile", "inventory", "supplies"]);
const PRODUCTION_OPERATOR_DEFAULTS = Object.freeze({ create: true, manage: true, quality: true, reprint: true, reconcile: true, inventory: false, supplies: false });
const MAX_PRODUCTION_UIDS = 100;
const PRODUCTION_LABELS = {
  create: ["Crear trabajos de impresión", "Producción"], manage: ["Pausar, reanudar, cancelar y priorizar", "Producción"], quality: ["Revisar calidad", "Producción"],
  reprint: ["Reimprimir", "Producción"], reconcile: ["Conciliar impresiones", "Producción"], inventory: ["Ingresar productos al inventario", "Inventario"], supplies: ["Consumir insumos", "Inventario"],
};
const productionPermissions = PRODUCTION_KEYS.map(key => ({ key, label: PRODUCTION_LABELS[key][0], group: PRODUCTION_LABELS[key][1] }));
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const ruleOf = (rules, key) => (isObject(rules?.[key]) ? rules[key] : {});
const listed = (rule, field, uid) => Array.isArray(rule[field]) && rule[field].includes(uid);

function describeProduction(user, rules) {
  const uid = user.uid;
  const fingerprint = PRODUCTION_KEYS.map(key => { const rule = ruleOf(rules, key); return [listed(rule, "allowUids", uid), listed(rule, "denyUids", uid), typeof rule.operator === "boolean" ? rule.operator : null]; });
  const revision = revisionOf(fingerprint);
  if (isAdminUser(user)) return { permissions: Object.fromEntries(PRODUCTION_KEYS.map(key => [key, state(null, true, false, ADMIN_REASON)])), revision };
  const qualifies = qualifiesAsProductionActor(user);
  const result = {};
  for (const key of PRODUCTION_KEYS) {
    const rule = ruleOf(rules, key);
    const denied = listed(rule, "denyUids", uid);
    const allowed = listed(rule, "allowUids", uid);
    const configured = denied ? false : allowed ? true : null;
    const operator = typeof rule.operator === "boolean" ? rule.operator : PRODUCTION_OPERATOR_DEFAULTS[key] === true;
    const effective = qualifies && (denied ? false : allowed ? true : operator);
    const reason = qualifies ? undefined : "Requiere un perfil activo de producción de Imprenta (colaborador).";
    result[key] = state(configured, effective, qualifies, reason);
  }
  return { permissions: result, revision };
}

function createProductionAdapter() {
  const ref = db => db.collection("printSettings").doc("production");
  return {
    id: "print-production",
    label: "Gestor de Impresiones",
    description: "Lista de personas permitidas o bloqueadas por acción en printSettings/production. Sin excepción personal se aplica la regla de operadores configurada en el Gestor.",
    mode: "editable", permissions: productionPermissions, keys: [...PRODUCTION_KEYS],
    async load({ db }) {
      const snapshot = await ref(db).get();
      return isObject(snapshot.exists ? snapshot.data()?.permissions : null) ? snapshot.data().permissions : {};
    },
    describe: (user, rules) => describeProduction(user, rules),
    async stage(tx, items, { db, actor, now }) {
      const snapshot = await tx.get(ref(db));
      const current = snapshot.exists ? snapshot.data() : {};
      const merged = { ...(isObject(current.permissions) ? current.permissions : {}) };
      const entries = [];
      let touched = false;
      for (const item of items) {
        const view = describeProduction(item.user, merged);
        if (view.revision !== item.revision) throw stale();
        const changes = [];
        for (const [key, value] of Object.entries(item.permissions)) {
          const currentState = view.permissions[key];
          if (value === currentState.configured) continue;
          if (value !== null && !currentState.editable) throw new HttpsError("failed-precondition", currentState.reason || "Este permiso no se puede editar.");
          const rule = { ...ruleOf(merged, key) };
          const allow = (Array.isArray(rule.allowUids) ? rule.allowUids : []).filter(uid => uid !== item.uid);
          const deny = (Array.isArray(rule.denyUids) ? rule.denyUids : []).filter(uid => uid !== item.uid);
          if (value === true) allow.push(item.uid);
          if (value === false) deny.push(item.uid);
          if (allow.length > MAX_PRODUCTION_UIDS || deny.length > MAX_PRODUCTION_UIDS) throw new HttpsError("failed-precondition", `El Gestor admite hasta ${MAX_PRODUCTION_UIDS} personas por lista.`);
          if (allow.length) rule.allowUids = allow; else delete rule.allowUids;
          if (deny.length) rule.denyUids = deny; else delete rule.denyUids;
          if (Object.keys(rule).length) merged[key] = rule; else delete merged[key];
          changes.push({ key, before: currentState.configured, after: value });
          touched = true;
        }
        entries.push({ uid: item.uid, changes });
      }
      return {
        entries,
        write(tx2) {
          if (!touched) return;
          const before = isObject(current.permissions) ? current.permissions : null;
          tx2.set(ref(db), { ...current, permissions: merged, updatedAt: now, updatedByUid: actor.uid, updatedByName: actor.name });
          tx2.create(ref(db).collection("events").doc(), {
            type: "settings_updated", createdAt: now, at: now, byUid: actor.uid, byName: actor.name, operationId: null,
            details: { changed: ["permissions"], before: { permissions: before }, after: { permissions: merged }, origin: "access-center" },
          });
        },
      };
    },
  };
}

/* ---------- Módulos de consulta (sin adaptador de escritura) ---------- */
function createConsultAdapter({ id, label, description, governance, permissions, describeUser }) {
  return {
    id, label, description, mode: "consulta", governance,
    permissions: permissions.map(item => ({ ...item, protected: true })),
    async load() { return null; },
    describe: describeUser || (() => null),
  };
}

// Solo se calcula cuando todas las capas coinciden: rol escrito en forma canónica (minúsculas, sin espacios).
function adminOnlyState(user, key) {
  if (typeof user.role !== "string" || user.role !== user.role.trim().toLowerCase()) return null;
  const effective = user.active === true && user.role === "admin";
  return { permissions: { [key]: state(null, effective, false, "Administrado por el módulo: solo administradores activos.") }, revision: revisionOf({ role: user.role, active: user.active === true }) };
}
const adminOnly = (id, label, description, permissionLabel) => createConsultAdapter({
  id, label, description, governance: "Rol de administrador activo, validado por cliente, reglas y Functions del módulo.",
  permissions: [{ key: "admin", label: permissionLabel, group: "Rol" }], describeUser: user => adminOnlyState(user, "admin"),
});
const membershipOnly = (id, label, description, governance, permissionLabel) => createConsultAdapter({
  id, label, description, governance, permissions: [{ key: "access", label: permissionLabel, group: "Pertenencia" }],
});

function submissionAdapter({ id, label, action, collection, eligible = () => true, inherited = true, key = "submit", description }) {
  return createPerUserAdapter({
    id, label, collection,
    description: description || "Controla el registro de nuevos elementos. Los perfiles activos conservan su autorización histórica al heredar.",
    permissions: [{ key, label: action, group: key === "submit" ? "Registro" : "Consulta" }],
    describeUser(user, stored) {
      const active = user.active === true;
      const admin = isAdminUser(user);
      const configured = typeof stored[key] === "boolean" ? stored[key] : null;
      const qualified = active && (admin || eligible(user));
      const editable = qualified && !admin;
      return {
        permissions: { [key]: state(admin ? null : configured, qualified && (admin || (configured ?? inherited)), editable, admin ? ADMIN_REASON : qualified ? undefined : "El perfil no cumple los requisitos del módulo.") },
        revision: revisionOf(stored),
      };
    },
  });
}

function qualifiesForMaterialCorrections(user) {
  if (typeof user.role !== "string" || user.role.trim().toLowerCase() !== "collaborator") return false;
  const departments = [
    user.area, user.department, user.departmentName, user.team, user.departmentId,
    user.primaryDepartmentId, user.areaId,
    ...["departments", "departmentNames", "departmentIds"].flatMap(key => Array.isArray(user[key]) ? user[key] : []),
  ];
  return departments.some(value => String(value || "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === "desarrollo de material");
}

function createAdapters() {
  return [
    createPerUserAdapter({ id: "active-classroom", label: "Active Classroom", description: "Acceso y acciones delegadas del módulo. Sin concesión, cada permiso queda en no concedido (heredado = false).", permissions: classroomPermissions, collection: "activeClassroomPermissions", describeUser: describeClassroom }),
    createPerUserAdapter({ id: "printshop-signatures", label: "Imprenta · Firmas", description: "Restringe a personal que ya tiene acceso: «Consultar» controla el catálogo y la lectura de sus imágenes por SDK; «gestionar» protege crear, editar y cargar. Al revocar consulta, el perfil también pierde el selector de firmantes en las vistas de Imprenta que lo utilizan. Sin documento rigen los permisos históricos.", permissions: SIGNATURE_PERMISSIONS, collection: "printshopSignaturePermissions", describeUser: describeSignatures }),
    createProductionAdapter(),
    adminOnly("access-management", "Accesos y permisos", "Este Centro. Solo administradores activos; no delegable.", "Administrar accesos y permisos"),
    adminOnly("user-administration", "Administración de colaboradores", "Alta, edición y departamentos de usuarios.", "Administrar colaboradores y departamentos"),
    submissionAdapter({ id: "digital-signage", label: "Digital Signage", action: "Consultar estado de pantallas", collection: "signageStatusPermissions", key: "view", inherited: false, eligible: user => user.archived !== true && user.deleted !== true, description: "Permite consultar el estado de conexión de las pantallas. Las campañas, la vinculación y los comandos siguen reservados a administración." }),
    submissionAdapter({ id: "technical-support", label: "Soporte Técnico", action: "Registrar revisiones de ubicaciones", collection: "technicalReviewPermissions", eligible: canAccessTechnicalSupportByRules }),
    submissionAdapter({ id: "material-development", label: "Correcciones de material", action: "Comentar y solicitar información", collection: "materialCommentPermissions", eligible: qualifiesForMaterialCorrections }),
    submissionAdapter({ id: "drive-manager", label: "Nube AES", action: "Crear carpetas", collection: "driveFolderCreationPermissions", eligible: user => user.role === "collaborator" }),
    submissionAdapter({ id: "print-shop", label: "Imprenta", action: "Registrar productos del catálogo", collection: "printCatalogCreationPermissions", eligible: canCreatePrintProductByRules }),
    membershipOnly("projects", "Desarrollo de Proyectos", "Proyectos, evidencias, altas e historial.", "Propiedad, asignaciones, participación, departamento solicitante y administración global.", "Acceso a proyectos"),
    submissionAdapter({ id: "messages", label: "Mensajes y anuncios", action: "Enviar mensajes directos y departamentales", collection: "messageSubmissionPermissions" }),
    submissionAdapter({ id: "team-agenda", label: "Agenda del equipo", action: "Registrar cambios de horario", collection: "agendaSubmissionPermissions" }),
    submissionAdapter({ id: "ideas-incubator", label: "Incubadora de ideas", action: "Registrar ideas", collection: "ideaSubmissionPermissions" }),
    submissionAdapter({ id: "purchase-requests", label: "Solicitudes de compra", action: "Registrar solicitudes", collection: "purchaseSubmissionPermissions" }),
    submissionAdapter({ id: "bug-reports", label: "Reporte de errores", action: "Registrar reportes", collection: "bugReportSubmissionPermissions" }),
    adminOnly("subscription-manager", "Gestor de suscripciones", "Control administrativo de suscripciones.", "Administrar suscripciones"),
    membershipOnly("protect-cameras", "UniFi Protect", "Acceso a cámaras cuando el módulo está habilitado.", "Disponibilidad global de la función y rol de administración validado por el backend de Protect.", "Acceso administrativo a cámaras"),
  ];
}

module.exports = { createAdapters, createPerUserAdapter, createConsultAdapter, describeClassroom, describeSignatures, describeProduction, PRODUCTION_KEYS, PRODUCTION_OPERATOR_DEFAULTS, SIGNATURE_PERMISSIONS, qualifiesForMaterialCorrections };
