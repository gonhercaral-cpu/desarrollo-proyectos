import { useEffect, useMemo, useRef, useState } from "react";
import AccessCenterIcon from "./AccessCenterIcons";
import {
  EDITORIAL_CAPABILITY_ITEMS,
  getEditorialEffectiveLevelLabel,
  getEditorialEffectiveLevelTone,
  getEditorialLevelLabel,
  getEditorialProtectedLabel,
  getRoleLabel,
  normalizeRoleValue,
  normalizeSearchText,
  resolveEditorialMemberDisplay,
} from "../accessCenterModel";
import {
  classifyAccessCenterError,
  fetchEditorialProjectMembers,
  fetchEditorialProjects,
  saveEditorialProjectAccess,
} from "../accessCenterService";

const UNEXPOSED_SENTINEL = "__unexposed__";

const EMPTY_PROJECTS_STATE = {
  queryKey: "",
  levels: [],
  projects: [],
  truncated: false,
  error: null,
};

const EMPTY_MEMBERS_STATE = {
  queryKey: "",
  project: null,
  members: [],
  levels: [],
  error: null,
};

function describeCapabilityList(capKeys = []) {
  return EDITORIAL_CAPABILITY_ITEMS.filter((item) => capKeys.includes(item.key))
    .map((item) => item.label)
    .join(" · ");
}

export default function EditorialAccessTab({
  collaboratorsByUid,
  refreshKey = 0,
  onOpenCollaborator,
  onOpenEditorialHistory,
  onDirtyCountChange,
  onEditorialSaved,
}) {
  const [projectsReloadNonce, setProjectsReloadNonce] = useState(0);
  const [projectReloadNonce, setProjectReloadNonce] = useState(0);
  const [selectedProjectId, setSelectedProjectId] = useState("");

  const [projectSearch, setProjectSearch] = useState("");
  const [projectArchiveFilter, setProjectArchiveFilter] = useState("all");

  const [memberSearch, setMemberSearch] = useState("");
  const [profileFilter, setProfileFilter] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const [effectiveFilter, setEffectiveFilter] = useState("all");

  const [projectsState, setProjectsState] = useState(EMPTY_PROJECTS_STATE);
  const [membersState, setMembersState] = useState(EMPTY_MEMBERS_STATE);

  const [draftState, setDraftState] = useState({ scopeKey: "", entries: {} });
  const [rowErrorsState, setRowErrorsState] = useState({ scopeKey: "", byUid: {} });
  const [feedbackState, setFeedbackState] = useState({ scopeKey: "", value: null });
  const [savingUid, setSavingUid] = useState("");
  const [savingAll, setSavingAll] = useState(false);

  const mountedRef = useRef(true);
  const projectsReqRef = useRef(0);
  const membersReqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const projectsQueryKey = `${refreshKey}:${projectsReloadNonce}`;
  const loadingProjects = projectsState.queryKey !== projectsQueryKey;

  useEffect(() => {
    let active = true;
    const reqId = projectsReqRef.current + 1;
    projectsReqRef.current = reqId;

    fetchEditorialProjects()
      .then((result) => {
        if (!active || !mountedRef.current || reqId !== projectsReqRef.current) return;
        setProjectsState({
          queryKey: projectsQueryKey,
          levels: result.levels,
          projects: result.projects,
          truncated: result.truncated,
          error: null,
        });
      })
      .catch((error) => {
        if (!active || !mountedRef.current || reqId !== projectsReqRef.current) return;
        setProjectsState({
          queryKey: projectsQueryKey,
          levels: [],
          projects: [],
          truncated: false,
          error: classifyAccessCenterError(
            error,
            "No se pudieron consultar los proyectos del Editor Editorial.",
            { context: "editorial" }
          ),
        });
      });

    return () => {
      active = false;
    };
  }, [projectsQueryKey]);

  const projects = projectsState.projects;

  const filteredProjects = useMemo(() => {
    const term = normalizeSearchText(projectSearch);

    return projects.filter((project) => {
      if (projectArchiveFilter === "active" && project.archived) return false;
      if (projectArchiveFilter === "archived" && !project.archived) return false;

      if (term) {
        const owner = collaboratorsByUid?.get?.(project.ownerUid);
        const haystack = normalizeSearchText(
          [project.name, project.id, project.ownerUid, owner?.name, owner?.email].join(" ")
        );
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [projects, projectSearch, projectArchiveFilter, collaboratorsByUid]);

  const activeProjectId = useMemo(() => {
    if (selectedProjectId && projects.some((item) => item.id === selectedProjectId)) {
      return selectedProjectId;
    }
    return filteredProjects[0]?.id || projects[0]?.id || "";
  }, [selectedProjectId, projects, filteredProjects]);

  const activeProjectSummary = useMemo(
    () => projects.find((item) => item.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  const membersQueryKey = activeProjectId
    ? `${activeProjectId}:${refreshKey}:${projectReloadNonce}`
    : "";
  const loadingMembers = Boolean(activeProjectId) && membersState.queryKey !== membersQueryKey;

  useEffect(() => {
    if (!activeProjectId) return undefined;

    let active = true;
    const reqId = membersReqRef.current + 1;
    membersReqRef.current = reqId;

    fetchEditorialProjectMembers(activeProjectId)
      .then((result) => {
        if (!active || !mountedRef.current || reqId !== membersReqRef.current) return;
        setMembersState({
          queryKey: membersQueryKey,
          project: result.project,
          members: result.members,
          levels: result.levels,
          error: null,
        });
      })
      .catch((error) => {
        if (!active || !mountedRef.current || reqId !== membersReqRef.current) return;
        setMembersState({
          queryKey: membersQueryKey,
          project: null,
          members: [],
          levels: [],
          error: classifyAccessCenterError(
            error,
            "No se pudieron consultar los permisos de este proyecto editorial.",
            { context: "editorial" }
          ),
        });
      });

    return () => {
      active = false;
    };
  }, [activeProjectId, membersQueryKey]);

  const scopeKey = `${activeProjectId}:${refreshKey}:${projectReloadNonce}`;
  const activeDraft = useMemo(
    () => (draftState.scopeKey === scopeKey ? draftState.entries : {}),
    [draftState, scopeKey]
  );
  const rowErrors = useMemo(
    () => (rowErrorsState.scopeKey === scopeKey ? rowErrorsState.byUid : {}),
    [rowErrorsState, scopeKey]
  );
  const feedback = feedbackState.scopeKey === scopeKey ? feedbackState.value : null;

  const levels = useMemo(() => {
    if (membersState.queryKey === membersQueryKey && membersState.levels.length > 0) {
      return membersState.levels;
    }
    return projectsState.levels;
  }, [membersState, membersQueryKey, projectsState.levels]);

  const members = useMemo(
    () => (membersState.queryKey === membersQueryKey ? membersState.members : []),
    [membersState, membersQueryKey]
  );

  const activeProject = useMemo(() => {
    if (membersState.queryKey === membersQueryKey && membersState.project) {
      return {
        ...activeProjectSummary,
        ...membersState.project,
      };
    }
    return activeProjectSummary;
  }, [membersState, membersQueryKey, activeProjectSummary]);

  const pendingItems = useMemo(() => {
    return members
      .map((member) => {
        const draftEntry = activeDraft[member.uid];
        if (!draftEntry || !member.editable || draftEntry.level === member.configured) {
          return null;
        }
        return {
          member,
          level: draftEntry.level,
          baseRevision: draftEntry.baseRevision,
        };
      })
      .filter(Boolean);
  }, [members, activeDraft]);

  const pendingCount = pendingItems.length;

  useEffect(() => {
    if (typeof onDirtyCountChange === "function") {
      onDirtyCountChange(pendingCount);
    }
    return () => {
      if (typeof onDirtyCountChange === "function") {
        onDirtyCountChange(0);
      }
    };
  }, [pendingCount, onDirtyCountChange]);

  const projectStats = useMemo(() => {
    let editableCount = 0;
    let protectedCount = 0;
    let nonMemberCount = 0;
    let customCount = 0;
    let unexposedCount = 0;
    let damagedAcl = false;

    members.forEach((member) => {
      if (member.editable) editableCount += 1;
      if (member.protected) protectedCount += 1;
      if (!member.member && !member.protected) nonMemberCount += 1;
      if (member.configured !== null) customCount += 1;
      if (!member.exposed) unexposedCount += 1;
      if (member.effectiveLevel === "blocked") damagedAcl = true;
    });

    return {
      total: members.length,
      editableCount,
      protectedCount,
      nonMemberCount,
      customCount,
      unexposedCount,
      damagedAcl,
    };
  }, [members]);

  const ownerMember = useMemo(
    () => members.find((member) => member.protected === "owner") || null,
    [members]
  );

  const filteredMembers = useMemo(() => {
    const term = normalizeSearchText(memberSearch);

    return members.filter((member) => {
      const draftEntry = activeDraft[member.uid];
      const display = resolveEditorialMemberDisplay(member, draftEntry, levels);
      const normalizedRole = normalizeRoleValue(member.role);

      if (roleFilter !== "all" && normalizedRole !== roleFilter) return false;
      if (effectiveFilter !== "all" && display.effectiveLevel !== effectiveFilter) return false;

      if (profileFilter === "editable" && !member.editable) return false;
      if (profileFilter === "protected" && !member.protected) return false;
      if (profileFilter === "non-member" && (member.member || Boolean(member.protected))) {
        return false;
      }
      if (profileFilter === "custom" && display.configured === null) return false;
      if (profileFilter === "unexposed" && member.exposed) return false;
      if (profileFilter === "inactive" && member.active) return false;
      if (profileFilter === "dirty" && !display.dirty) return false;

      if (term) {
        const haystack = normalizeSearchText(
          [
            member.name,
            member.email,
            member.uid,
            getRoleLabel(member.role),
            getEditorialProtectedLabel(member.protected),
            getEditorialLevelLabel(display.configured, levels),
            getEditorialEffectiveLevelLabel(display.effectiveLevel, levels),
            member.reason,
          ].join(" ")
        );
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [members, activeDraft, levels, memberSearch, profileFilter, roleFilter, effectiveFilter]);

  const hasMemberFilters =
    Boolean(memberSearch.trim()) ||
    profileFilter !== "all" ||
    roleFilter !== "all" ||
    effectiveFilter !== "all";

  const isBusy = Boolean(savingUid) || savingAll;

  function setScopedFeedback(value) {
    setFeedbackState({ scopeKey, value });
  }

  function clearRowError(uid) {
    setRowErrorsState((current) => {
      if (current.scopeKey !== scopeKey || !current.byUid[uid]) return current;
      const nextByUid = { ...current.byUid };
      delete nextByUid[uid];
      return { scopeKey, byUid: nextByUid };
    });
  }

  function setRowError(uid, errorObj) {
    setRowErrorsState((current) => ({
      scopeKey,
      byUid: {
        ...(current.scopeKey === scopeKey ? current.byUid : {}),
        [uid]: errorObj,
      },
    }));
  }

  function handleSelectProject(nextProjectId) {
    if (!nextProjectId || nextProjectId === activeProjectId || isBusy) return;
    if (
      pendingCount > 0 &&
      !window.confirm(
        `Hay ${pendingCount} ${
          pendingCount === 1 ? "cambio sin guardar" : "cambios sin guardar"
        } en el proyecto actual. ¿Deseas cambiar de proyecto y descartarlos?`
      )
    ) {
      return;
    }
    setSelectedProjectId(nextProjectId);
  }

  function handleReloadProjects() {
    if (isBusy) return;
    if (
      pendingCount > 0 &&
      !window.confirm(
        "Actualizar el catálogo de proyectos descartará los cambios sin guardar. ¿Deseas continuar?"
      )
    ) {
      return;
    }
    setProjectsReloadNonce((value) => value + 1);
    setProjectReloadNonce((value) => value + 1);
  }

  function handleReloadActiveProject({ skipConfirm = false } = {}) {
    if (!activeProjectId || isBusy) return;
    if (
      !skipConfirm &&
      pendingCount > 0 &&
      !window.confirm(
        "Recargar el proyecto desde el servidor descartará los cambios pendientes en esta tabla. ¿Deseas continuar?"
      )
    ) {
      return;
    }
    setProjectReloadNonce((value) => value + 1);
  }

  function handleLevelSelectChange(member, rawValue) {
    if (!member.editable || isBusy) return;
    if (rawValue === UNEXPOSED_SENTINEL) return;

    const nextLevel = rawValue === "" ? null : rawValue;
    const isAllowedTarget =
      nextLevel === null || levels.some((item) => item.value === nextLevel);
    if (!isAllowedTarget) return;

    clearRowError(member.uid);
    setScopedFeedback(null);

    setDraftState((current) => {
      const baseEntries = current.scopeKey === scopeKey ? { ...current.entries } : {};
      if (nextLevel === member.configured) {
        delete baseEntries[member.uid];
      } else {
        baseEntries[member.uid] = {
          level: nextLevel,
          baseRevision: baseEntries[member.uid]?.baseRevision || member.revision,
        };
      }
      return { scopeKey, entries: baseEntries };
    });
  }

  function handleDiscardRow(uid) {
    if (isBusy) return;
    clearRowError(uid);
    setDraftState((current) => {
      if (current.scopeKey !== scopeKey || !current.entries[uid]) return current;
      const nextEntries = { ...current.entries };
      delete nextEntries[uid];
      return { scopeKey, entries: nextEntries };
    });
  }

  function handleDiscardAll() {
    if (isBusy || pendingCount === 0) return;
    if (
      pendingCount > 1 &&
      !window.confirm(`¿Descartar los ${pendingCount} cambios pendientes en este proyecto?`)
    ) {
      return;
    }
    setDraftState({ scopeKey, entries: {} });
    setRowErrorsState({ scopeKey, byUid: {} });
    setScopedFeedback({ tone: "info", text: "Cambios pendientes descartados." });
  }

  async function refreshProjectInPlace({ clearUids = [], currentScopeKey }) {
    const reqId = membersReqRef.current + 1;
    membersReqRef.current = reqId;
    const refreshed = await fetchEditorialProjectMembers(activeProjectId);

    if (!mountedRef.current || reqId !== membersReqRef.current) return null;

    setMembersState({
      queryKey: membersQueryKey,
      project: refreshed.project,
      members: refreshed.members,
      levels: refreshed.levels,
      error: null,
    });

    const refreshedByUid = new Map(refreshed.members.map((item) => [item.uid, item]));
    const staleUids = [];

    setDraftState((current) => {
      if (current.scopeKey !== currentScopeKey) return current;
      const nextEntries = { ...current.entries };
      clearUids.forEach((uid) => delete nextEntries[uid]);

      Object.entries(nextEntries).forEach(([uid, entry]) => {
        const latest = refreshedByUid.get(uid);
        if (!latest || !latest.editable || entry.level === latest.configured) {
          delete nextEntries[uid];
        } else if (latest.revision !== entry.baseRevision) {
          staleUids.push(uid);
        }
      });

      return { scopeKey: currentScopeKey, entries: nextEntries };
    });

    if (staleUids.length > 0) {
      setRowErrorsState((current) => {
        const nextByUid = current.scopeKey === currentScopeKey ? { ...current.byUid } : {};
        staleUids.forEach((uid) => {
          nextByUid[uid] = {
            kind: "conflict",
            code: "aborted",
            title: "Revisión modificada en servidor",
            message:
              "El permiso de este colaborador cambió en el servidor. Recarga el proyecto para editar sobre la revisión vigente.",
          };
        });
        return { scopeKey: currentScopeKey, byUid: nextByUid };
      });
    }

    return refreshed;
  }

  async function handleSaveRow(member) {
    if (!activeProjectId || isBusy) return;
    const draftEntry = activeDraft[member.uid];
    if (!draftEntry || !member.editable || draftEntry.level === member.configured) return;

    const currentScopeKey = scopeKey;
    setSavingUid(member.uid);
    clearRowError(member.uid);
    setScopedFeedback(null);

    try {
      const response = await saveEditorialProjectAccess({
        projectId: activeProjectId,
        uid: member.uid,
        level: draftEntry.level,
        revision: draftEntry.baseRevision,
      });

      if (!mountedRef.current) return;

      if (typeof onEditorialSaved === "function" && response.updated > 0) {
        onEditorialSaved();
      }

      await refreshProjectInPlace({ clearUids: [member.uid], currentScopeKey });
      if (!mountedRef.current) return;

      setScopedFeedback({
        tone: "positive",
        text:
          response.updated > 0
            ? `Nivel de ${member.name} actualizado a «${getEditorialLevelLabel(draftEntry.level, levels)}» y auditado.`
            : `Sin cambios reales que guardar para ${member.name}; se sincronizó el estado vigente.`,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const classified = classifyAccessCenterError(
        error,
        `No se pudo guardar el nivel editorial para ${member.name}.`,
        { context: "editorial" }
      );
      setRowError(member.uid, classified);
      setScopedFeedback({
        tone: classified.kind === "conflict" ? "warning" : "danger",
        text: `${member.name}: ${classified.message}`,
        kind: classified.kind,
      });
    } finally {
      if (mountedRef.current) {
        setSavingUid("");
      }
    }
  }

  async function handleSaveAllPending() {
    if (!activeProjectId || isBusy || pendingItems.length === 0) return;

    const currentScopeKey = scopeKey;
    const snapshotItems = pendingItems.slice();
    setSavingAll(true);
    setScopedFeedback(null);

    const savedUids = [];
    const failedByUid = {};
    let updatedTotal = 0;
    let hasConflict = false;

    try {
      for (const item of snapshotItems) {
        if (!mountedRef.current) return;
        setSavingUid(item.member.uid);

        try {
          const response = await saveEditorialProjectAccess({
            projectId: activeProjectId,
            uid: item.member.uid,
            level: item.level,
            revision: item.baseRevision,
          });
          savedUids.push(item.member.uid);
          updatedTotal += response.updated;
        } catch (error) {
          const classified = classifyAccessCenterError(
            error,
            `No se pudo guardar el nivel editorial para ${item.member.name}.`,
            { context: "editorial" }
          );
          failedByUid[item.member.uid] = classified;
          if (classified.kind === "conflict") {
            hasConflict = true;
          }
        }
      }

      if (!mountedRef.current) return;

      if (updatedTotal > 0 && typeof onEditorialSaved === "function") {
        onEditorialSaved();
      }

      setRowErrorsState((current) => {
        const nextByUid = current.scopeKey === currentScopeKey ? { ...current.byUid } : {};
        savedUids.forEach((uid) => delete nextByUid[uid]);
        Object.assign(nextByUid, failedByUid);
        return { scopeKey: currentScopeKey, byUid: nextByUid };
      });

      try {
        await refreshProjectInPlace({ clearUids: savedUids, currentScopeKey });
      } catch {
        // If reload fails after partial save, preserve failure details below.
      }

      if (!mountedRef.current) return;

      const failedCount = Object.keys(failedByUid).length;
      if (failedCount === 0) {
        setScopedFeedback({
          tone: "positive",
          text: `Se aplicaron y sincronizaron ${updatedTotal} ${
            updatedTotal === 1 ? "cambio editorial" : "cambios editoriales"
          }.`,
        });
      } else {
        setScopedFeedback({
          tone: hasConflict ? "warning" : "danger",
          kind: hasConflict ? "conflict" : "error",
          text: `Se guardaron ${savedUids.length} de ${snapshotItems.length} cambios. ${failedCount} ${
            failedCount === 1 ? "fila requirió" : "filas requirieron"
          } atención (${hasConflict ? "conflicto de revisión detectado" : "revisa el detalle en la tabla"}).`,
        });
      }
    } finally {
      if (mountedRef.current) {
        setSavingUid("");
        setSavingAll(false);
      }
    }
  }

  function clearMemberFilters() {
    setMemberSearch("");
    setProfileFilter("all");
    setRoleFilter("all");
    setEffectiveFilter("all");
  }

  return (
    <div className="acx-collaborator-layout acx-editorial-layout">
      <aside className="acx-section-card acx-collab-sidebar">
        <header className="acx-collab-sidebar-header acx-editorial-sidebar-head">
          <div>
            <h2>Proyectos editoriales</h2>
            <p>
              {loadingProjects
                ? "Consultando proyectos..."
                : `${filteredProjects.length} de ${projects.length}`}
            </p>
          </div>
          <button
            type="button"
            className="acx-btn acx-btn-mini"
            disabled={loadingProjects || isBusy}
            onClick={handleReloadProjects}
            title="Actualizar listado de proyectos editoriales"
          >
            <AccessCenterIcon
              name="refresh"
              size={13}
              className={loadingProjects ? "acx-spin" : ""}
            />
            Actualizar
          </button>
        </header>

        <div className="acx-collab-filters">
          <label className="acx-search-field">
            <AccessCenterIcon name="search" size={15} />
            <input
              type="search"
              value={projectSearch}
              onChange={(event) => setProjectSearch(event.target.value)}
              placeholder="Buscar proyecto por nombre o ID..."
              aria-label="Buscar proyecto editorial"
            />
          </label>

          <select
            aria-label="Filtrar proyectos por estado"
            value={projectArchiveFilter}
            onChange={(event) => setProjectArchiveFilter(event.target.value)}
            className="acx-editorial-sidebar-select"
          >
            <option value="all">Todos los proyectos</option>
            <option value="active">Activos</option>
            <option value="archived">Archivados</option>
          </select>
        </div>

        {projectsState.truncated && !loadingProjects && (
          <div className="acx-inline-note" role="status">
            <AccessCenterIcon name="info" size={14} />
            <span>
              Se muestran los primeros {projects.length} proyectos del catálogo (límite de consulta).
            </span>
          </div>
        )}

        <div className="acx-collab-list" role="listbox" aria-label="Lista de proyectos editoriales">
          {loadingProjects && projects.length === 0 ? (
            <div className="acx-empty-box is-compact" aria-busy="true">
              <div className="acx-spinner" aria-hidden="true" />
              <p>Cargando proyectos...</p>
            </div>
          ) : projectsState.error ? (
            <div className="acx-empty-box is-compact" role="alert">
              <AccessCenterIcon name="alert" size={22} className="acx-error-icon" />
              <p>{projectsState.error.message}</p>
              <button
                type="button"
                className="acx-btn acx-btn-mini"
                onClick={() => setProjectsReloadNonce((value) => value + 1)}
              >
                Reintentar
              </button>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="acx-empty-box is-compact">
              <p>
                {projects.length === 0
                  ? "No hay proyectos editoriales registrados."
                  : "Sin proyectos para este filtro."}
              </p>
            </div>
          ) : (
            filteredProjects.map((project) => {
              const isSelected = project.id === activeProjectId;
              const owner = collaboratorsByUid?.get?.(project.ownerUid);

              return (
                <button
                  key={project.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={isBusy && !isSelected}
                  className={`acx-collab-list-item ${isSelected ? "is-selected" : ""}`}
                  onClick={() => handleSelectProject(project.id)}
                >
                  <span className="acx-directory-avatar md-icon"><AccessCenterIcon name="book" size={16} /></span>
                  <div className="acx-collab-list-top">
                    <strong>{project.name}</strong>
                    {isSelected && pendingCount > 0 && (
                      <span className="acx-count-badge" title="Cambios pendientes en este proyecto">
                        {pendingCount}
                      </span>
                    )}
                  </div>
                  <small className="acx-mono">{project.id}</small>
                  <div className="acx-collab-list-tags">
                    <span className="acx-pill is-neutral">
                      {project.memberCount}{" "}
                      {project.memberCount === 1 ? "colaborador" : "colaboradores"}
                    </span>
                    {project.archived && <span className="acx-pill is-amber">Archivado</span>}
                    {owner?.name && (
                      <span className="acx-editorial-owner-hint" title={`Propietario: ${owner.name}`}>
                        {owner.name}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <div className="acx-collab-detail">
        {!activeProjectId ? (
          <section className="acx-section-card">
            <div className="acx-empty-box">
              <AccessCenterIcon name="book" size={30} />
              <h3>
                {loadingProjects
                  ? "Cargando proyectos editoriales..."
                  : "Selecciona un proyecto editorial"}
              </h3>
              <p>
                {loadingProjects
                  ? "Consultando el catálogo de proyectos y niveles disponibles en el servidor."
                  : "Elige un proyecto en la lista izquierda para consultar y editar los niveles por colaborador."}
              </p>
            </div>
          </section>
        ) : (
          <>
            <section className="acx-section-card acx-collab-hero">
              <div className="acx-editorial-hero-row">
                <div className="acx-editorial-hero-copy">
                  <div className="acx-collab-hero-title">
                    <h2>{activeProject?.name || activeProjectId}</h2>
                    <span className="acx-pill is-blue">
                      <AccessCenterIcon name="shield" size={12} />
                      Edición por proyecto
                    </span>
                    {activeProject?.archived && (
                      <span className="acx-pill is-amber">Archivado</span>
                    )}
                  </div>
                  <p className="acx-collab-hero-sub">
                    <span className="acx-mono">{activeProjectId}</span>
                    {ownerMember?.name
                      ? ` · Propietario: ${ownerMember.name}`
                      : activeProject?.ownerUid
                        ? ` · Propietario: ${
                            collaboratorsByUid?.get?.(activeProject.ownerUid)?.name ||
                            activeProject.ownerUid
                          }`
                        : ""}
                    {!loadingMembers && !membersState.error
                      ? ` · ${projectStats.total} ${
                          projectStats.total === 1 ? "perfil" : "perfiles"
                        } · ${projectStats.editableCount} ${
                          projectStats.editableCount === 1 ? "editable" : "editables"
                        }`
                      : ""}
                  </p>
                </div>

                <div className="acx-editorial-hero-actions">
                  <button
                    type="button"
                    className="acx-btn acx-btn-outline"
                    disabled={loadingMembers || isBusy}
                    onClick={() => handleReloadActiveProject()}
                  >
                    <AccessCenterIcon
                      name="refresh"
                      size={14}
                      className={loadingMembers ? "acx-spin" : ""}
                    />
                    {loadingMembers ? "Actualizando..." : "Actualizar proyecto"}
                  </button>
                  {typeof onOpenEditorialHistory === "function" && (
                    <button
                      type="button"
                      className="acx-btn acx-btn-ghost"
                      onClick={onOpenEditorialHistory}
                    >
                      <AccessCenterIcon name="history" size={14} />
                      Historial editorial
                    </button>
                  )}
                </div>
              </div>

              <div className="acx-callout is-subtle acx-editorial-scope-note">
                <AccessCenterIcon name="info" size={16} />
                <div className="acx-callout-grow">
                  <p>
                    <strong>Heredado</strong> equivale a <strong>Editor de contenido</strong> para colaboradores activos.
                    Aquí se editan niveles individuales. La membresía, los niveles por departamento y los perfiles protegidos se gestionan en sus herramientas correspondientes.
                  </p>
                </div>
              </div>

              {levels.length > 0 && (
                <div className="acx-editorial-levels-strip" aria-label="Niveles expuestos por el backend">
                  <h3>Niveles de acceso editorial</h3>
                  {levels.map((level) => (
                    <div key={level.value} className="acx-editorial-level-chip">
                      <span className="md-icon"><AccessCenterIcon name={level.value === "viewer" ? "book" : level.value === "commenter" ? "messages" : "pen"} /></span>
                      <strong>{level.label}</strong>
                      <span>{describeCapabilityList(level.capabilities) || "Sin capacidades"}</span>
                    </div>
                  ))}
                  <div className="acx-editorial-level-chip is-inherited">
                    <span className="md-icon"><AccessCenterIcon name="layers" /></span>
                    <strong>Heredado (quitar nivel)</strong>
                    <span>Equivale a Editor de contenido</span>
                  </div>
                </div>
              )}
            </section>

            <section className="acx-section-card acx-matrix-card">
              {projectStats.damagedAcl && !loadingMembers && !membersState.error && (
                <div className="acx-callout is-danger" role="alert">
                  <AccessCenterIcon name="shieldAlert" size={18} />
                  <div className="acx-callout-grow">
                    <strong>Lista de permisos del proyecto dañada</strong>
                    <p>
                      La estructura de permisos guardada en este proyecto no es un mapa válido. Las reglas bloquean comentarios y edición para colaboradores, y el Centro bloquea la edición hasta corregir el documento.
                    </p>
                  </div>
                </div>
              )}

              {feedback && (
                <div
                  className={`acx-callout ${
                    feedback.tone === "positive"
                      ? "is-info"
                      : feedback.tone === "warning"
                        ? "is-warning"
                        : feedback.tone === "danger"
                          ? "is-danger"
                          : "is-subtle"
                  }`}
                  role={feedback.tone === "danger" || feedback.tone === "warning" ? "alert" : "status"}
                >
                  <AccessCenterIcon
                    name={
                      feedback.tone === "positive"
                        ? "check"
                        : feedback.tone === "danger" || feedback.tone === "warning"
                          ? "alert"
                          : "info"
                    }
                    size={17}
                  />
                  <div className="acx-callout-grow">
                    <p>{feedback.text}</p>
                    {feedback.kind === "conflict" && (
                      <div className="acx-callout-actions">
                        <button
                          type="button"
                          className="acx-btn acx-btn-outline"
                          disabled={isBusy}
                          onClick={() => handleReloadActiveProject({ skipConfirm: true })}
                        >
                          <AccessCenterIcon name="refresh" size={14} />
                          Recargar revisiones vigentes
                        </button>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="acx-banner-close"
                    onClick={() => setScopedFeedback(null)}
                    aria-label="Cerrar aviso"
                  >
                    <AccessCenterIcon name="x" size={14} />
                  </button>
                </div>
              )}

              {pendingCount > 0 && !loadingMembers && !membersState.error && (
                <div className="acx-batch-bar is-active" role="region" aria-label="Cambios editoriales pendientes">
                  <div className="acx-batch-selection">
                    <strong>
                      {pendingCount}{" "}
                      {pendingCount === 1
                        ? "cambio pendiente en este proyecto"
                        : "cambios pendientes en este proyecto"}
                    </strong>
                    <span className="acx-batch-capacity">
                      Cada fila se valida con su revisión vigente y se audita individualmente
                    </span>
                  </div>
                  <div className="acx-batch-controls">
                    <button
                      type="button"
                      className="acx-btn acx-btn-ghost"
                      disabled={isBusy}
                      onClick={handleDiscardAll}
                    >
                      Descartar pendientes
                    </button>
                    <button
                      type="button"
                      className="acx-btn acx-btn-primary"
                      disabled={isBusy}
                      onClick={() => void handleSaveAllPending()}
                    >
                      {savingAll
                        ? "Guardando cambios..."
                        : `Guardar pendientes (${pendingCount})`}
                    </button>
                  </div>
                </div>
              )}

              <div className="acx-filters-bar">
                <label className="acx-search-field">
                  <AccessCenterIcon name="search" size={16} />
                  <input
                    type="search"
                    value={memberSearch}
                    onChange={(event) => setMemberSearch(event.target.value)}
                    placeholder="Buscar colaborador, correo o UID en el proyecto..."
                    aria-label="Buscar colaborador en el proyecto editorial"
                  />
                </label>

                <select
                  aria-label="Filtrar por tipo de perfil"
                  value={profileFilter}
                  onChange={(event) => setProfileFilter(event.target.value)}
                >
                  <option value="all">Todos los perfiles</option>
                  <option value="editable">Editables ({projectStats.editableCount})</option>
                  <option value="protected">Protegidos ({projectStats.protectedCount})</option>
                  {projectStats.nonMemberCount > 0 && (
                    <option value="non-member">
                      Sin membresía ({projectStats.nonMemberCount})
                    </option>
                  )}
                  <option value="custom">Con nivel explícito ({projectStats.customCount})</option>
                  {projectStats.unexposedCount > 0 && (
                    <option value="unexposed">
                      Fuera de catálogo ({projectStats.unexposedCount})
                    </option>
                  )}
                  <option value="inactive">Inactivos</option>
                  {pendingCount > 0 && (
                    <option value="dirty">Con cambios pendientes ({pendingCount})</option>
                  )}
                </select>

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
                  aria-label="Filtrar por nivel efectivo"
                  value={effectiveFilter}
                  onChange={(event) => setEffectiveFilter(event.target.value)}
                >
                  <option value="all">Cualquier nivel efectivo</option>
                  {levels.map((level) => (
                    <option key={level.value} value={level.value}>
                      {level.label}
                    </option>
                  ))}
                  <option value="publisher">Publicador</option>
                  <option value="blocked">Bloqueado</option>
                  <option value="none">Sin acceso</option>
                </select>

                {hasMemberFilters && (
                  <button type="button" className="acx-btn acx-btn-ghost" onClick={clearMemberFilters}>
                    Limpiar filtros
                  </button>
                )}

                <span className="acx-filter-count">
                  {filteredMembers.length} de {members.length}
                </span>
              </div>

              {loadingMembers ? (
                <div className="acx-empty-box" aria-busy="true">
                  <div className="acx-spinner" aria-hidden="true" />
                  <h3>Cargando permisos del proyecto...</h3>
                  <p>Consultando perfiles, niveles configurados y revisiones vigentes.</p>
                </div>
              ) : membersState.error ? (
                <div className="acx-empty-box" role="alert">
                  <AccessCenterIcon name="alert" size={30} className="acx-error-icon" />
                  <h3>{membersState.error.title}</h3>
                  <p>{membersState.error.message}</p>
                  <div className="acx-history-empty-actions">
                    <button
                      type="button"
                      className="acx-btn acx-btn-primary"
                      onClick={() => handleReloadActiveProject({ skipConfirm: true })}
                    >
                      <AccessCenterIcon name="refresh" size={14} />
                      Reintentar proyecto
                    </button>
                    {membersState.error.kind === "not-found" && (
                      <button
                        type="button"
                        className="acx-btn acx-btn-outline"
                        onClick={handleReloadProjects}
                      >
                        Actualizar proyectos
                      </button>
                    )}
                  </div>
                </div>
              ) : filteredMembers.length === 0 ? (
                <div className="acx-empty-box">
                  <AccessCenterIcon name="users" size={28} />
                  <h3>
                    {members.length === 0
                      ? "Sin perfiles registrados en este proyecto"
                      : "Sin coincidencias"}
                  </h3>
                  <p>
                    {members.length === 0
                      ? "Este proyecto no reporta propietario, colaboradores ni entradas en su ACL."
                      : "No hay perfiles que coincidan con los filtros seleccionados."}
                  </p>
                  {hasMemberFilters && (
                    <button
                      type="button"
                      className="acx-btn acx-btn-outline"
                      onClick={clearMemberFilters}
                    >
                      Restablecer filtros
                    </button>
                  )}
                </div>
              ) : (
                <div className="acx-table-shell">
                  <div className="acx-table-scroll">
                    <table className="acx-matrix-table acx-editorial-table">
                      <thead>
                        <tr className="acx-head-groups">
                          <th className="acx-sticky-col acx-col-collaborator" scope="col">
                            Colaborador y perfil
                          </th>
                          <th className="acx-col-role" scope="col">
                            Rol / Estado
                          </th>
                          <th scope="col">Nivel configurado</th>
                          <th scope="col">Nivel efectivo</th>
                          <th scope="col">Capacidades efectivas</th>
                          <th className="acx-editorial-col-actions" scope="col">
                            Guardado
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMembers.map((member) => {
                          const draftEntry = activeDraft[member.uid];
                          const display = resolveEditorialMemberDisplay(member, draftEntry, levels);
                          const rowError = rowErrors[member.uid] || null;
                          const isSavingRow = savingUid === member.uid;
                          const protectedLabel = getEditorialProtectedLabel(member.protected);
                          const hasDirectoryUser = Boolean(collaboratorsByUid?.has?.(member.uid));
                          const isUnexposedCurrent = !display.dirty && !member.exposed;
                          const selectValue = isUnexposedCurrent
                            ? UNEXPOSED_SENTINEL
                            : display.configured === null
                              ? ""
                              : display.configured;

                          return (
                            <tr
                              key={member.uid}
                              className={[
                                display.dirty ? "is-row-dirty" : "",
                                member.protected ? "is-row-admin" : "",
                                !member.active ? "is-row-inactive" : "",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                            >
                              <td className="acx-sticky-col acx-col-collaborator">
                                <div className="acx-user-cell">
                                  <div className="acx-user-select-slot">
                                    {member.editable ? (
                                      <AccessCenterIcon
                                        name="shield"
                                        size={14}
                                        className="acx-editorial-editable-icon"
                                      />
                                    ) : (
                                      <span
                                        className="acx-lock-dot"
                                        title={member.reason || "Perfil no editable"}
                                      >
                                        <AccessCenterIcon name="lock" size={13} />
                                      </span>
                                    )}
                                  </div>

                                  <div className="acx-user-meta">
                                    {hasDirectoryUser && typeof onOpenCollaborator === "function" ? (
                                      <button
                                        type="button"
                                        className="acx-user-name-btn"
                                        onClick={() => onOpenCollaborator(member.uid)}
                                        title="Abrir vista detallada del colaborador"
                                      >
                                        {member.name}
                                      </button>
                                    ) : (
                                      <strong className="acx-editorial-user-name">
                                        {member.name}
                                      </strong>
                                    )}
                                    <small>{member.email || member.uid}</small>

                                    <div className="acx-editorial-profile-tags">
                                      {protectedLabel && (
                                        <span className="acx-pill is-blue">
                                          <AccessCenterIcon name="lock" size={10} />
                                          {protectedLabel}
                                        </span>
                                      )}
                                      {!member.member && !member.protected && (
                                        <span className="acx-pill is-warning">Sin membresía</span>
                                      )}
                                      {!member.exposed && (
                                        <span
                                          className="acx-pill is-amber"
                                          title="Nivel guardado fuera del catálogo expuesto por el Centro"
                                        >
                                          Nivel no expuesto
                                        </span>
                                      )}
                                      {display.dirty && (
                                        <span className="acx-row-dirty-pill">Sin guardar</span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="acx-col-role">
                                <div className="acx-editorial-role-stack">
                                  <span
                                    className={`acx-role-pill is-${
                                      normalizeRoleValue(member.role) || "other"
                                    }`}
                                  >
                                    {member.protected === "admin" && (
                                      <AccessCenterIcon name="lock" size={11} />
                                    )}
                                    {getRoleLabel(member.role)}
                                  </span>
                                  <span
                                    className={`acx-status-pill ${
                                      member.active ? "is-active" : "is-inactive"
                                    }`}
                                  >
                                    {member.active ? "Activo" : "Inactivo"}
                                  </span>
                                </div>
                              </td>

                              <td className="acx-editorial-level-cell">
                                {member.editable ? (
                                  <div className="acx-editorial-control-stack">
                                    <div className="acx-editorial-select-row">
                                      <select
                                        className={`acx-editorial-level-select ${
                                          display.dirty ? "is-dirty" : ""
                                        }`}
                                        aria-label={`Nivel editorial de ${member.name}`}
                                        value={selectValue}
                                        disabled={isBusy}
                                        onChange={(event) =>
                                          handleLevelSelectChange(member, event.target.value)
                                        }
                                      >
                                        {isUnexposedCurrent && (
                                          <option value={UNEXPOSED_SENTINEL} disabled>
                                            Actual guardado: {member.configured} (no expuesto)
                                          </option>
                                        )}
                                        <option value="">Heredado (Editor de contenido)</option>
                                        {levels.map((level) => (
                                          <option key={level.value} value={level.value}>
                                            {level.label}
                                          </option>
                                        ))}
                                      </select>

                                      {display.configured !== null && (
                                        <button
                                          type="button"
                                          className="acx-cell-reset-btn"
                                          disabled={isBusy}
                                          title="Restablecer a Heredado (null)"
                                          aria-label={`Restablecer nivel de ${member.name} a heredado`}
                                          onClick={() => handleLevelSelectChange(member, "")}
                                        >
                                          <AccessCenterIcon name="reset" size={12} />
                                        </button>
                                      )}
                                    </div>

                                    <div className="acx-editorial-meta-row">
                                      <span
                                        className={`acx-cell-tag ${
                                          display.dirty
                                            ? "is-draft"
                                            : display.inherited
                                              ? "is-inherited"
                                              : "is-override"
                                        }`}
                                      >
                                        {display.dirty
                                          ? "Modificado"
                                          : display.inherited
                                            ? "Heredado"
                                            : member.exposed
                                              ? "Explícito"
                                              : `Guardado: ${member.configured}`}
                                      </span>
                                      {member.revision && (
                                        <span
                                          className="acx-code-tag acx-editorial-rev"
                                          title={`Revisión vigente: ${member.revision}`}
                                        >
                                          rev. {member.revision.slice(0, 8)}
                                        </span>
                                      )}
                                    </div>

                                    {member.reason && (
                                      <small className="acx-reason-tag">{member.reason}</small>
                                    )}
                                  </div>
                                ) : (
                                  <div className="acx-editorial-control-stack">
                                    <div className="acx-editorial-readonly-val">
                                      <span
                                        className={`acx-value-chip is-${
                                          member.configured === null ? "inherited" : "neutral"
                                        }`}
                                      >
                                        {member.exposed
                                          ? getEditorialLevelLabel(member.configured, levels)
                                          : `Guardado: ${member.configured}`}
                                      </span>
                                      {member.revision && (
                                        <span
                                          className="acx-code-tag acx-editorial-rev"
                                          title={`Revisión vigente: ${member.revision}`}
                                        >
                                          rev. {member.revision.slice(0, 8)}
                                        </span>
                                      )}
                                    </div>
                                    {member.reason && (
                                      <small className="acx-reason-tag">{member.reason}</small>
                                    )}
                                  </div>
                                )}
                              </td>

                              <td className="acx-editorial-effective-cell">
                                <div className="acx-editorial-effective-stack">
                                  <span
                                    className={`acx-pill is-${getEditorialEffectiveLevelTone(
                                      display.effectiveLevel
                                    )}`}
                                  >
                                    {getEditorialEffectiveLevelLabel(
                                      display.effectiveLevel,
                                      levels
                                    )}
                                    {display.dirty ? "*" : ""}
                                  </span>
                                  {display.dirty && (
                                    <small className="acx-reason-tag">
                                      Vista previa al guardar
                                    </small>
                                  )}
                                </div>
                              </td>

                              <td className="acx-editorial-caps-cell">
                                <div className="acx-editorial-caps-grid">
                                  {EDITORIAL_CAPABILITY_ITEMS.map((cap) => {
                                    const granted = display.capabilities?.[cap.key] === true;
                                    return (
                                      <span
                                        key={cap.key}
                                        className={`acx-cap-chip ${
                                          granted ? "is-granted" : "is-denied"
                                        }`}
                                        title={`${cap.label}: ${granted ? "Permitido" : "No permitido"}`}
                                      >
                                        <AccessCenterIcon
                                          name={granted ? "check" : "x"}
                                          size={11}
                                        />
                                        {cap.label}
                                      </span>
                                    );
                                  })}
                                </div>
                              </td>

                              <td className="acx-editorial-actions-cell">
                                {display.dirty ? (
                                  <div className="acx-editorial-row-actions">
                                    <button
                                      type="button"
                                      className="acx-btn acx-btn-primary acx-btn-sm"
                                      disabled={isBusy}
                                      onClick={() => void handleSaveRow(member)}
                                    >
                                      {isSavingRow ? "Guardando..." : "Guardar"}
                                    </button>
                                    <button
                                      type="button"
                                      className="acx-btn acx-btn-mini"
                                      disabled={isBusy}
                                      onClick={() => handleDiscardRow(member.uid)}
                                    >
                                      Descartar
                                    </button>
                                  </div>
                                ) : (
                                  <span className="acx-editorial-synced-label">
                                    {member.editable ? "Sincronizado" : "Bloqueado"}
                                  </span>
                                )}

                                {rowError && (
                                  <div
                                    className={`acx-editorial-row-error ${
                                      rowError.kind === "conflict" ? "is-conflict" : ""
                                    }`}
                                    role="alert"
                                  >
                                    <span>{rowError.message}</span>
                                    {rowError.kind === "conflict" && (
                                      <button
                                        type="button"
                                        className="acx-link-button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          handleReloadActiveProject({ skipConfirm: true })
                                        }
                                      >
                                        Recargar proyecto
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
