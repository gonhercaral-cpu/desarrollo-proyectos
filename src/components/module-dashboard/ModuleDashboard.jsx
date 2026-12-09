import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

export function DashboardArrow({ direction = "right" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {direction === "chevron" ? <path d="m9 6 6 6-6 6" /> : <path d="M4 12h15m-6-6 6 6-6 6" />}
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="19" cy="12" r="1.7" />
    </svg>
  );
}

function ContextSearch({ Icon, label, placeholder, onSearch }) {
  const resultListId = useId();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const trimmedQuery = query.trim();
  const matches = useMemo(() => trimmedQuery ? onSearch(trimmedQuery) : [], [onSearch, trimmedQuery]);
  const open = expanded && Boolean(trimmedQuery);
  const selectedIndex = Math.min(activeIndex, matches.length - 1);

  function selectResult(index) {
    const result = matches[index];
    if (!result) return;

    setExpanded(false);
    setQuery("");
    setActiveIndex(-1);
    result.onClick();
  }

  function handleKeys(event) {
    if (event.key === "Escape") {
      setExpanded(false);
      setActiveIndex(-1);
      return;
    }

    if (!trimmedQuery) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setExpanded(true);
      if (!matches.length) return;
      const offset = event.key === "ArrowDown" ? 1 : -1;
      const current = selectedIndex < 0 && offset < 0 ? 0 : selectedIndex;
      setActiveIndex((current + offset + matches.length) % matches.length);
    }

    if (event.key === "Enter" && open && matches.length) {
      event.preventDefault();
      selectResult(Math.max(selectedIndex, 0));
    }
  }

  return (
    <div className="md-search" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
    }}>
      <div className="md-control">
        <Icon name="search" />
        <input
          aria-label={label}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={open ? resultListId : undefined}
          aria-expanded={open}
          aria-activedescendant={open && selectedIndex >= 0 ? `${resultListId}-${selectedIndex}` : undefined}
          placeholder={placeholder}
          value={query}
          onFocus={() => setExpanded(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setExpanded(true);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeys}
        />
      </div>
      {open && (
        <div className="md-popover md-search-results">
          <ul id={resultListId} role="listbox" aria-label="Resultados de búsqueda">
            {matches.map((result, index) => (
              <li
                key={result.id}
                id={`${resultListId}-${index}`}
                role="option"
                aria-selected={selectedIndex === index}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectResult(index)}
              >
                <strong>{result.label}</strong>
                {result.detail && <small>{result.detail}</small>}
              </li>
            ))}
          </ul>
          {matches.length === 0 && <p className="md-empty" role="status">Sin coincidencias.</p>}
        </div>
      )}
    </div>
  );
}

function QuickActionMenu({ Icon, label, icon, options }) {
  const menu = useRef(null);

  return (
    <details ref={menu} className="md-overflow md-action-menu"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary").focus();
      }}
    >
      <summary className="md-button">
        <Icon name={icon} />{label}<span className="md-action-chevron"><DashboardArrow direction="chevron" /></span>
      </summary>
      <div className="md-popover" role="group" aria-label={label}>
        {options.map((option) => (
          <button type="button" key={option.label} onClick={() => {
            menu.current.open = false;
            option.onClick();
          }}>
            <Icon name={option.icon} />{option.label}
          </button>
        ))}
      </div>
    </details>
  );
}

export function QuickActions({ Icon, actions }) {
  if (actions.length === 0) return null;
  return (
    <div className="md-actions">
      {actions.map(({ label, icon, onClick, primary, options }) => options ? (
        <QuickActionMenu key={label} Icon={Icon} label={label} icon={icon} options={options} />
      ) : (
        <button className={`md-button${primary ? " md-primary" : ""}`} key={label} type="button" onClick={onClick}>
          <Icon name={icon} />{label}
        </button>
      ))}
    </div>
  );
}

export function ModuleHeader({ Icon, title, description, icon, actions, search }) {
  return (
    <section className={actions.length ? "md-header" : "md-header md-header-compact"} aria-label={`Encabezado de ${title}`}>
      <div className="md-identity">
        <span className="md-logo"><Icon name={icon} /></span>
        <h1 className="md-title">{title}</h1>
        <p className="md-description">{description}</p>
      </div>
      <ContextSearch Icon={Icon} {...search} />
      <QuickActions Icon={Icon} actions={actions} />
    </section>
  );
}

function NavigationButton({ Icon, item, active, onClick = null, probe = false }) {
  return (
    <button
      type="button"
      className={`md-button${active ? " md-primary" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      tabIndex={probe ? -1 : undefined}
    >
      <Icon name={item.icon} />
      {item.label}
      {Boolean(item.badge) && <span className="md-nav-badge">{item.badge}</span>}
    </button>
  );
}

export function ModuleNavigation({ Icon, label, items, activeKey, onSelect }) {
  const nav = useRef(null);
  const measurement = useRef(null);
  const dropdown = useRef(null);
  const [visibleCount, setVisibleCount] = useState(items.length);

  useEffect(() => {
    function closeOutside(event) {
      if (dropdown.current?.open && !dropdown.current.contains(event.target)) dropdown.current.open = false;
    }

    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  useLayoutEffect(() => {
    const element = nav.current;
    const probe = measurement.current;

    function fitItems() {
      const children = Array.from(probe.children);
      const trigger = children.pop();
      const gap = Number.parseFloat(window.getComputedStyle(probe).columnGap) || 0;
      const available = element.clientWidth;
      const widths = children.map((child) => Math.ceil(child.getBoundingClientRect().width));
      const fullWidth = widths.reduce((total, width) => total + width, 0) + gap * Math.max(widths.length - 1, 0);
      if (fullWidth <= available) {
        setVisibleCount(items.length);
        return;
      }

      let width = Math.ceil(trigger.getBoundingClientRect().width);
      let count = 0;
      for (const itemWidth of widths) {
        width += gap + itemWidth;
        if (width > available) break;
        count += 1;
      }
      setVisibleCount(count);
    }

    fitItems();
    const observer = new ResizeObserver(fitItems);
    observer.observe(element);
    for (const child of probe.children) observer.observe(child);
    return () => observer.disconnect();
  }, [items.length]);

  return (
    <nav ref={nav} className="md-nav" aria-label={label}>
      <div className="md-nav-list">
        {items.slice(0, visibleCount).map((item) => (
          <NavigationButton Icon={Icon} key={item.key} item={item} active={item.key === activeKey} onClick={() => onSelect(item.key)} />
        ))}
      </div>
      {visibleCount < items.length && (
        <details
          className="md-overflow"
          ref={dropdown}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !dropdown.current.open) return;
            event.preventDefault();
            dropdown.current.open = false;
            dropdown.current.querySelector("summary").focus();
          }}
        >
          <summary className="md-button md-overflow-trigger" aria-label="Más pestañas"><MoreIcon /></summary>
          <div className="md-popover">
            {items.slice(visibleCount).map((item) => (
              <NavigationButton
                Icon={Icon}
                key={item.key}
                item={item}
                active={item.key === activeKey}
                onClick={() => {
                  dropdown.current.open = false;
                  onSelect(item.key);
                }}
              />
            ))}
          </div>
        </details>
      )}
      <div className="md-nav-measure" ref={measurement} aria-hidden="true" inert>
        {items.map((item) => <NavigationButton Icon={Icon} key={item.key} item={item} active={item.key === activeKey} probe />)}
        <button className="md-button md-overflow-trigger" type="button" tabIndex={-1}><MoreIcon /></button>
      </div>
    </nav>
  );
}

function DashboardIcon({ Icon, name, tone = "blue" }) {
  return <span className="md-icon" data-tone={tone}><Icon name={name} /></span>;
}

export function StatusBadge({ tone = "blue", children }) {
  return <span className="md-badge" data-tone={tone}>{children}</span>;
}

export function CompactKpiCard({ Icon, label, value, icon, tone = "blue", helper = null, context = null, onClick = null }) {
  const content = (
    <>
      <DashboardIcon Icon={Icon} name={icon} tone={tone} />
      <span className="md-metric-copy">
        <span>{label}</span>
        <strong>{value ?? "—"}</strong>
        {context && <small className="md-metric-context" title={context}>{context}</small>}
      </span>
      {helper && <span className="md-metric-helper" title={helper}><StatusBadge tone={tone}>{helper}</StatusBadge></span>}
    </>
  );

  return onClick ? (
    <button className="md-metric" type="button" onClick={onClick}>{content}</button>
  ) : (
    <div className="md-metric">{content}</div>
  );
}

export function KpiStrip({ Icon, metrics, label }) {
  return (
    <section className="md-kpis" aria-label={label}>
      {metrics.map((metric) => <CompactKpiCard Icon={Icon} key={metric.label} {...metric} />)}
    </section>
  );
}

export function PanelHeader({ Icon, id, icon, title, description, children }) {
  return (
    <header className="md-panel-header">
      <DashboardIcon Icon={Icon} name={icon} />
      <div className="md-section-copy">
        <h2 id={id}>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {children}
    </header>
  );
}

export function DashboardPanel({ Icon, icon, title, description, action = null, footer, children }) {
  const id = useId();
  return (
    <section className="md-panel" aria-labelledby={id}>
      <PanelHeader Icon={Icon} id={id} icon={icon} title={title} description={description}>{action}</PanelHeader>
      <div className="md-panel-content">{children}</div>
      {footer && <PanelFooter {...footer} />}
    </section>
  );
}

export function PanelFooter({ label, onClick }) {
  return (
    <button className="md-footer" type="button" onClick={onClick}>
      {label}
      <span className="md-arrow"><DashboardArrow /></span>
    </button>
  );
}

export function SegmentedTabs({ Icon, id, items, activeKey, onSelect, label, variant = "buttons" }) {
  const tabRefs = useRef(new Map());

  function selectByKeyboard(event, index) {
    const targets = {
      ArrowRight: (index + 1) % items.length,
      ArrowLeft: (index + items.length - 1) % items.length,
      Home: 0,
      End: items.length - 1,
    };
    const next = items[targets[event.key]];
    if (!next) return;
    event.preventDefault();
    onSelect(next.key);
    tabRefs.current.get(next.key)?.focus();
  }

  return (
    <div className="md-tabs" data-variant={variant} role="tablist" aria-label={label}>
      {items.map((item) => {
        const active = item.key === activeKey;
        return (
          <button
            className={`md-button${active && variant === "buttons" ? " md-primary" : ""}`}
            id={`${id}-tab-${item.key}`}
            type="button"
            role="tab"
            key={item.key}
            ref={(element) => {
              if (element) tabRefs.current.set(item.key, element);
              else tabRefs.current.delete(item.key);
            }}
            aria-selected={active}
            aria-controls={active ? `${id}-panel` : undefined}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(item.key)}
            onKeyDown={(event) => selectByKeyboard(event, items.indexOf(item))}
          >
            {item.icon && <Icon name={item.icon} />}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function CompactDataTable({ columns, rows, label }) {
  return (
    <div className="md-table-scroll" tabIndex={0} role="region" aria-label={label}>
      <table className="md-table" aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}
            <th scope="col" aria-label="Detalle" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} onClick={row.onClick}>
              {columns.map((column) => <td key={column.key}>{row.cells[column.key]}</td>)}
              <td>
                {row.onClick && (
                  <button
                    className="md-row-action md-arrow"
                    type="button"
                    aria-label={`Abrir detalle de ${row.label || row.folio || row.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      row.onClick();
                    }}
                  >
                    <DashboardArrow direction="chevron" />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyState({ children, error = false }) {
  return <p className="md-empty" role={error ? "alert" : undefined}>{children}</p>;
}

export function LoadingSkeleton({ children = "Cargando datos…" }) {
  return (
    <div className="md-skeleton" role="status">
      <span>{children}</span>
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span aria-hidden="true" />
    </div>
  );
}

function ListEntry({ Icon, item }) {
  const content = (
    <>
      <DashboardIcon Icon={Icon} name={item.icon} tone={item.tone} />
      <span className="md-item-copy">
        <strong>{item.label}</strong>
        {item.detail && <small>{item.detail}</small>}
      </span>
      {item.badge && <StatusBadge tone={item.tone}>{item.badge}</StatusBadge>}
      {item.time && <span className="md-item-time">{item.time}</span>}
    </>
  );

  return (
    <li>
      {item.onClick ? (
        <button className="md-item" type="button" onClick={item.onClick}>{content}</button>
      ) : (
        <div className="md-item">{content}</div>
      )}
    </li>
  );
}

export function DashboardItems({ Icon, rows, timeline = false }) {
  const List = timeline ? "ol" : "ul";
  return (
    <List className={`md-items${timeline ? " md-timeline" : ""}`}>
      {rows.map((item) => <ListEntry key={item.id} Icon={Icon} item={item} />)}
    </List>
  );
}

export function DashboardError({ message, onRetry }) {
  return (
    <div className="md-analytics-message">
      <EmptyState error>{message}</EmptyState>
      {onRetry && <button className="md-button" type="button" onClick={onRetry}>Reintentar</button>}
    </div>
  );
}

export function ActivityTimeline({ Icon, rows, loading, error, onRetry }) {
  if (loading) return <LoadingSkeleton>Cargando actividad…</LoadingSkeleton>;
  if (error) return <DashboardError message={error} onRetry={onRetry} />;
  if (!rows.length) return <EmptyState>Sin actividad registrada.</EmptyState>;
  return <DashboardItems Icon={Icon} rows={rows} timeline />;
}

export function DashboardDropdown({ label, value, options, onChange }) {
  return (
    <label className="md-option-field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}
