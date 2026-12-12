import { useMemo } from "react";
import { PrintshopRequestsShell } from "../components/printshop/PrintshopRequests";

const CLOUD_PATH = "M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5 4.5 4.5 0 0 1 17.5 18H7Z";

function withCloudIcon(ModuleIcon) {
  return function FrameIcon({ name }) {
    if (name !== "cloud") return <ModuleIcon name={name} />;
    return <svg className="printshop-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={CLOUD_PATH} />
    </svg>;
  };
}

// Encabezado y navegación compartidos de Imprenta; las acciones se muestran una sola vez.
// `onSearch` debe ser estable: el buscador recalcula resultados cuando cambia.
export default function ProductionFrame({ shell, actions = [], onSearch, children }) {
  const FrameIcon = useMemo(() => withCloudIcon(shell.Icon), [shell.Icon]);
  return <PrintshopRequestsShell
    Icon={FrameIcon}
    tabs={shell.tabs}
    activeSection="production"
    onNavigate={shell.onNavigate}
    onSearch={onSearch || noResults}
    searchPlaceholder="Buscar trabajo, impresora, material o plantilla…"
    headerActions={actions}
  >
    {children}
  </PrintshopRequestsShell>;
}

function noResults() {
  return [];
}
