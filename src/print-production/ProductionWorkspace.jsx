import { useEffect, useState } from "react";
import PrintProduction from "./PrintProduction";
import ProductionFrame from "./ProductionFrame";
import { subscribeProduction } from "./service";
import { GROUP_SOURCES, LIBRARY_VIEWS, PRODUCTION_VIEWS, readStoredView, storeView } from "./views";

const CORE_SOURCES = [...GROUP_SOURCES.core, "settings"];

// Escucha un grupo de fuentes solo mientras está activo; los datos recibidos quedan en caché
// y los errores del grupo se descartan al salir de su vista.
function useGroup({ active, group, isAdmin, retry, onData, onError, onLeave }) {
  useEffect(() => {
    if (!active) return undefined;
    const unsubscribe = subscribeProduction({ isAdmin, groups: [group], onData, onError });
    return () => {
      unsubscribe();
      onLeave(group);
    };
  }, [active, group, isAdmin, retry]); // eslint-disable-line react-hooks/exhaustive-deps
}

export default function ProductionWorkspace(props) {
  const { isAdmin, user, reportAllowed } = props;
  const storageKey = `printshop.production.view.${user?.uid || "anon"}`;
  const [view, setViewState] = useState(() => readStoredView(storageKey, reportAllowed !== false));
  const [retries, setRetries] = useState({ core: 0, library: 0, agents: 0 });
  const [errors, setErrors] = useState({});
  const [data, setData] = useState({});
  const onData = (name, value) => {
    setData((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: null }));
  };
  const onError = (name, error) => setErrors((current) => ({ ...current, [name]: error.message }));
  const onLeave = (group) => setErrors((current) => {
    const next = { ...current };
    for (const name of GROUP_SOURCES[group]) next[name] = null;
    return next;
  });
  const libraryActive = LIBRARY_VIEWS.includes(view);
  const agentsActive = isAdmin && view === "settings";

  useGroup({ active: true, group: "core", isAdmin, retry: retries.core, onData, onError, onLeave });
  useGroup({ active: libraryActive, group: "library", isAdmin, retry: retries.library, onData, onError, onLeave });
  useGroup({ active: agentsActive, group: "agents", isAdmin, retry: retries.agents, onData, onError, onLeave });

  function setView(next) {
    if (!PRODUCTION_VIEWS.includes(next)) return;
    setViewState(next);
    storeView(storageKey, next);
  }

  const groupError = (group) => GROUP_SOURCES[group].map((name) => errors[name]).find(Boolean);
  const retryGroup = (group) => {
    setErrors((current) => {
      const next = { ...current };
      for (const name of GROUP_SOURCES[group]) next[name] = null;
      return next;
    });
    setRetries((current) => ({ ...current, [group]: current[group] + 1 }));
  };

  // Solo la cola (core) bloquea el Gestor; Materiales, Plantillas y Configuración fallan dentro de su vista.
  const coreFailure = CORE_SOURCES.map((name) => errors[name]).find(Boolean);
  if (coreFailure) {
    return <ProductionFrame shell={props.shell}>
      <section role="alert" className="message-box">
        <p>No se pudo cargar la información del Gestor. {coreFailure}</p>
        <button type="button" onClick={() => retryGroup("core")}>Volver a conectar</button>
      </section>
    </ProductionFrame>;
  }
  if (!data.jobs || !data.settings || !data.printers) {
    return <ProductionFrame shell={props.shell}>
      <p role="status" className="message-box">Cargando trabajos y equipos de Imprenta…</p>
    </ProductionFrame>;
  }
  return <PrintProduction
    {...props}
    {...data}
    view={view}
    onViewChange={setView}
    agents={data.agents || []}
    materials={data.materials || []}
    productionTemplates={data.productionTemplates || []}
    libraryReady={!libraryActive || Boolean(data.materials && data.productionTemplates)}
    agentsReady={!agentsActive || Boolean(data.agents)}
    libraryError={libraryActive ? groupError("library") : undefined}
    agentsError={agentsActive ? groupError("agents") : undefined}
    onRetryLibrary={() => retryGroup("library")}
    onRetryAgents={() => retryGroup("agents")}
  />;
}
