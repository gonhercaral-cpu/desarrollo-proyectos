import "../module-dashboard/ModuleDashboard.css";
import { createContext, useCallback, useContext, useId, useState } from "react";
import {
  ActivityTimeline,
  CompactDataTable,
  DashboardError,
  DashboardItems,
  DashboardPanel,
  EmptyState,
  KpiStrip,
  LoadingSkeleton,
  ModuleHeader,
  ModuleNavigation,
  QuickActions,
  SegmentedTabs,
} from "../module-dashboard/ModuleDashboard";
import { AnalyticsDashboard } from "../module-dashboard/AnalyticsDashboard";
import {
  analyticsCategories,
  buildPrintshopAnalytics,
  CERTIFICATE_QUICK_RANGES,
} from "../../services/printshopDashboardAnalytics";

const extraIcons = {
  analytics: <><path d="M5 19v-5m5 5V9m5 10V5m5 14V3" /><path d="M3 21h19" /></>,
  books: <><path d="M12 6c-2.8-2.3-6.2-2.5-9-1.5V19c2.8-1 6.2-.8 9 1.5 2.8-2.3 6.2-2.5 9-1.5V4.5c-2.8-1-6.2-.8-9 1.5Z" /><path d="M12 6v14" /></>,
  play: <path d="M6 4.5 20 12 6 19.5v-15ZM10 9v6" />,
  settings: <><path d="M10 2h4l.6 2.4 1.7 1 2.4-.7 2 3.5-1.8 1.7v2l1.8 1.8-2 3.4-2.4-.7-1.7 1L14 20h-4l-.6-2.6-1.7-1-2.4.7-2-3.4 1.8-1.8v-2L3.3 8.2l2-3.5 2.4.7 1.7-1L10 2Z" /><circle cx="12" cy="11" r="3" /></>,
  layers: <><path d="m12 3 10 5-10 5L2 8l10-5Z" /><path d="m2 12 10 5 10-5M2 16l10 5 10-5" /></>,
};

const IconContext = createContext(null);

function HomeIcon({ name }) {
  const renderBaseIcon = useContext(IconContext);
  if (!Object.hasOwn(extraIcons, name)) return renderBaseIcon(name);
  return (
    <svg className="printshop-svg-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {extraIcons[name]}
    </svg>
  );
}

function OperationalPanel({ Icon, groups, variant, summaryId = null }) {
  const [activeKey, setActiveKey] = useState(null);
  const id = useId();
  const current = groups.find((group) => group.key === activeKey) || groups[0];
  const isWork = variant === "work";
  if (!current) return null;

  const options = groups.map((group) => ({
    key: group.key,
    label: group.count == null ? group.label : `${group.label} (${group.count})`,
    icon: isWork ? group.icon : undefined,
  }));

  return (
    <DashboardPanel
      Icon={Icon}
      icon={isWork ? "layers" : "alert"}
      title={isWork ? "Trabajo actual" : "Atención inmediata"}
      description={isWork ? "Solicitudes, producción y entregas en curso." : "Elementos que requieren acción."}
      action={isWork && summaryId && (
        <a className="md-summary" href={`#${summaryId}`}><Icon name="analytics" />Resumen operativo</a>
      )}
      footer={current.footer}
    >
      <SegmentedTabs
        Icon={Icon}
        id={id}
        items={options}
        activeKey={current.key}
        onSelect={setActiveKey}
        label={isWork ? "Trabajo actual" : "Atención inmediata"}
        variant={isWork ? "buttons" : "underline"}
      />
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${current.key}`}>
        {current.loading ? (
          <LoadingSkeleton />
        ) : current.error ? (
          <DashboardError message={current.error} onRetry={current.onRetry} />
        ) : !current.rows.length ? (
          <EmptyState>{current.empty || (isWork ? "Sin trabajos en esta vista." : "Sin alertas en esta categoría.")}</EmptyState>
        ) : isWork ? (
          <CompactDataTable columns={current.columns} rows={current.rows} label={current.label} />
        ) : (
          <DashboardItems Icon={Icon} rows={current.rows} />
        )}
      </div>
    </DashboardPanel>
  );
}

export default function PrintshopHome({
  Icon,
  tabs,
  activeSection,
  onNavigate,
  onNewRequest,
  onOpenCertificateTool = null,
  onSearch,
  metrics,
  work,
  alerts,
  activity,
  analytics,
}) {
  const summaryId = useId();
  const analyticsData = analytics.data;
  const loadCategory = useCallback((category, filters) => buildPrintshopAnalytics(category, analyticsData, filters), [analyticsData]);
  const actions = [
    ...(onNewRequest ? [{ icon: "plus", label: "Nueva solicitud", primary: true, onClick: onNewRequest }] : []),
    { icon: "play", label: "Ver producción", onClick: () => onNavigate("batches") },
    { icon: "inventory", label: "Inventario", onClick: () => onNavigate("inventory") },
    ...(onOpenCertificateTool ? [
      { icon: "certificates", label: "Generar certificado individual", onClick: () => onOpenCertificateTool("individual") },
      { icon: "history", label: "Historial de certificados", onClick: () => onOpenCertificateTool("history") },
    ] : []),
  ];
  const categories = analyticsCategories.filter((category) => category.key !== "certificates" || analytics.canViewCertificates);

  return (
    <IconContext value={(name) => <Icon name={name} />}>
      <div className="module-dashboard printshop-home">
        <ModuleHeader
          Icon={HomeIcon}
          title="Imprenta"
          icon="printshop"
          description="Control de solicitudes, producción, inventario terminado e insumos para el trabajo diario de imprenta."
          search={{ label: "Buscar en Imprenta", placeholder: "Buscar folio, producto, insumo o certificado…", onSearch }}
          actions={[]}
        />
        <ModuleNavigation Icon={HomeIcon} label="Navegación de Imprenta" items={tabs} activeKey={activeSection} onSelect={onNavigate} />
        <div className="md-home-actions" role="group" aria-label="Acciones de Imprenta">
          <QuickActions Icon={HomeIcon} actions={actions} />
        </div>
        <KpiStrip Icon={HomeIcon} label="Indicadores operativos" metrics={metrics} />
        <div className="md-board">
          <OperationalPanel Icon={HomeIcon} groups={work} variant="work" summaryId={categories.length ? summaryId : undefined} />
          <OperationalPanel Icon={HomeIcon} groups={alerts} variant="alerts" />
          <DashboardPanel Icon={HomeIcon} icon="today" title="Actividad reciente" description="Últimas acciones en el módulo." footer={activity.footer}>
            <ActivityTimeline Icon={HomeIcon} rows={activity.rows} loading={activity.loading} error={activity.error} onRetry={activity.onRetry} />
          </DashboardPanel>
        </div>
        <AnalyticsDashboard
          Icon={HomeIcon}
          elementId={summaryId}
          title="Estadísticas y análisis"
          description="Análisis de certificados, libros, producción e insumos."
          categories={categories}
          ranges={CERTIFICATE_QUICK_RANGES}
          getData={loadCategory}
          loading={analytics.loading}
          error={analytics.error}
          onRetry={analytics.onRetry}
        />
      </div>
    </IconContext>
  );
}
