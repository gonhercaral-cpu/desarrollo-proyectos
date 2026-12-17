import { httpsCallable } from "firebase/functions";
import { functions } from "../services/firebase";
import { MAX_BATCH_ROWS } from "./accessCenterModel";

const listAccessCenterCallable = httpsCallable(functions, "listAccessCenter");
const listAccessCenterHistoryCallable = httpsCallable(functions, "listAccessCenterHistory");
const saveAccessCenterCallable = httpsCallable(functions, "saveAccessCenter");
const editorialAccessCenterListCallable = httpsCallable(functions, "editorialAccessCenterList");
const editorialAccessCenterSaveCallable = httpsCallable(functions, "editorialAccessCenterSave");
const projectAccessCenterListCallable = httpsCallable(functions, "projectAccessCenterList");
const projectAccessCenterSaveCallable = httpsCallable(functions, "projectAccessCenterSave");

const HISTORY_FILTER_KEYS = ["uid", "moduleId", "actorUid", "since", "until"];

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function asString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function normalizePermissionDef(raw) {
  const item = asRecord(raw);
  const key = asString(item.key).trim();
  if (!key) return null;

  return {
    key,
    label: asString(item.label, key),
    group: asString(item.group, "General"),
    requires: typeof item.requires === "string" && item.requires.trim() ? item.requires.trim() : undefined,
    sensitive: item.sensitive === true,
    protected: item.protected === true,
    description: typeof item.description === "string" ? item.description : undefined,
  };
}

function normalizeModule(raw) {
  const item = asRecord(raw);
  const id = asString(item.id).trim();
  if (!id) return null;

  const permissions = Array.isArray(item.permissions)
    ? item.permissions.map(normalizePermissionDef).filter(Boolean)
    : [];

  return {
    id,
    label: asString(item.label, id),
    description: asString(item.description, ""),
    permissions,
    readOnly: item.readOnly === true,
    editable: item.editable === false ? false : undefined,
    managedByModule: item.managedByModule === true,
    reason: typeof item.reason === "string" ? item.reason : undefined,
    notice: typeof item.notice === "string" ? item.notice : undefined,
  };
}

function normalizePermissionCell(raw) {
  const cell = asRecord(raw);
  const configured =
    cell.configured === true ? true : cell.configured === false ? false : null;

  return {
    configured,
    effective: cell.effective === true,
    inherited: cell.inherited === true,
    editable: cell.editable === true,
    reason: typeof cell.reason === "string" && cell.reason.trim() ? cell.reason.trim() : undefined,
  };
}

function normalizeCollaborator(raw) {
  const item = asRecord(raw);
  const uid = asString(item.uid).trim();
  if (!uid) return null;

  const rawModules = asRecord(item.modules);
  const modules = {};

  Object.entries(rawModules).forEach(([moduleId, moduleState]) => {
    const state = asRecord(moduleState);
    const rawPerms = asRecord(state.permissions);
    const permissions = {};

    Object.entries(rawPerms).forEach(([key, cell]) => {
      permissions[key] = normalizePermissionCell(cell);
    });

    modules[moduleId] = {
      permissions,
      revision: asString(state.revision, ""),
      readOnly: state.readOnly === true,
      reason: typeof state.reason === "string" && state.reason.trim() ? state.reason.trim() : undefined,
    };
  });

  return {
    uid,
    name: asString(item.name) || asString(item.email) || uid,
    email: asString(item.email, ""),
    role: asString(item.role, "collaborator"),
    active: item.active === true,
    area: typeof item.area === "string" ? item.area : "",
    department: typeof item.department === "string" ? item.department : "",
    departmentNames: Array.isArray(item.departmentNames)
      ? item.departmentNames.filter((entry) => typeof entry === "string" && entry.trim())
      : [],
    modules,
  };
}

function normalizeHistoryEntry(raw, index, fallbackPrefix = "history") {
  const item = asRecord(raw);
  const projectId = asString(item.projectId, "").trim();
  const projectName = asString(item.projectName, "").trim();

  return {
    id: asString(item.id) || `${fallbackPrefix}-${index}`,
    moduleId: asString(item.moduleId, ""),
    projectId: asString(item.projectId),
    projectName: asString(item.projectName),
    uid: asString(item.uid, ""),
    collaboratorName: asString(item.collaboratorName) || asString(item.uid) || "Colaborador",
    actorUid: asString(item.actorUid, ""),
    actorName: asString(item.actorName) || asString(item.actorUid) || "Sistema",
    key: asString(item.key, ""),
    before: item.before === undefined ? null : item.before,
    after: item.after === undefined ? null : item.after,
    changedAt: asString(item.changedAt, ""),
    origin: asString(item.origin, ""),
    result: asString(item.result, ""),
    ...(projectId ? { projectId, projectName } : {}),
  };
}

function normalizeEditorialLevelDef(raw) {
  const item = asRecord(raw);
  const value = asString(item.value).trim();
  if (!value) return null;

  return {
    value,
    label: asString(item.label, value),
    capabilities: Array.isArray(item.capabilities)
      ? item.capabilities.filter((cap) => typeof cap === "string" && cap.trim())
      : [],
  };
}

function normalizeEditorialProjectSummary(raw) {
  const item = asRecord(raw);
  const id = asString(item.id).trim();
  if (!id) return null;

  return {
    id,
    name: asString(item.name, "").trim() || id,
    ownerUid: asString(item.ownerUid, "").trim(),
    memberCount: Number.isFinite(Number(item.memberCount)) ? Math.max(0, Number(item.memberCount)) : 0,
    archived: item.archived === true,
  };
}

function normalizeEditorialMember(raw) {
  const item = asRecord(raw);
  const uid = asString(item.uid).trim();
  if (!uid) return null;

  const rawCaps = asRecord(item.capabilities);
  const configured = typeof item.configured === "string" ? item.configured : null;
  const protectedType =
    item.protected === "owner" || item.protected === "admin" ? item.protected : null;

  return {
    uid,
    name: asString(item.name) || asString(item.email) || uid,
    email: asString(item.email, ""),
    role: asString(item.role, "collaborator"),
    active: item.active === true,
    member: item.member === true,
    protected: protectedType,
    configured,
    exposed: item.exposed === true,
    inherited: item.inherited === true,
    effectiveLevel: asString(item.effectiveLevel, "none"),
    capabilities: {
      read: rawCaps.read === true,
      comment: rawCaps.comment === true,
      edit: rawCaps.edit === true,
      publish: rawCaps.publish === true,
    },
    editable: item.editable === true,
    reason: typeof item.reason === "string" && item.reason.trim() ? item.reason.trim() : undefined,
    revision: asString(item.revision, ""),
  };
}

function normalizeProjectLimits(raw) {
  const item = asRecord(raw);
  const parsed = Number(item.maxRecipients);
  return {
    maxRecipients: Number.isFinite(parsed) && parsed > 0 ? parsed : 20,
  };
}

function normalizeDevelopmentProjectSummary(raw) {
  const item = asRecord(raw);
  const id = asString(item.id).trim();
  if (!id) return null;

  return {
    id,
    title: asString(item.title, "").trim() || id,
    status: asString(item.status, "").trim(),
    historical: item.historical === true,
    memberCount: Number.isFinite(Number(item.memberCount))
      ? Math.max(0, Number(item.memberCount))
      : 0,
  };
}

function normalizeDevelopmentProjectMember(raw) {
  const item = asRecord(raw);
  const uid = asString(item.uid).trim();
  if (!uid) return null;

  const rawCaps = asRecord(item.capabilities);
  const rawState = asString(item.state, "none").trim();
  const state = rawState === "member" || rawState === "legacy" ? rawState : "none";
  const protectedType =
    item.protected === "assignee" || item.protected === "creator" || item.protected === "admin"
      ? item.protected
      : null;
  const retainedVia = Array.isArray(item.retainedVia)
    ? item.retainedVia.filter((via) => typeof via === "string" && via.trim())
    : [];

  return {
    uid,
    name: asString(item.name) || asString(item.email) || uid,
    email: asString(item.email, ""),
    role: asString(item.role, "collaborator"),
    active: item.active === true,
    state,
    member: item.member === true || state !== "none",
    protected: protectedType,
    enforced: item.enforced !== false,
    retainedVia,
    capabilities: {
      read: rawCaps.read === true,
      work: rawCaps.work === true,
      evidence: rawCaps.evidence === true,
    },
    editable: item.editable === true,
    reason: typeof item.reason === "string" && item.reason.trim() ? item.reason.trim() : undefined,
    revision: asString(item.revision, ""),
  };
}

function sanitizeHistoryFilters(rawFilters) {
  const source = asRecord(rawFilters);
  const clean = {};

  HISTORY_FILTER_KEYS.forEach((key) => {
    const value = source[key];
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!trimmed) return;
    clean[key] = trimmed;
  });

  return clean;
}

export async function fetchAccessCenter() {
  const response = await listAccessCenterCallable({});
  const data = asRecord(response?.data);

  if (
    !Array.isArray(data.modules) ||
    !Array.isArray(data.collaborators) ||
    !Array.isArray(data.history)
  ) {
    const error = new Error("La respuesta de listAccessCenter no cumple con el contrato esperado.");
    error.code = "invalid-response";
    throw error;
  }

  return {
    modules: data.modules.map(normalizeModule).filter(Boolean),
    collaborators: data.collaborators.map(normalizeCollaborator).filter(Boolean),
    history: data.history.map((entry, index) => normalizeHistoryEntry(entry, index)),
  };
}

export async function fetchAccessCenterHistory({ cursor, filters } = {}) {
  const cleanFilters = sanitizeHistoryFilters(filters);
  const requestPayload = { filters: cleanFilters };

  if (typeof cursor === "string" && cursor.trim()) {
    requestPayload.cursor = cursor.trim();
  }

  const response = await listAccessCenterHistoryCallable(requestPayload);
  const data = asRecord(response?.data);

  if (!Array.isArray(data.history)) {
    const error = new Error(
      "La respuesta de listAccessCenterHistory no cumple con el contrato esperado."
    );
    error.code = "invalid-response";
    throw error;
  }

  if (
    data.nextCursor !== undefined &&
    data.nextCursor !== null &&
    typeof data.nextCursor !== "string"
  ) {
    const error = new Error(
      "La respuesta de listAccessCenterHistory devolvió un cursor de paginación inválido."
    );
    error.code = "invalid-response";
    throw error;
  }

  const nextCursor =
    typeof data.nextCursor === "string" && data.nextCursor.trim()
      ? data.nextCursor.trim()
      : null;
  const fallbackPrefix = requestPayload.cursor
    ? `history-${requestPayload.cursor}`
    : "history-initial";

  return {
    history: data.history.map((entry, index) =>
      normalizeHistoryEntry(entry, index, fallbackPrefix)
    ),
    nextCursor,
  };
}

export async function commitAccessCenterChanges(changes) {
  if (!Array.isArray(changes) || changes.length === 0) {
    const error = new Error("No hay cambios válidos para guardar.");
    error.code = "invalid-argument";
    throw error;
  }

  if (changes.length > MAX_BATCH_ROWS) {
    const error = new Error(
      `El lote excede el máximo permitido por el contrato (${MAX_BATCH_ROWS} filas).`
    );
    error.code = "invalid-argument";
    throw error;
  }

  const sanitizedChanges = changes.map((entry) => {
    const cleanPermissions = {};
    Object.entries(asRecord(entry.permissions)).forEach(([key, value]) => {
      if (value === true || value === false || value === null) {
        cleanPermissions[key] = value;
      }
    });

    return {
      uid: String(entry.uid || ""),
      moduleId: String(entry.moduleId || ""),
      revision: String(entry.revision ?? ""),
      permissions: cleanPermissions,
    };
  });

  const response = await saveAccessCenterCallable({ changes: sanitizedChanges });
  const data = asRecord(response?.data);
  return {
    updated: Number.isFinite(Number(data.updated)) ? Number(data.updated) : sanitizedChanges.length,
  };
}

export async function fetchEditorialProjects() {
  const response = await editorialAccessCenterListCallable({});
  const data = asRecord(response?.data);

  if (!Array.isArray(data.levels) || !Array.isArray(data.projects)) {
    const error = new Error(
      "La respuesta de editorialAccessCenterList no cumple con el contrato esperado."
    );
    error.code = "invalid-response";
    throw error;
  }

  return {
    levels: data.levels.map(normalizeEditorialLevelDef).filter(Boolean),
    projects: data.projects.map(normalizeEditorialProjectSummary).filter(Boolean),
    truncated: data.truncated === true,
  };
}

export async function fetchEditorialProjectMembers(projectId) {
  const cleanProjectId = asString(projectId).trim();
  if (!cleanProjectId) {
    const error = new Error("Selecciona un proyecto editorial válido.");
    error.code = "invalid-argument";
    throw error;
  }

  const response = await editorialAccessCenterListCallable({ projectId: cleanProjectId });
  const data = asRecord(response?.data);

  if (!Array.isArray(data.levels) || !Array.isArray(data.members) || !data.project) {
    const error = new Error(
      "La respuesta de editorialAccessCenterList para el proyecto no cumple con el contrato esperado."
    );
    error.code = "invalid-response";
    throw error;
  }

  const rawProject = asRecord(data.project);
  const resolvedProjectId = asString(rawProject.id).trim() || cleanProjectId;

  return {
    levels: data.levels.map(normalizeEditorialLevelDef).filter(Boolean),
    project: {
      id: resolvedProjectId,
      name: asString(rawProject.name, "").trim() || resolvedProjectId,
      ownerUid: asString(rawProject.ownerUid, "").trim(),
    },
    members: data.members.map(normalizeEditorialMember).filter(Boolean),
  };
}

export async function saveEditorialProjectAccess({ projectId, uid, level, revision }) {
  const cleanProjectId = asString(projectId).trim();
  const cleanUid = asString(uid).trim();
  const cleanRevision = asString(revision).trim();
  const cleanLevel = level === null ? null : asString(level).trim();

  if (!cleanProjectId || !cleanUid || !cleanRevision) {
    const error = new Error("Faltan proyecto, colaborador o revisión vigente para guardar.");
    error.code = "invalid-argument";
    throw error;
  }

  if (cleanLevel !== null && !cleanLevel) {
    const error = new Error("El nivel editorial seleccionado no es válido.");
    error.code = "invalid-argument";
    throw error;
  }

  const response = await editorialAccessCenterSaveCallable({
    projectId: cleanProjectId,
    uid: cleanUid,
    level: cleanLevel,
    revision: cleanRevision,
  });
  const data = asRecord(response?.data);

  return {
    updated: Number.isFinite(Number(data.updated)) ? Number(data.updated) : 0,
  };
}

export async function fetchDevelopmentProjects() {
  const response = await projectAccessCenterListCallable({});
  const data = asRecord(response?.data);

  if (!Array.isArray(data.projects)) {
    const error = new Error(
      "La respuesta de projectAccessCenterList no cumple con el contrato esperado."
    );
    error.code = "invalid-response";
    throw error;
  }

  return {
    limits: normalizeProjectLimits(data.limits),
    projects: data.projects.map(normalizeDevelopmentProjectSummary).filter(Boolean),
    truncated: data.truncated === true,
  };
}

export async function fetchDevelopmentProjectMembers(projectId) {
  const cleanProjectId = asString(projectId).trim();
  if (!cleanProjectId) {
    const error = new Error("Selecciona un proyecto válido.");
    error.code = "invalid-argument";
    throw error;
  }

  const response = await projectAccessCenterListCallable({ projectId: cleanProjectId });
  const data = asRecord(response?.data);

  if (!Array.isArray(data.members) || !data.project) {
    const error = new Error(
      "La respuesta de projectAccessCenterList para el proyecto no cumple con el contrato esperado."
    );
    error.code = "invalid-response";
    throw error;
  }

  const rawProject = asRecord(data.project);
  const resolvedProjectId = asString(rawProject.id).trim() || cleanProjectId;

  return {
    limits: normalizeProjectLimits(data.limits),
    project: {
      id: resolvedProjectId,
      title: asString(rawProject.title, "").trim() || resolvedProjectId,
      status: asString(rawProject.status, "").trim(),
      historical: rawProject.historical === true,
    },
    members: data.members.map(normalizeDevelopmentProjectMember).filter(Boolean),
    truncated: data.truncated === true,
  };
}

export async function fetchDevelopmentProjectCandidate(projectId, uid) {
  const cleanProjectId = asString(projectId).trim();
  const cleanUid = asString(uid).trim();
  if (!cleanProjectId || !cleanUid) {
    const error = new Error("Selecciona un proyecto y un colaborador válidos.");
    error.code = "invalid-argument";
    throw error;
  }

  const response = await projectAccessCenterListCallable({
    projectId: cleanProjectId,
    uid: cleanUid,
  });
  const data = asRecord(response?.data);

  if (!Array.isArray(data.members) || !data.project) {
    const error = new Error(
      "La respuesta de projectAccessCenterList para el candidato no cumple con el contrato esperado."
    );
    error.code = "invalid-response";
    throw error;
  }

  const members = data.members.map(normalizeDevelopmentProjectMember).filter(Boolean);

  return {
    limits: normalizeProjectLimits(data.limits),
    member: members[0] || null,
  };
}

export async function saveDevelopmentProjectMembership({ projectId, uid, member, revision }) {
  const cleanProjectId = asString(projectId).trim();
  const cleanUid = asString(uid).trim();
  const cleanRevision = asString(revision).trim();

  if (!cleanProjectId || !cleanUid || !cleanRevision || typeof member !== "boolean") {
    const error = new Error("Faltan proyecto, colaborador, pertenencia o revisión vigente.");
    error.code = "invalid-argument";
    throw error;
  }

  const response = await projectAccessCenterSaveCallable({
    projectId: cleanProjectId,
    uid: cleanUid,
    member,
    revision: cleanRevision,
  });
  const data = asRecord(response?.data);

  return {
    updated: Number.isFinite(Number(data.updated)) ? Number(data.updated) : 0,
  };
}

export function classifyAccessCenterError(
  error,
  fallbackMessage = "Ocurrió un error al comunicarse con el servidor.",
  options = {}
) {
  const rawCode = String(error?.code || "").replace(/^functions\//, "").toLowerCase();
  const rawMessage = typeof error?.message === "string" ? error.message.trim() : "";
  const lowerMessage = rawMessage.toLowerCase();
  const isHistoryContext = options?.context === "history";
  const isEditorialContext = options?.context === "editorial";
  const isProjectsContext = options?.context === "projects";

  const isRevisionConflict =
    rawCode === "aborted" ||
    (rawCode === "failed-precondition" &&
      (lowerMessage.includes("revis") ||
        lowerMessage.includes("concurr") ||
        lowerMessage.includes("conflict") ||
        lowerMessage.includes("desactualiz")));

  if (isRevisionConflict) {
    return {
      kind: "conflict",
      code: rawCode,
      title: "Conflicto de revisión detectado",
      message:
        rawMessage ||
        "Los permisos cambiaron mientras editabas (otro administrador o el módulo local los modificó). Recarga el estado actual antes de volver a guardar.",
    };
  }

  if (rawCode === "unauthenticated") {
    return {
      kind: "auth",
      code: rawCode,
      title: "Sesión requerida",
      message: rawMessage || "Tu sesión caducó. Inicia sesión nuevamente para administrar accesos.",
    };
  }

  if (rawCode === "permission-denied") {
    return {
      kind: "permission",
      code: rawCode,
      title: "Acceso restringido",
      message:
        rawMessage ||
        "Solo administradores globales activos pueden consultar o modificar permisos en el Centro de Accesos.",
    };
  }

  const isCursorExpired =
    isHistoryContext &&
    rawCode === "invalid-argument" &&
    (lowerMessage.includes("página") ||
      lowerMessage.includes("pagina") ||
      lowerMessage.includes("cursor"));

  if (isCursorExpired) {
    return {
      kind: "cursor-expired",
      code: rawCode,
      title: "Página de historial no disponible",
      message:
        rawMessage ||
        "La posición de paginación ya no está disponible. Reinicia la consulta para continuar desde los registros más recientes.",
    };
  }

  if (rawCode === "invalid-argument" || rawCode === "failed-precondition") {
    return {
      kind: "validation",
      code: rawCode,
      title: isHistoryContext
        ? "Consulta de historial rechazada"
        : isEditorialContext
          ? "Cambio editorial rechazado"
          : isProjectsContext
            ? "Cambio de pertenencia rechazado"
            : "Cambio rechazado por validación",
      message:
        rawMessage ||
        (isHistoryContext
          ? "El backend rechazó uno o más filtros o parámetros de paginación del historial."
          : isEditorialContext
            ? "El backend rechazó la operación para este proyecto o colaborador."
            : isProjectsContext
              ? "El backend rechazó la operación para este proyecto o colaborador."
              : "El backend rechazó uno o más campos del lote enviado."),
    };
  }

  if ((isEditorialContext || isProjectsContext) && rawCode === "not-found") {
    return {
      kind: "not-found",
      code: rawCode,
      title: "Proyecto o colaborador no encontrado",
      message:
        rawMessage ||
        (isProjectsContext
          ? "El proyecto o el colaborador ya no existe en el servidor. Actualiza la lista para sincronizar el estado vigente."
          : "El proyecto editorial o el colaborador ya no existe en el servidor. Actualiza la lista para sincronizar el estado vigente."),
    };
  }

  if (rawCode === "not-found" || rawCode === "unavailable") {
    return {
      kind: "unavailable",
      code: rawCode,
      title: isEditorialContext
        ? "Servicio editorial no disponible"
        : isProjectsContext
          ? "Servicio de Desarrollo de Proyectos no disponible"
          : "Servicio del Centro de Accesos no disponible",
      message:
        rawMessage ||
        (isEditorialContext
          ? "No se pudo conectar con editorialAccessCenterList / editorialAccessCenterSave. Verifica el despliegue o la conexión e intenta de nuevo."
          : isProjectsContext
            ? "No se pudo conectar con projectAccessCenterList / projectAccessCenterSave. Verifica el despliegue o la conexión e intenta de nuevo."
            : "No se pudo conectar con los callables listAccessCenter / listAccessCenterHistory / saveAccessCenter. Verifica el despliegue o la conexión e intenta de nuevo."),
    };
  }

  return {
    kind: "error",
    code: rawCode || "unknown",
    title: "Error en el Centro de Accesos",
    message: rawMessage || fallbackMessage,
  };
}
