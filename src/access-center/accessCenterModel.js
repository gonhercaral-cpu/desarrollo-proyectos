export const MAX_BATCH_ROWS = 25;
export const EDITORIAL_MODULE_ID = "editorial-projects";
export const PROJECTS_MODULE_ID = "development-projects";

export const EDITORIAL_CAPABILITY_ITEMS = [
  { key: "read", label: "Lectura" },
  { key: "comment", label: "Comentarios" },
  { key: "edit", label: "Edición" },
  { key: "publish", label: "Publicación" },
];

export const PROJECT_CAPABILITY_ITEMS = [
  { key: "read", label: "Lectura" },
  { key: "work", label: "Trabajo" },
  { key: "evidence", label: "Evidencias" },
];

const PROJECT_MEMBERSHIP_STATE_LABELS = {
  member: "Colaborador",
  legacy: "Lista heredada",
  none: "Sin pertenencia",
};

const EDITORIAL_EXPOSED_LEVEL_LABELS = {
  viewer: "Lector",
  commenter: "Comentarista",
  content_editor: "Editor de contenido",
};

const EDITORIAL_EFFECTIVE_LEVEL_LABELS = {
  viewer: "Lector",
  commenter: "Comentarista",
  content_editor: "Editor de contenido",
  publisher: "Publicador",
  blocked: "Bloqueado",
  none: "Sin acceso",
};

export function normalizeRoleValue(role) {
  return String(role || "").trim().toLowerCase();
}

export function isPrivilegedRole(role) {
  return normalizeRoleValue(role) === "admin";
}

export function isActiveGlobalAdminProfile(profile) {
  return (
    Boolean(profile) &&
    normalizeRoleValue(profile.role) === "admin" &&
    profile.active === true &&
    profile.deleted !== true &&
    profile.archived !== true
  );
}

export function getRoleLabel(role) {
  const normalized = normalizeRoleValue(role);
  if (normalized === "admin") return "Administrador";
  if (normalized === "collaborator") return "Colaborador";
  if (normalized === "requester") return "Solicitante";
  return role ? String(role) : "Sin rol";
}

export function getRowDraftKey(uid, moduleId) {
  return `${uid}::${moduleId}`;
}

export function parseRowDraftKey(rowKey) {
  const separatorIndex = rowKey.indexOf("::");
  if (separatorIndex < 0) return { uid: rowKey, moduleId: "" };
  return {
    uid: rowKey.slice(0, separatorIndex),
    moduleId: rowKey.slice(separatorIndex + 2),
  };
}

export function getCollaboratorModuleState(collaborator, moduleId) {
  return collaborator?.modules?.[moduleId] || { permissions: {}, revision: "" };
}

export function getServerPermissionCell(collaborator, moduleId, key) {
  const moduleState = getCollaboratorModuleState(collaborator, moduleId);
  const cell = moduleState.permissions?.[key];
  if (cell) return cell;
  return {
    configured: null,
    effective: false,
    inherited: true,
    editable: false,
    reason: "Permiso no reportado para este colaborador.",
  };
}

export function canEditPermissionCell(collaborator, cell) {
  if (!collaborator || !cell) return false;
  if (isPrivilegedRole(collaborator.role)) return false;
  return cell.editable === true;
}

export function isModuleEditable(module, collaborators = []) {
  if (!module) return false;
  if (module.readOnly === true || module.editable === false || module.managedByModule === true) {
    return false;
  }
  if (!Array.isArray(module.permissions) || module.permissions.length === 0) {
    return false;
  }
  if (collaborators.length === 0) {
    return true;
  }
  return collaborators.some((collaborator) => {
    if (isPrivilegedRole(collaborator.role)) return false;
    const moduleState = collaborator.modules?.[module.id];
    if (!moduleState || moduleState.readOnly === true) return false;
    return module.permissions.some(
      (permission) => moduleState.permissions?.[permission.key]?.editable === true
    );
  });
}

export function isCollaboratorEditableInModule(collaborator, module) {
  if (!collaborator || !module || isPrivilegedRole(collaborator.role)) return false;
  const moduleState = collaborator.modules?.[module.id];
  if (!moduleState || moduleState.readOnly === true) return false;
  return module.permissions.some(
    (permission) => moduleState.permissions?.[permission.key]?.editable === true
  );
}

export function groupModulePermissions(permissions = []) {
  const groupOrder = [];
  const groupMap = new Map();

  permissions.forEach((permission) => {
    const groupName = permission.group || "General";
    if (!groupMap.has(groupName)) {
      groupMap.set(groupName, []);
      groupOrder.push(groupName);
    }
    groupMap.get(groupName).push(permission);
  });

  return groupOrder.map((group) => ({
    group,
    permissions: groupMap.get(group),
  }));
}

export function getDraftConfiguredValue(draft, uid, moduleId, key, serverCell) {
  const rowDraft = draft[getRowDraftKey(uid, moduleId)];
  if (rowDraft && Object.hasOwn(rowDraft, key)) {
    return rowDraft[key];
  }
  return serverCell?.configured ?? null;
}

export function isCellDirty(draft, uid, moduleId, key, serverCell) {
  const rowDraft = draft[getRowDraftKey(uid, moduleId)];
  if (!rowDraft || !Object.hasOwn(rowDraft, key)) return false;
  return rowDraft[key] !== (serverCell?.configured ?? null);
}

function resolveRawEffectiveForKey(module, collaborator, draft, key, visited = new Set()) {
  if (visited.has(key)) {
    return { effective: false, pendingInherited: false, blockedByRequirement: false };
  }
  visited.add(key);

  const permissionDef = module?.permissions?.find((item) => item.key === key);
  const serverCell = getServerPermissionCell(collaborator, module?.id, key);
  const configured = getDraftConfiguredValue(draft, collaborator.uid, module?.id, key, serverCell);
  const dirty = isCellDirty(draft, collaborator.uid, module?.id, key, serverCell);

  if (permissionDef?.requires) {
    const reqState = resolveRawEffectiveForKey(
      module,
      collaborator,
      draft,
      permissionDef.requires,
      visited
    );
    if (!reqState.effective && !reqState.pendingInherited) {
      return {
        effective: false,
        pendingInherited: false,
        blockedByRequirement: true,
        requiredKey: permissionDef.requires,
      };
    }
  }

  if (!dirty) {
    return {
      effective: serverCell.effective === true,
      pendingInherited: false,
      blockedByRequirement: false,
    };
  }

  if (configured === true) {
    return { effective: true, pendingInherited: false, blockedByRequirement: false };
  }

  if (configured === false) {
    return { effective: false, pendingInherited: false, blockedByRequirement: false };
  }

  // configured === null (resetting an existing override back to inherited)
  // For Active Classroom, the contract guarantees inherited = false.
  const normalizedModuleId = String(module?.id || "").toLowerCase();
  if (normalizedModuleId === "active-classroom" || normalizedModuleId === "activeclassroom") {
    return { effective: false, pendingInherited: false, blockedByRequirement: false };
  }

  return {
    effective: serverCell.effective === true,
    pendingInherited: serverCell.configured !== null,
    blockedByRequirement: false,
  };
}

export function getCellDisplayState(module, collaborator, draft, permissionDef) {
  const serverCell = getServerPermissionCell(collaborator, module?.id, permissionDef.key);
  const configured = getDraftConfiguredValue(
    draft,
    collaborator.uid,
    module?.id,
    permissionDef.key,
    serverCell
  );
  const dirty = isCellDirty(draft, collaborator.uid, module?.id, permissionDef.key, serverCell);
  const editable = canEditPermissionCell(collaborator, serverCell);
  const resolved = resolveRawEffectiveForKey(module, collaborator, draft, permissionDef.key);

  let requiredEditable = true;
  if (permissionDef.requires) {
    const reqCell = getServerPermissionCell(collaborator, module?.id, permissionDef.requires);
    requiredEditable = canEditPermissionCell(collaborator, reqCell);
  }

  const inherited = configured === null;

  return {
    serverCell,
    configured,
    effective: resolved.effective,
    pendingInherited: resolved.pendingInherited,
    blockedByRequirement: resolved.blockedByRequirement,
    requiredEditable,
    inherited,
    dirty,
    editable,
    reason: serverCell.reason,
  };
}

function setSingleDraftValue(nextDraft, uid, moduleId, key, value, serverCell) {
  const rowKey = getRowDraftKey(uid, moduleId);
  const serverConfigured = serverCell?.configured ?? null;
  const existingRow = nextDraft[rowKey] ? { ...nextDraft[rowKey] } : {};

  if (value === serverConfigured) {
    delete existingRow[key];
  } else {
    existingRow[key] = value;
  }

  if (Object.keys(existingRow).length === 0) {
    delete nextDraft[rowKey];
  } else {
    nextDraft[rowKey] = existingRow;
  }
}

export function applyDraftCellChange({ draft, module, collaborator, key, value }) {
  if (value !== true && value !== false && value !== null) {
    return { nextDraft: draft, changed: false, note: "" };
  }

  const permissionDef = module?.permissions?.find((item) => item.key === key);
  if (!permissionDef) {
    return { nextDraft: draft, changed: false, note: "" };
  }

  const serverCell = getServerPermissionCell(collaborator, module.id, key);
  if (!canEditPermissionCell(collaborator, serverCell)) {
    return { nextDraft: draft, changed: false, note: serverCell.reason || "" };
  }

  const rowKey = getRowDraftKey(collaborator.uid, module.id);
  const isNewRow = !draft[rowKey];
  const currentRowCount = Object.keys(draft).length;

  // Allow reverting to clean state even if already at max rows.
  const willBecomeDirty = value !== (serverCell.configured ?? null);
  if (isNewRow && willBecomeDirty && currentRowCount >= MAX_BATCH_ROWS) {
    return {
      nextDraft: draft,
      changed: false,
      blockedByLimit: true,
      note: `Límite de lote alcanzado (${MAX_BATCH_ROWS} filas). Confirma o descarta cambios antes de modificar más filas.`,
    };
  }

  const nextDraft = { ...draft };
  let note = "";

  if (value === true && permissionDef.requires) {
    const reqDef = module.permissions.find((item) => item.key === permissionDef.requires);
    const reqCell = getServerPermissionCell(collaborator, module.id, permissionDef.requires);
    const reqState = resolveRawEffectiveForKey(
      module,
      collaborator,
      nextDraft,
      permissionDef.requires
    );

    if (!reqState.effective) {
      if (canEditPermissionCell(collaborator, reqCell)) {
        setSingleDraftValue(nextDraft, collaborator.uid, module.id, permissionDef.requires, true, reqCell);
        note = `Se activó también «${reqDef?.label || permissionDef.requires}» porque es requisito de «${permissionDef.label}».`;
      } else {
        return {
          nextDraft: draft,
          changed: false,
          note: `No se puede activar «${permissionDef.label}» porque requiere «${reqDef?.label || permissionDef.requires}», que está bloqueado.`,
        };
      }
    }
  }

  setSingleDraftValue(nextDraft, collaborator.uid, module.id, key, value, serverCell);

  return { nextDraft, changed: true, blockedByLimit: false, note };
}

export function resetCollaboratorModuleDraft({ draft, module, collaborator }) {
  if (!module || !collaborator || isPrivilegedRole(collaborator.role)) {
    return { nextDraft: draft, appliedCount: 0, blockedByLimit: false };
  }

  const rowKey = getRowDraftKey(collaborator.uid, module.id);
  const isNewRow = !draft[rowKey];
  const currentRowCount = Object.keys(draft).length;

  const editableWithOverride = module.permissions.filter((perm) => {
    const cell = getServerPermissionCell(collaborator, module.id, perm.key);
    const currentVal = getDraftConfiguredValue(draft, collaborator.uid, module.id, perm.key, cell);
    return canEditPermissionCell(collaborator, cell) && currentVal !== null;
  });

  if (editableWithOverride.length === 0) {
    return { nextDraft: draft, appliedCount: 0, blockedByLimit: false };
  }

  const willDifferFromServer = editableWithOverride.some((perm) => {
    const cell = getServerPermissionCell(collaborator, module.id, perm.key);
    return cell.configured !== null;
  });

  if (isNewRow && willDifferFromServer && currentRowCount >= MAX_BATCH_ROWS) {
    return { nextDraft: draft, appliedCount: 0, blockedByLimit: true };
  }

  const nextDraft = { ...draft };
  editableWithOverride.forEach((perm) => {
    const cell = getServerPermissionCell(collaborator, module.id, perm.key);
    setSingleDraftValue(nextDraft, collaborator.uid, module.id, perm.key, null, cell);
  });

  return { nextDraft, appliedCount: editableWithOverride.length, blockedByLimit: false };
}

export function removeDraftChangeItem(draft, uid, moduleId, key) {
  const rowKey = getRowDraftKey(uid, moduleId);
  if (!draft[rowKey]) return draft;

  const nextDraft = { ...draft };
  const nextRow = { ...nextDraft[rowKey] };
  delete nextRow[key];

  if (Object.keys(nextRow).length === 0) {
    delete nextDraft[rowKey];
  } else {
    nextDraft[rowKey] = nextRow;
  }
  return nextDraft;
}

export function removeDraftRow(draft, uid, moduleId) {
  const rowKey = getRowDraftKey(uid, moduleId);
  if (!draft[rowKey]) return draft;
  const nextDraft = { ...draft };
  delete nextDraft[rowKey];
  return nextDraft;
}

export function applyBulkDraftOperation({
  draft,
  module,
  collaboratorsByUid,
  targetUids,
  mode, // "set" | "reset-all"
  permissionKey,
  value, // true | false | null (when mode === "set")
}) {
  let workingDraft = { ...draft };
  let appliedRows = 0;
  let skippedRows = 0;
  let blockedByLimitCount = 0;
  const notes = [];

  targetUids.forEach((uid) => {
    const collaborator = collaboratorsByUid.get(uid);
    if (!collaborator || isPrivilegedRole(collaborator.role)) {
      skippedRows += 1;
      return;
    }

    if (mode === "reset-all") {
      const result = resetCollaboratorModuleDraft({
        draft: workingDraft,
        module,
        collaborator,
      });
      if (result.blockedByLimit) {
        blockedByLimitCount += 1;
      } else if (result.appliedCount > 0) {
        workingDraft = result.nextDraft;
        appliedRows += 1;
      } else {
        skippedRows += 1;
      }
      return;
    }

    const result = applyDraftCellChange({
      draft: workingDraft,
      module,
      collaborator,
      key: permissionKey,
      value,
    });

    if (result.blockedByLimit) {
      blockedByLimitCount += 1;
    } else if (result.changed) {
      workingDraft = result.nextDraft;
      appliedRows += 1;
      if (result.note && !notes.includes(result.note)) {
        notes.push(result.note);
      }
    } else {
      skippedRows += 1;
    }
  });

  return {
    nextDraft: workingDraft,
    appliedRows,
    skippedRows,
    blockedByLimitCount,
    notes,
  };
}

export function buildDraftSummary(draft, modules, collaborators) {
  const modulesById = new Map(modules.map((item) => [item.id, item]));
  const collaboratorsByUid = new Map(collaborators.map((item) => [item.uid, item]));

  const changes = [];
  const changeItems = [];
  const protectedItems = [];
  const sensitiveItems = [];
  const rowsByModule = {};

  Object.entries(draft).forEach(([rowKey, rowPermissions]) => {
    const { uid, moduleId } = parseRowDraftKey(rowKey);
    const module = modulesById.get(moduleId);
    const collaborator = collaboratorsByUid.get(uid);

    if (!module || !collaborator || isPrivilegedRole(collaborator.role)) return;

    const moduleState = getCollaboratorModuleState(collaborator, moduleId);
    const validPermissions = {};

    module.permissions.forEach((perm) => {
      if (!Object.hasOwn(rowPermissions, perm.key)) return;
      const nextValue = rowPermissions[perm.key];
      if (nextValue !== true && nextValue !== false && nextValue !== null) return;

      const serverCell = getServerPermissionCell(collaborator, moduleId, perm.key);
      if (!canEditPermissionCell(collaborator, serverCell)) return;
      if (nextValue === serverCell.configured) return;

      validPermissions[perm.key] = nextValue;

      const display = getCellDisplayState(module, collaborator, draft, perm);
      const item = {
        uid,
        collaboratorName: collaborator.name,
        collaboratorEmail: collaborator.email,
        collaboratorRole: collaborator.role,
        moduleId,
        moduleLabel: module.label,
        revision: moduleState.revision || "",
        key: perm.key,
        permissionLabel: perm.label,
        group: perm.group,
        protected: perm.protected === true,
        sensitive: perm.sensitive === true,
        beforeConfigured: serverCell.configured,
        afterConfigured: nextValue,
        beforeEffective: serverCell.effective,
        afterEffective: display.effective,
        pendingInherited: display.pendingInherited,
      };

      changeItems.push(item);
      if (item.protected) protectedItems.push(item);
      if (item.sensitive) sensitiveItems.push(item);
    });

    if (Object.keys(validPermissions).length > 0) {
      changes.push({
        uid,
        moduleId,
        revision: moduleState.revision || "",
        permissions: validPermissions,
      });
      rowsByModule[moduleId] = (rowsByModule[moduleId] || 0) + 1;
    }
  });

  return {
    changes,
    changeItems,
    protectedItems,
    sensitiveItems,
    hasProtectedOrSensitive: protectedItems.length > 0 || sensitiveItems.length > 0,
    rowCount: changes.length,
    cellCount: changeItems.length,
    rowsByModule,
    exceedsBatchLimit: changes.length > MAX_BATCH_ROWS,
  };
}

export function computeAccessCenterStats(modules, collaborators, history) {
  const activeCollaborators = collaborators.filter((user) => user.active === true).length;
  const adminCollaborators = collaborators.filter((user) => isPrivilegedRole(user.role)).length;

  const moduleCards = modules.map((module) => {
    const editable = isModuleEditable(module, collaborators);
    const protectedCount = module.permissions.filter((item) => item.protected === true).length;
    const sensitiveCount = module.permissions.filter((item) => item.sensitive === true).length;

    let collaboratorsWithAccess = 0;
    let knownCollaborators = 0;
    let customizedCollaborators = 0;
    let editableCollaborators = 0;

    collaborators.forEach((collaborator) => {
      const moduleState = getCollaboratorModuleState(collaborator, module.id);
      if (module.permissions.some((perm) => typeof moduleState.permissions?.[perm.key]?.effective === "boolean")) knownCollaborators += 1;
      const hasAnyEffective = module.permissions.some(
        (perm) => moduleState.permissions?.[perm.key]?.effective === true
      );
      const hasAnyOverride = module.permissions.some((perm) => {
        const val = moduleState.permissions?.[perm.key]?.configured;
        return val === true || val === false;
      });
      if (hasAnyEffective) collaboratorsWithAccess += 1;
      if (hasAnyOverride) customizedCollaborators += 1;
      if (isCollaboratorEditableInModule(collaborator, module)) editableCollaborators += 1;
    });

    return {
      module,
      editable,
      protectedCount,
      sensitiveCount,
      collaboratorsWithAccess: knownCollaborators === collaborators.length ? collaboratorsWithAccess : null,
      customizedCollaborators,
      editableCollaborators,
    };
  });

  const editableModulesCount = moduleCards.filter((card) => card.editable).length;
  const readOnlyModulesCount = moduleCards.length - editableModulesCount;

  return {
    totalCollaborators: collaborators.length,
    activeCollaborators,
    inactiveCollaborators: collaborators.length - activeCollaborators,
    adminCollaborators,
    totalModules: modules.length,
    editableModulesCount,
    readOnlyModulesCount,
    historyCount: history.length,
    moduleCards,
  };
}

export function formatPermissionValueLabel(value) {
  if (value === true) return "Permitido";
  if (value === false) return "Denegado";
  if (value === null || value === undefined || value === "") return "Heredado";
  const normalized = String(value).trim();
  if (Object.hasOwn(EDITORIAL_EXPOSED_LEVEL_LABELS, normalized)) {
    return EDITORIAL_EXPOSED_LEVEL_LABELS[normalized];
  }
  if (Object.hasOwn(PROJECT_MEMBERSHIP_STATE_LABELS, normalized)) {
    return PROJECT_MEMBERSHIP_STATE_LABELS[normalized];
  }
  return normalized;
}

export function formatPermissionValueTone(value) {
  if (value === true) return "positive";
  if (value === false) return "negative";
  if (value === null || value === undefined || value === "") return "inherited";
  const normalized = String(value).trim();
  if (normalized === "member") return "positive";
  if (normalized === "legacy") return "warning";
  if (normalized === "none") return "negative";
  return "neutral";
}

export function getAuditModuleLabel(moduleId, modulesById) {
  const mod = modulesById?.get?.(moduleId);
  if (mod?.label) return mod.label;
  if (moduleId === EDITORIAL_MODULE_ID) return "Editor Editorial";
  if (moduleId === PROJECTS_MODULE_ID) return "Desarrollo de Proyectos";
  return moduleId || "Módulo";
}

export function getAuditPermissionLabel(entry, modulesById) {
  const mod = modulesById?.get?.(entry?.moduleId);
  const perm = mod?.permissions?.find((item) => item.key === entry?.key);
  if (perm?.label) return perm.label;
  if (entry?.moduleId === EDITORIAL_MODULE_ID && entry?.key === "level") {
    return "Nivel editorial";
  }
  if (entry?.moduleId === PROJECTS_MODULE_ID && entry?.key === "membership") {
    return "Pertenencia al proyecto";
  }
  return entry?.key || "Permiso";
}

export function getProjectStateLabel(state) {
  if (Object.hasOwn(PROJECT_MEMBERSHIP_STATE_LABELS, state)) {
    return PROJECT_MEMBERSHIP_STATE_LABELS[state];
  }
  return state ? String(state) : "Sin pertenencia";
}

export function getProjectStateTone(state) {
  if (state === "member") return "positive";
  if (state === "legacy") return "warning";
  return "neutral";
}

export function getProjectProtectedLabel(protectedType) {
  if (protectedType === "assignee") return "Responsable";
  if (protectedType === "creator") return "Creador";
  if (protectedType === "admin") return "Administrador";
  return "";
}

export function getProjectRetainedViaLabel(via) {
  if (via === "assignee") return "Responsable";
  if (via === "creator") return "Creador";
  return via ? String(via) : "";
}

export function getEditorialLevelLabel(level, levels = []) {
  if (level === null || level === undefined || level === "") return "Heredado";
  const fromBackend = levels.find((item) => item.value === level);
  if (fromBackend?.label) return fromBackend.label;
  if (Object.hasOwn(EDITORIAL_EXPOSED_LEVEL_LABELS, level)) {
    return EDITORIAL_EXPOSED_LEVEL_LABELS[level];
  }
  if (level === "invalid") return "Valor inválido";
  return String(level);
}

export function getEditorialEffectiveLevelLabel(effectiveLevel, levels = []) {
  const fromBackend = levels.find((item) => item.value === effectiveLevel);
  if (fromBackend?.label) return fromBackend.label;
  if (Object.hasOwn(EDITORIAL_EFFECTIVE_LEVEL_LABELS, effectiveLevel)) {
    return EDITORIAL_EFFECTIVE_LEVEL_LABELS[effectiveLevel];
  }
  return effectiveLevel ? String(effectiveLevel) : "Sin acceso";
}

export function getEditorialEffectiveLevelTone(effectiveLevel) {
  if (effectiveLevel === "publisher" || effectiveLevel === "content_editor") return "positive";
  if (effectiveLevel === "commenter" || effectiveLevel === "viewer") return "blue";
  if (effectiveLevel === "blocked") return "negative";
  return "neutral";
}

export function getEditorialProtectedLabel(protectedType) {
  if (protectedType === "owner") return "Propietario";
  if (protectedType === "admin") return "Administrador";
  return "";
}

export function resolveEditorialMemberDisplay(member, draftEntry, levels = []) {
  const hasDraft = Boolean(draftEntry) && draftEntry.level !== member.configured;

  if (!hasDraft) {
    return {
      configured: member.configured,
      exposed: member.exposed,
      inherited: member.inherited,
      effectiveLevel: member.effectiveLevel,
      capabilities: member.capabilities,
      dirty: false,
    };
  }

  const nextLevel = draftEntry.level;
  const inherited = nextLevel === null;

  if (!member.active || !member.member) {
    return {
      configured: nextLevel,
      exposed: true,
      inherited,
      effectiveLevel: "none",
      capabilities: { read: false, comment: false, edit: false, publish: false },
      dirty: true,
    };
  }

  const targetValue = nextLevel === null ? "content_editor" : nextLevel;
  const levelDef = levels.find((item) => item.value === targetValue);
  const capList = Array.isArray(levelDef?.capabilities) ? levelDef.capabilities : [];

  return {
    configured: nextLevel,
    exposed: true,
    inherited,
    effectiveLevel: levelDef ? levelDef.value : targetValue,
    capabilities: {
      read: capList.includes("read"),
      comment: capList.includes("comment"),
      edit: capList.includes("edit"),
      publish: capList.includes("publish"),
    },
    dirty: true,
  };
}

export function formatAuditResultTone(result) {
  const normalized = String(result || "").trim().toLowerCase();
  if (["applied", "ok", "success", "saved", "updated", "aplicado", "guardado"].includes(normalized)) {
    return "positive";
  }
  if (["denied", "rejected", "error", "failed", "denegado", "rechazado"].includes(normalized)) {
    return "negative";
  }
  if (["conflict", "aborted", "conflicto", "partial"].includes(normalized)) {
    return "warning";
  }
  return "neutral";
}

export function formatAuditResultLabel(result) {
  const normalized = String(result || "").trim().toLowerCase();
  const labels = {
    applied: "Aplicado",
    ok: "Aplicado",
    success: "Aplicado",
    saved: "Guardado",
    updated: "Actualizado",
    denied: "Denegado",
    rejected: "Rechazado",
    conflict: "Conflicto",
    aborted: "Conflicto",
    error: "Error",
    failed: "Fallido",
  };
  return labels[normalized] || (result ? String(result) : "Registrado");
}

export function formatIsoDateTime(isoString) {
  if (!isoString) return "Sin fecha";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return date.toLocaleString("es-MX", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function normalizeSearchText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function mergeHistoryPages(existing = [], incoming = []) {
  const seen = new Set();
  const merged = [];

  existing.forEach((entry) => {
    if (!entry || !entry.id || seen.has(entry.id)) return;
    seen.add(entry.id);
    merged.push(entry);
  });

  incoming.forEach((entry) => {
    if (!entry || !entry.id || seen.has(entry.id)) return;
    seen.add(entry.id);
    merged.push(entry);
  });

  return merged;
}

export function buildHistoryDateBoundaryIso(dateValue, boundary = "start") {
  const trimmed = typeof dateValue === "string" ? dateValue.trim() : "";
  if (!trimmed) return "";

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const date =
      boundary === "end"
        ? new Date(year, month - 1, day, 23, 59, 59, 999)
        : new Date(year, month - 1, day, 0, 0, 0, 0);

    if (
      Number.isNaN(date.getTime()) ||
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return "";
    }

    return date.toISOString();
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toISOString();
}

export function buildHistoryServiceFilters({
  uid = "all",
  moduleId = "all",
  actorUid = "all",
  sinceDate = "",
  untilDate = "",
} = {}) {
  const filters = {};

  if (typeof uid === "string" && uid.trim() && uid !== "all") {
    filters.uid = uid.trim();
  }

  if (typeof moduleId === "string" && moduleId.trim() && moduleId !== "all") {
    filters.moduleId = moduleId.trim();
  }

  if (typeof actorUid === "string" && actorUid.trim() && actorUid !== "all") {
    filters.actorUid = actorUid.trim();
  }

  const sinceIso = buildHistoryDateBoundaryIso(sinceDate, "start");
  const untilIso = buildHistoryDateBoundaryIso(untilDate, "end");

  if (sinceDate.trim() && !sinceIso) {
    return {
      filters,
      dateRangeError: "La fecha inicial seleccionada no es válida.",
    };
  }

  if (untilDate.trim() && !untilIso) {
    return {
      filters,
      dateRangeError: "La fecha final seleccionada no es válida.",
    };
  }

  if (sinceIso) {
    filters.since = sinceIso;
  }

  if (untilIso) {
    filters.until = untilIso;
  }

  if (sinceIso && untilIso && Date.parse(sinceIso) > Date.parse(untilIso)) {
    return {
      filters,
      dateRangeError: "La fecha inicial debe ser anterior o igual a la fecha final.",
    };
  }

  return {
    filters,
    dateRangeError: "",
  };
}
