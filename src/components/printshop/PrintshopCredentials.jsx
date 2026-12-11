import "./PrintshopCredentials.css";
import { useId, useMemo, useState } from "react";
import {
  DashboardError,
  DashboardPanel,
  EmptyState,
  KpiStrip,
  LoadingSkeleton,
  PanelHeader,
  QuickActions,
  StatusBadge,
} from "../module-dashboard/ModuleDashboard";
import {
  CollapsibleRecordPanel,
  ManagementFilter,
  ManagementTable,
  RecordDetailFields,
  RecordPagination,
} from "../module-dashboard/RecordManagement";
import {
  credentialManagementCounts,
  credentialManagementOptions,
  credentialManagementRows,
  filterCredentialManagement,
} from "../../services/printCredentialManagement";
import { formatPrintRequestCreatedAt } from "../../utils/printRequestDateTime";

const DEFAULT_FILTERS = { search: "", state: "", department: "", template: "" };
const PAGE_SIZE = 10;
const METRICS = [
  { key: "total", label: "Credenciales registradas", tone: "blue", icon: "credentials" },
  { key: "active", label: "Activas", tone: "green", icon: "ready" },
  { key: "expired", label: "Vencidas", tone: "orange", icon: "history" },
  { key: "inactive", label: "Inactivas", tone: "red", icon: "critical" },
];

function formatCalendarDate(value) {
  if (!value) return "";
  const formatted = formatPrintRequestCreatedAt({ requestDate: value });
  return formatted === "Sin fecha" ? value : formatted;
}

function formatRegistrationDate(value) {
  if (!value) return "";
  const formatted = formatPrintRequestCreatedAt({ createdAt: value });
  return formatted === "Sin fecha" ? "" : formatted;
}

function getCredentialName(credential) {
  return credential.fullName || "Titular sin nombre";
}

function CredentialIllustration() {
  return (
    <svg className="credentials-empty-illustration" viewBox="0 0 176 105" aria-hidden="true" focusable="false">
      <path d="M13 75C3 49 35 23 67 19c21-3 29 0 50-2 28-2 54 17 53 43-1 26-31 36-75 38C61 100 23 99 13 75Z"
        fill="var(--md-blue-soft)" />
      <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="m139 18 8-8m-1 15h11m-22-10V6" />
        <rect x="46" y="29" width="89" height="59" rx="6" fill="var(--md-surface-raised)" />
        <path d="M84 37V26a7 7 0 0 1 14 0v11Z" fill="var(--md-blue-soft)" />
        <rect x="81" y="33" width="20" height="8" rx="2" fill="var(--md-blue-soft)" />
        <path d="M94 52h28m-28 10h28m-28 10h16" />
      </g>
      <g fill="currentColor" opacity=".65">
        <circle cx="69" cy="56" r="6" />
        <path d="M57 76v-2a12 12 0 0 1 24 0v2Z" />
      </g>
    </svg>
  );
}

function CredentialListEmpty({ Icon, filtered, history, accessDenied, onCreate, onClear }) {
  let title = "Aún no hay credenciales registradas";
  let description = "Comienza creando una nueva credencial para personal, colaboradores o visitantes.";
  let action = onCreate && { icon: "plus", label: "Nueva credencial", onClick: onCreate, primary: true };

  if (accessDenied) {
    title = "No hay credenciales accesibles";
    description = "Tu perfil no tiene acceso a los registros de credenciales.";
    action = null;
  } else if (filtered) {
    title = "No hay resultados";
    description = "Prueba con otros filtros o cambia el término de búsqueda.";
    action = { icon: "refresh", label: "Limpiar filtros", onClick: onClear, primary: false };
  } else if (history) {
    title = "Aún no hay registros en el historial";
    description = "Las próximas credenciales emitidas aparecerán aquí.";
    action = null;
  } else if (!onCreate) {
    description = "Las credenciales emitidas aparecerán aquí.";
  }

  return (
    <div className="credentials-empty">
      <CredentialIllustration />
      <h3>{title}</h3>
      <EmptyState>{description}</EmptyState>
      {action && <QuickActions Icon={Icon} actions={[action]} />}
    </div>
  );
}

function CredentialDetail({ Icon, credential, onReprint, onDelete, renderPreview }) {
  const name = credential && getCredentialName(credential);

  return (
    <CollapsibleRecordPanel Icon={Icon} icon="info" title="Detalle de credencial" className="rm-details">
      {credential ? (
        <>
          <div className="rm-detail-lead">
            <span className="md-icon" data-tone="blue"><Icon name="credentials" /></span>
            <div>
              <h3>{name}</h3>
              {credential.folio && <span className="rm-record-meta">{credential.folio}</span>}
            </div>
            <StatusBadge tone={credential.tone}>{credential.stateLabel}</StatusBadge>
          </div>
          <RecordDetailFields fields={[
            { label: "Área", value: credential.department },
            { label: "Puesto", value: credential.position },
            { label: "Identificador", value: credential.employeeId },
            { label: "Emisión", value: formatCalendarDate(credential.issueDate) },
            { label: "Vigencia", value: formatCalendarDate(credential.expiryDate) },
            { label: "Plantilla", value: credential.templateName },
            { label: "QR", value: credential.validationCode ? "Con código de validación" : "Sin código de validación" },
            { label: "Observaciones", value: credential.notes },
          ]} />
          {renderPreview && <div className="credentials-document">{renderPreview(credential)}</div>}
          {(onReprint || onDelete) && (
            <div className="credentials-detail-actions">
              {onReprint && <button className="md-button" type="button" onClick={() => onReprint(credential)}><Icon name="printshop" />Reimprimir</button>}
              {onDelete && <button className="md-button rm-delete" type="button" data-tone="red" onClick={() => onDelete(credential)}><Icon name="trash" />Eliminar</button>}
            </div>
          )}
        </>
      ) : (
        <div className="credentials-detail-empty">
          <span className="md-icon" data-tone="blue"><Icon name="credentials" /></span>
          <h3>Selecciona una credencial</h3>
          <EmptyState>Elige una credencial de la lista para ver su información completa.</EmptyState>
        </div>
      )}
    </CollapsibleRecordPanel>
  );
}

function credentialColumns({ Icon, selectedId, onSelect, history }) {
  const columns = [
    {
      key: "holder", label: "Titular", render: (credential) => (
        <div className="credentials-holder">
          <span className="md-icon" data-tone="blue"><Icon name="credentials" /></span>
          <div>
            <button className="rm-record-select" type="button" aria-pressed={selectedId === credential.id} onClick={(event) => {
              event.stopPropagation();
              onSelect(credential.id);
            }}>{getCredentialName(credential)}</button>
            {credential.employeeId && <small className="rm-record-meta">{credential.employeeId}</small>}
          </div>
        </div>
      ),
    },
    { key: "folio", label: "Folio", render: (credential) => credential.folio || "—" },
    { key: "department", label: "Área", render: (credential) => credential.department || "—" },
    { key: "template", label: "Plantilla", render: (credential) => credential.templateName || "—" },
    { key: "issueDate", label: "Emisión", render: (credential) => formatCalendarDate(credential.issueDate) || "—" },
    { key: "expiryDate", label: "Vigencia", render: (credential) => formatCalendarDate(credential.expiryDate) || "—" },
    { key: "state", label: "Estado", render: (credential) => <StatusBadge tone={credential.tone}>{credential.stateLabel}</StatusBadge> },
    { key: "qr", label: "QR", render: (credential) => credential.validationCode ? "Disponible" : "Sin código" },
  ];
  if (history) columns.push(
    { key: "generatedAt", label: "Registrada", render: (credential) => formatRegistrationDate(credential.generatedAt) || "—" },
    { key: "generatedBy", label: "Registrada por", render: (credential) => credential.generatedByName || credential.generatedByEmail || "—" },
  );
  columns.push({
    key: "actions", label: "Acciones", render: (credential) => (
      <div className="rm-row-actions">
        <button className="rm-icon-button" type="button" title="Ver detalle"
          aria-label={`Ver detalle de ${getCredentialName(credential)}`}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(credential.id);
          }}>
          <Icon name="view" />
        </button>
      </div>
    ),
  });
  return columns;
}

export default function PrintshopCredentials({
  Icon,
  records,
  loading,
  error,
  accessDenied = false,
  onRetry = null,
  onCreate = null,
  onReprint = null,
  onDelete = null,
  renderPreview = null,
  searchSelection = null,
}) {
  const pageHeaderId = useId();
  const [history, setHistory] = useState(false);
  const [draft, setDraft] = useState(DEFAULT_FILTERS);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [selection, setSelection] = useState({ id: "", searchToken: null });
  const [page, setPage] = useState(1);
  const rows = useMemo(() => credentialManagementRows(accessDenied ? [] : records), [accessDenied, records]);
  const counts = useMemo(() => credentialManagementCounts(rows), [rows]);
  const options = useMemo(() => credentialManagementOptions(rows), [rows]);
  const results = useMemo(() => filterCredentialManagement(rows, filters), [rows, filters]);

  if (searchSelection?.id && searchSelection.token !== selection.searchToken) {
    const rowIndex = rows.findIndex(({ id }) => id === searchSelection.id);
    setSelection({ id: searchSelection.id, searchToken: searchSelection.token });
    setDraft(DEFAULT_FILTERS);
    setFilters(DEFAULT_FILTERS);
    setPage(rowIndex < 0 ? 1 : Math.floor(rowIndex / PAGE_SIZE) + 1);
  }

  const isFiltered = Object.values(filters).some(Boolean);
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const visiblePage = Math.min(page, pages);
  const from = (visiblePage - 1) * PAGE_SIZE;
  const visibleRows = results.slice(from, from + PAGE_SIZE);
  const selected = results.find(({ id }) => id === selection.id);

  function setActiveFilters(next) {
    setDraft(next);
    setFilters(next);
    setPage(1);
  }

  function toggleHistory() {
    setHistory(!history);
    setSelection({ ...selection, id: "" });
    setActiveFilters(DEFAULT_FILTERS);
  }

  const changeDraft = (key) => (value) => setDraft((current) => ({ ...current, [key]: value }));
  const select = (id) => setSelection((current) => ({ ...current, id }));
  const reset = () => setActiveFilters(DEFAULT_FILTERS);
  const selectOptions = (values) => [{ value: "", label: "" }, ...values.map((value) => ({ value, label: value }))];
  const fields = [
    { key: "search", label: "Buscar credenciales", placeholder: "Buscar por nombre, ID, área o folio…", value: draft.search },
    {
      key: "state", label: "Todos los estados", value: draft.state,
      options: [{ value: "", label: "" }, ...METRICS.slice(1).map(({ key, label }) => ({ value: key, label }))],
    },
    { key: "department", label: "Todas las áreas", value: draft.department, options: selectOptions(options.departments) },
    { key: "template", label: "Todas las plantillas", value: draft.template, options: selectOptions(options.templates) },
  ];
  const title = history ? "Historial de credenciales" : "Credenciales registradas";
  const actions = [
    ...(!accessDenied ? [{
      icon: history ? "chevronLeft" : "history",
      label: history ? "Volver a credenciales" : "Historial de credenciales",
      onClick: toggleHistory,
    }] : []),
    ...(onCreate && !accessDenied ? [{ icon: "plus", label: "Nueva credencial", onClick: onCreate, primary: true }] : []),
  ];
  const metrics = METRICS.map(({ key, ...metric }) => ({
    ...metric,
    value: loading || error || accessDenied ? null : counts[key],
    ...(!loading && !error && !accessDenied ? {
      onClick: () => setActiveFilters({ ...filters, state: key === "total" || filters.state === key ? "" : key }),
    } : {}),
  }));

  return (
    <div className="printshop-credentials">
      <section className="md-panel credentials-management-heading" aria-labelledby={pageHeaderId}>
        <PanelHeader Icon={Icon} id={pageHeaderId} icon="credentials" title="Gestión de credenciales"
          description="Genera, administra y da seguimiento a credenciales del personal, colaboradores o visitantes.">
          <QuickActions Icon={Icon} actions={actions} />
        </PanelHeader>
      </section>
      <div className="md-panel credentials-metrics">
        <KpiStrip Icon={Icon} metrics={metrics} label="Resumen de credenciales" />
      </div>
      <div className="credentials-workspace">
        <div className="credentials-list">
          <DashboardPanel Icon={Icon} icon={history ? "history" : "credentials"} title={title} description={null} footer={null}
            action={<span className="rm-count" aria-live="polite">{!loading && !error && !accessDenied ? `${results.length} ${results.length === 1 ? "registro" : "registros"}` : "—"}</span>}>
            {!accessDenied && (
              <form className="credentials-filters" onSubmit={(event) => {
                event.preventDefault();
                setActiveFilters(draft);
              }}>
                {fields.map((field) => <ManagementFilter Icon={Icon} key={field.key} field={{ ...field, onChange: changeDraft(field.key) }} />)}
                <button className="md-button md-primary" type="submit"><Icon name="filter" />Aplicar filtros</button>
                {Object.values(draft).some(Boolean) || isFiltered ? (
                  <button className="md-button" type="button" onClick={reset}><Icon name="refresh" />Limpiar filtros</button>
                ) : null}
              </form>
            )}
            {accessDenied || (!loading && !error && !results.length) ? (
              <CredentialListEmpty Icon={Icon} filtered={isFiltered} history={history} accessDenied={accessDenied} onCreate={onCreate} onClear={reset} />
            ) : loading ? <LoadingSkeleton>Cargando credenciales…</LoadingSkeleton> : error ? (
              <DashboardError message={error} onRetry={onRetry} />
            ) : (
              <>
                <div className="credentials-table">
                  <ManagementTable label={title} columns={credentialColumns({ Icon, selectedId: selected?.id, onSelect: select, history })}
                    rows={visibleRows} selectedId={selected?.id} sort={null} onSort={null} onSelect={select} />
                </div>
                {pages > 1 && <RecordPagination Icon={Icon} recordLabel="credenciales" pagination={{
                  start: from + 1, end: from + visibleRows.length, total: results.length, page: visiblePage, pages, onPage: setPage,
                }} />}
              </>
            )}
          </DashboardPanel>
        </div>
        <CredentialDetail Icon={Icon} credential={accessDenied || loading || error ? null : selected}
          onReprint={onReprint} onDelete={onDelete} renderPreview={renderPreview} />
      </div>
    </div>
  );
}
