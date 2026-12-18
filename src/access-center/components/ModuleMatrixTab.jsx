import { useMemo, useState } from "react";
import AccessCenterIcon from "./AccessCenterIcons";
import { getAccessModuleIcon } from "./accessModuleIcons";
import {
  MAX_BATCH_ROWS,
  getCellDisplayState,
  getCollaboratorModuleState,
  getRoleLabel,
  getRowDraftKey,
  groupModulePermissions,
  isCollaboratorEditableInModule,
  isModuleEditable,
  isPrivilegedRole,
  normalizeRoleValue,
  normalizeSearchText,
} from "../accessCenterModel";

export default function ModuleMatrixTab({
  modules,
  selectedModuleId,
  onSelectModule,
  collaborators,
  draft,
  draftSummary,
  onToggleCell,
  onResetCell,
  onBulkApply,
  onOpenCollaborator,
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [accessFilter, setAccessFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [selectedUids, setSelectedUids] = useState([]);
  const [bulkMode, setBulkMode] = useState("set");
  const [bulkPermissionKey, setBulkPermissionKey] = useState("");
  const [bulkValue, setBulkValue] = useState("true");
  const [bulkFeedback, setBulkFeedback] = useState(null);

  const activeModule = useMemo(
    () => modules.find((item) => item.id === selectedModuleId) || modules[0] || null,
    [modules, selectedModuleId]
  );

  const moduleEditable = useMemo(
    () => isModuleEditable(activeModule, collaborators),
    [activeModule, collaborators]
  );

  const allGroups = useMemo(
    () => groupModulePermissions(activeModule?.permissions || []),
    [activeModule]
  );

  const activeGroupFilter = useMemo(() => {
    if (groupFilter === "all") return "all";
    return allGroups.some((item) => item.group === groupFilter) ? groupFilter : "all";
  }, [allGroups, groupFilter]);

  const visibleGroups = useMemo(() => {
    if (activeGroupFilter === "all") return allGroups;
    return allGroups.filter((item) => item.group === activeGroupFilter);
  }, [allGroups, activeGroupFilter]);

  const visiblePermissions = useMemo(
    () => visibleGroups.flatMap((group) => group.permissions),
    [visibleGroups]
  );

  const permissionLabelMap = useMemo(() => {
    const map = new Map();
    (activeModule?.permissions || []).forEach((perm) => {
      map.set(perm.key, perm.label);
    });
    return map;
  }, [activeModule]);

  const filteredCollaborators = useMemo(() => {
    if (!activeModule) return [];
    const normalizedTerm = normalizeSearchText(searchTerm);

    return collaborators.filter((collaborator) => {
      const normalizedRole = normalizeRoleValue(collaborator.role);
      if (roleFilter !== "all" && normalizedRole !== roleFilter) return false;
      if (statusFilter === "active" && collaborator.active !== true) return false;
      if (statusFilter === "inactive" && collaborator.active === true) return false;

      if (normalizedTerm) {
        const haystack = normalizeSearchText(
          [
            collaborator.name,
            collaborator.email,
            collaborator.uid,
            collaborator.area,
            collaborator.department,
            ...(collaborator.departmentNames || []),
            getRoleLabel(collaborator.role),
          ].join(" ")
        );
        if (!haystack.includes(normalizedTerm)) return false;
      }

      if (accessFilter !== "all") {
        const rowKey = getRowDraftKey(collaborator.uid, activeModule.id);
        const hasDraft = Boolean(draft[rowKey] && Object.keys(draft[rowKey]).length > 0);
        const states = activeModule.permissions.map((perm) =>
          getCellDisplayState(activeModule, collaborator, draft, perm)
        );
        const hasEffective = states.some((state) => state.effective);
        const hasOverride = states.some((state) => state.configured !== null);

        if (accessFilter === "granted" && !hasEffective) return false;
        if (accessFilter === "denied" && hasEffective) return false;
        if (accessFilter === "overrides" && !hasOverride) return false;
        if (accessFilter === "dirty" && !hasDraft) return false;
      }

      return true;
    });
  }, [activeModule, collaborators, searchTerm, roleFilter, statusFilter, accessFilter, draft]);

  const selectableVisibleUids = useMemo(() => {
    if (!moduleEditable || !activeModule) return [];
    return filteredCollaborators
      .filter((user) => isCollaboratorEditableInModule(user, activeModule))
      .map((user) => user.uid);
  }, [moduleEditable, activeModule, filteredCollaborators]);

  const validSelectedUids = useMemo(() => {
    if (!moduleEditable || !activeModule) return [];
    const editableSet = new Set(
      collaborators
        .filter((user) => isCollaboratorEditableInModule(user, activeModule))
        .map((user) => user.uid)
    );
    return selectedUids.filter((uid) => editableSet.has(uid));
  }, [moduleEditable, activeModule, collaborators, selectedUids]);

  const effectiveBulkKey = useMemo(() => {
    const perms = activeModule?.permissions || [];
    if (perms.some((perm) => perm.key === bulkPermissionKey)) return bulkPermissionKey;
    return perms[0]?.key || "";
  }, [activeModule, bulkPermissionKey]);

  const selectedBulkPerm = useMemo(
    () => (activeModule?.permissions || []).find((perm) => perm.key === effectiveBulkKey) || null,
    [activeModule, effectiveBulkKey]
  );

  const allVisibleSelected =
    selectableVisibleUids.length > 0 &&
    selectableVisibleUids.every((uid) => validSelectedUids.includes(uid));

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    roleFilter !== "all" ||
    statusFilter !== "all" ||
    accessFilter !== "all" ||
    activeGroupFilter !== "all";

  function handleSelectModuleClick(nextId) {
    setSelectedUids([]);
    setBulkFeedback(null);
    setGroupFilter("all");
    onSelectModule(nextId);
  }

  function toggleRowSelection(uid) {
    setBulkFeedback(null);
    setSelectedUids((current) =>
      current.includes(uid) ? current.filter((item) => item !== uid) : [...current, uid]
    );
  }

  function toggleAllVisibleSelection() {
    setBulkFeedback(null);
    if (allVisibleSelected) {
      setSelectedUids((current) => current.filter((uid) => !selectableVisibleUids.includes(uid)));
      return;
    }
    const merged = new Set(validSelectedUids);
    selectableVisibleUids.forEach((uid) => {
      if (merged.size < MAX_BATCH_ROWS) {
        merged.add(uid);
      }
    });
    setSelectedUids(Array.from(merged));
    if (selectableVisibleUids.length > MAX_BATCH_ROWS) {
      setBulkFeedback({
        tone: "warning",
        text: `Se seleccionaron las primeras ${MAX_BATCH_ROWS} filas editables para respetar el límite atómico del lote.`,
      });
    }
  }

  function handleApplyBulk() {
    if (!activeModule || validSelectedUids.length === 0) return;

    const parsedValue = bulkValue === "true" ? true : bulkValue === "false" ? false : null;
    const result = onBulkApply({
      module: activeModule,
      targetUids: validSelectedUids,
      mode: bulkMode,
      permissionKey: effectiveBulkKey,
      value: parsedValue,
    });

    if (result.blockedByLimitCount > 0) {
      setBulkFeedback({
        tone: "warning",
        text: `Se aplicó el borrador a ${result.appliedRows} filas. ${result.blockedByLimitCount} filas se omitieron para no superar el límite de ${MAX_BATCH_ROWS} filas por lote.`,
      });
    } else if (result.appliedRows === 0) {
      setBulkFeedback({
        tone: "neutral",
        text: "No hubo cambios nuevos por aplicar a la selección (las celdas ya tenían ese estado o no son editables).",
      });
    } else {
      const noteText = result.notes.length > 0 ? ` ${result.notes[0]}` : "";
      setBulkFeedback({
        tone: "positive",
        text: `Borrador actualizado en ${result.appliedRows} ${result.appliedRows === 1 ? "fila" : "filas"}.${noteText}`,
      });
    }
  }

  function clearFilters() {
    setSearchTerm("");
    setRoleFilter("all");
    setStatusFilter("all");
    setAccessFilter("all");
    setGroupFilter("all");
  }

  if (modules.length === 0) {
    return (
      <section className="acx-section-card">
        <div className="acx-empty-box">
          <AccessCenterIcon name="table" size={28} />
          <h3>Sin módulos disponibles</h3>
          <p>listAccessCenter no devolvió módulos para construir la matriz de permisos.</p>
        </div>
      </section>
    );
  }

  const moduleReason = activeModule?.reason || activeModule?.notice || "";

  return (
    <div className="acx-matrix-view">
      <section className="acx-section-card acx-module-picker">
        <header className="acx-section-header">
          <div><h2>Módulos del sistema</h2><p>Gestiona los permisos de colaboradores por módulo.</p></div>
        </header>
        <div className="acx-module-selector">
        <div className="acx-editable-modules" role="tablist" aria-label="Módulos editables">
          {modules.filter((module) => isModuleEditable(module, collaborators)).map((module) => (
            <button
              key={module.id}
              type="button"
              role="tab"
              aria-selected={module.id === activeModule?.id}
              className={`acx-module-pill ${module.id === activeModule?.id ? "is-active" : ""}`}
              onClick={() => handleSelectModuleClick(module.id)}
            >
              <span className="md-icon"><AccessCenterIcon name={getAccessModuleIcon(module.id)} size={17} /></span>
              <span><strong>{module.label}</strong><small>{module.permissions.length} {module.permissions.length === 1 ? "permiso" : "permisos"}</small></span>
              <AccessCenterIcon name="arrowRight" size={14} />
            </button>
          ))}
        </div>
        <select
          className="acx-consult-modules"
          aria-label="Módulos de consulta"
          value={moduleEditable ? "" : activeModule?.id || ""}
          onChange={(event) => handleSelectModuleClick(event.target.value)}
        >
          <option value="" disabled>Módulos de consulta</option>
          {modules.filter((module) => !isModuleEditable(module, collaborators)).map((module) => (
            <option key={module.id} value={module.id}>{module.label}</option>
          ))}
        </select>
        </div>
      </section>

      {activeModule && (
        <section className="acx-section-card acx-matrix-card">
          <header className="acx-matrix-header">
            <div>
              <div className="acx-matrix-title-row">
                <span className="md-icon"><AccessCenterIcon name={getAccessModuleIcon(activeModule.id)} /></span>
                <h2>{activeModule.label}</h2>
                <span className={`acx-pill ${moduleEditable ? "is-blue" : "is-amber"}`}>
                  <AccessCenterIcon name={moduleEditable ? "shield" : "eye"} size={13} />
                  {moduleEditable
                    ? "Edición con borrador"
                    : activeModule.managedByModule
                      ? "Administrado por el módulo"
                      : "Solo consulta"}
                </span>
              </div>
              <p>{activeModule.description || "Matriz de permisos del módulo."}</p>
            </div>
            <div className="acx-matrix-legend" aria-label="Leyenda de estados">
              <span>
                <i className="acx-legend-swatch is-on" />
                Permitido
              </span>
              <span>
                <i className="acx-legend-swatch is-off" />
                Denegado
              </span>
              <span>
                <i className="acx-legend-swatch is-inherited" />
                Heredado
              </span>
              <span>
                <i className="acx-legend-swatch is-draft" />
                Borrador
              </span>
              <span>
                <AccessCenterIcon name="shieldAlert" size={14} className="acx-legend-shield" />
                Protegido / Sensible
              </span>
            </div>
          </header>

          {!moduleEditable && (
            <div className="acx-callout is-info" role="status">
              <AccessCenterIcon name="eye" size={18} />
              <div>
                <strong>Módulo en modo solo consulta</strong>
                <p>
                  {moduleReason ||
                    "Este módulo depende de reglas o administración local sin adaptador editable central. Los valores mostrados provienen directamente del backend."}
                </p>
              </div>
            </div>
          )}

          {moduleEditable && moduleReason && (
            <div className="acx-callout is-subtle">
              <AccessCenterIcon name="info" size={16} />
              <p>{moduleReason}</p>
            </div>
          )}

          <div className="acx-filters-bar">
            <label className="acx-search-field">
              <AccessCenterIcon name="search" size={16} />
              <input
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Buscar colaborador, correo o departamento..."
                aria-label="Buscar colaborador en la matriz"
              />
            </label>

            <select
              aria-label="Filtrar por rol"
              value={roleFilter}
              onChange={(event) => setRoleFilter(event.target.value)}
            >
              <option value="all">Todos los roles</option>
              <option value="collaborator">Colaboradores</option>
              <option value="requester">Solicitantes</option>
              <option value="admin">Administradores</option>
            </select>

            <select
              aria-label="Filtrar por estado"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="all">Todos los estados</option>
              <option value="active">Activos</option>
              <option value="inactive">Inactivos</option>
            </select>

            <select
              aria-label="Filtrar por cobertura"
              value={accessFilter}
              onChange={(event) => setAccessFilter(event.target.value)}
            >
              <option value="all">Cualquier acceso</option>
              <option value="granted">Con permiso efectivo</option>
              <option value="denied">Sin acceso efectivo</option>
              <option value="overrides">Con override explícito</option>
              <option value="dirty">Con cambios en borrador</option>
            </select>

            {allGroups.length > 1 && (
              <select
                aria-label="Filtrar grupo de permisos"
                value={activeGroupFilter}
                onChange={(event) => setGroupFilter(event.target.value)}
              >
                <option value="all">Todos los grupos ({allGroups.length})</option>
                {allGroups.map((group) => (
                  <option key={group.group} value={group.group}>
                    {group.group} ({group.permissions.length})
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilters && (
              <button type="button" className="acx-btn acx-btn-ghost" onClick={clearFilters}>
                Limpiar filtros
              </button>
            )}

            <span className="acx-filter-count">
              {filteredCollaborators.length} de {collaborators.length}
            </span>
          </div>

          {moduleEditable && (
            <div className={`acx-batch-bar ${validSelectedUids.length > 0 ? "is-active" : ""}`}>
              <div className="acx-batch-selection">
                <strong>
                  {validSelectedUids.length === 0
                    ? "Edición en lote"
                    : `${validSelectedUids.length} ${validSelectedUids.length === 1 ? "fila seleccionada" : "filas seleccionadas"}`}
                </strong>
                <span className="acx-batch-capacity">
                  Borrador global: {draftSummary.rowCount} / {MAX_BATCH_ROWS} filas
                </span>
                {validSelectedUids.length > 0 && (
                  <button
                    type="button"
                    className="acx-link-button"
                    onClick={() => {
                      setSelectedUids([]);
                      setBulkFeedback(null);
                    }}
                  >
                    Limpiar selección
                  </button>
                )}
              </div>

              {validSelectedUids.length > 0 ? (
                <div className="acx-batch-controls">
                  <select
                    aria-label="Tipo de acción en lote"
                    value={bulkMode}
                    onChange={(event) => {
                      setBulkMode(event.target.value);
                      setBulkFeedback(null);
                    }}
                  >
                    <option value="set">Cambiar un permiso</option>
                    <option value="reset-all">Restablecer toda la fila a herencia (null)</option>
                  </select>

                  {bulkMode === "set" && (
                    <>
                      <select
                        aria-label="Permiso objetivo en lote"
                        value={effectiveBulkKey}
                        onChange={(event) => {
                          setBulkPermissionKey(event.target.value);
                          setBulkFeedback(null);
                        }}
                      >
                        {activeModule.permissions.map((perm) => (
                          <option key={perm.key} value={perm.key}>
                            {perm.group} · {perm.label}
                            {perm.protected ? " [Protegido]" : perm.sensitive ? " [Sensible]" : ""}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Valor a aplicar en lote"
                        value={bulkValue}
                        onChange={(event) => setBulkValue(event.target.value)}
                      >
                        <option value="true">Permitir (true)</option>
                        <option value="false">Denegar (false)</option>
                        <option value="null">Restablecer herencia (null)</option>
                      </select>
                    </>
                  )}

                  <button
                    type="button"
                    className="acx-btn acx-btn-primary"
                    onClick={handleApplyBulk}
                  >
                    Aplicar al borrador
                  </button>
                </div>
              ) : (
                <p className="acx-batch-hint">
                  Marca casillas en filas editables para aplicar cambios en lote (administradores bloqueados).
                </p>
              )}

              {bulkMode === "set" &&
                validSelectedUids.length > 0 &&
                (selectedBulkPerm?.protected || selectedBulkPerm?.sensitive) && (
                  <div className="acx-batch-warning">
                    <AccessCenterIcon name="shieldAlert" size={15} />
                    <span>
                      Estás aplicando un lote sobre un permiso{" "}
                      <strong>{selectedBulkPerm.protected ? "protegido" : "sensible"}</strong> (
                      {selectedBulkPerm.label}). Requerirá verificación adicional al confirmar.
                    </span>
                  </div>
                )}

              {bulkFeedback && (
                <div className={`acx-batch-feedback is-${bulkFeedback.tone}`} role="status">
                  {bulkFeedback.text}
                </div>
              )}
            </div>
          )}

          {activeModule.permissions.length === 0 ? (
            <div className="acx-empty-box">
              <AccessCenterIcon name="eye" size={26} />
              <h3>Sin matriz granular declarada</h3>
              <p>
                {moduleReason ||
                  "Este módulo se reporta como administrado por sus propias reglas sin claves individuales."}
              </p>
            </div>
          ) : filteredCollaborators.length === 0 ? (
            <div className="acx-empty-box">
              <AccessCenterIcon name="search" size={26} />
              <h3>Sin coincidencias</h3>
              <p>No hay colaboradores que coincidan con los filtros seleccionados.</p>
              {hasActiveFilters && (
                <button type="button" className="acx-btn acx-btn-outline" onClick={clearFilters}>
                  Restablecer filtros
                </button>
              )}
            </div>
          ) : (
            <div className="acx-table-shell">
              <p className="acx-table-overflow-note">Desplaza horizontalmente para ver todas las columnas.</p>
              <div className="acx-table-scroll" tabIndex={0} role="region" aria-label="Matriz de permisos desplazable">
                <table className="acx-matrix-table">
                  <thead>
                    <tr className="acx-head-groups">
                      <th
                        rowSpan={2}
                        className="acx-sticky-col acx-col-collaborator"
                        scope="col"
                      >
                        <div className="acx-th-collaborator">
                          {moduleEditable && (
                            <input
                              type="checkbox"
                              className="acx-row-checkbox"
                              checked={allVisibleSelected}
                              disabled={selectableVisibleUids.length === 0}
                              onChange={toggleAllVisibleSelection}
                              aria-label="Seleccionar colaboradores visibles editables"
                              title="Seleccionar visibles editables (hasta 25)"
                            />
                          )}
                          <span>Colaborador</span>
                        </div>
                      </th>
                      <th rowSpan={2} className="acx-col-role" scope="col">
                        Rol
                      </th>
                      <th rowSpan={2} className="acx-col-status" scope="col">
                        Estado
                      </th>
                      {visibleGroups.map((group) => (
                        <th
                          key={group.group}
                          colSpan={group.permissions.length}
                          className="acx-group-th"
                          scope="colgroup"
                        >
                          {group.group}
                        </th>
                      ))}
                    </tr>
                    <tr className="acx-head-permissions">
                      {visiblePermissions.map((perm) => (
                        <th
                          key={perm.key}
                          className={`acx-perm-th ${
                            perm.protected ? "is-protected" : perm.sensitive ? "is-sensitive" : ""
                          }`}
                          scope="col"
                          title={
                            [
                              perm.label,
                              `Clave: ${perm.key}`,
                              perm.requires
                                ? `Requiere: ${permissionLabelMap.get(perm.requires) || perm.requires}`
                                : "",
                              perm.protected ? "Permiso protegido" : "",
                              perm.sensitive ? "Permiso sensible" : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          }
                        >
                          <div className="acx-perm-th-inner">
                            <span className="acx-perm-th-label">{perm.label}</span>
                            {(perm.protected || perm.sensitive || perm.requires) && (
                              <span className="acx-perm-th-badges">
                                {perm.protected && (
                                  <span className="acx-th-badge is-protected" title="Permiso protegido">
                                    <AccessCenterIcon name="shieldAlert" size={11} />
                                    Protegido
                                  </span>
                                )}
                                {!perm.protected && perm.sensitive && (
                                  <span className="acx-th-badge is-sensitive" title="Permiso sensible">
                                    <AccessCenterIcon name="alert" size={11} />
                                    Sensible
                                  </span>
                                )}
                                {perm.requires && (
                                  <span
                                    className="acx-th-badge is-req"
                                    title={`Requiere ${permissionLabelMap.get(perm.requires) || perm.requires}`}
                                  >
                                    Req: {permissionLabelMap.get(perm.requires) || perm.requires}
                                  </span>
                                )}
                              </span>
                            )}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {filteredCollaborators.map((collaborator) => {
                      const rowEditable = isCollaboratorEditableInModule(collaborator, activeModule);
                      const isAdminUser = isPrivilegedRole(collaborator.role);
                      const rowKey = getRowDraftKey(collaborator.uid, activeModule.id);
                      const rowDraftCount = draft[rowKey] ? Object.keys(draft[rowKey]).length : 0;
                      const isSelected = validSelectedUids.includes(collaborator.uid);
                      const moduleState = getCollaboratorModuleState(collaborator, activeModule.id);

                      return (
                        <tr
                          key={collaborator.uid}
                          className={[
                            rowDraftCount > 0 ? "is-row-dirty" : "",
                            isSelected ? "is-row-selected" : "",
                            isAdminUser ? "is-row-admin" : "",
                            collaborator.active !== true ? "is-row-inactive" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <td className="acx-sticky-col acx-col-collaborator">
                            <div className="acx-user-cell">
                              {moduleEditable && (
                                <div className="acx-user-select-slot">
                                  {rowEditable ? (
                                    <input
                                      type="checkbox"
                                      className="acx-row-checkbox"
                                      checked={isSelected}
                                      onChange={() => toggleRowSelection(collaborator.uid)}
                                      aria-label={`Seleccionar a ${collaborator.name}`}
                                    />
                                  ) : (
                                    <span
                                      className="acx-lock-dot"
                                      title={
                                        isAdminUser
                                          ? "Los administradores no se editan desde este centro"
                                          : moduleState.reason || "Fila de solo consulta"
                                      }
                                    >
                                      <AccessCenterIcon name="lock" size={13} />
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className="acx-user-meta">
                                <button
                                  type="button"
                                  className="acx-user-name-btn"
                                  onClick={() => onOpenCollaborator(collaborator.uid)}
                                  title="Abrir vista detallada del colaborador"
                                >
                                  {collaborator.name}
                                </button>
                                <small>{collaborator.email || collaborator.uid}</small>
                                {rowDraftCount > 0 && (
                                  <span className="acx-row-dirty-pill">
                                    {rowDraftCount} {rowDraftCount === 1 ? "cambio" : "cambios"}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="acx-col-role">
                            <span
                              className={`acx-role-pill is-${normalizeRoleValue(collaborator.role) || "other"}`}
                            >
                              {isAdminUser && <AccessCenterIcon name="lock" size={11} />}
                              {getRoleLabel(collaborator.role)}
                            </span>
                          </td>

                          <td className="acx-col-status">
                            <span
                              className={`acx-status-pill ${
                                collaborator.active ? "is-active" : "is-inactive"
                              }`}
                            >
                              {collaborator.active ? "Activo" : "Inactivo"}
                            </span>
                          </td>

                          {visiblePermissions.map((perm) => {
                            const cell = getCellDisplayState(activeModule, collaborator, draft, perm);
                            const switchChecked = cell.pendingInherited
                              ? false
                              : cell.effective === true;
                            const tooltipParts = [];
                            if (cell.dirty) {
                              tooltipParts.push(
                                `Borrador pendiente (${cell.configured === null ? "Heredado" : cell.configured ? "Permitido" : "Denegado"})`
                              );
                            } else if (cell.inherited) {
                              tooltipParts.push("Valor heredado del módulo");
                            } else {
                              tooltipParts.push("Override explícito");
                            }
                            if (cell.blockedByRequirement && perm.requires) {
                              tooltipParts.push(
                                `Bloqueado hasta activar «${permissionLabelMap.get(perm.requires) || perm.requires}»`
                              );
                            }
                            if (cell.reason) {
                              tooltipParts.push(cell.reason);
                            }

                            return (
                              <td
                                key={perm.key}
                                className={[
                                  "acx-perm-cell",
                                  cell.dirty ? "is-cell-dirty" : "",
                                  !cell.editable ? "is-cell-locked" : "",
                                  cell.blockedByRequirement ? "is-cell-blocked" : "",
                                  perm.protected ? "is-cell-protected" : "",
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                                title={tooltipParts.join(" · ")}
                              >
                                <div className="acx-switch-stack">
                                  <div className="acx-switch-row">
                                    <label className="acx-switch">
                                      <input
                                        type="checkbox"
                                        role="switch"
                                        checked={switchChecked}
                                        disabled={!cell.editable}
                                        aria-label={`${perm.label} para ${collaborator.name}`}
                                        onChange={(event) =>
                                          onToggleCell({
                                            module: activeModule,
                                            collaborator,
                                            key: perm.key,
                                            nextChecked: event.target.checked,
                                          })
                                        }
                                      />
                                      <span className="acx-switch-track" aria-hidden="true" />
                                    </label>

                                    {cell.editable && cell.configured !== null && (
                                      <button
                                        type="button"
                                        className="acx-cell-reset-btn"
                                        title="Restablecer a valor heredado (null)"
                                        aria-label={`Restablecer herencia de ${perm.label} para ${collaborator.name}`}
                                        onClick={() =>
                                          onResetCell({
                                            module: activeModule,
                                            collaborator,
                                            key: perm.key,
                                          })
                                        }
                                      >
                                        <AccessCenterIcon name="reset" size={12} />
                                      </button>
                                    )}
                                  </div>

                                  <div className="acx-cell-caption">
                                    {cell.pendingInherited ? (
                                      <span className="acx-cell-tag is-draft">Heredado*</span>
                                    ) : cell.dirty ? (
                                      <span className="acx-cell-tag is-draft">Modificado</span>
                                    ) : cell.inherited ? (
                                      <span className="acx-cell-tag is-inherited">Heredado</span>
                                    ) : (
                                      <span className="acx-cell-tag is-override">Override</span>
                                    )}
                                    {!cell.editable && (
                                      <span
                                        className="acx-cell-lock-icon"
                                        title={cell.reason || "No editable"}
                                      >
                                        <AccessCenterIcon name="lock" size={11} />
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
