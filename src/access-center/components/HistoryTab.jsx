import { useMemo, useState } from "react";
import AccessCenterIcon from "./AccessCenterIcons";
import {
  formatAuditResultLabel,
  formatAuditResultTone,
  formatIsoDateTime,
  formatPermissionValueLabel,
  formatPermissionValueTone,
  normalizeSearchText,
} from "../accessCenterModel";

export default function HistoryTab({
  history,
  modules,
  modulesById,
  collaboratorsByUid,
  onOpenCollaborator,
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [moduleFilter, setModuleFilter] = useState("all");
  const [resultFilter, setResultFilter] = useState("all");
  const [originFilter, setOriginFilter] = useState("all");

  const distinctResults = useMemo(() => {
    const values = new Set();
    history.forEach((entry) => {
      if (entry.result) values.add(entry.result);
    });
    return Array.from(values).sort();
  }, [history]);

  const distinctOrigins = useMemo(() => {
    const values = new Set();
    history.forEach((entry) => {
      if (entry.origin) values.add(entry.origin);
    });
    return Array.from(values).sort();
  }, [history]);

  const filteredHistory = useMemo(() => {
    const term = normalizeSearchText(searchTerm);

    return history.filter((entry) => {
      if (moduleFilter !== "all" && entry.moduleId !== moduleFilter) return false;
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
  }, [history, modulesById, searchTerm, moduleFilter, resultFilter, originFilter]);

  const hasFilters =
    Boolean(searchTerm.trim()) ||
    moduleFilter !== "all" ||
    resultFilter !== "all" ||
    originFilter !== "all";

  function clearFilters() {
    setSearchTerm("");
    setModuleFilter("all");
    setResultFilter("all");
    setOriginFilter("all");
  }

  return (
    <section className="acx-section-card acx-history-card">
      <header className="acx-section-header">
        <div>
          <h2>Historial de cambios y auditoría</h2>
          <p>
            Bitácora transaccional registrada por el backend, incluyendo modificaciones aplicadas e intentos relevantes.
          </p>
        </div>
      </header>

      <div className="acx-filters-bar">
        <label className="acx-search-field">
          <AccessCenterIcon name="search" size={16} />
          <input
            type="search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar colaborador, administrador, permiso u origen..."
            aria-label="Buscar en el historial de auditoría"
          />
        </label>

        <select
          aria-label="Filtrar historial por módulo"
          value={moduleFilter}
          onChange={(event) => setModuleFilter(event.target.value)}
        >
          <option value="all">Todos los módulos</option>
          {modules.map((mod) => (
            <option key={mod.id} value={mod.id}>
              {mod.label}
            </option>
          ))}
        </select>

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

        {hasFilters && (
          <button type="button" className="acx-btn acx-btn-ghost" onClick={clearFilters}>
            Limpiar filtros
          </button>
        )}

        <span className="acx-filter-count">
          {filteredHistory.length} de {history.length}
        </span>
      </div>

      {filteredHistory.length === 0 ? (
        <div className="acx-empty-box">
          <AccessCenterIcon name="history" size={28} />
          <h3>{history.length === 0 ? "Sin registros de auditoría" : "Sin coincidencias"}</h3>
          <p>
            {history.length === 0
              ? "Los cambios confirmados y eventos relevantes aparecerán aquí automáticamente."
              : "No hay eventos que coincidan con los filtros seleccionados."}
          </p>
          {hasFilters && (
            <button type="button" className="acx-btn acx-btn-outline" onClick={clearFilters}>
              Restablecer filtros
            </button>
          )}
        </div>
      ) : (
        <div className="acx-table-shell">
          <div className="acx-table-scroll">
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
                          <strong>{mod?.label || entry.moduleId || "—"}</strong>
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
      )}
    </section>
  );
}
