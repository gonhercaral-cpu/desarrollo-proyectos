import "./PrintLogWorkspace.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { PrintshopRequestsShell, RequestsIcon } from "./PrintshopRequests";
import {
  DashboardError,
  DashboardPanel,
  EmptyState,
  KpiStrip,
  LoadingSkeleton,
  StatusBadge,
} from "../module-dashboard/ModuleDashboard";
import { ManagementFilter, RecordPageSize, RecordPagination } from "../module-dashboard/RecordManagement";
import { usePrintshopActivityLog } from "../../services/printshopActivityLog";
import {
  ACTIVITY_MODULE_OPTIONS,
  DEFAULT_PERIOD,
  PERIOD_OPTIONS,
  buildRecordDetail,
  buildSearchText,
  countDistinctUsers,
  filterRecords,
  formatCount,
  getActionOptions,
  getUserOptions,
  groupActivities,
  paginateActivities,
  resolvePeriod,
  resolveEntityTarget,
} from "../../utils/printshopActivityLog";

const PAGE_SIZES = [5, 10, 20, 50];
const SEARCH_DEBOUNCE_MS = 300;
const DETAIL_BATCH = 25;
const dateFormatter = new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric" });
const timeFormatter = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit" });
const optionAll = (label) => ({ value: "", label });

function formatWhen(ms) {
  if (ms === null || ms === undefined) return { date: "Sin fecha registrada", time: "" };
  return { date: dateFormatter.format(ms), time: timeFormatter.format(ms) };
}

function formatInterval(activity) {
  if (activity.recordCount < 2 || activity.startMs === null || activity.startMs === activity.endMs) return "";
  const start = formatWhen(activity.startMs);
  const end = formatWhen(activity.endMs);
  return start.date === end.date
    ? `${start.date}, ${start.time} – ${end.time}`
    : `${start.date} ${start.time} – ${end.date} ${end.time}`;
}

function ActivityDetails({ activity, technical, targetMissing }) {
  const [visible, setVisible] = useState(DETAIL_BATCH);
  const rows = activity.records.slice(0, visible);

  return (
    <div className="print-log-details">
      {targetMissing && <p role="note">{targetMissing}</p>}
      {activity.duplicateCount > 0 && (
        <p role="note">
          {activity.duplicateCount} {activity.duplicateCount === 1 ? "registro corresponde" : "registros corresponden"} a reintentos de elementos ya contados; se conservan en el historial.
        </p>
      )}
      <ul aria-label="Registros individuales">
        {rows.map((record) => {
          const when = formatWhen(record.createdMs);
          const detail = buildRecordDetail(record, { technical });
          return (
            <li key={record.id}>
              <strong>{record.studentName || record.title || detail.fields[0]?.value}</strong>
              <span>{[when.date, when.time].filter(Boolean).join(", ")}</span>
              <dl>
                {detail.fields.filter(({ label }) => label !== "Acción" || activity.kind === "single").map(({ label, value }) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
                {detail.technical.map(({ label, value }) => (
                  <div key={label} data-technical="true"><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
      {visible < activity.records.length && (
        <button type="button" className="md-button" onClick={() => setVisible((count) => count + DETAIL_BATCH)}>
          Mostrar más ({activity.records.length - visible} restantes)
        </button>
      )}
    </div>
  );
}

function ActivityRow({ activity, expanded, onToggle, onOpen, isAdmin, tabs }) {
  const when = formatWhen(activity.endMs);
  const interval = formatInterval(activity);
  const candidate = resolveEntityTarget(activity, { isAdmin });
  const target = candidate && tabs.some((tab) => tab.key === candidate.section) ? candidate : null;
  const detailsId = `print-log-details-${activity.id}`;
  const { entity } = activity;
  const context = [
    entity.requestFolio && `Solicitud: ${entity.requestFolio}`,
    entity.batchFolio && `Lote: ${entity.batchFolio}`,
    entity.productName && `Producto: ${entity.productName}`,
    entity.campus && `Plantel: ${entity.campus}`,
    entity.level && `Nivel: ${entity.level}`,
    activity.quantity !== null && `Cantidad: ${activity.quantity}`,
  ].filter(Boolean);
  const hasChanges = activity.changes.length > 0;
  const missing = !target && (entity.requestFolio || entity.batchFolio || entity.referenceId)
    ? "No hay acceso directo a la entidad relacionada; puede haberse eliminado o requerir otro permiso. El registro histórico se conserva."
    : "";

  return (
    <li className="print-log-activity" data-tone={activity.tone} data-kind={activity.kind} data-failed={activity.failed || undefined}>
      <span className="print-log-activity-icon" data-tone={activity.tone}>
        <RequestsIcon name={activity.tone === "red" ? "critical" : activity.icon} />
      </span>

      <div className="print-log-activity-main">
        <h3>
          <span className="print-log-activity-category">{activity.category}</span>
          {activity.title}
          {activity.failed && <StatusBadge tone="red">Con error</StatusBadge>}
        </h3>
        {activity.summary && !hasChanges && <p>{activity.summary}</p>}
        {hasChanges && (
          <ul className="print-log-changes" aria-label="Cambios registrados">
            {activity.changes.map((change) => (
              <li key={change.field}>{change.field}: {change.from} → {change.to}</li>
            ))}
          </ul>
        )}
        {context.length > 0 && (
          <p className="print-log-activity-meta">
            {context.map((item) => <span key={item}>{item}</span>)}
          </p>
        )}
      </div>

      <div className="print-log-activity-actor">
        <div className="print-log-activity-user">
          <RequestsIcon name="users" />
          <strong>{activity.actor.name}</strong>
          {activity.actor.known === false && <small>No se puede determinar el responsable</small>}
        </div>
        <time dateTime={activity.endMs === null ? undefined : new Date(activity.endMs).toISOString()} title={interval || undefined}>
          {when.date}{when.time && ` · ${when.time}`}
        </time>
      </div>
      <div className="print-log-activity-actions">
        {target && (
          <button type="button" className="md-button" onClick={() => onOpen(target)}>{target.label}</button>
        )}
        <button
          type="button"
          className="md-button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => onToggle(activity.id)}
        >
          {expanded ? "Ocultar detalles" : "Ver detalles"}
        </button>
      </div>

      {expanded && (
        <div id={detailsId} className="print-log-details-region">
          <ActivityDetails activity={activity} technical={isAdmin} targetMissing={missing} />
        </div>
      )}
    </li>
  );
}

export default function PrintshopActivityLog({
  Icon, tabs, onNavigate, onOpenEntity, scope, isAdmin = false, initialSearch = "",
}) {
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch);
  const [moduleFilter, setModuleFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [period, setPeriod] = useState(DEFAULT_PERIOD);
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [grouped, setGrouped] = useState(true);
  const [pageSize, setPageSize] = useState(5);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState(() => new Set());
  const timer = useRef(null);

  // Se resuelve una sola vez por selección para que la consulta (y su caché) sea estable.
  const range = useMemo(() => resolvePeriod(period, new Date(), custom), [period, custom]);
  const log = usePrintshopActivityLog({ enabled: true, range, scope });

  // La búsqueda se confirma tras una pausa para no recalcular en cada pulsación.
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer.current);
  }, [searchInput]);

  const indexed = useMemo(() => log.records.map((record) => ({ ...record, searchText: buildSearchText(record) })), [log.records]);
  const filtered = useMemo(() => filterRecords(indexed, {
    search, module: moduleFilter, type: typeFilter, user: userFilter, startMs: range.startMs, endMs: range.endMs,
  }), [indexed, search, moduleFilter, typeFilter, userFilter, range]);
  const activities = useMemo(() => groupActivities(filtered, { grouped }), [filtered, grouped]);
  const pagination = useMemo(() => paginateActivities(activities, page, pageSize), [activities, page, pageSize]);
  const userOptions = useMemo(() => getUserOptions(indexed), [indexed]);
  const actionOptions = useMemo(() => getActionOptions(indexed.map((record) => record.type)), [indexed]);

  const unfiltered = !search.trim() && !moduleFilter && !typeFilter && !userFilter;
  const hasFilters = !unfiltered || period !== DEFAULT_PERIOD || !grouped;
  const exact = log.complete;
  const filteredExact = exact || (unfiltered && log.periodTotal !== null);
  const filteredValue = exact ? filtered.length : (unfiltered && log.periodTotal !== null ? log.periodTotal : filtered.length);
  const partialHelper = (isExact) => (isExact ? null : "Parcial");

  const metrics = [
    {
      tone: "blue", icon: "logs", label: "Filtradas", value: log.loading ? null : formatCount(filteredValue, filteredExact),
      helper: log.loading ? null : partialHelper(filteredExact),
      context: log.historicTotal === null ? "Total histórico no disponible" : `Total histórico: ${log.historicTotal}`,
    },
    {
      tone: "teal", icon: "list", label: "Agrupadas", value: log.loading ? null : formatCount(activities.length, exact),
      helper: log.loading ? null : partialHelper(exact),
      context: grouped ? "Actividades tras agrupar" : "Agrupación desactivada",
    },
    {
      tone: "green", icon: "today", label: "Hoy", value: log.todayTotal,
      context: log.todayTotal === null ? "Cifra no disponible" : "Registros de hoy",
    },
    {
      tone: "orange", icon: "users", label: "Usuarios", value: log.loading ? null : formatCount(countDistinctUsers(filtered), exact),
      helper: log.loading ? null : partialHelper(exact),
      context: "Usuarios distintos en el conjunto filtrado",
    },
  ];

  function reset(setter) {
    return (value) => {
      setter(value);
      setPage(1);
    };
  }

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setModuleFilter("");
    setTypeFilter("");
    setUserFilter("");
    setPeriod(DEFAULT_PERIOD);
    setCustom({ from: "", to: "" });
    setGrouped(true);
    setPage(1);
  }

  function toggle(id) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  const filterFields = [
    { key: "search", label: "Buscar en la bitácora", type: "search", value: searchInput, placeholder: "Usuario, alumno, folio, producto, insumo, plantel…", onChange: setSearchInput },
    { key: "module", label: "Módulo", value: moduleFilter, onChange: reset(setModuleFilter), options: [optionAll("Todos"), ...ACTIVITY_MODULE_OPTIONS] },
    { key: "type", label: "Acción", value: typeFilter, onChange: reset(setTypeFilter), options: [optionAll("Todas"), ...actionOptions] },
    { key: "period", label: "Periodo", value: period, onChange: reset(setPeriod), options: PERIOD_OPTIONS },
    { key: "user", label: "Usuario", value: userFilter, onChange: reset(setUserFilter), options: [optionAll("Todos"), ...userOptions] },
  ];
  const customFields = period === "custom" ? [
    { key: "from", label: "Desde", type: "date", value: custom.from, onChange: (value) => reset(setCustom)({ ...custom, from: value }) },
    { key: "to", label: "Hasta", type: "date", value: custom.to, onChange: (value) => reset(setCustom)({ ...custom, to: value }) },
  ] : [];

  const searchEntities = (value) => [{
    id: "apply-search",
    label: `Buscar «${value}» en la bitácora`,
    detail: "Filtra la actividad del periodo seleccionado",
    onClick: () => { setSearchInput(value); setSearch(value); setPage(1); },
  }];

  const pagePagination = {
    start: pagination.start, end: pagination.end, total: pagination.total, page: pagination.page, pages: pagination.pages,
    onPage: setPage, pageSize, pageSizes: PAGE_SIZES, onPageSize: (size) => { setPageSize(size); setPage(1); },
  };

  return (
    <PrintshopRequestsShell
      Icon={Icon}
      tabs={tabs}
      activeSection="logs"
      onNavigate={onNavigate}
      headerActions={[]}
      onSearch={searchEntities}
      searchPlaceholder="Buscar usuario, folio, producto o acción…"
    >
      <div className="print-log-workspace">
        <DashboardPanel
          Icon={RequestsIcon}
          icon="logs"
          title="Bitácora"
          description="Registro de acciones relevantes del módulo, con trazabilidad de solicitudes, producción e inventario."
          action={!log.loading && (
            <StatusBadge tone="blue">
              {pagination.total} {grouped ? (pagination.total === 1 ? "actividad" : "actividades") : (pagination.total === 1 ? "registro" : "registros")}{exact ? "" : "+"}
            </StatusBadge>
          )}
        >
          <KpiStrip Icon={RequestsIcon} metrics={metrics} label="Resumen rápido de la bitácora" />
          <div className="print-log-filters">
            <div className="rm-filter-grid" data-row="primary">
              {filterFields.map((field) => <ManagementFilter Icon={RequestsIcon} key={field.key} field={field} />)}
              {customFields.map((field) => <ManagementFilter Icon={RequestsIcon} key={field.key} field={field} />)}
            </div>
            <div className="rm-filter-grid" data-row="secondary">
              <label className="print-log-filters-toggle">
                <input type="checkbox" role="switch" checked={grouped} onChange={(event) => reset(setGrouped)(event.target.checked)} />
                Agrupar repetidas
              </label>
              <button type="button" className="md-button" onClick={log.refresh} disabled={log.loading}>
                <RequestsIcon name="refresh" />
                Actualizar
              </button>
              {hasFilters && (
                <button type="button" className="md-button" onClick={clearFilters}>
                  <RequestsIcon name="refresh" />
                  Limpiar filtros
                </button>
              )}
            </div>
          </div>

          {!log.loading && !exact && !log.error && (
            <p className="print-log-partial" role="status">
              Se cargaron {log.records.length} de {log.periodTotal ?? "más de " + log.records.length} registros del periodo. Las cifras con “+” son parciales
              {log.atLimit ? "; alcanzaste el máximo de carga, acota el periodo para ver el resto." : "."}
              {log.canLoadMore && (
                <button type="button" className="md-button" onClick={log.loadMore} disabled={log.loadingMore}>
                  {log.loadingMore ? "Cargando…" : "Cargar registros anteriores"}
                </button>
              )}
            </p>
          )}

          {log.error && <DashboardError message={log.error} onRetry={log.refresh} />}
          {log.loading ? (
            <LoadingSkeleton>Cargando bitácora…</LoadingSkeleton>
          ) : !log.error && pagination.total === 0 ? (
            <EmptyState>
              {log.records.length === 0 ? "No hay acciones registradas en este periodo." : "No hay actividad con estos filtros."}
            </EmptyState>
          ) : (
            <ol className="print-log-list" aria-label="Actividad de Imprenta">
              {pagination.items.map((activity) => (
                <ActivityRow
                  key={activity.id}
                  activity={activity}
                  expanded={expanded.has(activity.id)}
                  onToggle={toggle}
                  onOpen={onOpenEntity}
                  isAdmin={isAdmin}
                  tabs={tabs}
                />
              ))}
            </ol>
          )}

          {!log.loading && pagination.total > 0 && (
            <>
              <RecordPageSize pagination={pagePagination} />
              <RecordPagination Icon={RequestsIcon} pagination={pagePagination} recordLabel={grouped ? "actividades" : "registros"} />
            </>
          )}
        </DashboardPanel>
      </div>
    </PrintshopRequestsShell>
  );
}
