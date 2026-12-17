import { httpsCallable } from "firebase/functions";
import { functions } from "../services/firebase";
import { MAX_BATCH_ROWS } from "./accessCenterModel";

const listAccessCenterCallable = httpsCallable(functions, "listAccessCenter");
const listAccessCenterHistoryCallable = httpsCallable(functions, "listAccessCenterHistory");
const saveAccessCenterCallable = httpsCallable(functions, "saveAccessCenter");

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
  return {
    id: asString(item.id) || `${fallbackPrefix}-${index}`,
    moduleId: asString(item.moduleId, ""),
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

export function classifyAccessCenterError(
  error,
  fallbackMessage = "Ocurrió un error al comunicarse con el servidor.",
  options = {}
) {
  const rawCode = String(error?.code || "").replace(/^functions\//, "").toLowerCase();
  const rawMessage = typeof error?.message === "string" ? error.message.trim() : "";
  const lowerMessage = rawMessage.toLowerCase();
  const isHistoryContext = options?.context === "history";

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
        : "Cambio rechazado por validación",
      message:
        rawMessage ||
        (isHistoryContext
          ? "El backend rechazó uno o más filtros o parámetros de paginación del historial."
          : "El backend rechazó uno o más campos del lote enviado."),
    };
  }

  if (rawCode === "not-found" || rawCode === "unavailable") {
    return {
      kind: "unavailable",
      code: rawCode,
      title: "Servicio del Centro de Accesos no disponible",
      message:
        rawMessage ||
        "No se pudo conectar con los callables listAccessCenter / listAccessCenterHistory / saveAccessCenter. Verifica el despliegue o la conexión e intenta de nuevo.",
    };
  }

  return {
    kind: "error",
    code: rawCode || "unknown",
    title: "Error en el Centro de Accesos",
    message: rawMessage || fallbackMessage,
  };
}
