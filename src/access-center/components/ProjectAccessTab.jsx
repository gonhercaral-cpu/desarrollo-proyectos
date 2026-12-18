import { useEffect, useMemo, useRef, useState } from "react";
import AccessCenterIcon from "./AccessCenterIcons";
import {
  PROJECT_CAPABILITY_ITEMS,
  getProjectProtectedLabel,
  getProjectRetainedViaLabel,
  getProjectStateLabel,
  getProjectStateTone,
  getRoleLabel,
  isPrivilegedRole,
  normalizeRoleValue,
  normalizeSearchText,
} from "../accessCenterModel";
import {
  classifyAccessCenterError,
  fetchDevelopmentProjectCandidate,
  fetchDevelopmentProjectMembers,
  fetchDevelopmentProjects,
  saveDevelopmentProjectMembership,
} from "../accessCenterService";

const EMPTY_PROJECTS_STATE = {
  queryKey: "",
  limits: { maxRecipients: 20 },
  projects: [],
  truncated: false,
  error: null,
};

const EMPTY_MEMBERS_STATE = {
  queryKey: "",
  limits: { maxRecipients: 20 },
  project: null,
  members: [],
  truncated: false,
  error: null,
};

const EMPTY_CANDIDATE_STATE = {
  queryKey: "",
  member: null,
  error: null,
};

export default function ProjectAccessTab({
  collaborators = [],
  collaboratorsByUid,
  refreshKey = 0,
  onOpenCollaborator,
  onOpenProjectsHistory,
  onProjectSaved,
}) {
  const [projectsReloadNonce, setProjectsReloadNonce] = useState(0);
  const [projectReloadNonce, setProjectReloadNonce] = useState(0);
  const [selectedProjectId, setSelectedProjectId] = useState("");

  const [projectSearch, setProjectSearch] = useState("");
  const [projectScopeFilter, setProjectScopeFilter] = useState("all");

  const [memberSearch, setMemberSearch] = useState("");
  const [profileFilter, setProfileFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");

  const [candidateSearch, setCandidateSearch] = useState("");
  const [candidateUidState, setCandidateUidState] = useState({ scopeKey: "", uid: "" });
  const [candidateReloadNonce, setCandidateReloadNonce] = useState(0);

  const [projectsState, setProjectsState] = useState(EMPTY_PROJECTS_STATE);
  const [membersState, setMembersState] = useState(EMPTY_MEMBERS_STATE);
  const [candidateState, setCandidateState] = useState(EMPTY_CANDIDATE_STATE);

  const [rowErrorsState, setRowErrorsState] = useState({ scopeKey: "", byUid: {} });
  const [feedbackState, setFeedbackState] = useState({ scopeKey: "", value: null });
  const [savingUid, setSavingUid] = useState("");

  const mountedRef = useRef(true);
  const projectsReqRef = useRef(0);
  const membersReqRef = useRef(0);
  const candidateReqRef = useRef(0);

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

    fetchDevelopmentProjects()
      .then((result) => {
        if (!active || !mountedRef.current || reqId !== projectsReqRef.current) return;
        setProjectsState({
          queryKey: projectsQueryKey,
          limits: result.limits,
          projects: result.projects,
          truncated: result.truncated,
          error: null,
        });
      })
      .catch((error) => {
        if (!active || !mountedRef.current || reqId !== projectsReqRef.current) return;
        setProjectsState({
          queryKey: projectsQueryKey,
          limits: { maxRecipients: 20 },
          projects: [],
          truncated: false,
          error: classifyAccessCenterError(
            error,
            "No se pudieron consultar los proyectos de Desarrollo de Proyectos.",
            { context: "projects" }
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
      if (projectScopeFilter === "active" && project.historical) return false;
      if (projectScopeFilter === "historical" && !project.historical) return false;

      if (term) {
        const haystack = normalizeSearchText(
          [project.title, project.id, project.status].join(" ")
        );
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [projects, projectSearch, projectScopeFilter]);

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

    fetchDevelopmentProjectMembers(activeProjectId)
      .then((result) => {
        if (!active || !mountedRef.current || reqId !== membersReqRef.current) return;
        setMembersState({
          queryKey: membersQueryKey,
          limits: result.limits,
          project: result.project,
          members: result.members,
          truncated: result.truncated,
          error: null,
        });
      })
      .catch((error) => {
        if (!active || !mountedRef.current || reqId !== membersReqRef.current) return;
        setMembersState({
          queryKey: membersQueryKey,
          limits: { maxRecipients: 20 },
          project: null,
          members: [],
          truncated: false,
          error: classifyAccessCenterError(
            error,
            "No se pudieron consultar los colaboradores de este proyecto.",
            { context: "projects" }
          ),
        });
      });

    return () => {
      active = false;
    };
  }, [activeProjectId, membersQueryKey]);

  const scopeKey = membersQueryKey;
  const selectedCandidateUid = candidateUidState.scopeKey === scopeKey ? candidateUidState.uid : "";
  const rowErrors = useMemo(
    () => (rowErrorsState.scopeKey === scopeKey ? rowErrorsState.byUid : {}),
    [rowErrorsState, scopeKey]
  );
  const feedback = feedbackState.scopeKey === scopeKey ? feedbackState.value : null;

  const candidateQueryKey =
    activeProjectId && selectedCandidateUid
      ? `${scopeKey}:${selectedCandidateUid}:${candidateReloadNonce}`
      : "";
  const loadingCandidate =
    Boolean(candidateQueryKey) && candidateState.queryKey !== candidateQueryKey;

  useEffect(() => {
    if (!activeProjectId || !selectedCandidateUid) return undefined;

    let active = true;
    const reqId = candidateReqRef.current + 1;
    candidateReqRef.current = reqId;

    fetchDevelopmentProjectCandidate(activeProjectId, selectedCandidateUid)
      .then((result) => {
        if (!active || !mountedRef.current || reqId !== candidateReqRef.current) return;
        setCandidateState({
          queryKey: candidateQueryKey,
          member: result.member,
          error: null,
        });
      })
      .catch((error) => {
        if (!active || !mountedRef.current || reqId !== candidateReqRef.current) return;
        setCandidateState({
          queryKey: candidateQueryKey,
          member: null,
          error: classifyAccessCenterError(
            error,
            "No se pudo consultar el estado del colaborador en este proyecto.",
            { context: "projects" }
          ),
        });
      });

    return () => {
      active = false;
    };
  }, [activeProjectId, selectedCandidateUid, candidateQueryKey]);

  const limits =
    membersState.queryKey === membersQueryKey ? membersState.limits : projectsState.limits;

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

  const candidateMember =
    candidateState.queryKey === candidateQueryKey ? candidateState.member : null;
  const candidateError =
    candidateState.queryKey === candidateQueryKey ? candidateState.error : null;

  const membersByUid = useMemo(
    () => new Map(members.map((item) => [item.uid, item])),
    [members]
  );

  const projectStats = useMemo(() => {
    let editableCount = 0;
    let protectedCount = 0;
    let canonicalCount = 0;
    let legacyCount = 0;

    members.forEach((member) => {
      if (member.editable) editableCount += 1;
      if (member.protected) protectedCount += 1;
      if (member.state === "member") canonicalCount += 1;
      if (member.state === "legacy") legacyCount += 1;
    });

    return {
      total: members.length,
      editableCount,
      protectedCount,
      canonicalCount,
      legacyCount,
    };
  }, [members]);

  const directoryCandidates = useMemo(() => {
    const term = normalizeSearchText(candidateSearch);

    return collaborators
      .filter((user) => {
        if (!user?.uid || user.uid.startsWith("ac-device-")) return false;
        if (term) {
          const haystack = normalizeSearchText(
            [user.name, user.email, user.uid, getRoleLabel(user.role)].join(" ")
          );
          if (!haystack.includes(term)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aAssigned = membersByUid.get(a.uid)?.state === "member" ? 1 : 0;
        const bAssigned = membersByUid.get(b.uid)?.state === "member" ? 1 : 0;
        if (aAssigned !== bAssigned) return aAssigned - bAssigned;
        const aProtected = isPrivilegedRole(a.role) || !a.active ? 1 : 0;
        const bProtected = isPrivilegedRole(b.role) || !b.active ? 1 : 0;
        if (aProtected !== bProtected) return aProtected - bProtected;
        return a.name.localeCompare(b.name, "es", { sensitivity: "base" });
      });
  }, [collaborators, candidateSearch, membersByUid]);

  const filteredMembers = useMemo(() => {
    const term = normalizeSearchText(memberSearch);

    return members.filter((member) => {
      if (stateFilter !== "all" && member.state !== stateFilter) return false;
      if (profileFilter === "editable" && !member.editable) return false;
      if (profileFilter === "protected" && !member.protected) return false;
      if (profileFilter === "legacy" && member.state !== "legacy") return false;
      if (profileFilter === "inactive" && member.active) return false;

      if (term) {
        const haystack = normalizeSearchText(
          [
            member.name,
            member.email,
            member.uid,
            getRoleLabel(member.role),
            getProjectProtectedLabel(member.protected),
            getProjectStateLabel(member.state),
            member.reason,
          ].join(" ")
        );
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [members, memberSearch, profileFilter, stateFilter]);

  const hasMemberFilters =
    Boolean(memberSearch.trim()) || profileFilter !== "all" || stateFilter !== "all";
  const isBusy = Boolean(savingUid);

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
    setSelectedProjectId(nextProjectId);
    setCandidateSearch("");
  }

  function handleReloadProjects() {
    if (isBusy) return;
    setProjectsReloadNonce((value) => value + 1);
    setProjectReloadNonce((value) => value + 1);
  }

  function handleReloadActiveProject() {
    if (!activeProjectId || isBusy) return;
    setProjectReloadNonce((value) => value + 1);
  }

  function handleCandidateUidChange(uid) {
    setCandidateUidState({ scopeKey, uid });
  }

  function clearMemberFilters() {
    setMemberSearch("");
    setProfileFilter("all");
    setStateFilter("all");
  }

  async function refreshProjectInPlace(currentScopeKey) {
    const reqId = membersReqRef.current + 1;
    membersReqRef.current = reqId;
    const refreshed = await fetchDevelopmentProjectMembers(activeProjectId);

    if (!mountedRef.current || reqId !== membersReqRef.current) return null;

    setMembersState({
      queryKey: currentScopeKey,
      limits: refreshed.limits,
      project: refreshed.project,
      members: refreshed.members,
      truncated: refreshed.truncated,
      error: null,
    });

    const canonicalMemberCount = refreshed.members.filter((item) => item.state === "member").length;
    setProjectsState((current) => ({
      ...current,
      projects: current.projects.map((item) =>
        item.id === activeProjectId
          ? {
              ...item,
              title: refreshed.project.title || item.title,
              status: refreshed.project.status,
              historical: refreshed.project.historical,
              memberCount: canonicalMemberCount,
            }
          : item
      ),
    }));

    return refreshed;
  }

  async function handleSaveMembership(targetMember, nextMemberValue, { fromCandidate = false } = {}) {
    if (!activeProjectId || isBusy || !targetMember?.editable) return;

    const currentScopeKey = scopeKey;
    setSavingUid(targetMember.uid);
    clearRowError(targetMember.uid);
    setScopedFeedback(null);

    try {
      const response = await saveDevelopmentProjectMembership({
        projectId: activeProjectId,
        uid: targetMember.uid,
        member: nextMemberValue,
        revision: targetMember.revision,
      });

      if (!mountedRef.current) return;

      if (response.updated > 0 && typeof onProjectSaved === "function") {
        onProjectSaved();
      }

      await refreshProjectInPlace(currentScopeKey);
      if (!mountedRef.current) return;

      if (fromCandidate) {
        setCandidateUidState({ scopeKey: currentScopeKey, uid: "" });
      } else if (selectedCandidateUid === targetMember.uid) {
        setCandidateReloadNonce((value) => value + 1);
      }

      const actionLabel =
        nextMemberValue && targetMember.state === "legacy"
          ? `Pertenencia de ${targetMember.name} normalizada en Firestore y Storage.`
          : nextMemberValue
            ? `${targetMember.name} se añadió como colaborador del proyecto.`
            : `${targetMember.name} se retiró de las listas de colaboradores del proyecto.`;

      setScopedFeedback({
        tone: "positive",
        text:
          response.updated > 0
            ? actionLabel
            : `Sin cambios reales para ${targetMember.name}; se sincronizó el estado vigente.`,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const classified = classifyAccessCenterError(
        error,
        `No se pudo actualizar la pertenencia de ${targetMember.name}.`,
        { context: "projects" }
      );
      if (!fromCandidate) {
        setRowError(targetMember.uid, classified);
      }
      setScopedFeedback({
        tone: classified.kind === "conflict" ? "warning" : "danger",
        kind: classified.kind,
        text: `${targetMember.name}: ${classified.message}`,
      });
    } finally {
      if (mountedRef.current) {
        setSavingUid("");
      }
    }
  }

  const candidateCanAdd =
    Boolean(candidateMember) &&
    candidateMember.editable &&
    candidateMember.active &&
    candidateMember.state !== "member";

  return (
    <div className="acx-collaborator-layout acx-project-layout">
      <aside className="acx-section-card acx-collab-sidebar">
        <header className="acx-collab-sidebar-header acx-project-sidebar-head">
          <div>
            <h2>Proyectos</h2>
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
            title="Actualizar listado de proyectos"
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
              placeholder="Buscar proyecto por título, ID o estado..."
              aria-label="Buscar proyecto de desarrollo"
            />
          </label>

          <select
            aria-label="Filtrar proyectos por vigencia"
            value={projectScopeFilter}
            onChange={(event) => setProjectScopeFilter(event.target.value)}
            className="acx-project-sidebar-select"
          >
            <option value="all">Todos los proyectos</option>
            <option value="active">Vigentes</option>
            <option value="historical">Históricos</option>
          </select>
        </div>

        {projectsState.truncated && !loadingProjects && (
          <div className="acx-inline-note" role="status">
            <AccessCenterIcon name="info" size={14} />
            <span>
              Se muestran los primeros {projects.length} proyectos no eliminados (límite de consulta).
            </span>
          </div>
        )}

        <div className="acx-collab-list" role="listbox" aria-label="Lista de proyectos">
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
                  ? "No hay proyectos registrados."
                  : "Sin proyectos para este filtro."}
              </p>
            </div>
          ) : (
            filteredProjects.map((project) => {
              const isSelected = project.id === activeProjectId;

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
                  <span className="acx-directory-avatar md-icon"><AccessCenterIcon name="folder" size={16} /></span>
                  <div className="acx-collab-list-top">
                    <strong>{project.title}</strong>
                  </div>
                  <small className="acx-mono">{project.id}</small>
                  <div className="acx-collab-list-tags">
                    <span className="acx-pill is-neutral">
                      {project.memberCount}{" "}
                      {project.memberCount === 1 ? "colaborador" : "colaboradores"}
                    </span>
                    {project.status && (
                      <span className="acx-pill is-blue">{project.status}</span>
                    )}
                    {project.historical && <span className="acx-pill is-amber">Histórico</span>}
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
              <AccessCenterIcon name="folder" size={30} />
              <h3>
                {loadingProjects
                  ? "Cargando Desarrollo de Proyectos..."
                  : "Selecciona un proyecto"}
              </h3>
              <p>
                {loadingProjects
                  ? "Consultando el catálogo de proyectos disponibles en el servidor."
                  : "Elige un proyecto en la lista izquierda para revisar y editar sus colaboradores asignados."}
              </p>
            </div>
          </section>
        ) : (
          <>
            <section className="acx-section-card acx-collab-hero">
              <div className="acx-project-hero-row">
                <div className="acx-project-hero-copy">
                  <div className="acx-collab-hero-title">
                    <h2>{activeProject?.title || activeProjectId}</h2>
                    {activeProject?.status && (
                      <span className="acx-pill is-blue">{activeProject.status}</span>
                    )}
                    {activeProject?.historical && (
                      <span className="acx-pill is-amber">Histórico</span>
                    )}
                  </div>
                  <p className="acx-collab-hero-sub">
                    <span className="acx-mono">{activeProjectId}</span>
                    {!loadingMembers && !membersState.error
                      ? ` · ${projectStats.canonicalCount} ${
                          projectStats.canonicalCount === 1 ? "colaborador" : "colaboradores"
                        } · ${projectStats.protectedCount} ${
                          projectStats.protectedCount === 1 ? "protegido" : "protegidos"
                        }${
                          projectStats.legacyCount > 0
                            ? ` · ${projectStats.legacyCount} en lista heredada`
                            : ""
                        } · Tope: ${limits.maxRecipients} destinatarios`
                      : ""}
                  </p>
                </div>

                <div className="acx-project-hero-actions">
                  <button
                    type="button"
                    className="acx-btn acx-btn-outline"
                    disabled={loadingMembers || isBusy}
                    onClick={handleReloadActiveProject}
                  >
                    <AccessCenterIcon
                      name="refresh"
                      size={14}
                      className={loadingMembers ? "acx-spin" : ""}
                    />
                    {loadingMembers ? "Actualizando..." : "Actualizar proyecto"}
                  </button>
                  {typeof onOpenProjectsHistory === "function" && (
                    <button
                      type="button"
                      className="acx-btn acx-btn-ghost"
                      onClick={onOpenProjectsHistory}
                    >
                      <AccessCenterIcon name="history" size={14} />
                      Historial
                    </button>
                  )}
                </div>
              </div>

              <div className="acx-callout is-subtle">
                <AccessCenterIcon name="info" size={16} />
                <div className="acx-callout-grow">
                  <p>
                    Solo edita la pertenencia como colaborador en este proyecto (máximo{" "}
                    <strong>{limits.maxRecipients}</strong> responsables y colaboradores). Añadir
                    notifica «Nuevo proyecto asignado»; quitar no revoca el acceso de responsables,
                    creadores, administradores ni del área solicitante.
                  </p>
                </div>
              </div>
            </section>

            <section className="acx-section-card acx-matrix-card">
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
                  role={
                    feedback.tone === "danger" || feedback.tone === "warning"
                      ? "alert"
                      : "status"
                  }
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
                          onClick={handleReloadActiveProject}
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

              {!loadingMembers && !membersState.error && (
                <div
                  className="acx-project-add-panel"
                  aria-label="Añadir colaborador al proyecto"
                >
                  <div className="acx-project-add-controls">
                    <span className="acx-project-add-title">
                      <AccessCenterIcon name="userPlus" size={15} />
                      Añadir colaborador
                    </span>

                    <label className="acx-search-field acx-project-add-search">
                      <AccessCenterIcon name="search" size={14} />
                      <input
                        type="search"
                        value={candidateSearch}
                        onChange={(event) => setCandidateSearch(event.target.value)}
                        placeholder="Filtrar directorio..."
                        aria-label="Filtrar colaboradores para añadir al proyecto"
                        disabled={isBusy}
                      />
                    </label>

                    <select
                      aria-label="Seleccionar colaborador para revisar y añadir"
                      className="acx-project-add-select"
                      value={selectedCandidateUid}
                      disabled={isBusy}
                      onChange={(event) => handleCandidateUidChange(event.target.value)}
                    >
                      <option value="">Selecciona un colaborador del directorio…</option>
                      {directoryCandidates.map((user) => {
                        const existing = membersByUid.get(user.uid);
                        const suffix =
                          existing?.state === "member"
                            ? " · ya es colaborador"
                            : existing?.state === "legacy"
                              ? " · lista heredada"
                              : existing?.protected
                                ? ` · ${getProjectProtectedLabel(existing.protected)}`
                                : isPrivilegedRole(user.role)
                                  ? " · Administrador"
                                  : !user.active
                                    ? " · Inactivo"
                                    : "";
                        return (
                          <option key={user.uid} value={user.uid}>
                            {user.name}
                            {user.email ? ` (${user.email})` : ""}
                            {suffix}
                          </option>
                        );
                      })}
                    </select>

                    {selectedCandidateUid && (
                      <button
                        type="button"
                        className="acx-btn acx-btn-mini"
                        disabled={isBusy}
                        onClick={() => handleCandidateUidChange("")}
                      >
                        Limpiar
                      </button>
                    )}
                  </div>

                  {selectedCandidateUid && (
                    <div className="acx-project-candidate-bar">
                      {loadingCandidate ? (
                        <div className="acx-project-candidate-status" aria-busy="true">
                          <AccessCenterIcon name="refresh" size={14} className="acx-spin" />
                          <span>Consultando estado y revisión vigente en el servidor...</span>
                        </div>
                      ) : candidateError ? (
                        <div className="acx-project-candidate-status is-error" role="alert">
                          <AccessCenterIcon name="alert" size={15} />
                          <span>{candidateError.message}</span>
                          <button
                            type="button"
                            className="acx-btn acx-btn-mini"
                            onClick={() => setCandidateReloadNonce((value) => value + 1)}
                          >
                            Reintentar
                          </button>
                        </div>
                      ) : candidateMember ? (
                        <>
                          <div className="acx-project-candidate-info">
                            <div className="acx-project-candidate-title">
                              <strong>{candidateMember.name}</strong>
                              <span
                                className={`acx-pill is-${getProjectStateTone(
                                  candidateMember.state
                                )}`}
                              >
                                {getProjectStateLabel(candidateMember.state)}
                              </span>
                              <span
                                className={`acx-status-pill ${
                                  candidateMember.active ? "is-active" : "is-inactive"
                                }`}
                              >
                                {candidateMember.active ? "Activo" : "Inactivo"}
                              </span>
                              {candidateMember.protected && (
                                <span className="acx-pill is-blue">
                                  <AccessCenterIcon name="lock" size={10} />
                                  {getProjectProtectedLabel(candidateMember.protected)}
                                </span>
                              )}
                              {candidateMember.revision && (
                                <span
                                  className="acx-code-tag"
                                  title={`Revisión vigente: ${candidateMember.revision}`}
                                >
                                  rev. {candidateMember.revision.slice(0, 8)}
                                </span>
                              )}
                            </div>

                            <small className="acx-reason-tag">
                              {candidateMember.reason
                                ? candidateMember.reason
                                : !candidateMember.active
                                  ? "Solo se puede añadir a colaboradores activos."
                                  : candidateMember.state === "member"
                                    ? "Este colaborador ya pertenece al proyecto."
                                    : "Al añadir se enviará la notificación «Nuevo proyecto asignado»."}
                            </small>
                          </div>

                          <div className="acx-project-candidate-actions">
                            <button
                              type="button"
                              className="acx-btn acx-btn-primary acx-btn-sm"
                              disabled={!candidateCanAdd || isBusy}
                              onClick={() =>
                                void handleSaveMembership(candidateMember, true, {
                                  fromCandidate: true,
                                })
                              }
                            >
                              {savingUid === candidateMember.uid
                                ? "Guardando..."
                                : candidateMember.state === "legacy"
                                  ? "Normalizar"
                                  : "Añadir al proyecto"}
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="acx-project-candidate-status">
                          <span>El servidor no devolvió información para este colaborador.</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {membersState.truncated && !loadingMembers && !membersState.error && (
                <div className="acx-inline-note" role="status">
                  <AccessCenterIcon name="info" size={14} />
                  <span>
                    Se muestran los primeros {members.length} perfiles del proyecto (límite de consulta).
                  </span>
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
                    aria-label="Buscar colaborador en el proyecto"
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
                  {projectStats.legacyCount > 0 && (
                    <option value="legacy">
                      Lista heredada ({projectStats.legacyCount})
                    </option>
                  )}
                  <option value="inactive">Inactivos</option>
                </select>

                <select
                  aria-label="Filtrar por estado de pertenencia"
                  value={stateFilter}
                  onChange={(event) => setStateFilter(event.target.value)}
                >
                  <option value="all">Cualquier pertenencia</option>
                  <option value="member">Colaborador</option>
                  <option value="legacy">Lista heredada</option>
                  <option value="none">Sin pertenencia</option>
                </select>

                {hasMemberFilters && (
                  <button
                    type="button"
                    className="acx-btn acx-btn-ghost"
                    onClick={clearMemberFilters}
                  >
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
                  <h3>Cargando colaboradores del proyecto...</h3>
                  <p>Consultando perfiles, pertenencia y revisiones vigentes.</p>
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
                      onClick={handleReloadActiveProject}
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
                      ? "Sin colaboradores registrados en este proyecto"
                      : "Sin coincidencias"}
                  </h3>
                  <p>
                    {members.length === 0
                      ? "Usa «Añadir colaborador» arriba para asignar un perfil activo al proyecto."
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
                    <table className="acx-matrix-table acx-project-table">
                      <thead>
                        <tr className="acx-head-groups">
                          <th className="acx-sticky-col acx-col-collaborator" scope="col">
                            Colaborador y perfil
                          </th>
                          <th className="acx-col-role" scope="col">
                            Rol / Estado
                          </th>
                          <th scope="col">Pertenencia</th>
                          <th scope="col">Capacidades efectivas</th>
                          <th className="acx-project-col-actions" scope="col">
                            Acción
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMembers.map((member) => {
                          const rowError = rowErrors[member.uid] || null;
                          const isSavingRow = savingUid === member.uid;
                          const protectedLabel = getProjectProtectedLabel(member.protected);
                          const hasDirectoryUser = Boolean(collaboratorsByUid?.has?.(member.uid));
                          const retainedLabels = member.retainedVia
                            .map(getProjectRetainedViaLabel)
                            .filter(Boolean);

                          return (
                            <tr
                              key={member.uid}
                              className={[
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
                                        className="acx-project-editable-icon"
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
                                      <strong className="acx-project-user-name">
                                        {member.name}
                                      </strong>
                                    )}
                                    <small>{member.email || member.uid}</small>

                                    <div className="acx-project-profile-tags">
                                      {protectedLabel && (
                                        <span className="acx-pill is-blue">
                                          <AccessCenterIcon name="lock" size={10} />
                                          {protectedLabel}
                                        </span>
                                      )}
                                      {!member.enforced && (
                                        <span
                                          className="acx-pill is-amber"
                                          title="En lista heredada: Firestore permite acceso pero Storage no"
                                        >
                                          Solo Firestore
                                        </span>
                                      )}
                                      {retainedLabels.length > 0 && (
                                        <span
                                          className="acx-pill is-neutral"
                                          title={`Conserva acceso por: ${retainedLabels.join(", ")}`}
                                        >
                                          Conserva vía: {retainedLabels.join(", ")}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="acx-col-role">
                                <div className="acx-project-role-stack">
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

                              <td className="acx-project-state-cell">
                                <div className="acx-project-state-stack">
                                  <div className="acx-project-state-top">
                                    <span
                                      className={`acx-pill is-${getProjectStateTone(member.state)}`}
                                    >
                                      {getProjectStateLabel(member.state)}
                                    </span>
                                    {member.revision && (
                                      <span
                                        className="acx-code-tag"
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
                              </td>

                              <td className="acx-project-caps-cell">
                                <div className="acx-project-caps-grid">
                                  {PROJECT_CAPABILITY_ITEMS.map((cap) => {
                                    const granted = member.capabilities?.[cap.key] === true;
                                    return (
                                      <span
                                        key={cap.key}
                                        className={`acx-cap-chip ${
                                          granted ? "is-granted" : "is-denied"
                                        }`}
                                        title={`${cap.label}: ${
                                          granted ? "Permitido" : "No permitido"
                                        }`}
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

                              <td className="acx-project-actions-cell">
                                {!member.editable ? (
                                  <span
                                    className="acx-project-locked-label"
                                    title={member.reason || "No editable"}
                                  >
                                    {member.protected ? "Protegido" : "No editable"}
                                  </span>
                                ) : (
                                  <div className="acx-project-row-actions">
                                    {member.state === "legacy" && (
                                      <button
                                        type="button"
                                        className="acx-btn acx-btn-primary acx-btn-sm"
                                        disabled={isBusy || !member.active}
                                        title={
                                          member.active
                                            ? "Normalizar en collaboratorIds y collaboratorUids (habilita Storage)"
                                            : "Solo se puede normalizar a colaboradores activos"
                                        }
                                        onClick={() => void handleSaveMembership(member, true)}
                                      >
                                        {isSavingRow ? "Guardando..." : "Normalizar"}
                                      </button>
                                    )}
                                    {member.state !== "none" ? (
                                      <button
                                        type="button"
                                        className="acx-btn acx-btn-mini acx-btn-danger-soft"
                                        disabled={isBusy}
                                        onClick={() => void handleSaveMembership(member, false)}
                                      >
                                        {isSavingRow && member.state !== "legacy"
                                          ? "Quitando..."
                                          : "Quitar"}
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="acx-btn acx-btn-primary acx-btn-sm"
                                        disabled={isBusy || !member.active}
                                        title={
                                          member.active
                                            ? "Añadir como colaborador del proyecto"
                                            : "Solo se puede añadir a colaboradores activos"
                                        }
                                        onClick={() => void handleSaveMembership(member, true)}
                                      >
                                        {isSavingRow ? "Guardando..." : "Añadir"}
                                      </button>
                                    )}
                                  </div>
                                )}

                                {rowError && (
                                  <div
                                    className={`acx-project-row-error ${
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
                                        onClick={handleReloadActiveProject}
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
