import "./RecordManagement.css";
import { useId, useState } from "react";
import { PanelHeader } from "./ModuleDashboard";

export function VisibleRecordCount({ count, announce = false }) {
  return <span className="rm-count" aria-live={announce ? "polite" : undefined}>{count} visibles</span>;
}

function QuickFilterChip({ Icon, filter }) {
  return (
    <button
      className="rm-chip"
      type="button"
      data-tone={filter.tone}
      aria-pressed={Boolean(filter.active)}
      onClick={filter.onToggle}
    >
      {filter.icon && <Icon name={filter.icon} />}
      {filter.label}
    </button>
  );
}

export function QuickFilterChips({ Icon, filters }) {
  return (
    <div className="rm-chips" role="group" aria-label="Atajos de filtrado">
      {filters.map((filter) => <QuickFilterChip Icon={Icon} key={filter.key} filter={filter} />)}
    </div>
  );
}

export function QuickFilterMenu({ Icon, filters }) {
  return (
    <details className="md-overflow rm-quick-menu" onKeyDown={(event) => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary").focus();
    }} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}>
      <summary className="md-button"><Icon name="filter" />Filtros rápidos<Icon name="chevronDown" /></summary>
      <div className="md-popover" role="group" aria-label="Filtros rápidos">
        {filters.map((filter) => <QuickFilterChip Icon={Icon} key={filter.key} filter={filter} />)}
      </div>
    </details>
  );
}

export function ManagementPageHeader({ Icon, title, description, icon, metrics, count, children }) {
  const id = useId();

  return (
    <section className="md-panel rm-summary" aria-labelledby={id}>
      <PanelHeader Icon={Icon} id={id} icon={icon} title={title} description={description}>
        <div className="rm-summary-actions">
          <VisibleRecordCount count={count} announce />
          {children}
        </div>
      </PanelHeader>
      <div className="rm-kpis" role="group" aria-label="Resumen de todas las solicitudes">
        {metrics.map((metric) => (
          <button
            className="rm-kpi"
            key={metric.key}
            type="button"
            data-tone={metric.tone}
            title="Resumen de todas las solicitudes disponibles"
            aria-pressed={Boolean(metric.active)}
            onClick={metric.onClick}
          >
            <span className="md-icon" data-tone={metric.tone}><Icon name={metric.icon} /></span>
            <span className="rm-kpi-copy">
              <strong>{metric.value ?? "—"}</strong>
              <span>{metric.label}</span>
              {metric.helper && <small>{metric.helper}</small>}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function RecordViewSelector({ Icon, value, onChange }) {
  return (
    <div className="rm-view-toggle" role="group" aria-label="Modo de visualización">
      <button type="button" className={value === "table" ? "md-button md-primary" : "md-button"} aria-label="Vista de tabla" title="Vista de tabla" aria-pressed={value === "table"} onClick={() => onChange("table")}>
        <Icon name="list" />
      </button>
      <button type="button" className={value === "cards" ? "md-button md-primary" : "md-button"} aria-label="Vista de tarjetas" title="Vista de tarjetas" aria-pressed={value === "cards"} onClick={() => onChange("cards")}>
        <Icon name="dashboard" />
      </button>
    </div>
  );
}

export function RecordPageSize({ pagination }) {
  return (
    <label className="rm-page-size">
      <span>Ver</span>
      <select aria-label="Registros por página" value={pagination.pageSize} onChange={(event) => pagination.onPageSize(Number(event.target.value))}>
        {pagination.pageSizes.map((size) => <option key={size}>{size}</option>)}
      </select>
    </label>
  );
}

export function RecordPagination({ Icon, pagination, recordLabel }) {
  const { start, end, total, page, pages, onPage } = pagination;

  return (
    <footer className="rm-pagination">
      <span aria-live="polite">Mostrando {total > 0 ? `${start} a ${end}` : "0"} de {total} {recordLabel}</span>
      <nav aria-label="Paginación de registros">
        <button type="button" className="md-button" disabled={page <= 1} aria-label="Página anterior" onClick={() => onPage(page - 1)}><Icon name="chevronLeft" /></button>
        <span className="md-button md-primary" aria-current="page" aria-label={`Página ${page} de ${pages}`}>{page} / {pages}</span>
        <button type="button" className="md-button" disabled={page >= pages} aria-label="Página siguiente" onClick={() => onPage(page + 1)}><Icon name="chevronRight" /></button>
      </nav>
    </footer>
  );
}

export function ManagementFilter({ Icon, field }) {
  if (!field) return null;

  const { key, label, value, options, type, placeholder, onChange } = field;
  const handleChange = (event) => onChange(event.target.value);
  const isSearch = type === "search" || key === "search";
  return (
    <label className={`rm-filter${isSearch ? " rm-search" : ""}`} data-filter={key}>
      <span className="rm-filter-label">{label}</span>
      {isSearch && <Icon name="search" />}
      {isSearch || type === "date" ? (
        <input
          aria-label={label}
          type={isSearch ? "search" : "date"}
          value={value}
          placeholder={placeholder || (isSearch ? label : undefined)}
          onChange={handleChange}
        />
      ) : (
        <select aria-label={label} value={value} onChange={handleChange}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.value === "" || option.value === "Todos" || option.value === "Todas" || option.value === "Todo el periodo"
                ? label
                : option.label}
            </option>
          ))}
        </select>
      )}
    </label>
  );
}

export function ManagementTable({ label, columns, rows, selectedId, sort, onSort, onSelect = null }) {
  return (
    <div className="rm-table-scroll" tabIndex={0} role="region" aria-label={label}>
      <table className="rm-table">
        <thead>
          <tr>
            {columns.map((column) => {
              const direction = sort?.key === column.key ? sort.direction : null;
              return (
                <th key={column.key} scope="col" aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : undefined}>
                  {column.sortable ? (
                    <button className="rm-sort-button" type="button" onClick={() => onSort(column.key)}>
                      {column.label}{direction && <span aria-hidden="true">{direction === "asc" ? "↑" : "↓"}</span>}
                    </button>
                  ) : column.label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-selected={selectedId === row.id} data-priority={row.priority} onClick={onSelect ? () => onSelect(row.id) : undefined}>
              {columns.map((column) => <td key={column.key} data-column={column.key}>{column.render(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CollapsibleRecordPanel({ Icon, icon, title, className, children }) {
  const titleId = useId();
  const contentId = useId();
  const [expanded, setExpanded] = useState(true);
  return (
    <section className={`md-panel ${className}`} aria-labelledby={titleId}>
      <PanelHeader Icon={Icon} id={titleId} icon={icon} title={title} description={null}>
        <button
          className="rm-collapse"
          type="button"
          aria-controls={contentId}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Contraer" : "Expandir"} ${title.toLowerCase()}`}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name={expanded ? "chevronUp" : "chevronDown"} />
        </button>
      </PanelHeader>
      <div className="md-panel-content" id={contentId} hidden={!expanded}>{children}</div>
    </section>
  );
}

export function RecordDetailFields({ fields }) {
  return (
    <dl className="rm-fields">
      {fields.filter(({ value }) => value !== "" && value != null).map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RecordProgress({ value, tone }) {
  return (
    <div className="rm-progress" data-tone={tone}>
      <span>Progreso</span>
      <progress value={value} max={100} aria-label="Progreso" />
      <strong>{value}%</strong>
    </div>
  );
}
