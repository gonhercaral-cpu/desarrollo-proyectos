import { KpiStrip } from "../../components/module-dashboard/ModuleDashboard";
import { useEffect, useMemo, useRef, useState } from "react";
import AccessCenterIcon from "./AccessCenterIcons";
import {
  EDITORIAL_MODULE_ID,
  PROJECTS_MODULE_ID,
  buildHistoryServiceFilters,
  formatAuditResultLabel,
  formatAuditResultTone,
  formatIsoDateTime,
  formatPermissionValueLabel,
  formatPermissionValueTone,
  isPrivilegedRole,
  mergeHistoryPages,
  normalizeSearchText,
} from "../accessCenterModel";
import {
  classifyAccessCenterError,
  fetchAccessCenterHistory,
} from "../accessCenterService";

const EMPTY_PAGE_STATE = {
  queryKey: "",
  items: [],
  nextCursor: null,
  pagesLoaded: 0,
  initialError: null,
  loadingMore: false,
  loadMoreError: null,
  lastLoadMoreWasEmpty: false,
};

export default function HistoryTab({
  modules,
  modulesById,
  collaborators = [],
  collaboratorsByUid,
  initialHistory = [],
  initialUid = "all",
  initialModuleId = "all",
  refreshKey = 0,
  onOpenCollaborator,
  onSummaryChange,
}) {
  const [moduleFilter, setModuleFilter] = useState(initialModuleId);
  const [uidFilter, setUidFilter] = useState(initialUid || "all");
  const [actorFilter, setActorFilter] = useState("all");
  const [sinceDate, setSinceDate] = useState("");
  const [untilDate, setUntilDate] = useState("");

  const [searchTerm, setSearchTerm] = useState("");
  const [resultFilter, setResultFilter] = useState("all");
  const [originFilter, setOriginFilter] = useState("all");
  const [retryNonce, setRetryNonce] = useState(0);

  const [pageState, setPageState] = useState(EMPTY_PAGE_STATE);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const onSummaryChangeRef = useRef(onSummaryChange);

  useEffect(() => {
    onSummaryChangeRef.current = onSummaryChange;
  }, [onSummaryChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const serviceQuery = useMemo(
    () =>
      buildHistoryServiceFilters({
        uid: uidFilter,
        moduleId: moduleFilter,
        actorUid: actorFilter,
        sinceDate,
        untilDate,
      }),
    [uidFilter, moduleFilter, actorFilter, sinceDate, untilDate]
  );

  const { filters: serviceFilters, dateRangeError } = serviceQuery;
  const hasServerFilters = Object.keys(serviceFilters).length > 0;

  const queryKey = useMemo(
    () =>
      JSON.stringify({
        filters: serviceFilters,
        refreshKey,
        retryNonce,
      }),
    [serviceFilters, refreshKey, retryNonce]
  );

  const loadingInitial = !dateRangeError && pageState.queryKey !== queryKey;

  useEffect(() => {
    if (dateRangeError) return undefined;

    let active = true;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    fetchAccessCenterHistory({ filters: serviceFilters })
      .then((result) => {
        if (!active || !mountedRef.current || requestId !== requestIdRef.current) return;
        setPageState({
          queryKey,
          items: result.history,
          nextCursor: result.nextCursor,
          pagesLoaded: 1,
          initialError: null,
          loadingMore: false,
          loadMoreError: null,
          lastLoadMoreWasEmpty: false,
        });
        if (!hasServerFilters && typeof onSummaryChangeRef.current === "function") {
          onSummaryChangeRef.current({
            count: result.history.length,
            hasMore: Boolean(result.nextCursor),
          });
        }
      })
      .catch((error) => {
        if (!active || !mountedRef.current || requestId !== requestIdRef.current) return;
        setPageState({
          queryKey,
          items: [],
          nextCursor: null,
          pagesLoaded: 0,
          initialError: classifyAccessCenterError(
            error,
            "No se pudo consultar el historial de auditoría desde el servidor.",
            { context: "history" }
          ),
          loadingMore: false,
          loadMoreError: null,
          lastLoadMoreWasEmpty: false,
        });
      });

    return () => {
      active = false;
    };
  }, [dateRangeError, hasServerFilters, queryKey, serviceFilters]);

  const collaboratorOptions = useMemo(() => {
    const nameCounts = new Map();
    collaborators.forEach((user) => {
      const normalized = normalizeSearchText(user.name);
      nameCounts.set(normalized, (nameCounts.get(normalized) || 0) + 1);
    });

    const optionsByUid = new Map();
    collaborators.forEach((user) => {
      const duplicateName = (nameCounts.get(normalizeSearchText(user.name)) || 0) > 1;
      const suffix = duplicateName ? (user.email || user.uid) : "";
      optionsByUid.set(user.uid, {
        uid: user.uid,
        label: suffix ? `${user.name} (${suffix})` : user.name,
      });
    });

    [...initialHistory, ...pageState.items].forEach((entry) => {
      if (!entry.uid || optionsByUid.has(entry.uid)) return;
      optionsByUid.set(entry.uid, {
        uid: entry.uid,
        label: entry.collaboratorName || entry.uid,
      });
    });

    if (uidFilter !== "all" && !optionsByUid.has(uidFilter)) {
      optionsByUid.set(uidFilter, {
        uid: uidFilter,
        label: uidFilter,
      });
    }

    return Array.from(optionsByUid.values()).sort((a, b) =>
      a.label.localeCompare(b.label, "es", { sensitivity: "base" })
    );
  }, [collaborators, initialHistory, pageState.items, uidFilter]);

  const actorOptions = useMemo(() => {
    const optionsByUid = new Map();

    collaborators.forEach((user) => {
      if (!isPrivilegedRole(user.role)) return;
      optionsByUid.set(user.uid, {
        uid: user.uid,
        label: user.name,
      });
    });

    [...initialHistory, ...pageState.items].forEach((entry) => {
      if (!entry.actorUid || optionsByUid.has(entry.actorUid)) return;
      optionsByUid.set(entry.actorUid, {
        uid: entry.actorUid,
        label: entry.actorName || entry.actorUid,
      });
    });

    if (actorFilter !== "all" && !optionsByUid.has(actorFilter)) {
      optionsByUid.set(actorFilter, {
        uid: actorFilter,
        label: actorFilter,
      });
    }

    return Array.from(optionsByUid.values()).sort((a, b) =>
      a.label.localeCompare(b.label, "es", { sensitivity: "base" })
    );
  }, [collaborators, initialHistory, pageState.items, actorFilter]);

  const loadedHistory = useMemo(
    () => (dateRangeError ? [] : pageState.items),
    [dateRangeError, pageState.items]
  );

  const distinctResults = useMemo(() => {
    const values = new Set();
    loadedHistory.forEach((entry) => {
      if (entry.result) values.add(entry.result);
    });
    if (resultFilter !== "all") values.add(resultFilter);
    return Array.from(values).sort();
  }, [loadedHistory, resultFilter]);

  const distinctOrigins = useMemo(() => {
    const values = new Set();
    loadedHistory.forEach((entry) => {
      if (entry.origin) values.add(entry.origin);
    });
    if (originFilter !== "all") values.add(originFilter);
    return Array.from(values).sort();
  }, [loadedHistory, originFilter]);

  const filteredHistory = useMemo(() => {
    const term = normalizeSearchText(searchTerm);

    return loadedHistory.filter((entry) => {
      if (resultFilter !== "all" && entry.result !== resultFilter) return false;
      if (originFilter !== "all" && entry.origin !== originFilter) return false;

      if (term) {
        const mod = modulesById.get(entry.moduleId);
        const perm = mod?.permissions?.find((item) => item.key === entry.key);
        const haystack = normalizeSearchText(
          [
            entry.collaboratorName,
            entry.uid,
            entry.actorName,
            entry.actorUid,
            entry.moduleId,
            entry.projectName,
            entry.projectId,
            mod?.label,
            entry.key,
            perm?.label,
            entry.origin,
            entry.result,
          ].join(" ")
        );
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [loadedHistory, modulesById, searchTerm, resultFilter, originFilter]);

  const hasLocalFilters =
    Boolean(searchTerm.trim()) ||
    resultFilter !== "all" ||
    originFilter !== "all";

  const hasAnyFilters =
    hasServerFilters ||
    Boolean(sinceDate) ||
    Boolean(untilDate) ||
    hasLocalFilters;

  const hasMore = !dateRangeError && !loadingInitial && Boolean(pageState.nextCursor);

  function clearFilters() {
    setModuleFilter("all");
    setUidFilter("all");
    setActorFilter("all");
    setSinceDate("");
    setUntilDate("");
    setSearchTerm("");
    setResultFilter("all");
    setOriginFilter("all");
  }

  function handleReloadHistory() {
    if (dateRangeError) return;
    setRetryNonce((value) => value + 1);
  }

  async function handleLoadMore() {
    if (dateRangeError || loadingInitial || pageState.loadingMore || !pageState.nextCursor) {
      return;
    }

    const cursorToLoad = pageState.nextCursor;
    const targetQueryKey = queryKey;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    setPageState((current) => ({
      ...current,
      loadingMore: true,
      loadMoreError: null,
    }));

    try {
      const result = await fetchAccessCenterHistory({
        cursor: cursorToLoad,
        filters: serviceFilters,
      });

      if (!mountedRef.current || requestId !== requestIdRef.current) return;

      const merged = mergeHistoryPages(pageState.items, result.history);
      const addedCount = merged.length - pageState.items.length;
      const nextHasMore = Boolean(result.nextCursor);

      setPageState((current) => {
        if (current.queryKey !== targetQueryKey) return current;
        const safeMerged = mergeHistoryPages(current.items, result.history);
        return {
          ...current,
          items: safeMerged,
          nextCursor: result.nextCursor,
          pagesLoaded: current.pagesLoaded + 1,
          loadingMore: false,
          loadMoreError: null,
          lastLoadMoreWasEmpty: addedCount === 0 && nextHasMore,
        };
      });

      if (!hasServerFilters && typeof onSummaryChangeRef.current === "function") {
        onSummaryChangeRef.current({
          count: merged.length,
          hasMore: nextHasMore,
        });
      }
    } catch (error) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      setPageState((current) => {
        if (current.queryKey !== targetQueryKey) return current;
        return {
          ...current,
          loadingMore: false,
          loadMoreError: classifyAccessCenterError(
            error,
            "No se pudieron cargar más registros del historial.",
            { context: "history" }
          ),
        };
      });
    }
  }

  const counterLabel = useMemo(() => {
    if (dateRangeError) return "Periodo inválido";
    if (loadingInitial && loadedHistory.length === 0) return "Consultando...";
    if (pageState.initialError) return "Error de consulta";
    if (hasLocalFilters) {
      return `${filteredHistory.length} visibles de ${loadedHistory.length} cargados${
        hasMore ? " +" : ""
      }`;
    }
    return `${loadedHistory.length} ${
      loadedHistory.length === 1 ? "registro cargado" : "registros cargados"
    }${hasMore ? " · más disponibles" : ""}`;
  }, [
    dateRangeError,
    loadingInitial,
    loadedHistory.length,
    pageState.initialError,
    hasLocalFilters,
    filteredHistory.length,
    hasMore,
  ]);

  return (
    <section className="acx-section-card acx-history-card">
      <header className="acx-section-header">
        <div>
          <h2>Historial de cambios y auditoría</h2>
          <p>
            Consulta los valores anteriores, los cambios aplicados y su resultado.
          </p>
        </div>

        <button
          type="button"
          className="acx-btn acx-btn-ghost"
          disabled={loadingInitial || pageState.loadingMore || Boolean(dateRangeError)}
          onClick={handleReloadHistory}
        >
          <AccessCenterIcon
            name="refresh"
            size={14}
            className={loadingInitial ? "acx-spin" : ""}
          />
          {loadingInitial ? "Consultando..." : "Recargar historial"}
        </button>
      </header>

      <KpiStrip Icon={AccessCenterIcon} label="Actividad de auditoría cargada" metrics={[
        { label: "Registros cargados", value: loadedHistory.length, icon: "history", context: hasMore ? "Hay más registros disponibles" : "Consulta actual" },
        { label: "Coincidencias", value: filteredHistory.length, icon: "search", tone: "green", context: "Según los filtros actuales" },
        { label: "Módulos con actividad", value: new Set(loadedHistory.map((entry) => entry.moduleId).filter(Boolean)).size, icon: "layers", tone: "purple", context: "En los registros cargados" },
        { label: "Responsables", value: new Set(loadedHistory.map((entry) => entry.actorUid).filter(Boolean)).size, icon: "users", tone: "amber", context: "En los registros cargados" },
      ]} />

      <div className="acx-filters-bar acx-history-filters">
        <div className="acx-history-filters-row">
          <select
            aria-label="Filtrar historial por módulo"
            value={moduleFilter}
            onChange={(event) => setModuleFilter(event.target.value)}
          >
            <option value="all">Todos los módulos</option>
            <option value={EDITORIAL_MODULE_ID}>Editor Editorial</option>
            <option value={PROJECTS_MODULE_ID}>Desarrollo de Proyectos</option>
            {modules.map((mod) => (
              <option key={mod.id} value={mod.id}>
                {mod.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar historial por colaborador"
            value={uidFilter}
            onChange={(event) => setUidFilter(event.target.value)}
          >
            <option value="all">Todos los colaboradores</option>
            {collaboratorOptions.map((item) => (
              <option key={item.uid} value={item.uid}>
                {item.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar historial por responsable"
            value={actorFilter}
            onChange={(event) => setActorFilter(event.target.value)}
          >
            <option value="all">Todos los responsables</option>
            {actorOptions.map((item) => (
              <option key={item.uid} value={item.uid}>
                {item.label}
              </option>
            ))}
          </select>

          <label className="acx-date-field">
            <span>Desde</span>
            <input
              type="date"
              value={sinceDate}
              max={untilDate || undefined}
              onChange={(event) => setSinceDate(event.target.value)}
              aria-label="Filtrar historial desde fecha"
            />
          </label>

          <label className="acx-date-field">
            <span>Hasta</span>
            <input
              type="date"
              value={untilDate}
              min={sinceDate || undefined}
              onChange={(event) => setUntilDate(event.target.value)}
              aria-label="Filtrar historial hasta fecha"
            />
          </label>
        </div>

        <div className="acx-history-filters-row">
          <label className="acx-search-field">
            <AccessCenterIcon name="search" size={16} />
            <input
              type="search"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Refinar registros cargados por permiso, clave, colaborador u origen..."
              aria-label="Buscar en los registros cargados del historial"
            />
          </label>

          <select
            aria-label="Filtrar historial por resultado"
            value={resultFilter}
            onChange={(event) => setResultFilter(event.target.value)}
          >
            <option value="all">Todos los resultados</option>
            {distinctResults.map((result) => (
              <option key={result} value={result}>
                {formatAuditResultLabel(result)}
              </option>
            ))}
          </select>

          {distinctOrigins.length > 0 && (
            <select
              aria-label="Filtrar historial por origen"
              value={originFilter}
              onChange={(event) => setOriginFilter(event.target.value)}
            >
              <option value="all">Todos los orígenes</option>
              {distinctOrigins.map((origin) => (
                <option key={origin} value={origin}>
                  {origin}
                </option>
              ))}
            </select>
          )}

          {hasAnyFilters && (
            <button type="button" className="acx-btn acx-btn-ghost" onClick={clearFilters}>
              Limpiar filtros
            </button>
          )}

          <span className="acx-filter-count">{counterLabel}</span>
        </div>
      </div>

      {dateRangeError && (
        <div className="acx-callout is-warning" role="alert">
          <AccessCenterIcon name="alert" size={18} />
          <div className="acx-callout-grow">
            <strong>Periodo de fechas inválido</strong>
            <p>{dateRangeError}</p>
          </div>
        </div>
      )}

      {!dateRangeError && loadingInitial && filteredHistory.length === 0 ? (
        <div className="acx-empty-box" aria-busy="true">
          <div className="acx-spinner" aria-hidden="true" />
          <h3>Cargando historial de auditoría...</h3>
          <p>Consultando los registros persistentes en el servidor.</p>
        </div>
      ) : !dateRangeError && pageState.initialError ? (
        <div className="acx-empty-box" role="alert">
          <AccessCenterIcon name="alert" size={30} className="acx-error-icon" />
          <h3>{pageState.initialError.title}</h3>
          <p>{pageState.initialError.message}</p>
          <div className="acx-history-empty-actions">
            <button
              type="button"
              className="acx-btn acx-btn-primary"
              onClick={handleReloadHistory}
            >
              <AccessCenterIcon name="refresh" size={15} />
              Reintentar consulta
            </button>
            {hasAnyFilters && (
              <button type="button" className="acx-btn acx-btn-outline" onClick={clearFilters}>
                Limpiar filtros
              </button>
            )}
          </div>
        </div>
      ) : !dateRangeError && !loadingInitial && filteredHistory.length === 0 ? (
        <div className="acx-empty-box">
          <AccessCenterIcon name="history" size={28} />
          <h3>
            {loadedHistory.length === 0
              ? hasMore
                ? "Sin coincidencias en los tramos consultados"
                : hasServerFilters
                  ? "Sin registros para estos filtros"
                  : "Sin registros de auditoría"
              : "Sin coincidencias en los registros cargados"}
          </h3>
          <p>
            {loadedHistory.length === 0
              ? hasMore
                ? "No se encontraron eventos que coincidan con los filtros en el tramo consultado, pero aún hay registros anteriores en el servidor."
                : hasServerFilters
                  ? "No existen registros persistentes que coincidan con los filtros seleccionados."
                  : "Los cambios confirmados y eventos relevantes aparecerán aquí automáticamente."
              : hasMore
                ? "Ninguno de los registros cargados coincide con la búsqueda local. Puedes cargar más registros o ajustar los filtros."
                : "No hay eventos que coincidan con los filtros seleccionados."}
          </p>

          {pageState.loadMoreError && (
            <div className="acx-callout is-danger acx-history-inline-error" role="alert">
              <AccessCenterIcon name="alert" size={18} />
              <div className="acx-callout-grow">
                <strong>{pageState.loadMoreError.title}</strong>
                <p>{pageState.loadMoreError.message}</p>
              </div>
            </div>
          )}

          <div className="acx-history-empty-actions">
            {hasMore && pageState.loadMoreError?.kind !== "cursor-expired" && (
              <button
                type="button"
                className="acx-btn acx-btn-primary"
                disabled={pageState.loadingMore}
                onClick={() => void handleLoadMore()}
              >
                <AccessCenterIcon
                  name="refresh"
                  size={15}
                  className={pageState.loadingMore ? "acx-spin" : ""}
                />
                {pageState.loadingMore
                  ? "Buscando en registros anteriores..."
                  : pageState.loadMoreError
                    ? "Reintentar cargar más"
                    : "Cargar más registros"}
              </button>
            )}

            {pageState.loadMoreError?.kind === "cursor-expired" && (
              <button
                type="button"
                className="acx-btn acx-btn-primary"
                onClick={handleReloadHistory}
              >
                <AccessCenterIcon name="refresh" size={15} />
                Reiniciar consulta
              </button>
            )}

            {hasAnyFilters && (
              <button type="button" className="acx-btn acx-btn-outline" onClick={clearFilters}>
                Restablecer filtros
              </button>
            )}
          </div>
        </div>
      ) : !dateRangeError ? (
        <>
          {loadingInitial && (
            <div className="acx-callout is-info" role="status" aria-busy="true">
              <AccessCenterIcon name="refresh" size={16} className="acx-spin" />
              <div className="acx-callout-grow">
                <p>Actualizando historial con los filtros seleccionados...</p>
              </div>
            </div>
          )}

          <div className={`acx-table-shell ${loadingInitial ? "is-reloading" : ""}`}>
            <p className="acx-table-overflow-note">Desplaza horizontalmente para ver todas las columnas.</p>
            <div className="acx-table-scroll" tabIndex={0} role="region" aria-label="Historial desplazable">
              <table className="acx-history-table">
                <thead>
                  <tr>
                    <th scope="col">Fecha</th>
                    <th scope="col">Módulo</th>
                    <th scope="col">Colaborador</th>
                    <th scope="col">Permiso</th>
                    <th scope="col">Cambio</th>
                    <th scope="col">Responsable</th>
                    <th scope="col">Origen</th>
                    <th scope="col">Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistory.map((entry) => {
                    const mod = modulesById.get(entry.moduleId);
                    const perm = mod?.permissions?.find((item) => item.key === entry.key);
                    const hasCollaborator = collaboratorsByUid.has(entry.uid);

                    return (
                      <tr key={entry.id}>
                        <td className="acx-history-date">
                          <time
                            dateTime={entry.changedAt || undefined}
                            title={entry.changedAt || ""}
                          >
                            {formatIsoDateTime(entry.changedAt)}
                          </time>
                        </td>
                        <td>
                          <div className="acx-history-cell-stack">
                            <strong>{mod?.label || (entry.moduleId === EDITORIAL_MODULE_ID ? "Editor Editorial" : entry.moduleId === PROJECTS_MODULE_ID ? "Desarrollo de Proyectos" : entry.moduleId) || "—"}</strong>
                            {entry.moduleId && <small>{entry.moduleId}</small>}
                          </div>
                        </td>
                        <td>
                          {hasCollaborator ? (
                            <button
                              type="button"
                              className="acx-link-button"
                              onClick={() => onOpenCollaborator(entry.uid)}
                            >
                              {entry.collaboratorName}
                            </button>
                          ) : (
                            <span>{entry.collaboratorName}</span>
                          )}
                        </td>
                        <td>
                          <div className="acx-history-cell-stack">
                            <span>{perm?.label || entry.key || "—"}</span>
                            {entry.key && <small className="acx-mono">{entry.key}</small>}
                          </div>
                        </td>
                        <td>
                          <div className="acx-history-diff">
                            <span
                              className={`acx-value-chip is-${formatPermissionValueTone(entry.before)}`}
                            >
                              {formatPermissionValueLabel(entry.before)}
                            </span>
                            <span aria-hidden="true">→</span>
                            <span
                              className={`acx-value-chip is-${formatPermissionValueTone(entry.after)}`}
                            >
                              {formatPermissionValueLabel(entry.after)}
                            </span>
                          </div>
                        </td>
                        <td>{entry.actorName}</td>
                        <td>
                          <span className="acx-code-tag">{entry.origin || "—"}</span>
                        </td>
                        <td>
                          <span className={`acx-pill is-${formatAuditResultTone(entry.result)}`}>
                            {formatAuditResultLabel(entry.result)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <footer className="acx-history-footer">
            {pageState.loadMoreError && (
              <div className="acx-callout is-danger" role="alert">
                <AccessCenterIcon name="alert" size={18} />
                <div className="acx-callout-grow">
                  <strong>{pageState.loadMoreError.title}</strong>
                  <p>{pageState.loadMoreError.message}</p>
                  <div className="acx-callout-actions acx-history-empty-actions">
                    {pageState.loadMoreError.kind !== "cursor-expired" && hasMore && (
                      <button
                        type="button"
                        className="acx-btn acx-btn-primary"
                        disabled={pageState.loadingMore || loadingInitial}
                        onClick={() => void handleLoadMore()}
                      >
                        <AccessCenterIcon name="refresh" size={14} />
                        Reintentar cargar más
                      </button>
                    )}
                    <button
                      type="button"
                      className="acx-btn acx-btn-outline"
                      disabled={pageState.loadingMore || loadingInitial}
                      onClick={handleReloadHistory}
                    >
                      Reiniciar consulta
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="acx-history-footer-row">
              <div className="acx-history-footer-meta">
                <span>
                  Mostrando {filteredHistory.length} de {loadedHistory.length}{" "}
                  {loadedHistory.length === 1 ? "registro cargado" : "registros cargados"}
                  {pageState.pagesLoaded > 1 ? ` (${pageState.pagesLoaded} páginas)` : ""}
                  {!hasMore && !loadingInitial ? " · Fin del historial persistente." : "."}
                </span>
                {pageState.lastLoadMoreWasEmpty && hasMore && (
                  <small>
                    El último tramo consultado no tuvo coincidencias con los filtros; puedes seguir cargando registros anteriores.
                  </small>
                )}
              </div>

              {hasMore && (
                <button
                  type="button"
                  className="acx-btn acx-btn-outline"
                  disabled={pageState.loadingMore || loadingInitial}
                  onClick={() => void handleLoadMore()}
                >
                  <AccessCenterIcon
                    name="refresh"
                    size={14}
                    className={pageState.loadingMore ? "acx-spin" : ""}
                  />
                  {pageState.loadingMore ? "Cargando más..." : "Cargar más registros"}
                </button>
              )}
            </div>
          </footer>
        </>
      ) : null}
    </section>
  );
}
