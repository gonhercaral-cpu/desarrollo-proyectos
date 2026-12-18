import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EDITORIAL_MODULE_ID,
  PROJECTS_MODULE_ID,
  applyBulkDraftOperation,
  applyDraftCellChange,
  buildDraftSummary,
  computeAccessCenterStats,
  isActiveGlobalAdminProfile,
  removeDraftChangeItem,
  removeDraftRow,
  resetCollaboratorModuleDraft,
} from "./accessCenterModel";
import {
  classifyAccessCenterError,
  commitAccessCenterChanges,
  fetchAccessCenter,
} from "./accessCenterService";
import AccessCenterIcon from "./components/AccessCenterIcons";
import OverviewTab from "./components/OverviewTab";
import ModuleMatrixTab from "./components/ModuleMatrixTab";
import CollaboratorTab from "./components/CollaboratorTab";
import EditorialAccessTab from "./components/EditorialAccessTab";
import ProjectAccessTab from "./components/ProjectAccessTab";
import HistoryTab from "./components/HistoryTab";
import { ConfirmChangesModal, DraftStickyBar } from "./components/DraftBarAndConfirmModal";
import "../components/module-dashboard/ModuleDashboard.css";
import "./accessCenter.css";

const TABS = [
  { id: "overview", label: "Resumen", icon: "grid" },
  { id: "module", label: "Por módulo", icon: "table" },
  { id: "collaborator", label: "Por colaborador", icon: "users" },
  { id: "projects", label: "Desarrollo de Proyectos", icon: "projects" },
  { id: "editorial", label: "Editor Editorial", icon: "book" },
  { id: "history", label: "Historial", icon: "history" },
];

export default function AccessCenterPage({ currentUser, onDirtyChange }) {
  const isAuthorizedAdmin = isActiveGlobalAdminProfile(currentUser);

  const [activeTab, setActiveTab] = useState("overview");
  const [selectedModuleId, setSelectedModuleId] = useState("");
  const [selectedCollaboratorUid, setSelectedCollaboratorUid] = useState("");

  const [data, setData] = useState({
    modules: [],
    collaborators: [],
    history: [],
  });
  const [loading, setLoading] = useState(() => isActiveGlobalAdminProfile(currentUser));
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const [draft, setDraft] = useState({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [editorialRefreshKey, setEditorialRefreshKey] = useState(0);
  const [editorialDirtyCount, setEditorialDirtyCount] = useState(0);
  const [historySummary, setHistorySummary] = useState(null);
  const [historySeed, setHistorySeed] = useState({ uid: "all", moduleId: "all", nonce: 0 });

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyLoadedPayload = useCallback((payload) => {
    setData(payload);
    setHistorySummary(null);
    setHistoryRefreshKey((current) => current + 1);
    setSelectedModuleId((current) => {
      if (current && payload.modules.some((mod) => mod.id === current)) return current;
      return payload.modules[0]?.id || "";
    });
    setSelectedCollaboratorUid((current) => {
      if (current && payload.collaborators.some((user) => user.uid === current)) return current;
      return payload.collaborators[0]?.uid || "";
    });
  }, []);

  const handleHistorySummaryChange = useCallback((summary) => {
    setHistorySummary(summary);
  }, []);

  const handleEditorialDirtyCountChange = useCallback((count) => {
    setEditorialDirtyCount(count);
  }, []);

  const handleEditorialSaved = useCallback(() => {
    setHistorySummary(null);
    setHistoryRefreshKey((current) => current + 1);
  }, []);

  const loadAccessCenterData = useCallback(async ({ isRefresh = false } = {}) => {
    if (!isAuthorizedAdmin) return;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);

    try {
      const payload = await fetchAccessCenter();
      if (!mountedRef.current) return;
      applyLoadedPayload(payload);
    } catch (error) {
      if (!mountedRef.current) return;
      setLoadError(
        classifyAccessCenterError(
          error,
          "No se pudo consultar el Centro de Accesos desde el servidor."
        )
      );
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [isAuthorizedAdmin, applyLoadedPayload]);

  useEffect(() => {
    if (!isAuthorizedAdmin) return undefined;
    let active = true;

    fetchAccessCenter()
      .then((payload) => {
        if (!active) return;
        setLoadError(null);
        applyLoadedPayload(payload);
      })
      .catch((error) => {
        if (!active) return;
        setLoadError(
          classifyAccessCenterError(
            error,
            "No se pudo consultar el Centro de Accesos desde el servidor."
          )
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isAuthorizedAdmin, applyLoadedPayload]);

  const modulesById = useMemo(
    () => new Map(data.modules.map((mod) => [mod.id, mod])),
    [data.modules]
  );

  const collaboratorsByUid = useMemo(
    () => new Map(data.collaborators.map((user) => [user.uid, user])),
    [data.collaborators]
  );

  const draftSummary = useMemo(
    () => buildDraftSummary(draft, data.modules, data.collaborators),
    [draft, data.modules, data.collaborators]
  );

  const stats = useMemo(
    () => computeAccessCenterStats(data.modules, data.collaborators, data.history),
    [data.modules, data.collaborators, data.history]
  );

  const hasUnsavedDraft = draftSummary.cellCount > 0;
  const hasAnyUnsavedChanges = hasUnsavedDraft || editorialDirtyCount > 0;

  useEffect(() => {
    if (typeof onDirtyChange === "function") {
      onDirtyChange(hasAnyUnsavedChanges);
    }
    return () => {
      if (typeof onDirtyChange === "function") {
        onDirtyChange(false);
      }
    };
  }, [hasAnyUnsavedChanges, onDirtyChange]);

  useEffect(() => {
    if (!hasAnyUnsavedChanges) return undefined;
    function handleBeforeUnload(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasAnyUnsavedChanges]);

  function handleToggleCell({ module, collaborator, key, nextChecked }) {
    setSaveError(null);
    const result = applyDraftCellChange({
      draft,
      module,
      collaborator,
      key,
      value: nextChecked === true,
    });
    if (result.nextDraft !== draft) {
      setDraft(result.nextDraft);
    }
    if (result.note) {
      setNotice({
        tone: result.blockedByLimit ? "warning" : "info",
        text: result.note,
      });
    }
  }

  function handleResetCell({ module, collaborator, key }) {
    setSaveError(null);
    const result = applyDraftCellChange({
      draft,
      module,
      collaborator,
      key,
      value: null,
    });
    if (result.nextDraft !== draft) {
      setDraft(result.nextDraft);
    }
    if (result.note) {
      setNotice({
        tone: result.blockedByLimit ? "warning" : "info",
        text: result.note,
      });
    }
  }

  function handleResetModuleForCollaborator({ module, collaborator }) {
    setSaveError(null);
    const result = resetCollaboratorModuleDraft({
      draft,
      module,
      collaborator,
    });
    if (result.blockedByLimit) {
      setNotice({
        tone: "warning",
        text: "Se alcanzó el límite de 25 filas en el borrador. Confirma o descarta cambios antes de modificar otra fila.",
      });
      return;
    }
    if (result.appliedCount > 0) {
      setDraft(result.nextDraft);
      setNotice({
        tone: "info",
        text: `Se marcaron ${result.appliedCount} permisos de ${collaborator.name} para restablecer herencia en ${module.label}.`,
      });
    }
  }

  function handleBulkApply({ module, targetUids, mode, permissionKey, value }) {
    setSaveError(null);
    const result = applyBulkDraftOperation({
      draft,
      module,
      collaboratorsByUid,
      targetUids,
      mode,
      permissionKey,
      value,
    });
    if (result.nextDraft !== draft) {
      setDraft(result.nextDraft);
    }
    return result;
  }

  function handleDiscardDraft() {
    if (
      draftSummary.cellCount > 1 &&
      !window.confirm(
        `¿Descartar los ${draftSummary.cellCount} cambios del borrador (${draftSummary.rowCount} filas)?`
      )
    ) {
      return;
    }
    setDraft({});
    setSaveError(null);
    setConfirmOpen(false);
    setNotice({ tone: "info", text: "Borrador descartado." });
  }

  function handleRefreshClick() {
    if (
      hasAnyUnsavedChanges &&
      !window.confirm(
        "Actualizar desde el servidor descartará los cambios sin confirmar del borrador. ¿Deseas continuar?"
      )
    ) {
      return;
    }
    setDraft({});
    setSaveError(null);
    setConfirmOpen(false);
    setNotice(null);
    setEditorialRefreshKey((current) => current + 1);
    void loadAccessCenterData({ isRefresh: true });
  }

  async function handleConfirmSave() {
    if (saving || draftSummary.rowCount === 0 || draftSummary.exceedsBatchLimit) return;

    setSaving(true);
    setSaveError(null);

    try {
      const response = await commitAccessCenterChanges(draftSummary.changes);
      if (!mountedRef.current) return;

      setDraft({});
      setConfirmOpen(false);
      setNotice({
        tone: "positive",
        text: `Cambios aplicados correctamente (${response.updated} ${
          response.updated === 1 ? "fila actualizada" : "filas actualizadas"
        }). Recargando estado autorizado...`,
      });

      await loadAccessCenterData({ isRefresh: true });
      if (!mountedRef.current) return;

      setNotice({
        tone: "positive",
        text: `Cambios guardados y sincronizados (${response.updated} ${
          response.updated === 1 ? "fila actualizada" : "filas actualizadas"
        }).`,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setSaveError(
        classifyAccessCenterError(
          error,
          "No se pudieron guardar los cambios en el Centro de Accesos."
        )
      );
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  function handleReloadFromConflict() {
    setDraft({});
    setSaveError(null);
    setConfirmOpen(false);
    setNotice({
      tone: "info",
      text: "Se recargará el estado más reciente del servidor para obtener revisiones actualizadas.",
    });
    void loadAccessCenterData({ isRefresh: true });
  }

  function openModuleTab(moduleId) {
    if (moduleId) setSelectedModuleId(moduleId);
    setActiveTab("module");
  }

  function openCollaboratorTab(uid) {
    if (uid) setSelectedCollaboratorUid(uid);
    setActiveTab("collaborator");
  }

  function openHistoryTab(uid = "all", moduleId = "all") {
    setHistorySeed((current) => ({
      uid: uid || "all",
      moduleId: moduleId || "all",
      nonce: current.nonce + 1,
    }));
    setActiveTab("history");
  }

  if (!isAuthorizedAdmin) {
    return (
      <div className="acx-page">
        <section className="acx-section-card">
          <div className="acx-empty-box">
            <AccessCenterIcon name="lock" size={30} />
            <h2>Acceso restringido</h2>
            <p>
              El Centro de Accesos y permisos está disponible exclusivamente para administradores globales activos.
            </p>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={`module-dashboard acx-page ${hasUnsavedDraft ? "has-draft-bar" : ""}`}>
      <section className="acx-topbar" aria-labelledby="acx-title">
        <div className="acx-title-lockup">
          <span className="md-logo" aria-hidden="true">
            <AccessCenterIcon name="shield" size={29} />
          </span>
          <div>
            <p className="acx-eyebrow">Administración</p>
            <h1 id="acx-title">Accesos y permisos</h1>
            <p>Administra y revisa los accesos, roles y permisos de todo el sistema.</p>
          </div>
        </div>
        <div className="acx-topbar-actions">
          <button
            type="button"
            className="md-button acx-refresh-button"
            disabled={loading || refreshing || saving}
            onClick={handleRefreshClick}
          >
            <AccessCenterIcon
              name="refresh"
              size={15}
              className={refreshing ? "acx-spin" : ""}
            />
            {refreshing ? "Actualizando..." : "Actualizar"}
          </button>
        </div>
      </section>

      <nav className="acx-subnav" aria-label="Vistas del Centro de Accesos">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          let count = null;
          if (tab.id === "module") count = data.modules.length;
          if (tab.id === "collaborator") count = data.collaborators.length;
          if (tab.id === "editorial" && editorialDirtyCount > 0) count = editorialDirtyCount;
          if (tab.id === "history") {
            count = historySummary
              ? historySummary.hasMore
                ? `${historySummary.count}+`
                : historySummary.count
              : data.history.length;
          }

          return (
            <button
              key={tab.id}
              type="button"
              className={`acx-subnav-tab ${isActive ? "is-active md-primary" : ""}`}
              aria-pressed={isActive}
              onClick={() => setActiveTab(tab.id)}
            >
              <AccessCenterIcon name={tab.icon} size={16} />
              <span>{tab.label}</span>
              {count !== null && !loading && <span className="acx-tab-count">{count}</span>}
            </button>
          );
        })}
      </nav>

      {notice && (
        <div className={`acx-banner is-${notice.tone}`} role="status">
          <AccessCenterIcon
            name={
              notice.tone === "positive"
                ? "check"
                : notice.tone === "warning"
                  ? "alert"
                  : "info"
            }
            size={17}
          />
          <span>{notice.text}</span>
          <button
            type="button"
            className="acx-banner-close"
            onClick={() => setNotice(null)}
            aria-label="Cerrar notificación"
          >
            <AccessCenterIcon name="x" size={14} />
          </button>
        </div>
      )}

      {loading ? (
        <section className="acx-section-card acx-loading-card" aria-busy="true">
          <div className="acx-spinner" aria-hidden="true" />
          <h2>Cargando Accesos y permisos...</h2>
          <p>Cargando accesos y permisos…</p>
        </section>
      ) : loadError ? (
        <section className="acx-section-card acx-error-card" role="alert">
          <div className="acx-empty-box">
            <AccessCenterIcon name="alert" size={32} className="acx-error-icon" />
            <h2>{loadError.title}</h2>
            <p>{loadError.message}</p>
            <p className="acx-error-subnote">
              Esta pantalla nunca muestra datos simulados. Cuando el servicio responda correctamente, el catálogo real aparecerá aquí.
            </p>
            <button
              type="button"
              className="acx-btn acx-btn-primary"
              onClick={() => void loadAccessCenterData({ isRefresh: false })}
            >
              <AccessCenterIcon name="refresh" size={15} />
              Reintentar carga
            </button>
          </div>
        </section>
      ) : (
        <>
          {activeTab === "overview" && (
            <OverviewTab
              stats={stats}
              collaborators={data.collaborators}
              onOpenModuleDirectory={() => setActiveTab("module")}
              onOpenCollaboratorDirectory={() => setActiveTab("collaborator")}
              onOpenProjects={() => setActiveTab("projects")}
              onOpenEditorial={() => setActiveTab("editorial")}
              draftSummary={draftSummary}
              history={data.history}
              modulesById={modulesById}
              onOpenModule={openModuleTab}
              onOpenCollaborator={openCollaboratorTab}
              onOpenHistory={() => openHistoryTab("all", "all")}
            />
          )}

          {activeTab === "module" && (
            <ModuleMatrixTab
              modules={data.modules}
              selectedModuleId={selectedModuleId}
              onSelectModule={setSelectedModuleId}
              collaborators={data.collaborators}
              draft={draft}
              draftSummary={draftSummary}
              onToggleCell={handleToggleCell}
              onResetCell={handleResetCell}
              onBulkApply={handleBulkApply}
              onOpenCollaborator={openCollaboratorTab}
            />
          )}

          {activeTab === "collaborator" && (
            <CollaboratorTab
              modules={data.modules}
              collaborators={data.collaborators}
              history={data.history}
              selectedUid={selectedCollaboratorUid}
              onSelectUid={setSelectedCollaboratorUid}
              draft={draft}
              onToggleCell={handleToggleCell}
              onResetCell={handleResetCell}
              onResetModuleForCollaborator={handleResetModuleForCollaborator}
              onOpenModule={openModuleTab}
              onOpenCollaboratorHistory={(uid) => openHistoryTab(uid, "all")}
            />
          )}

          {activeTab === "projects" && (
            <ProjectAccessTab
              collaborators={data.collaborators}
              collaboratorsByUid={collaboratorsByUid}
              refreshKey={editorialRefreshKey}
              onOpenCollaborator={openCollaboratorTab}
              onOpenProjectsHistory={() => openHistoryTab("all", PROJECTS_MODULE_ID)}
              onProjectSaved={handleEditorialSaved}
            />
          )}

          {activeTab === "editorial" && (
            <EditorialAccessTab
              collaboratorsByUid={collaboratorsByUid}
              refreshKey={editorialRefreshKey}
              onOpenCollaborator={openCollaboratorTab}
              onOpenEditorialHistory={() => openHistoryTab("all", EDITORIAL_MODULE_ID)}
              onDirtyCountChange={handleEditorialDirtyCountChange}
              onEditorialSaved={handleEditorialSaved}
            />
          )}

          {activeTab === "history" && (
            <HistoryTab
              key={historySeed.nonce}
              modules={data.modules}
              modulesById={modulesById}
              collaborators={data.collaborators}
              collaboratorsByUid={collaboratorsByUid}
              initialHistory={data.history}
              initialUid={historySeed.uid}
              initialModuleId={historySeed.moduleId}
              refreshKey={historyRefreshKey}
              onOpenCollaborator={openCollaboratorTab}
              onSummaryChange={handleHistorySummaryChange}
            />
          )}
        </>
      )}

      <DraftStickyBar
        draftSummary={draftSummary}
        saving={saving}
        onDiscardDraft={handleDiscardDraft}
        onOpenConfirm={() => {
          setSaveError(null);
          setConfirmOpen(true);
        }}
      />

      <ConfirmChangesModal
        key={confirmOpen ? "open" : "closed"}
        open={confirmOpen}
        draftSummary={draftSummary}
        saving={saving}
        saveError={saveError}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleConfirmSave}
        onRemoveItem={(uid, moduleId, key) =>
          setDraft((current) => removeDraftChangeItem(current, uid, moduleId, key))
        }
        onRemoveRow={(uid, moduleId) =>
          setDraft((current) => removeDraftRow(current, uid, moduleId))
        }
        onReloadServer={handleReloadFromConflict}
      />
    </div>
  );
}
