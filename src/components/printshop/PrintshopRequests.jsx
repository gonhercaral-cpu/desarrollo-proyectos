import { createContext, useContext, useId, useState } from "react";
import {
  ActivityTimeline,
  DashboardError,
  EmptyState,
  LoadingSkeleton,
  ModuleHeader,
  ModuleNavigation,
  PanelHeader,
  StatusBadge,
} from "../module-dashboard/ModuleDashboard";
import {
  CollapsibleRecordPanel,
  ManagementFilter,
  ManagementPageHeader,
  ManagementTable,
  QuickFilterChips,
  QuickFilterMenu,
  RecordDetailFields,
  RecordPageSize,
  RecordPagination,
  RecordProgress,
  RecordViewSelector,
  VisibleRecordCount,
} from "../module-dashboard/RecordManagement";

const VIEW_STORAGE_KEY = "printshop.requests.view";
const REQUEST_ICONS = {
  filter: "M4 6h16l-6 7v5l-4 2v-7L4 6Z",
  export: "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4",
  list: "M9 6h11M9 12h11M9 18h11M4 6h1m-1 6h1m-1 6h1",
  refresh: "M20 5v5h-5M4 19v-5h5m11-4a8 8 0 0 0-13-4m-3 8a8 8 0 0 0 13 4",
  chevronDown: "m7 10 5 5 5-5",
  chevronUp: "m7 14 5-5 5 5",
  chevronLeft: "m14 7-5 5 5 5",
  chevronRight: "m10 7 5 5-5 5",
};
const IconContext = createContext(null);

export function RequestsIcon({ name }) {
  const renderModuleIcon = useContext(IconContext);
  if (!Object.hasOwn(REQUEST_ICONS, name)) return renderModuleIcon(name);
  return (
    <svg className="printshop-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={REQUEST_ICONS[name]} />
    </svg>
  );
}

function readView(storageKey) {
  try {
    return window.localStorage.getItem(storageKey) === "cards" ? "cards" : "table";
  } catch {
    return "table";
  }
}

function RecordFolio({ folio, onCopy }) {
  return folio ? (
    <button className="rm-folio" type="button" aria-label={`Copiar folio ${folio}`} title={`Copiar folio ${folio}`} onClick={(event) => {
      event.stopPropagation();
      onCopy(folio);
    }}>
      {folio}
    </button>
  ) : <strong>Sin folio</strong>;
}

function RequestPriority({ row }) {
  return <span className="rm-priority"><StatusBadge tone={row.priorityTone}>{row.priority || "Normal"}</StatusBadge></span>;
}

function RequestDue({ row }) {
  return row.overdue ? (
    <span className="rm-overdue">
      {row.due}<small className="rm-record-meta"><StatusBadge tone="red">Vencido</StatusBadge></small>
    </span>
  ) : (row.due || "Sin compromiso");
}

function RequestTitle({ row, selectedId, onSelect }) {
  return (
    <button
      className="rm-record-title rm-record-select"
      type="button"
      title={row.title}
      aria-pressed={selectedId === row.id}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(row.id);
      }}
    >
      {row.title}
    </button>
  );
}

function RequestActions({ row, onOpen, onDelete }) {
  return (
    <div className="rm-row-actions">
      <button className="rm-icon-button" type="button" title="Ver información completa" aria-label={`Ver información completa de ${row.folio || row.title}`} onClick={(event) => {
        event.stopPropagation();
        onOpen(row.id);
      }}><RequestsIcon name="view" /></button>
      {onDelete && row.canDelete !== false && (
        <button className="rm-icon-button rm-delete" data-tone="red" type="button" title="Eliminar solicitud" aria-label={`Eliminar solicitud ${row.folio || row.title}`} onClick={(event) => {
          event.stopPropagation();
          onDelete(row.id);
        }}><RequestsIcon name="trash" /></button>
      )}
    </div>
  );
}

function getColumns({ selectedId, onSelect, onOpen, onDelete, onCopy }) {
  return [
    { key: "folio", label: "Folio", render: (row) => (
      <>
        <RecordFolio folio={row.folio} onCopy={onCopy} />
        <small className="rm-record-meta">{row.type}</small>
        {row.hasNews && <StatusBadge tone="blue">Con novedades</StatusBadge>}
      </>
    ) },
    { key: "title", label: "Solicitud / Producto", render: (row) => (
      <>
        <RequestTitle row={row} selectedId={selectedId} onSelect={onSelect} />
        {row.internalLabel ? (
          <>
            <small className="rm-record-meta"><StatusBadge tone="blue">Origen interno</StatusBadge></small>
            <small className="rm-record-meta" title={row.internalLabel}>{row.internalLabel}</small>
          </>
        ) : (
          <>
            {row.teacher && <small className="rm-record-meta" title={row.teacher}>Maestro: {row.teacher}</small>}
            {row.schedule && <small className="rm-record-meta" title={row.schedule}>Horario: {row.schedule}</small>}
          </>
        )}
      </>
    ) },
    { key: "requester", label: "Solicitante", render: (row) => (
      <>
        <strong title={row.requester}>{row.requester || "Sin solicitante"}</strong>
        {row.requesterArea && row.requesterArea !== row.campus && <small className="rm-record-meta" title={row.requesterArea}>{row.requesterArea}</small>}
      </>
    ) },
    { key: "campus", label: "Área / Plantel", render: (row) => (
      <>
        <strong title={row.campus || row.requesterArea}>{row.campus || row.requesterArea || "Sin plantel"}</strong>
        {row.responsible && <small className="rm-record-meta" title={row.responsible}>Resp. {row.responsible}</small>}
      </>
    ) },
    { key: "status", label: "Estado", sortable: true, render: (row) => (
      <>
        <StatusBadge tone={row.statusTone}>{row.status}</StatusBadge>
        <small className="rm-record-meta">{row.progress}% completado</small>
      </>
    ) },
    { key: "priority", label: "Prioridad", sortable: true, render: (row) => <RequestPriority row={row} /> },
    { key: "createdAt", label: "Fecha solicitud", sortable: true, render: (row) => <span title={row.createdAt}>{row.createdDate || "Sin fecha"}</span> },
    { key: "due", label: "Compromiso", sortable: true, render: (row) => <RequestDue row={row} /> },
    { key: "actions", label: "Acciones", render: (row) => <RequestActions row={row} onOpen={onOpen} onDelete={onDelete} /> },
  ];
}

function RequestRecordCard({ row, selectedId, onSelect, onOpen, onDelete, onCopy }) {
  return (
    <article className="rm-card" data-selected={selectedId === row.id} data-priority={row.priority}>
      <div className="rm-detail-lead">
        <RecordFolio folio={row.folio} onCopy={onCopy} />
        <RequestPriority row={row} />
      </div>
      <RequestTitle row={row} selectedId={selectedId} onSelect={onSelect} />
      <small className="rm-record-meta">{[row.type, row.internalLabel && "Origen interno", row.internalLabel].filter(Boolean).join(" · ")}</small>
      <RecordDetailFields fields={[
        { label: "Solicitante", value: row.requester },
        { label: "Área / Plantel", value: row.campus || row.requesterArea },
        { label: "Responsable", value: row.responsible },
        { label: "Compromiso", value: <RequestDue row={row} /> },
      ]} />
      <StatusBadge tone={row.statusTone}>{row.status}</StatusBadge>
      <RecordProgress value={row.progress} tone={row.statusTone} />
      <RequestActions row={row} onOpen={onOpen} onDelete={onDelete} />
    </article>
  );
}

function RequestDetail({ selected, onOpen, onCopy }) {
  return (
    <CollapsibleRecordPanel Icon={RequestsIcon} icon="target" title="Detalle de la solicitud" className="rm-details">
      {!selected ? <EmptyState>Selecciona una solicitud para ver el detalle.</EmptyState> : (
        <>
          <div className="rm-detail-lead">
            <StatusBadge tone="blue"><RecordFolio folio={selected.folio} onCopy={onCopy} /></StatusBadge>
            <StatusBadge tone={selected.statusTone}>{selected.status}</StatusBadge>
          </div>
          <h3 className="rm-detail-heading">{selected.title}</h3>
          <RecordDetailFields fields={[
            { label: "Maestro", value: selected.internalLabel ? "" : selected.teacher },
            { label: "Horario del grupo", value: selected.internalLabel ? "" : selected.schedule },
            { label: "Origen", value: selected.internalLabel ? "Solicitud interna" : "" },
            { label: "Documentos y grupos", value: selected.internalLabel },
            { label: "Responsable", value: selected.responsible },
            { label: "Solicitante", value: selected.requester },
            { label: "Área / Plantel", value: [selected.campus, selected.requesterArea === selected.campus ? "" : selected.requesterArea].filter(Boolean).join(" · ") },
            { label: "Solicitud", value: selected.createdAt },
            { label: "Compromiso", value: <RequestDue row={selected} /> },
            { label: "Descripción", value: selected.notes },
            { label: "Cantidad", value: selected.quantity == null ? "" : `${selected.delivered ?? "—"} / ${selected.quantity}` },
          ]} />
          <RecordProgress value={selected.progress} tone={selected.statusTone} />
          <button className="md-button md-primary rm-open-detail" type="button" onClick={() => onOpen(selected.id)}>
            Ver información completa
          </button>
        </>
      )}
    </CollapsibleRecordPanel>
  );
}

export function PrintshopRequestsShell({ Icon, tabs, onNavigate, onCreate = null, onExport = null, headerActions = null, onSearch, activeSection = "requests", compact = false, searchPlaceholder = "Buscar folio, producto, solicitante o certificado…", children }) {
  const actions = headerActions ?? (compact ? [] : [
    ...(onCreate ? [{ icon: "plus", label: "Nueva solicitud", primary: true, onClick: onCreate }] : []),
    ...(onExport ? [{ icon: "export", label: "Generar reporte", onClick: onExport }] : []),
  ]);
  return (
    <IconContext value={(name) => <Icon name={name} />}>
      <div className="module-dashboard printshop-requests-home">
        <ModuleHeader
          Icon={RequestsIcon}
          title="Imprenta"
          description="Control de solicitudes, producción, inventario terminado e insumos para el trabajo diario de imprenta."
          icon="printshop"
          actions={actions}
          search={{ label: "Buscar en Imprenta", placeholder: searchPlaceholder, onSearch }}
        />
        <ModuleNavigation Icon={RequestsIcon} label="Navegación de Imprenta" items={tabs} activeKey={activeSection} onSelect={onNavigate} />
        {children}
      </div>
    </IconContext>
  );
}

export default function PrintshopRequests({
  Icon, tabs, onNavigate, onCreate, onExport, onSearch, filters, quickFilters, metrics, rows, selected,
  activity, loading, error, pagination, sort, onSort, onClear, onSelect, onOpen, onDelete, reportMessage,
  onRetry = null, children = null, preferenceUserId = "",
}) {
  const titleId = useId();
  const storageKey = preferenceUserId ? `${VIEW_STORAGE_KEY}.${preferenceUserId}` : VIEW_STORAGE_KEY;
  const [view, setView] = useState(() => readView(storageKey));
  const [copyNotice, setCopyNotice] = useState("");
  const assignedFilter = quickFilters.find(({ key }) => ["assigned", "assignedOnly", "assignedToMe"].includes(key)) || quickFilters[0];
  const firstRow = ["search", "status", "priority", "campus"];
  const secondRow = ["period", "requester", "responsible", "type"];
  const fields = new Map(filters.map((field) => [field.key, field]));
  const additional = filters.filter((field) => ![...firstRow, ...secondRow].includes(field.key));

  function changeView(mode) {
    setView(mode);
    try {
      window.localStorage.setItem(storageKey, mode);
    } catch {
      // La preferencia de la sesión se conserva aunque el navegador bloquee el almacenamiento.
    }
  }

  async function copyFolio(folio) {
    try {
      await navigator.clipboard.writeText(folio);
      setCopyNotice(`Folio copiado: ${folio}`);
    } catch {
      setCopyNotice(`Folio disponible para copiar: ${folio}`);
    }
  }

  const rowActions = { selectedId: selected?.id, onSelect, onOpen, onDelete, onCopy: copyFolio };
  return (
    <PrintshopRequestsShell Icon={Icon} tabs={tabs} onNavigate={onNavigate} onCreate={onCreate} onExport={onExport} onSearch={onSearch}>
      <ManagementPageHeader Icon={RequestsIcon} icon="requests" title="Solicitudes" description="Gestión de trabajos solicitados por áreas y planteles." count={pagination.total} metrics={metrics}>
        <QuickFilterMenu Icon={RequestsIcon} filters={quickFilters} />
        {assignedFilter && (
          <button className="md-button rm-chip" type="button" aria-pressed={Boolean(assignedFilter.active)} onClick={assignedFilter.onToggle}>
            <RequestsIcon name="users" />Ver asignadas a mí
          </button>
        )}
      </ManagementPageHeader>
      {children}
      <div className="rm-workspace">
        <section className="md-panel rm-list" aria-labelledby={titleId}>
          <PanelHeader Icon={RequestsIcon} id={titleId} icon="requests" title="Solicitudes registradas" description={null}>
            <div className="rm-toolbar">
              <RecordViewSelector Icon={RequestsIcon} value={view} onChange={changeView} />
              <VisibleRecordCount count={pagination.total} />
              <RecordPageSize pagination={pagination} />
            </div>
          </PanelHeader>
          <div className="rm-filters">
            <div className="rm-filter-grid" data-row="primary">
              {firstRow.map((key) => <ManagementFilter Icon={RequestsIcon} key={key} field={fields.get(key)} />)}
              {onExport && <button className="md-button md-primary" type="button" onClick={onExport}>Generar reporte</button>}
            </div>
            <div className="rm-filter-grid" data-row="secondary">
              {secondRow.map((key) => <ManagementFilter Icon={RequestsIcon} key={key} field={fields.get(key)} />)}
              <button className="md-button" type="button" onClick={onClear}><RequestsIcon name="refresh" />Limpiar filtros</button>
            </div>
            {additional.length > 0 && (
              <div className="rm-filter-grid" data-row="additional">
                {additional.map((field) => <ManagementFilter Icon={RequestsIcon} key={field.key} field={field} />)}
              </div>
            )}
            <QuickFilterChips Icon={RequestsIcon} filters={quickFilters} />
            {reportMessage && <p role="status" className="rm-report-message">{reportMessage}</p>}
          </div>
          {loading ? <LoadingSkeleton>Cargando solicitudes…</LoadingSkeleton> : error ? (
            <DashboardError message={error} onRetry={onRetry} />
          ) : rows.length === 0 ? (
            <EmptyState>Sin solicitudes que coincidan con los filtros.</EmptyState>
          ) : view === "table" ? (
            <ManagementTable label="Solicitudes registradas" columns={getColumns(rowActions)} rows={rows} selectedId={selected?.id} sort={sort} onSort={onSort} onSelect={onSelect} />
          ) : (
            <div className="rm-cards">
              {rows.map((row) => <RequestRecordCard key={row.id} row={row} {...rowActions} />)}
            </div>
          )}
          <RecordPagination Icon={RequestsIcon} pagination={pagination} recordLabel="solicitudes" />
          <span className="rm-copy-notice" role="status">{copyNotice}</span>
        </section>
        <aside className="rm-aside" aria-label="Información de la solicitud seleccionada">
          <RequestDetail selected={selected} onOpen={onOpen} onCopy={copyFolio} />
          <CollapsibleRecordPanel Icon={RequestsIcon} icon="history" title="Actividad relacionada" className="rm-activity">
            {selected ? <ActivityTimeline Icon={RequestsIcon} {...activity} /> : <EmptyState>Selecciona una solicitud para ver su actividad.</EmptyState>}
          </CollapsibleRecordPanel>
        </aside>
      </div>
    </PrintshopRequestsShell>
  );
}
