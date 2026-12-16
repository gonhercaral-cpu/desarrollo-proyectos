import AccessCenterIcon from "./AccessCenterIcons";
import {
  MAX_BATCH_ROWS,
  formatAuditResultLabel,
  formatAuditResultTone,
  formatIsoDateTime,
  formatPermissionValueLabel,
  formatPermissionValueTone,
} from "../accessCenterModel";

export default function OverviewTab({
  stats,
  draftSummary,
  history,
  modulesById,
  onOpenModule,
  onOpenCollaborator,
  onOpenHistory,
}) {
  const recentHistory = history.slice(0, 6);

  return (
    <div className="acx-overview">
      <section className="acx-kpi-grid" aria-label="Resumen general de accesos">
        <article className="acx-kpi-card">
          <span className="acx-kpi-icon is-blue">
            <AccessCenterIcon name="users" size={22} />
          </span>
          <div className="acx-kpi-copy">
            <span>Colaboradores</span>
            <strong>{stats.totalCollaborators}</strong>
            <small>
              {stats.activeCollaborators} activos · {stats.adminCollaborators} administradores protegidos
            </small>
          </div>
        </article>

        <article className="acx-kpi-card">
          <span className="acx-kpi-icon is-green">
            <AccessCenterIcon name="shield" size={22} />
          </span>
          <div className="acx-kpi-copy">
            <span>Módulos editables</span>
            <strong>{stats.editableModulesCount}</strong>
            <small>de {stats.totalModules} módulos auditados en catálogo</small>
          </div>
        </article>

        <article className="acx-kpi-card">
          <span className="acx-kpi-icon is-amber">
            <AccessCenterIcon name="eye" size={22} />
          </span>
          <div className="acx-kpi-copy">
            <span>Solo consulta</span>
            <strong>{stats.readOnlyModulesCount}</strong>
            <small>administrados por su módulo o sin adaptador editable</small>
          </div>
        </article>

        <article className="acx-kpi-card">
          <span className="acx-kpi-icon is-indigo">
            <AccessCenterIcon name="history" size={22} />
          </span>
          <div className="acx-kpi-copy">
            <span>Registros de auditoría</span>
            <strong>{stats.historyCount}</strong>
            <small>cambios e intentos registrados en backend</small>
          </div>
        </article>
      </section>

      <section className="acx-section-card">
        <header className="acx-section-header">
          <div>
            <h2>Módulos del sistema</h2>
            <p>
              Estado fiel calculado por el backend. Los módulos sin adaptador editable permanecen en modo solo consulta y las matrices locales siguen operando en su módulo.
            </p>
          </div>
        </header>

        {stats.moduleCards.length === 0 ? (
          <div className="acx-empty-box">
            <AccessCenterIcon name="layers" size={28} />
            <h3>No hay módulos reportados</h3>
            <p>El catálogo todavía no contiene módulos.</p>
          </div>
        ) : (
          <div className="acx-module-grid">
            {stats.moduleCards.map((card) => {
              const { module } = card;
              const pendingRows = draftSummary.rowsByModule[module.id] || 0;

              return (
                <article
                  key={module.id}
                  className={`acx-module-card ${card.editable ? "is-editable" : "is-readonly"}`}
                >
                  <div className="acx-module-card-top">
                    <div className="acx-module-card-title">
                      <h3>{module.label}</h3>
                    </div>
                    <div className="acx-module-badges">
                      <span className={`acx-pill ${card.editable ? "is-blue" : "is-amber"}`}>
                        <AccessCenterIcon name={card.editable ? "shield" : "eye"} size={13} />
                        {card.editable
                          ? "Editable"
                          : module.managedByModule
                            ? "Administrado por el módulo"
                            : "Solo consulta"}
                      </span>
                      {pendingRows > 0 && (
                        <span className="acx-pill is-draft">
                          {pendingRows} {pendingRows === 1 ? "fila" : "filas"} en borrador
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="acx-module-description">
                    {module.description || "Sin descripción registrada en el catálogo."}
                  </p>

                  {(module.reason || module.notice) && (
                    <div className="acx-inline-note">
                      <AccessCenterIcon name="info" size={14} />
                      <span>{module.reason || module.notice}</span>
                    </div>
                  )}

                  <dl className="acx-module-metrics">
                    <div>
                      <dt>Permisos</dt>
                      <dd>{module.permissions.length}</dd>
                    </div>
                    <div>
                      <dt>Con acceso</dt>
                      <dd>{card.collaboratorsWithAccess ?? "—"}</dd>
                    </div>
                    <div>
                      <dt>Overrides</dt>
                      <dd>{card.customizedCollaborators}</dd>
                    </div>
                    <div>
                      <dt>Protegidos</dt>
                      <dd>{card.protectedCount + card.sensitiveCount}</dd>
                    </div>
                  </dl>

                  <footer className="acx-module-card-footer">
                    <button
                      type="button"
                      className={card.editable ? "acx-btn acx-btn-primary" : "acx-btn acx-btn-outline"}
                      onClick={() => onOpenModule(module.id)}
                    >
                      {card.editable ? "Abrir matriz de permisos" : "Consultar matriz"}
                      <AccessCenterIcon name="arrowRight" size={15} />
                    </button>
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div className="acx-overview-split">
        <section className="acx-section-card">
          <header className="acx-section-header">
            <div>
              <h2>Actividad reciente</h2>
              <p>Últimos movimientos auditados de permisos.</p>
            </div>
            <button type="button" className="acx-btn acx-btn-ghost" onClick={onOpenHistory}>
              Ver historial completo
              <AccessCenterIcon name="arrowRight" size={15} />
            </button>
          </header>

          {recentHistory.length === 0 ? (
            <div className="acx-empty-box is-compact">
              <p>Todavía no hay eventos registrados en el historial.</p>
            </div>
          ) : (
            <div className="acx-recent-list">
              {recentHistory.map((entry) => {
                const moduleDef = modulesById.get(entry.moduleId);
                const permDef = moduleDef?.permissions?.find((item) => item.key === entry.key);
                return (
                  <article key={entry.id} className="acx-recent-item">
                    <div className="acx-recent-main">
                      <div className="acx-recent-title-row">
                        <button
                          type="button"
                          className="acx-link-button"
                          onClick={() => onOpenCollaborator(entry.uid)}
                        >
                          {entry.collaboratorName}
                        </button>
                        <span className="acx-recent-sep">·</span>
                        <span className="acx-recent-module">
                          {moduleDef?.label || entry.moduleId || "Módulo"}
                        </span>
                        <span className={`acx-pill is-${formatAuditResultTone(entry.result)}`}>
                          {formatAuditResultLabel(entry.result)}
                        </span>
                      </div>
                      <div className="acx-recent-detail">
                        <span className="acx-recent-perm">
                          {permDef?.label || entry.key || "Permiso"}
                        </span>
                        <span className={`acx-value-chip is-${formatPermissionValueTone(entry.before)}`}>
                          {formatPermissionValueLabel(entry.before)}
                        </span>
                        <span aria-hidden="true">→</span>
                        <span className={`acx-value-chip is-${formatPermissionValueTone(entry.after)}`}>
                          {formatPermissionValueLabel(entry.after)}
                        </span>
                      </div>
                    </div>
                    <div className="acx-recent-meta">
                      <span>{entry.actorName}</span>
                      <time dateTime={entry.changedAt || undefined}>
                        {formatIsoDateTime(entry.changedAt)}
                      </time>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <aside className="acx-section-card acx-governance-card">
          <header className="acx-section-header">
            <div>
              <h2>Reglas de gobierno activas</h2>
              <p>Controles aplicados en esta interfaz y validados en backend.</p>
            </div>
          </header>

          <ul className="acx-governance-list">
            <li>
              <AccessCenterIcon name="lock" size={16} />
              <div>
                <strong>Administradores y roles protegidos</strong>
                <span>
                  Este centro nunca edita perfiles con rol administrador ni modifica roles o pertenencia departamental.
                </span>
              </div>
            </li>
            <li>
              <AccessCenterIcon name="shieldAlert" size={16} />
              <div>
                <strong>Permisos protegidos y sensibles</strong>
                <span>
                  Los cambios en administración de permisos o capacidades sensibles requieren revisión explícita en confirmación.
                </span>
              </div>
            </li>
            <li>
              <AccessCenterIcon name="layers" size={16} />
              <div>
                <strong>Lotes atómicos y control de revisión</strong>
                <span>
                  Cada confirmación aplica hasta {MAX_BATCH_ROWS} filas con validación de revisión y auditoría en la misma transacción.
                </span>
              </div>
            </li>
            <li>
              <AccessCenterIcon name="reset" size={16} />
              <div>
                <strong>Restablecer herencia (null)</strong>
                <span>
                  Puedes devolver un permiso personalizado a su valor heredado para respetar las reglas nativas del módulo.
                </span>
              </div>
            </li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
