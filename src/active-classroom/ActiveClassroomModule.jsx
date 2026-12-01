import { useEffect, useMemo, useRef, useState } from "react";
import SettingsPanel from "./components/SettingsPanel";
import { readWebPreferences, writeWebPreferences } from "./utils/webPreferences";
import ContentCover from "./components/ContentCover";
import { ThumbnailSizeControl } from "./components/ThumbnailControls";
import TeamsPanel from "./components/TeamsPanel";
import ActiveClassroomNavigation from "./components/ActiveClassroomNavigation";
import FolderDialog from "./components/FolderDialog";
import UnitEditor from "./components/UnitEditor";
import LevelsPanel from "./components/LevelsPanel";
import ActiveClassroomIcon from "./components/ActiveClassroomIcon";
import useActiveClassroomLibrary from "./hooks/useActiveClassroomLibrary";
import { canClassroom } from "./utils/permissions";
import { unitCatalog, catalogMetrics, filterCatalog } from "./utils/catalog";
import useUnitCatalog from "./hooks/useUnitCatalog";
import { UnitCard, UnitInspector, PublicationTable } from "./components/UnitCatalog";
import { ClassroomHeader, ClassroomMetrics } from "./components/ConsoleLayout";
import "./styles/active-classroom.css";
import "./styles/console.css";
import "./styles/web-redesign.css";

const sectionDetails = {
 library: ["Biblioteca", "Gestiona y organiza los recursos educativos de tu institución."],
 levels: ["Niveles", "Organiza los niveles académicos y su estructura de Units."],
 publications: ["Publicaciones", "Controla versiones, estados y despliegue del contenido educativo."],
 teams: ["Equipos", "Administra los dispositivos vinculados a Active Classroom."],
 settings: ["Ajustes", "Configura el módulo y administra permisos y preferencias."],
};
const UNIT_STATES = ["Publicado", "Borrador", "Procesando", "Actualización disponible", "Error"];
export default function ActiveClassroomModule({ profile }) {
  const library = useActiveClassroomLibrary(profile);
  const moduleRef = useRef(null);
  const [preferences, setPreferences] = useState(() => readWebPreferences(profile?.uid));
  const [page, setPage] = useState(1);
  const [editorSection, setEditorSection] = useState("summary");
  const versions = useUnitCatalog(profile);
  const catalog = useMemo(() => unitCatalog(library.folders, versions.documents, library.resources), [library.folders, versions.documents, library.resources]);
  const metrics = useMemo(() => catalogMetrics(library.folders, catalog), [library.folders, catalog]);
  const [metricTime, setMetricTime] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setMetricTime(Date.now()), 60000);
    return () => window.clearInterval(interval);
  }, []);
  const recentPublications = catalog.filter(unit => unit.version && Date.parse(unit.document.lastPublishedAt || "") >= metricTime - 86400000).length;
  const [selectedUnit, setSelectedUnit] = useState("");
  const [importPicker, setImportPicker] = useState(false);
  const [teamsEnroll, setTeamsEnroll] = useState(0);
  const [teamsRefresh, setTeamsRefresh] = useState(0);
  const [activeSection, setActiveSection] = useState("library");
  const [searchTerm, setSearchTerm] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [recentOnly, setRecentOnly] = useState(false);
  const [publicationSort, setPublicationSort] = useState("name");
  const [inspectorTab, setInspectorTab] = useState("info");
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [sortMode, setSortMode] = useState(() => readWebPreferences(profile?.uid).sort);
  const [viewMode, setViewMode] = useState(() => readWebPreferences(profile?.uid).view);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dialogState, setDialogState] = useState({ open: false, folder: null });
  const [toast, setToast] = useState("");
  const [initialImport, setInitialImport] = useState(false);
  const [unitDirty, setUnitDirty] = useState(false);
  useEffect(() => { const changed = () => { const next = readWebPreferences(profile?.uid); setPreferences(next); setViewMode(next.view); setSortMode(next.sort); }; window.addEventListener("classroom-web-preferences", changed); return () => window.removeEventListener("classroom-web-preferences", changed); }, [profile?.uid]);

  const levels = library.folders.filter(folder => folder.kind === "level");
  const selectedLevel = library.selectedFolder?.kind === "level" ? library.selectedFolder.id : "";
  const publications = activeSection === "publications";
  const visibleUnits = filterCatalog(catalog, { search: searchTerm, type: typeFilter, status: statusFilter, sort: publications ? publicationSort : sortMode, level: selectedLevel, recentSince: publications && recentOnly ? metricTime - 86400000 : 0 });
  const pageCount = Math.max(1, Math.ceil(visibleUnits.length / preferences.pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedUnits = visibleUnits.slice((currentPage - 1) * preferences.pageSize, currentPage * preferences.pageSize);
  function preference(update) { setPreferences(writeWebPreferences({ ...preferences, ...update }, profile?.uid)); setPage(1); }
  function openUnit(id, section = "summary") { if (unitDirty && !window.confirm("Salir sin guardar cambios del borrador?")) return; setEditorSection(section); setInitialImport(false); library.openFolder(id); setActiveSection("library"); window.requestAnimationFrame?.(() => moduleRef.current?.scrollIntoView({ block: "start" })); }
  const inspected = pagedUnits.find(unit => unit.id === selectedUnit) || pagedUnits[0];

  function showToast(message) {
    setToast(message);
    window.setTimeout(() => setToast(""), 3200);
  }

  function clearFilters() {
    setSearchTerm("");
    setTypeFilter("all");
    setStatusFilter("all");
    setRecentOnly(false);
    setSortMode("name");
    setPublicationSort("name");
  }
  function changeFilter(update) { update(); setPage(1); }
  // Metric shortcuts toggle a real filter; pressing the active one clears it.
  function metricFilter(status, recent = false) {
    const active = statusFilter === status && recentOnly === recent;
    return { active, onSelect: () => changeFilter(() => { setStatusFilter(active ? "all" : status); setRecentOnly(active ? false : recent); }) };
  }
  function selectUnit(id, tab = "info") { setSelectedUnit(id); setInspectorTab(tab); }

  async function handleFolderSubmit(name, parentId) {
    try {
      if (dialogState.folder) {
        await library.renameUnit(dialogState.folder.id, name);
        showToast(`Unit renombrada: ${name.trim()}`);
      } else {
        await library.createUnit(name, parentId);
        showToast(`Unit creada: ${name.trim()}`);
      }
      setDialogState({ open: false, folder: null });
    } catch (error) {
      showToast(error?.message || "No se pudo guardar Unit.");
    }
  }

  async function handleDeleteFolder(folder) {
    const effect = folder.version
      ? "Se retirará de la biblioteca y de los equipos al sincronizar. Se conservará el historial de versiones."
      : "Se retirará de la biblioteca junto con sus recursos.";
    const confirmed = window.confirm(`¿Eliminar «${folder.name}»? ${effect}`);
    if (!confirmed) return;

    try {
      await library.removeUnit(folder.id);
      showToast(`${folder.name} eliminada.`);
    } catch (error) {
      showToast(error?.message || "No se pudo eliminar Unit.");
    }
  }

  // Single level control: the strip and the toolbar select both read/write library.selectedFolder.
  function chooseLevel(id) { library.openFolder(id || "root"); setPage(1); }
  function renderLevelStrip() {
    return <section className="ac-console-panel ac-visual-levels"><div className="ac-visual-levels-title"><h2>Niveles</h2><p>Selecciona un nivel para filtrar las Units.</p></div><div className="ac-level-strip"><button type="button" className="ac-level-choice ac-all-levels" aria-pressed={!selectedLevel} onClick={() => chooseLevel("")}><ActiveClassroomIcon name="grid" /><strong>Todos</strong><small>{catalog.length} Units</small></button>{levels.map(level => <button type="button" key={level.id} className="ac-level-choice" aria-pressed={selectedLevel === level.id} onClick={() => chooseLevel(level.id)}><ContentCover storagePath={level.cover?.storagePath} name={level.name} icon={level.icon} /><strong>{level.name}</strong><small>{catalog.filter(unit => unit.parentId === level.id).length} Units{level.active === false ? " · Inactivo" : ""}</small></button>)}</div></section>;
  }
  function renderToolbar(sortChoices) {
    const sorted = publications ? publicationSort : sortMode;
    return <><div className="ac-console-toolbar ac-ux-toolbar"><label><ActiveClassroomIcon name="search" /><input value={searchTerm} placeholder="Buscar por nombre de Unit, nivel o contenido…" onChange={event => changeFilter(() => setSearchTerm(event.target.value))} /></label><select aria-label="Nivel" value={selectedLevel} onChange={event => chooseLevel(event.target.value)}><option value="">Todos los niveles</option>{levels.map(level => <option key={level.id} value={level.id}>{level.name}</option>)}</select><select aria-label="Estado" value={statusFilter} onChange={event => changeFilter(() => { setStatusFilter(event.target.value); setRecentOnly(false); })}><option value="all">Todos los estados</option><option value="published">Con versión publicada</option><option value="drafts">Borradores pendientes</option>{UNIT_STATES.map(state => <option key={state}>{state}</option>)}</select><select aria-label="Orden" value={sorted} onChange={event => publications ? setPublicationSort(event.target.value) : preference({ sort: event.target.value })}>{sortChoices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{!publications && <div className="ac-view-buttons"><button type="button" aria-label="Vista de lista" aria-pressed={viewMode === "list"} className={viewMode === "list" ? "is-active" : ""} onClick={() => preference({ view: "list" })}><ActiveClassroomIcon name="list" /></button><button type="button" aria-label="Vista de cuadrícula" aria-pressed={viewMode === "grid"} className={viewMode === "grid" ? "is-active" : ""} onClick={() => preference({ view: "grid" })}><ActiveClassroomIcon name="grid" /></button></div>}<button type="button" className="ac-outline-button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}><ActiveClassroomIcon name="filter" />Filtrar</button></div>
      {filtersOpen && <div className="ac-console-extra-filters"><select aria-label="Tipo de archivo" value={typeFilter} onChange={event => changeFilter(() => setTypeFilter(event.target.value))}><option value="all">Todos los tipos</option>{["presentation", "image", "audio", "video", "pdf", "document"].map(type => <option key={type} value={type}>{({ presentation: "Presentación", image: "Imagen", audio: "Audio", video: "Video", pdf: "PDF", document: "Documento" })[type]}</option>)}</select><button type="button" onClick={() => { clearFilters(); setPage(1); }}>Limpiar filtros</button></div>}</>;
  }
  function renderPagination() {
    return <nav className="ac-pagination" aria-label="Páginas de Units"><button type="button" className="ac-outline-button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Anterior</button><span>{currentPage} / {pageCount}</span><button type="button" className="ac-outline-button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Siguiente</button></nav>;
  }

  function renderLibrary() {
    const published = metricFilter("published"); const pending = metricFilter("Actualización disponible");
    return <div className={`ac-library-layout ${inspectorCollapsed ? "is-inspector-collapsed" : ""}`}><div className="ac-library-main">
      {renderLevelStrip()}
      <ClassroomMetrics items={[{ title: "Niveles activos", value: metrics.levels, detail: `${levels.length} niveles registrados`, icon: "library" }, { title: "Units publicadas", value: metrics.published, detail: "con versiones inmutables", icon: "publications", tone: "green", ...published }, { title: "Pendientes de actualizar", value: metrics.pending, detail: "cambios pendientes de publicar", icon: "refresh", tone: "orange", ...pending }]} />
      <section className="ac-console-panel">
        {renderToolbar([["name", "Ordenar por: Nombre"], ["date", "Última modificación"]])}
        <ThumbnailSizeControl value={preferences.thumbnailSize} onChange={thumbnailSize => preference({ thumbnailSize })} />
        {viewMode === "list" ? <PublicationTable units={pagedUnits} selected={inspected?.id} onSelect={selectUnit} onOpen={openUnit} onHistory={id => openUnit(id, "publications")} onDelete={canClassroom(profile, "editUnits") ? handleDeleteFolder : undefined} now={metricTime} /> : <div className={`ac-console-grid ac-ux-card-grid is-${preferences.thumbnailSize}`}>{pagedUnits.map(unit => <UnitCard key={unit.id} unit={unit} selected={inspected?.id === unit.id} resources={library.resources} preferences={preferences} onSelect={selectUnit} onOpen={openUnit} onResources={id => openUnit(id, "resources")} onRename={folder => setDialogState({ open: true, folder })} onDelete={handleDeleteFolder} canEdit={canClassroom(profile, "editUnits")} />)}{!visibleUnits.length && <p className="ac-console-empty">Sin Units que coincidan con los filtros.</p>}</div>}
        {renderPagination()}
      </section></div><UnitInspector unit={inspected} resources={library.resources} onOpen={openUnit} onResources={id => openUnit(id, "resources")} canPublish={canClassroom(profile, "publishVersions")} collapsible onCollapsedChange={setInspectorCollapsed} /></div>;
  }

  function renderPublications() {
    const published = metricFilter("published"); const drafts = metricFilter("drafts"); const recent = metricFilter("all", true);
    return <div className="ac-library-layout"><div className="ac-library-main">
      <ClassroomMetrics items={[{ title: "Units publicadas", value: metrics.published, detail: "con versiones inmutables", icon: "publications", tone: "green", ...published }, { title: "Borradores pendientes", value: metrics.drafts, detail: "cambios pendientes de publicar", icon: "edit", tone: "orange", ...drafts }, { title: "Publicaciones recientes", value: recentPublications, detail: "Units publicadas en últimas 24 horas", icon: "refresh", ...recent }]} />
      <section className="ac-console-panel">
        {renderToolbar([["name", "Ordenar por: Nombre"], ["published", "Última publicación"], ["date", "Última modificación"], ["version", "Versión más reciente"]])}
        <PublicationTable units={pagedUnits} selected={inspected?.id} onSelect={id => selectUnit(id)} onOpen={openUnit} onHistory={id => selectUnit(id, "history")} now={metricTime} />
        {renderPagination()}
      </section></div><UnitInspector key={inspected?.id} unit={inspected} resources={library.resources} onOpen={openUnit} publications tab={inspectorTab} onTab={setInspectorTab} canPublish={canClassroom(profile, "publishVersions")} /></div>;
  }

  function renderSection() {
    if (library.loading) {
      return <div className="ac-module-state"><span className="ac-spinner" /><strong>Cargando Active Classroom...</strong></div>;
    }
    if (activeSection === "library" && library.selectedFolder?.kind === "unit") return (
      <UnitEditor
        profile={profile}
        initialSection={editorSection}
        onOpenSettings={() => { if (!unitDirty || window.confirm("Salir sin guardar cambios del borrador?")) setActiveSection("settings"); }}
        initialImport={initialImport}
        key={library.selectedFolder.id}
        unit={library.selectedFolder}
        folders={library.folders}
        resources={library.resources}
        onBack={() => library.openFolder(library.selectedFolder.parentId)}
        onImport={library.importDriveFiles}
        onUpload={library.uploadFiles}
        onDirtyChange={setUnitDirty}
      />
    );
    if (activeSection === "library") return renderLibrary();
    if (activeSection === "levels") return <LevelsPanel folders={library.folders} profile={profile} catalog={catalog} resources={library.resources} onOpen={(id) => { library.openFolder(id); setActiveSection("library"); }} />;
    if (activeSection === "publications") return renderPublications();
    if (activeSection === "teams") return <TeamsPanel profile={profile} enrollRequest={teamsEnroll} refreshRequest={teamsRefresh} />;
    if (activeSection === "settings") return <SettingsPanel profile={profile} folders={library.folders} catalog={catalog} resources={library.resources} />;
    return null;
  }

  return (
    <section ref={moduleRef} className={`ac-module ac-console ac-section-${activeSection}`}>
      <ClassroomHeader title={sectionDetails[activeSection][0]} subtitle={sectionDetails[activeSection][1]}>
        {activeSection === "library" && <>{canClassroom(profile, "editUnits") && <button className="ac-primary-button" onClick={() => setDialogState({ open: true, folder: null })}>+ Nueva Unit</button>}{canClassroom(profile, "importDrive") && <button className="ac-hero-outline" onClick={() => { if (library.selectedFolder?.kind === "unit") document.querySelector("[data-editor-import]")?.click(); else setImportPicker(true); }}><ActiveClassroomIcon name="upload" />Importar desde Nube AES</button>}</>}
        {activeSection === "publications" && canClassroom(profile, "publishVersions") && <button className="ac-primary-button" disabled={!inspected} onClick={() => openUnit(inspected.id, "publications")}>+ Publicar nueva versión</button>}
        {activeSection === "teams" && canClassroom(profile, "manageDevices") && <><button className="ac-primary-button" onClick={() => setTeamsEnroll(value => value + 1)}>+ Vincular equipo</button><button className="ac-hero-outline" onClick={() => setTeamsRefresh(value => value + 1)}><ActiveClassroomIcon name="refresh" />Actualizar equipos</button></>}
      </ClassroomHeader>
      <ActiveClassroomNavigation canManageDevices={canClassroom(profile, "manageDevices")} activeSection={activeSection} onChange={(section) => {
        if (!unitDirty || window.confirm("Salir sin guardar cambios del borrador?")) { setActiveSection(section); setRecentOnly(false); setInspectorTab("info"); }
      }} />
      <main className="ac-module-main">
        {(library.error || versions.error) && (
          <div className="ac-error-banner" role="alert">
            <span>{library.error || versions.error}</span>
            <button type="button" onClick={() => library.setError("")} aria-label="Cerrar aviso">×</button>
          </div>
        )}
        {renderSection()}
      </main>

      {importPicker && <div className="ac-dialog-backdrop"><section className="ac-dialog" role="dialog" aria-modal="true" aria-labelledby="ac-import-unit"><h2 id="ac-import-unit">Importar desde Nube AES</h2><p>Selecciona la Unit de destino.</p><select aria-label="Unit de destino" onChange={event => { const unit = library.folders.find(folder => folder.id === event.target.value); if (unit) { library.openFolder(unit.id); setInitialImport(true); setImportPicker(false); } }} value=""><option value="">Selecciona una Unit</option>{catalog.map(unit => <option value={unit.id} key={unit.id}>{unit.level?.name} · {unit.name}</option>)}</select><button className="ac-outline-button" onClick={() => setImportPicker(false)}>Cancelar</button></section></div>}
      {dialogState.open && (
        <FolderDialog
          key={dialogState.folder?.id || "new-unit"}
          levels={library.folders.filter(folder => folder.kind === "level" && folder.active !== false)}
          initialLevel={library.selectedFolder?.kind === "level" ? library.selectedFolder.id : ""}
          folder={dialogState.folder}
          saving={library.saving}
          onClose={() => setDialogState({ open: false, folder: null })}
          onSubmit={handleFolderSubmit}
        />
      )}

      <div className={`ac-toast ${toast ? "is-visible" : ""}`} role="status" aria-live="polite">
        {toast}
      </div>
    </section>
  );
}
