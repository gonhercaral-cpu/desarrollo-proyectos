import { DashboardPanel, KpiStrip } from "../../components/module-dashboard/ModuleDashboard";
import AccessCenterIcon from "./AccessCenterIcons";
import { getAccessModuleIcon } from "./accessModuleIcons";
import {
  MAX_BATCH_ROWS,
  formatAuditResultLabel,
  formatAuditResultTone,
  formatIsoDateTime,
  formatPermissionValueLabel,
  formatPermissionValueTone,
  getRoleLabel,
  normalizeRoleValue,
} from "../accessCenterModel";

const FEATURED = [
  "active-classroom", "print-shop", "print-production",
  "digital-signage", "projects",
];

export default function OverviewTab({
  stats, collaborators, draftSummary, history, modulesById, onOpenModule,
  onOpenCollaborator, onOpenHistory, onOpenModuleDirectory,
  onOpenCollaboratorDirectory, onOpenProjects, onOpenEditorial,
}) {
  const recentHistory = history.slice(0, 4);
  const featured = FEATURED.map((id) => stats.moduleCards.find((card) => card.module.id === id)).filter(Boolean);
  const roleCounts = new Map();
  for (const collaborator of collaborators) {
    const role = normalizeRoleValue(collaborator.role);
    roleCounts.set(role, (roleCounts.get(role) || 0) + 1);
  }
  const roles = Array.from(roleCounts.entries()).sort((a, b) => b[1] - a[1]);
  let offset = 0;
  const distribution = [];
  for (const [index, [role, count]] of roles.entries()) {
    const percentage = count / collaborators.length * 100;
    const start = offset;
    offset += percentage;
    distribution.push({ role, count, percentage, color: `var(--acx-chart-${index % 5})`, start, end: offset });
  }
  const chartFill = distribution.map(({ color, start, end }) => `${color} ${start}% ${end}%`).join(", ");
  const customized = collaborators.filter((person) =>
    Object.values(person.modules || {}).some((module) =>
      Object.values(module.permissions || {}).some(({ configured }) => typeof configured === "boolean")
    )
  ).length;
  const metrics = [
    { label: "Colaboradores", value: stats.totalCollaborators, icon: "users", context: `${stats.activeCollaborators} activos · ${stats.inactiveCollaborators} inactivos` },
    { label: "Módulos editables", value: stats.editableModulesCount, icon: "shield", tone: "green", context: "Con administración central" },
    { label: "Administradores", value: stats.adminCollaborators, icon: "lock", tone: "purple", context: "Perfiles protegidos" },
    { label: "Perfiles personalizados", value: customized, icon: "check", tone: "amber", context: "Con permisos configurados" },
    { label: "Módulos disponibles", value: stats.totalModules, icon: "layers", context: `${stats.readOnlyModulesCount} de solo consulta` },
  ];
  const quickActions = [
    ["Por colaborador", "users", onOpenCollaboratorDirectory],
    ["Por módulo", "table", onOpenModuleDirectory],
    ["Desarrollo de Proyectos", "folder", onOpenProjects],
    ["Editor Editorial", "book", onOpenEditorial],
    ["Historial", "history", onOpenHistory],
  ];

  return (
    <div className="acx-overview">
      <section className="acx-section-card acx-overview-summary">
        <header className="acx-section-header">
          <div><h2>Resumen general</h2><p>Estado actual de colaboradores, módulos y actividad.</p></div>
        </header>
        <KpiStrip Icon={AccessCenterIcon} label="Resumen general de accesos" metrics={metrics} />
      </section>

      <div className="acx-overview-split">
        <DashboardPanel Icon={AccessCenterIcon} icon="layers" title="Módulos del sistema"
          description="Gestiona los permisos y accesos por módulo."
          action={<button type="button" className="acx-btn acx-btn-outline" onClick={onOpenModuleDirectory}>Ver todos los módulos</button>}>
          <div className="acx-overview-directory">
            {featured.map(({ module, editable, collaboratorsWithAccess }) => {
              const pending = draftSummary.rowsByModule[module.id] || 0;
              const scope = module.id === "projects" ? "Edición por proyecto" : editable ? "Editable" : module.managedByModule ? "Gestionado en el módulo" : "Solo consulta";
              return (
                <button type="button" className="acx-directory-tile" key={module.id} onClick={module.id === "projects" ? onOpenProjects : () => onOpenModule(module.id)}>
                  <span className="md-icon"><AccessCenterIcon name={getAccessModuleIcon(module.id)} /></span>
                  <span><strong>{module.label}</strong><small>{collaboratorsWithAccess == null ? scope : `${collaboratorsWithAccess} con acceso · ${scope}`}{pending ? ` · ${pending} pendientes` : ""}</small></span>
                  <AccessCenterIcon name="arrowRight" size={14} />
                </button>
              );
            })}
            <button type="button" className="acx-directory-tile" onClick={onOpenEditorial}>
              <span className="md-icon"><AccessCenterIcon name="pen" /></span>
              <span><strong>Editor Editorial</strong><small>Edición por proyecto</small></span>
              <AccessCenterIcon name="arrowRight" size={14} />
            </button>
          </div>
        </DashboardPanel>
        <DashboardPanel Icon={AccessCenterIcon} icon="history" title="Cambios recientes"
          description="Últimos movimientos auditados de permisos."
          action={<button type="button" className="acx-btn acx-btn-outline" onClick={onOpenHistory}>Ver historial completo</button>}>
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
        </DashboardPanel>
      </div>

      <div className="acx-overview-split">
        <DashboardPanel Icon={AccessCenterIcon} icon="users" title="Distribución de colaboradores"
          description="Colaboradores según su rol en el sistema.">
          {distribution.length ? (
            <div className="acx-distribution">
              <div className="acx-distribution-chart" aria-hidden="true" style={{ backgroundImage: `radial-gradient(circle closest-side, var(--md-surface) 72%, transparent 73%), conic-gradient(${chartFill})` }}>
                <span><strong>{collaborators.length}</strong>Colaboradores</span>
              </div>
              <ul>
                {distribution.map(({ role, count, color, percentage }) => (
                  <li key={role}><i style={{ background: color }} /><span>{getRoleLabel(role)}</span><strong>{count}</strong><span>{percentage.toLocaleString("es-MX", { maximumFractionDigits: 1 })} %</span></li>
                ))}
              </ul>
            </div>
          ) : <div className="acx-empty-box is-compact">No hay colaboradores registrados.</div>}
        </DashboardPanel>
        <DashboardPanel Icon={AccessCenterIcon} icon="grid" title="Acciones rápidas">
          <div className="acx-overview-quick">
            {quickActions.map(([label, icon, action]) => (
              <button type="button" className="acx-directory-tile" key={label} onClick={action}>
                <AccessCenterIcon name={icon} size={21} /><strong>{label}</strong>
              </button>
            ))}
          </div>
        </DashboardPanel>
      </div>

      <details className="acx-section-card acx-overview-governance">
        <summary>Reglas de edición y protección</summary>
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
      </details>
    </div>
  );
}
