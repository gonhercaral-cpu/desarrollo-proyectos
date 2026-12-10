import { useEffect, useId, useRef } from "react";
import "./RecordDetail.css";
import { CompactKpiCard, DashboardArrow, StatusBadge } from "./ModuleDashboard";

export function RecordDetailHeader({
  folio,
  status,
  statusTone = "neutral",
  onBack = null,
  title = "Detalle de solicitud",
  parentLabel = "Solicitudes",
  description = "Consulta el estado, alumnos, certificados y datos de producción de esta solicitud.",
}) {
  return (
    <header className="rd-header">
      <nav className="rd-breadcrumb" aria-label="Ruta de navegación">
        <ol>
          <li>
            {onBack ? <button type="button" onClick={onBack}>{parentLabel}</button> : parentLabel}
          </li>
          <li aria-current="page">{title}</li>
        </ol>
      </nav>

      <div className="rd-header-row">
        <div className="rd-heading">
          <div className="rd-title">
            <h2>{title}</h2>
            {folio && <StatusBadge tone="blue">{folio}</StatusBadge>}
            {status && <StatusBadge tone={statusTone}>{status}</StatusBadge>}
          </div>
          {description && <p>{description}</p>}
        </div>

        {onBack && (
          <div className="rd-header-actions">
            <button className="md-button" type="button" onClick={onBack}>
              <span className="rd-back-arrow"><DashboardArrow /></span>
              Volver a solicitudes
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

export function RecordDetailMetrics({ Icon, requested, delivered, pending, progress, tone = "blue" }) {
  const metrics = [
    { label: "Solicitados", value: requested, tone: "blue", icon: "requests" },
    { label: "Entregados", value: delivered, tone: "green", icon: "ready" },
    { label: "Pendientes", value: pending, tone: "orange", icon: "urgent" },
  ];

  return (
    <section className="rd-metrics" aria-label="Indicadores de la solicitud">
      {metrics.map((metric) => (
        <div className="rd-stat" key={metric.label}>
          <CompactKpiCard Icon={Icon} {...metric} />
        </div>
      ))}
      <div className="rd-stat rd-progress" data-tone={tone}>
        <span>Avance</span>
        <div className="rd-progress-value">
          <progress max={100} value={progress} aria-label="Avance operativo" />
          <strong>{progress}%</strong>
        </div>
      </div>
    </section>
  );
}

export function RecordDetailTile({ Icon, icon, label, children, helper = null }) {
  return (
    <div className="rd-tile">
      <span className="md-icon" data-tone="blue"><Icon name={icon} /></span>
      <div className="rd-tile-content">
        <span className="rd-label">{label}</span>
        <div className="rd-tile-value">{children}</div>
        {helper && <small>{helper}</small>}
      </div>
    </div>
  );
}

export function RecordDetailCrossLink({ Icon, icon, title, description, onClick }) {
  return (
    <button className="rd-related-link" type="button" onClick={onClick}>
      <span className="md-icon" data-tone="blue"><Icon name={icon} /></span>
      <span className="rd-related-copy">
        <strong>{title}</strong>
        {description && <small>{description}</small>}
      </span>
      <DashboardArrow direction="chevron" />
    </button>
  );
}

export function RecordDetailActions({ label, children }) {
  const id = useId();
  const trigger = useRef(null);
  const popover = useRef(null);
  const positionListeners = useRef(null);

  useEffect(() => () => positionListeners.current?.abort(), []);

  function positionActions(event) {
    positionListeners.current?.abort();
    if (event.newState !== "open" || !trigger.current) return;
    const { top, bottom, right } = trigger.current.getBoundingClientRect();
    const spaceBelow = document.documentElement.clientHeight - bottom;
    const openUp = spaceBelow < 200 && top > spaceBelow;
    const menu = event.currentTarget;
    menu.style.setProperty("--rd-actions-top", openUp ? "auto" : `${bottom + 4}px`);
    menu.style.setProperty("--rd-actions-bottom", openUp ? `${document.documentElement.clientHeight - top + 4}px` : "auto");
    menu.style.setProperty("--rd-actions-right", `${Math.max(8, document.documentElement.clientWidth - right)}px`);
    menu.style.setProperty("--rd-actions-height", `${Math.max(44, (openUp ? top : spaceBelow) - 12)}px`);

    const listeners = new AbortController();
    positionListeners.current = listeners;
    window.addEventListener("scroll", (scrollEvent) => {
      if (!(scrollEvent.target instanceof Node) || !menu.contains(scrollEvent.target)) closeActions();
    }, { capture: true, signal: listeners.signal });
    window.addEventListener("resize", closeActions, { signal: listeners.signal });
  }

  function closeActions() {
    popover.current?.hidePopover();
  }

  return (
    <>
      <button ref={trigger} type="button" className="md-button rd-actions-trigger"
        popoverTarget={id} aria-label={label} title="Más acciones">
        <span aria-hidden="true">•••</span>
      </button>
      <div ref={popover} id={id} popover="auto" className="rd-actions-popover"
        role="group" aria-label={label} onBeforeToggle={positionActions}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("[data-close-actions]")) closeActions();
        }}>
        {children}
      </div>
    </>
  );
}
