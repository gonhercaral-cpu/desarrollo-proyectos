import { useId, useMemo, useState } from "react";
import {
  CompactKpiCard,
  DashboardDropdown,
  DashboardError,
  EmptyState,
  LoadingSkeleton,
  PanelHeader,
  SegmentedTabs,
} from "./ModuleDashboard";

const formatCount = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });
const seriesTones = ["blue", "green", "cyan", "orange", "purple", "teal"];
const defaultFilters = { rangeKey: "month", startDate: "", endDate: "" };
const plot = { width: 500, height: 215, left: 39, right: 26, top: 18, bottom: 31 };

function formatNumber(value) {
  return formatCount.format(value);
}

function getChartBounds(values) {
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const targetStep = (max - min) / 4;
  const scale = 10 ** Math.floor(Math.log10(targetStep));
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * scale >= targetStep) || 10) * scale;
  const low = Math.floor(min / step) * step;
  const high = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, index) => low + index * step);
  return { low, high, ticks };
}

function chartPath(coordinates) {
  return coordinates.map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join(" ");
}

function LineChart({ title, unit, series }) {
  const chartId = useId();
  const [cursor, setCursor] = useState(null);
  const labels = [...new Set(series.flatMap((entry) => entry.points.map((point) => point.label)))];
  const plotted = series.map((entry, index) => ({
    ...entry,
    tone: entry.tone || seriesTones[index % seriesTones.length],
    values: new Map(entry.points.filter((point) => point.value != null && Number.isFinite(Number(point.value))).map((point) => [point.label, Number(point.value)])),
    details: new Map(entry.points.filter((point) => point.detail).map((point) => [point.label, point.detail])),
  }));
  const values = plotted.flatMap((entry) => [...entry.values.values()]);

  if (!labels.length || !values.length) return <EmptyState>Sin datos para esta gráfica en el periodo seleccionado.</EmptyState>;

  const { low, high, ticks } = getChartBounds(values);
  const innerWidth = plot.width - plot.left - plot.right;
  const innerHeight = plot.height - plot.top - plot.bottom;
  const horizontal = (index) => plot.left + innerWidth * (labels.length > 1 ? index / (labels.length - 1) : 0.5);
  const vertical = (value) => plot.top + innerHeight * (high - value) / (high - low);
  const selected = cursor === null ? null : Math.min(cursor, labels.length - 1);
  const selectedLabel = labels[selected];
  const tickCount = Math.min(labels.length, 7);
  const xTickIndexes = Array.from({ length: tickCount }, (_, index) =>
    Math.round(index * (labels.length - 1) / Math.max(tickCount - 1, 1))
  );
  const hitWidth = innerWidth / Math.max(labels.length - 1, 1);

  function handleKey(event) {
    if (event.key === "Escape") {
      setCursor(null);
      return;
    }
    const targets = {
      ArrowRight: Math.min((selected ?? -1) + 1, labels.length - 1),
      ArrowLeft: Math.max((selected ?? labels.length) - 1, 0),
      Home: 0,
      End: labels.length - 1,
    };
    if (targets[event.key] === undefined) return;
    event.preventDefault();
    setCursor(targets[event.key]);
  }

  return (
    <>
      <ul className="md-chart-legend" aria-label="Series">
        {plotted.map((entry) => <li key={entry.label}><span className="md-chart-key" data-tone={entry.tone} />{entry.label}</li>)}
      </ul>
      <div
        className="md-chart-body"
        role="group"
        aria-label={`${title}${unit ? `, ${unit}` : ""}. Usa las flechas para explorar los valores.`}
        tabIndex={0}
        onKeyDown={handleKey}
        onBlur={() => setCursor(null)}
        onPointerLeave={() => setCursor(null)}
      >
        <svg className="md-chart-svg" viewBox={`0 0 ${plot.width} ${plot.height}`} aria-hidden="true">
          <defs>
            {plotted.map((entry, index) => (
              <linearGradient key={entry.label} id={`${chartId}-fill-${index}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" data-tone={entry.tone} stopColor="currentColor" stopOpacity="0.21" />
                <stop offset="100%" data-tone={entry.tone} stopColor="currentColor" stopOpacity="0.03" />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="md-chart-gridline" x1={plot.left} x2={plot.width - plot.right} y1={vertical(tick)} y2={vertical(tick)} />
              <text x={plot.left - 7} y={vertical(tick)} dy="0.33em" textAnchor="end">{formatNumber(tick)}</text>
            </g>
          ))}
          <line className="md-chart-gridline" x1={plot.left} x2={plot.left} y1={plot.top} y2={plot.height - plot.bottom} />
          {xTickIndexes.map((index) => (
            <text key={index} x={horizontal(index)} y={plot.height - 9} textAnchor="middle">{labels[index]}</text>
          ))}
          {plotted.map((entry, index) => {
            const coordinates = labels.flatMap((label, position) => entry.values.has(label)
              ? [{ x: horizontal(position), y: vertical(entry.values.get(label)) }]
              : []);
            if (!coordinates.length) return null;
            const first = coordinates[0];
            const last = coordinates.at(-1);
            const line = chartPath(coordinates);
            const area = `${line} L${last.x} ${vertical(0)} L${first.x} ${vertical(0)} Z`;
            return (
              <g key={entry.label} data-tone={entry.tone}>
                {coordinates.length > 1 && <path d={area} fill={`url(#${chartId}-fill-${index})`} />}
                <path d={line} className="md-chart-line" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx={last.x} cy={last.y} r="3.5" fill="currentColor" />
                {selected !== null && entry.values.has(selectedLabel) && (
                  <circle cx={horizontal(selected)} cy={vertical(entry.values.get(selectedLabel))} r="4.5" fill="currentColor" />
                )}
              </g>
            );
          })}
          {selected !== null && <line className="md-chart-cursor" x1={horizontal(selected)} x2={horizontal(selected)} y1={plot.top} y2={plot.height - plot.bottom} />}
          {labels.map((label, index) => (
            <rect
              key={label}
              x={Math.max(plot.left - 8, horizontal(index) - hitWidth / 2)}
              y={plot.top}
              width={Math.min(hitWidth, plot.width - plot.right + 8 - Math.max(plot.left - 8, horizontal(index) - hitWidth / 2))}
              height={innerHeight}
              fill="transparent"
              onPointerEnter={() => setCursor(index)}
              onClick={() => setCursor(index)}
            />
          ))}
        </svg>
        {selected !== null && (
          <div className="md-chart-tooltip" role="status" style={{ left: `${Math.max(17, Math.min(82, horizontal(selected) / plot.width * 100))}%` }}>
            <strong>{selectedLabel}</strong>
            {plotted.map((entry) => (
              <div key={entry.label}>
                <span className="md-chart-key" data-tone={entry.tone} />
                {entry.label}: {entry.values.has(selectedLabel) ? formatNumber(entry.values.get(selectedLabel)) : "Sin dato"}
                {entry.details.has(selectedLabel) && <small>{entry.details.get(selectedLabel)}</small>}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export function AnalyticsChartCard({ className = "", title, unit = null, children, action = null }) {
  return (
    <section className={`md-chart ${className}`} aria-label={title}>
      <header className="md-chart-heading">
        <h3>{title}</h3>
        {unit && <span>{unit}</span>}
        {action}
      </header>
      {children}
    </section>
  );
}

export function RankingChart({ items }) {
  if (!items.length) return <EmptyState>Sin datos para este ranking.</EmptyState>;
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <ul className="md-ranking-list">
      {items.map(({ label, count, tone }, index) => (
        <li className="md-ranking-row" key={label} title={`${label}: ${formatNumber(count)}`}>
          <span>{label}</span>
          <span className="md-ranking-track" aria-hidden="true">
            <span className="md-ranking-fill" data-tone={tone || (index > 1 && index % 3 === 2 ? "cyan" : "blue")} style={{ width: `${Math.max(0, count / max * 100)}%` }} />
          </span>
          <strong>{formatNumber(count)}</strong>
        </li>
      ))}
    </ul>
  );
}

export function DonutChart({ items, unit }) {
  const positive = items.filter((item) => item.count > 0);
  const total = positive.reduce((sum, item) => sum + Number(item.count), 0);
  if (!total) return <EmptyState>Sin datos para esta distribución.</EmptyState>;

  let offset = 0;
  const segments = [];
  for (const [index, item] of positive.entries()) {
    const percentage = item.count / total * 100;
    segments.push({
      ...item,
      percentage,
      offset,
      tone: item.tone || ["blue", "cyan", "green", "lime", "purple", "orange"][index % 6],
    });
    offset += percentage;
  }

  return (
    <div className="md-donut-layout">
      <svg className="md-donut" viewBox="0 0 140 140" role="img" aria-label={`Total: ${formatNumber(total)}${unit ? ` ${unit}` : ""}`}>
        <g transform="rotate(-90 70 70)">
          {segments.map(({ label, count, percentage, offset: start, tone }) => (
            <circle
              key={label}
              data-tone={tone}
              cx="70" cy="70" r="58" pathLength="100"
              fill="none" stroke="currentColor" strokeWidth="20"
              strokeDasharray={`${Math.max(0, percentage - (segments.length > 1 ? 0.3 : 0))} 100`}
              strokeDashoffset={-start}
            >
              <title>{label}: {formatNumber(count)} ({Math.round(percentage)}%)</title>
            </circle>
          ))}
        </g>
        <text className="md-donut-total" x="70" y={unit ? "68" : "75"} textAnchor="middle">{formatNumber(total)}</text>
        {unit && <text className="md-donut-unit" x="70" y="86" textAnchor="middle">{unit}</text>}
      </svg>
      <ul className="md-donut-legend">
        {segments.map(({ label, count, percentage, tone }) => (
          <li key={label} title={label}>
            <span className="md-chart-key" data-tone={tone} />
            <span>{label} ({Math.round(percentage)}%)</span>
            <strong>{formatNumber(count)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AlternateChart({ variants, distribution = false }) {
  const [selected, setSelected] = useState(0);
  const current = variants[selected] || variants[0];
  return (
    <AnalyticsChartCard
      className={distribution ? "md-distribution" : "md-ranking"}
      title={current?.title || (distribution ? "Distribución" : "Ranking")}
      action={variants.length > 1 && (
        <select aria-label={distribution ? "Cambiar distribución" : "Cambiar ranking"} value={variants[selected] ? selected : 0} onChange={(event) => setSelected(Number(event.target.value))}>
          {variants.map((variant, index) => <option key={variant.label} value={index}>{variant.label}</option>)}
        </select>
      )}
    >
      {distribution
        ? <DonutChart items={current?.items || []} unit={current?.unit} />
        : <RankingChart items={current?.items || []} />}
    </AnalyticsChartCard>
  );
}

export function AnalyticsFilterBar({ Icon, ranges, fields, filters, onChange, onClear }) {
  return (
    <div className="md-filters">
      <DashboardDropdown
        label="Rango de tiempo"
        value={filters.rangeKey}
        options={ranges.map(({ key, label }) => ({ value: key, label }))}
        onChange={(value) => onChange("rangeKey", value)}
      />
      {filters.rangeKey === "custom" && (
        <div className="md-date-fields">
          <label className="md-option-field">
            <span>Desde</span>
            <input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={(event) => onChange("startDate", event.target.value)} />
          </label>
          <label className="md-option-field">
            <span>Hasta</span>
            <input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={(event) => onChange("endDate", event.target.value)} />
          </label>
        </div>
      )}
      {fields.map(({ key, label, options, emptyLabel }) => (
        <DashboardDropdown
          key={key}
          label={label}
          value={filters[key] || ""}
          options={options.some((option) => option.value === "") ? options : [{ label: emptyLabel || "Todos", value: "" }, ...options]}
          onChange={(value) => onChange(key, value)}
        />
      ))}
      <button className="md-button md-clear" type="button" onClick={onClear}>
        <Icon name="history" />
        Limpiar filtros
      </button>
    </div>
  );
}

function categoryState(value, category) {
  return value && typeof value === "object" ? value[category] : value;
}

export function AnalyticsDashboard({ Icon, elementId, title, description, categories, ranges, getData, loading, error, onRetry }) {
  const id = useId();
  const [selected, setSelected] = useState(null);
  const [filters, setFilters] = useState(defaultFilters);
  const current = categories.find((category) => category.key === selected) || categories[0];
  const currentKey = current?.key;
  const isLoading = categoryState(loading, currentKey);
  const failure = categoryState(error, currentKey);
  const stats = useMemo(
    () => currentKey && !isLoading && !failure ? getData(currentKey, filters) : null,
    [currentKey, isLoading, failure, getData, filters],
  );
  if (!current) return null;
  const customIncomplete = filters.rangeKey === "custom" && (!filters.startDate || !filters.endDate);
  const customInvalid = filters.rangeKey === "custom" && !customIncomplete && filters.startDate > filters.endDate;

  function selectCategory(key) {
    setSelected(key);
    setFilters(defaultFilters);
  }

  return (
    <section className="md-analytics md-panel" id={elementId} tabIndex={-1} aria-labelledby={`${id}-title`}>
      <PanelHeader Icon={Icon} icon="trend" id={`${id}-title`} title={title} description={description}>
        <SegmentedTabs Icon={Icon} id={id} items={categories} activeKey={current.key} onSelect={selectCategory} label="Categoría de estadísticas" />
      </PanelHeader>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${current.key}`}>
        <AnalyticsFilterBar
          Icon={Icon}
          ranges={ranges}
          fields={stats?.filters || []}
          filters={filters}
          onChange={(key, value) => setFilters((previous) => ({ ...previous, [key]: value }))}
          onClear={() => setFilters(defaultFilters)}
        />
        {isLoading && <LoadingSkeleton>Cargando estadísticas…</LoadingSkeleton>}
        {failure && <DashboardError message={failure} onRetry={onRetry ? () => onRetry(current.key) : undefined} />}
        {stats && (customIncomplete || customInvalid) && (
          <EmptyState error={customInvalid}>
            {customInvalid ? "La fecha inicial debe ser anterior o igual a la fecha final." : "Selecciona ambas fechas para consultar un periodo personalizado."}
          </EmptyState>
        )}
        {stats && !customIncomplete && !customInvalid && (
          <>
            <div className="md-analysis-grid" key={current.key}>
              <div className="md-metric-stack">
                {stats.metrics.map(({ label, value, icon, tone, helper, badge }) => (
                  <CompactKpiCard Icon={Icon} key={label} label={label} value={value} icon={icon} tone={tone} context={helper} helper={badge} />
                ))}
              </div>
              <AnalyticsChartCard className="md-trend" title={stats.chart.title} unit={stats.chart.unit}>
                <LineChart {...stats.chart} />
              </AnalyticsChartCard>
              <AlternateChart variants={stats.rankings} />
              <AlternateChart variants={stats.distributions} distribution />
            </div>
            {stats.note && <p className="md-analytics-note">{stats.note}</p>}
          </>
        )}
      </div>
    </section>
  );
}
