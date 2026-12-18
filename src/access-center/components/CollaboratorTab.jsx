import { useMemo, useState } from "react";
import AccessCenterIcon from "./AccessCenterIcons";
import { getAccessModuleIcon } from "./accessModuleIcons";
import {
  formatAuditResultLabel,
  formatAuditResultTone,
  formatIsoDateTime,
  formatPermissionValueLabel,
  formatPermissionValueTone,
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

export default function CollaboratorTab({
  modules,
  collaborators,
  history,
  selectedUid,
  onSelectUid,
  draft,
  onToggleCell,
  onResetCell,
  onResetModuleForCollaborator,
  onOpenModule,
  onOpenCollaboratorHistory,
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [onlyDirty, setOnlyDirty] = useState(false);
  const [expandedModule, setExpandedModule] = useState(null);

  const filteredCollaborators = useMemo(() => {
    const term = normalizeSearchText(searchTerm);

    return collaborators.filter((user) => {
      const role = normalizeRoleValue(user.role);
      if (roleFilter !== "all" && role !== roleFilter) return false;
      if (statusFilter === "active" && user.active !== true) return false;
      if (statusFilter === "inactive" && user.active === true) return false;

      if (onlyDirty) {
        const hasDraft = modules.some((mod) => {
          const row = draft[getRowDraftKey(user.uid, mod.id)];
          return Boolean(row && Object.keys(row).length > 0);
        });
        if (!hasDraft) return false;
      }

      if (term) {
        const haystack = normalizeSearchText(
          [
            user.name,
            user.email,
            user.uid,
            user.area,
            user.department,
            ...(user.departmentNames || []),
            getRoleLabel(user.role),
          ].join(" ")
        );
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [collaborators, modules, searchTerm, roleFilter, statusFilter, onlyDirty, draft]);

  const activeCollaborator = useMemo(() => {
    if (selectedUid) {
      const direct = collaborators.find((user) => user.uid === selectedUid);
      if (direct) return direct;
    }
    return filteredCollaborators[0] || collaborators[0] || null;
  }, [collaborators, filteredCollaborators, selectedUid]);

  const collaboratorHistory = useMemo(() => {
    if (!activeCollaborator) return [];
    return history.filter((item) => item.uid === activeCollaborator.uid).slice(0, 10);
  }, [history, activeCollaborator]);

  const modulesById = useMemo(
    () => new Map(modules.map((item) => [item.id, item])),
    [modules]
  );

  function countDraftForCollaborator(uid) {
    return modules.reduce((sum, mod) => {
      const row = draft[getRowDraftKey(uid, mod.id)];
      return sum + (row ? Object.keys(row).length : 0);
    }, 0);
  }

  return (
    <div className="acx-collaborator-layout">
      <aside className="acx-section-card acx-collab-sidebar">
        <header className="acx-collab-sidebar-header">
          <div>
            <h2>Colaboradores</h2>
            <p>{filteredCollaborators.length} de {collaborators.length}</p>
          </div>
        </header>

        <div className="acx-collab-filters">
          <label className="acx-search-field">
            <AccessCenterIcon name="search" size={15} />
            <input
              type="search"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Buscar por nombre o correo..."
              aria-label="Buscar colaborador"
            />
          </label>
          <div className="acx-collab-filter-row">
            <select
              aria-label="Filtrar lista por rol"
              value={roleFilter}
              onChange={(event) => setRoleFilter(event.target.value)}
            >
              <option value="all">Todos los roles</option>
              <option value="collaborator">Colaboradores</option>
              <option value="requester">Solicitantes</option>
              <option value="admin">Administradores</option>
            </select>
            <select
              aria-label="Filtrar lista por estado"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="all">Todos</option>
              <option value="active">Activos</option>
              <option value="inactive">Inactivos</option>
            </select>
          </div>
          <label className="acx-inline-check">
            <input
              type="checkbox"
              checked={onlyDirty}
              onChange={(event) => setOnlyDirty(event.target.checked)}
            />
            <span>Solo con cambios en borrador</span>
          </label>
        </div>

        <div className="acx-collab-list" role="listbox" aria-label="Lista de colaboradores">
          {filteredCollaborators.length === 0 ? (
            <div className="acx-empty-box is-compact">
              <p>Sin colaboradores para estos filtros.</p>
            </div>
          ) : (
            filteredCollaborators.map((user) => {
              const isSelected = user.uid === activeCollaborator?.uid;
              const dirtyCount = countDraftForCollaborator(user.uid);
              const isAdminUser = isPrivilegedRole(user.role);

              return (
                <button
                  key={user.uid}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`acx-collab-list-item ${isSelected ? "is-selected" : ""}`}
                  onClick={() => onSelectUid(user.uid)}
                >
                  <span className="acx-directory-avatar md-icon"><AccessCenterIcon name="users" size={16} /></span>
                  <div className="acx-collab-list-top">
                    <strong>{user.name}</strong>
                    {dirtyCount > 0 && <span className="acx-count-badge">{dirtyCount}</span>}
                  </div>
                  <small>{user.email || user.uid}</small>
                  <div className="acx-collab-list-tags">
                    <span className={`acx-role-pill is-${normalizeRoleValue(user.role) || "other"}`}>
                      {isAdminUser && <AccessCenterIcon name="lock" size={10} />}
                      {getRoleLabel(user.role)}
                    </span>
                    <span className={`acx-status-pill ${user.active ? "is-active" : "is-inactive"}`}>
                      {user.active ? "Activo" : "Inactivo"}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <div className="acx-collab-detail">
        {!activeCollaborator ? (
          <section className="acx-section-card">
            <div className="acx-empty-box">
              <AccessCenterIcon name="users" size={28} />
              <h3>Selecciona un colaborador</h3>
              <p>Elige un perfil en el listado para inspeccionar y editar sus permisos por módulo.</p>
            </div>
          </section>
        ) : (
          <>
            <section className="acx-section-card acx-collab-hero">
              <div className="acx-collab-hero-main">
                <div>
                  <div className="acx-collab-hero-title">
                    <h2>{activeCollaborator.name}</h2>
                    <span
                      className={`acx-role-pill is-${
                        normalizeRoleValue(activeCollaborator.role) || "other"
                      }`}
                    >
                      {isPrivilegedRole(activeCollaborator.role) && (
                        <AccessCenterIcon name="lock" size={11} />
                      )}
                      {getRoleLabel(activeCollaborator.role)}
                    </span>
                    <span
                      className={`acx-status-pill ${
                        activeCollaborator.active ? "is-active" : "is-inactive"
                      }`}
                    >
                      {activeCollaborator.active ? "Activo" : "Inactivo"}
                    </span>
                  </div>
                  <p className="acx-collab-hero-sub">
                    {activeCollaborator.email || "Sin correo"}
                    {activeCollaborator.area ? ` · ${activeCollaborator.area}` : ""}
                    {activeCollaborator.department &&
                    activeCollaborator.department !== activeCollaborator.area
                      ? ` · ${activeCollaborator.department}`
                      : ""}
                  </p>
                </div>
              </div>

              {isPrivilegedRole(activeCollaborator.role) && (
                <div className="acx-callout is-warning" role="status">
                  <AccessCenterIcon name="lock" size={18} />
                  <div>
                    <strong>Perfil administrador protegido</strong>
                    <p>
                      Los administradores conservan acceso completo y no pueden modificarse desde el Centro de Accesos. Tampoco es posible cambiar roles desde esta vista.
                    </p>
                  </div>
                </div>
              )}

              {!activeCollaborator.active && !isPrivilegedRole(activeCollaborator.role) && (
                <div className="acx-callout is-info" role="status">
                  <AccessCenterIcon name="info" size={18} />
                  <div>
                    <strong>Colaborador inactivo</strong>
                    <p>
                      El perfil está desactivado en el directorio. Los permisos reflejan las restricciones vigentes del backend.
                    </p>
                  </div>
                </div>
              )}
            </section>

            <div className="acx-collab-modules-stack">
              <div className="acx-section-header">
                <div><h2>Permisos por módulo</h2><p>Abre un módulo para consultar o editar sus permisos.</p></div>
              </div>
              {modules.map((mod, index) => {
                const modEditable = isModuleEditable(mod, collaborators);
                const rowEditable = isCollaboratorEditableInModule(activeCollaborator, mod);
                const moduleState = getCollaboratorModuleState(activeCollaborator, mod.id);
                const groups = groupModulePermissions(mod.permissions);
                const permLabelMap = new Map(mod.permissions.map((item) => [item.key, item.label]));
                const rowDraft = draft[getRowDraftKey(activeCollaborator.uid, mod.id)];
                const rowDirtyCount = rowDraft ? Object.keys(rowDraft).length : 0;
                const hasEditableOverride = mod.permissions.some((perm) => {
                  const state = getCellDisplayState(mod, activeCollaborator, draft, perm);
                  return state.editable && state.configured !== null;
                });

                const expanded = expandedModule === null ? index === 0 : expandedModule === mod.id;
                const contentId = `acx-collab-module-${mod.id}`;

                return (
                  <section key={mod.id} className="acx-section-card acx-collab-module-card">
                    <header className="acx-collab-module-head">
                      <div>
                        <div className="acx-matrix-title-row">
                          <span className="md-icon"><AccessCenterIcon name={getAccessModuleIcon(mod.id)} /></span>
                          <h3>
                            <button type="button" className="acx-module-disclosure" aria-controls={contentId}
                              aria-expanded={expanded} onClick={() => setExpandedModule(expanded ? "" : mod.id)}>
                              {mod.label}<AccessCenterIcon name="arrowRight" size={14} />
                            </button>
                          </h3>
                          <span className="acx-pill is-blue">{mod.permissions.length} {mod.permissions.length === 1 ? "permiso" : "permisos"}</span>
                          <span className={`acx-pill ${rowEditable ? "is-blue" : "is-amber"}`}>
                            <AccessCenterIcon name={rowEditable ? "shield" : "eye"} size={12} />
                            {rowEditable
                              ? "Editable"
                              : modEditable
                                ? "Bloqueado para este perfil"
                                : "Solo consulta"}
                          </span>
                          {rowDirtyCount > 0 && (
                            <span className="acx-pill is-draft">
                              {rowDirtyCount} {rowDirtyCount === 1 ? "cambio" : "cambios"} en borrador
                            </span>
                          )}
                        </div>
                        {expanded && <p>{mod.description}</p>}
                        {expanded && moduleState.reason && (
                          <small className="acx-reason-line">{moduleState.reason}</small>
                        )}
                      </div>

                      <div className="acx-collab-module-actions">
                        {rowEditable && hasEditableOverride && (
                          <button
                            type="button"
                            className="acx-btn acx-btn-ghost"
                            onClick={() =>
                              onResetModuleForCollaborator({
                                module: mod,
                                collaborator: activeCollaborator,
                              })
                            }
                          >
                            <AccessCenterIcon name="reset" size={14} />
                            Restablecer herencia
                          </button>
                        )}
                        <button
                          type="button"
                          className="acx-btn acx-btn-outline"
                          onClick={() => onOpenModule(mod.id)}
                        >
                          Ver matriz
                        </button>
                      </div>
                    </header>

                    <div id={contentId} hidden={!expanded}>
                    {mod.permissions.length === 0 ? (
                      <div className="acx-empty-box is-compact">
                        <p>
                          {mod.reason ||
                            "Módulo sin claves granulares editables en este catálogo."}
                        </p>
                      </div>
                    ) : (
                      <div className="acx-collab-groups">
                        {groups.map((group) => (
                          <div key={group.group} className="acx-collab-group-block">
                            <h4>{group.group}</h4>
                            <div className="acx-collab-perm-list">
                              {group.permissions.map((perm) => {
                                const cell = getCellDisplayState(
                                  mod,
                                  activeCollaborator,
                                  draft,
                                  perm
                                );
                                const switchChecked = cell.pendingInherited
                                  ? false
                                  : cell.effective === true;

                                return (
                                  <div
                                    key={perm.key}
                                    className={`acx-collab-perm-row ${
                                      cell.dirty ? "is-dirty" : ""
                                    } ${!cell.editable ? "is-locked" : ""}`}
                                  >
                                    <div className="acx-collab-perm-info">
                                      <div className="acx-collab-perm-title">
                                        <strong>{perm.label}</strong>
                                        <span className="acx-code-tag">{perm.key}</span>
                                        {perm.protected && (
                                          <span className="acx-pill is-negative">
                                            <AccessCenterIcon name="shieldAlert" size={11} />
                                            Protegido
                                          </span>
                                        )}
                                        {!perm.protected && perm.sensitive && (
                                          <span className="acx-pill is-amber">
                                            <AccessCenterIcon name="alert" size={11} />
                                            Sensible
                                          </span>
                                        )}
                                        {perm.requires && (
                                          <span className="acx-pill is-neutral">
                                            Requiere: {permLabelMap.get(perm.requires) || perm.requires}
                                          </span>
                                        )}
                                      </div>

                                      <div className="acx-collab-perm-meta">
                                        <span
                                          className={`acx-value-chip is-${formatPermissionValueTone(
                                            cell.configured
                                          )}`}
                                        >
                                          Configurado: {formatPermissionValueLabel(cell.configured)}
                                        </span>
                                        <span
                                          className={`acx-value-chip is-${
                                            cell.pendingInherited
                                              ? "inherited"
                                              : cell.effective
                                                ? "positive"
                                                : "negative"
                                          }`}
                                        >
                                          Efectivo:{" "}
                                          {cell.pendingInherited
                                            ? "Según herencia al guardar"
                                            : cell.effective
                                              ? "Sí"
                                              : "No"}
                                        </span>
                                        {cell.blockedByRequirement && perm.requires && (
                                          <span className="acx-reason-tag">
                                            Bloqueado hasta activar «
                                            {permLabelMap.get(perm.requires) || perm.requires}»
                                          </span>
                                        )}
                                        {cell.reason && (
                                          <span className="acx-reason-tag">{cell.reason}</span>
                                        )}
                                      </div>
                                    </div>

                                    <div className="acx-collab-perm-controls">
                                      {cell.editable && cell.configured !== null && (
                                        <button
                                          type="button"
                                          className="acx-btn acx-btn-mini"
                                          onClick={() =>
                                            onResetCell({
                                              module: mod,
                                              collaborator: activeCollaborator,
                                              key: perm.key,
                                            })
                                          }
                                          title="Restablecer a valor heredado (null)"
                                        >
                                          <AccessCenterIcon name="reset" size={12} />
                                          Heredar
                                        </button>
                                      )}

                                      <label className="acx-switch">
                                        <input
                                          type="checkbox"
                                          role="switch"
                                          checked={switchChecked}
                                          disabled={!cell.editable}
                                          aria-label={`${perm.label} en ${mod.label} para ${activeCollaborator.name}`}
                                          onChange={(event) =>
                                            onToggleCell({
                                              module: mod,
                                              collaborator: activeCollaborator,
                                              key: perm.key,
                                              nextChecked: event.target.checked,
                                            })
                                          }
                                        />
                                        <span className="acx-switch-track" aria-hidden="true" />
                                      </label>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    </div>
                  </section>
                );
              })}
            </div>

            <section className="acx-section-card">
              <header className="acx-section-header">
                <div>
                  <h3>Historial reciente del colaborador</h3>
                  <p>Eventos auditados para {activeCollaborator.name}.</p>
                </div>
                {typeof onOpenCollaboratorHistory === "function" && (
                  <button
                    type="button"
                    className="acx-btn acx-btn-ghost"
                    onClick={() => onOpenCollaboratorHistory(activeCollaborator.uid)}
                  >
                    Ver historial completo
                    <AccessCenterIcon name="arrowRight" size={15} />
                  </button>
                )}
              </header>

              {collaboratorHistory.length === 0 ? (
                <div className="acx-empty-box is-compact">
                  <p>Sin eventos registrados para este colaborador.</p>
                </div>
              ) : (
                <div className="acx-recent-list">
                  {collaboratorHistory.map((entry) => {
                    const mod = modulesById.get(entry.moduleId);
                    const perm = mod?.permissions?.find((item) => item.key === entry.key);
                    return (
                      <article key={entry.id} className="acx-recent-item">
                        <div className="acx-recent-main">
                          <div className="acx-recent-title-row">
                            <strong>{mod?.label || entry.moduleId}</strong>
                            <span className="acx-recent-sep">·</span>
                            <span>{perm?.label || entry.key}</span>
                            <span className={`acx-pill is-${formatAuditResultTone(entry.result)}`}>
                              {formatAuditResultLabel(entry.result)}
                            </span>
                          </div>
                          <div className="acx-recent-detail">
                            <span className={`acx-value-chip is-${formatPermissionValueTone(entry.before)}`}>
                              {formatPermissionValueLabel(entry.before)}
                            </span>
                            <span aria-hidden="true">→</span>
                            <span className={`acx-value-chip is-${formatPermissionValueTone(entry.after)}`}>
                              {formatPermissionValueLabel(entry.after)}
                            </span>
                            {entry.origin && (
                              <span className="acx-code-tag">{entry.origin}</span>
                            )}
                          </div>
                        </div>
                        <div className="acx-recent-meta">
                          <span>Por {entry.actorName}</span>
                          <time dateTime={entry.changedAt || undefined}>
                            {formatIsoDateTime(entry.changedAt)}
                          </time>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
