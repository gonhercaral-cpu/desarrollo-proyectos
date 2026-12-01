import { useEffect, useRef, useState } from "react";
import ActiveClassroomIcon from "./ActiveClassroomIcon";
import ModuleHeader from "../../components/ModuleHeader";
export function ClassroomHeader({ title, subtitle, children }) {
  return <ModuleHeader icon={<img className="ac-institutional-icon" src="/active-classroom-icon.png" alt="Active Classroom" />} kicker="Active Classroom" title={title} subtitle={subtitle}>{children}</ModuleHeader>;
}
// Metrics with `onSelect` become real filters; `active` marks the one currently applied.
export function ClassroomMetrics({ items }) {
  return <div className="ac-console-metrics ac-ux-metrics">{items.map(({ title, value, detail, icon = "folder", tone = "blue", onSelect, active = false }) => {
    const content = <><span className={`ac-metric-icon is-${tone}`}><ActiveClassroomIcon name={icon} size={30} /></span><div><strong>{title}</strong><b>{value}</b><small>{detail}</small></div></>;
    return onSelect
      ? <button type="button" key={title} className={`ac-ux-metric is-actionable ${active ? "is-active" : ""}`} aria-pressed={active} onClick={onSelect}>{content}</button>
      : <article key={title} className="ac-ux-metric">{content}</article>;
  })}</div>;
}
// Contextual menu for secondary actions; closes after choosing an action or clicking outside.
export function ActionMenu({ label, className = "", children }) {
  const host = useRef(null);
  useEffect(() => {
    const close = event => { if (host.current?.open && !host.current.contains(event.target)) host.current.open = false; };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  return <details ref={host} className={`ac-card-menu ac-action-menu ${className}`} onClick={event => event.stopPropagation()}><summary aria-label={label}><ActiveClassroomIcon name="more" /></summary><div className="ac-action-menu-items" onClick={event => { if (event.target.closest("button")) host.current.open = false; }}>{children}</div></details>;
}
export function ClassroomInspector({ title = "Inspector", children, collapsible = false, onCollapsedChange }) {
  const host = useRef(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const schedule = window.requestAnimationFrame?.bind(window) || (callback => window.setTimeout(callback, 0)); const cancel = window.cancelAnimationFrame?.bind(window) || window.clearTimeout.bind(window);
    let frame; const adjust = () => { cancel(frame); frame = schedule(() => { if (!host.current) return; const available = Math.max(140, window.innerHeight - Math.max(18, host.current.getBoundingClientRect().top) - 20); host.current.style.setProperty("--ac-inspector-available", `${available}px`); }); };
    adjust(); window.addEventListener("resize", adjust); window.addEventListener("scroll", adjust, true);
    return () => { cancel(frame); window.removeEventListener("resize", adjust); window.removeEventListener("scroll", adjust, true); };
  }, []);
  function toggle() { const next = !collapsed; setCollapsed(next); onCollapsedChange?.(next); }
  return <aside ref={host} className={`ac-console-inspector ${collapsed ? "is-collapsed" : ""}`}><header><h2>{title}</h2>{collapsible ? <button type="button" className="ac-inspector-toggle" aria-expanded={!collapsed} aria-label={collapsed ? "Mostrar inspector" : "Contraer inspector"} onClick={toggle}><ActiveClassroomIcon name="panel" /></button> : <ActiveClassroomIcon name="info" />}</header>{!collapsed && children}</aside>;
}
