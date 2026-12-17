import { useEffect, useMemo, useState } from "react";
import AccessCenterIcon from "./AccessCenterIcons";
import {
  MAX_BATCH_ROWS,
  formatPermissionValueLabel,
  formatPermissionValueTone,
  getRoleLabel,
} from "../accessCenterModel";

export function DraftStickyBar({
  draftSummary,
  saving,
  onDiscardDraft,
  onOpenConfirm,
}) {
  if (draftSummary.cellCount === 0) return null;

  return (
    <div className="acx-draft-bar" role="region" aria-label="Borrador de cambios pendientes">
      <div className="acx-draft-bar-info">
        <span className="acx-draft-dot" aria-hidden="true" />
        <div>
          <strong>
            {draftSummary.cellCount}{" "}
            {draftSummary.cellCount === 1 ? "cambio en borrador" : "cambios en borrador"}
          </strong>
          <small>
            {draftSummary.rowCount} / {MAX_BATCH_ROWS}{" "}
            {draftSummary.rowCount === 1 ? "fila afectada" : "filas afectadas"}
          </small>
        </div>

        {draftSummary.hasProtectedOrSensitive && (
          <span className="acx-pill is-negative">
            <AccessCenterIcon name="shieldAlert" size={13} />
            Incluye permisos protegidos o sensibles (
            {draftSummary.protectedItems.length + draftSummary.sensitiveItems.length})
          </span>
        )}

        {draftSummary.exceedsBatchLimit && (
          <span className="acx-pill is-negative">
            <AccessCenterIcon name="alert" size={13} />
            Excede el límite de {MAX_BATCH_ROWS} filas
          </span>
        )}
      </div>

      <div className="acx-draft-bar-actions">
        <button
          type="button"
          className="acx-btn acx-btn-ghost"
          disabled={saving}
          onClick={onDiscardDraft}
        >
          Descartar borrador
        </button>
        <button
          type="button"
          className="acx-btn acx-btn-primary"
          disabled={saving}
          onClick={onOpenConfirm}
        >
          Revisar y confirmar
          <AccessCenterIcon name="arrowRight" size={15} />
        </button>
      </div>
    </div>
  );
}

export function ConfirmChangesModal({
  open,
  draftSummary,
  saving,
  saveError,
  onClose,
  onConfirm,
  onRemoveItem,
  onRemoveRow,
  onReloadServer,
}) {
  const [protectedAcknowledged, setProtectedAcknowledged] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, saving, onClose]);

  const groupedRows = useMemo(() => {
    const map = new Map();
    draftSummary.changeItems.forEach((item) => {
      const groupKey = `${item.uid}::${item.moduleId}`;
      if (!map.has(groupKey)) {
        map.set(groupKey, {
          key: groupKey,
          uid: item.uid,
          collaboratorName: item.collaboratorName,
          collaboratorEmail: item.collaboratorEmail,
          collaboratorRole: item.collaboratorRole,
          moduleId: item.moduleId,
          moduleLabel: item.moduleLabel,
          revision: item.revision,
          items: [],
        });
      }
      map.get(groupKey).items.push(item);
    });
    return Array.from(map.values());
  }, [draftSummary.changeItems]);

  if (!open) return null;

  const requiresProtectedAck = draftSummary.hasProtectedOrSensitive;
  const canConfirm =
    !saving &&
    draftSummary.rowCount > 0 &&
    !draftSummary.exceedsBatchLimit &&
    (!requiresProtectedAck || protectedAcknowledged);

  return (
    <div
      className="acx-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) {
          onClose();
        }
      }}
    >
      <div
        className="acx-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="acx-confirm-modal-title"
      >
        <header className="acx-modal-header">
          <div>
            <span className="acx-modal-kicker">CONFIRMACIÓN ATÓMICA</span>
            <h2 id="acx-confirm-modal-title">Revisar cambios antes de guardar</h2>
            <p>
              Los cambios se aplicarán en una sola transacción verificando la revisión vigente de cada fila y registrando auditoría.
            </p>
          </div>
          <button
            type="button"
            className="acx-icon-close"
            disabled={saving}
            onClick={onClose}
            aria-label="Cerrar diálogo de confirmación"
          >
            <AccessCenterIcon name="x" size={18} />
          </button>
        </header>

        <div className="acx-modal-body">
          <div className="acx-modal-summary-strip">
            <div>
              <span>Filas en lote</span>
              <strong className={draftSummary.exceedsBatchLimit ? "is-danger" : ""}>
                {draftSummary.rowCount} / {MAX_BATCH_ROWS}
              </strong>
            </div>
            <div>
              <span>Permisos modificados</span>
              <strong>{draftSummary.cellCount}</strong>
            </div>
            <div>
              <span>Protegidos / Sensibles</span>
              <strong className={draftSummary.hasProtectedOrSensitive ? "is-warning" : ""}>
                {draftSummary.protectedItems.length + draftSummary.sensitiveItems.length}
              </strong>
            </div>
          </div>

          {draftSummary.exceedsBatchLimit && (
            <div className="acx-callout is-danger" role="alert">
              <AccessCenterIcon name="alert" size={18} />
              <div>
                <strong>Límite de lote excedido ({MAX_BATCH_ROWS} filas)</strong>
                <p>
                  El contrato permite guardar hasta {MAX_BATCH_ROWS} filas por confirmación. Retira filas abajo para reducir este lote antes de continuar.
                </p>
              </div>
            </div>
          )}

          {saveError && (
            <div
              className={`acx-callout ${
                saveError.kind === "conflict" ? "is-warning" : "is-danger"
              }`}
              role="alert"
            >
              <AccessCenterIcon name="alert" size={18} />
              <div className="acx-callout-grow">
                <strong>{saveError.title}</strong>
                <p>{saveError.message}</p>
                {saveError.kind === "conflict" && (
                  <div className="acx-callout-actions">
                    <button
                      type="button"
                      className="acx-btn acx-btn-outline"
                      disabled={saving}
                      onClick={onReloadServer}
                    >
                      <AccessCenterIcon name="refresh" size={14} />
                      Recargar estado actual
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {requiresProtectedAck && (
            <div className="acx-protected-gate" role="region" aria-label="Confirmación de permisos protegidos">
              <div className="acx-protected-gate-head">
                <AccessCenterIcon name="shieldAlert" size={19} />
                <div>
                  <strong>Atención: estás modificando permisos protegidos o sensibles</strong>
                  <p>
                    Verifica cuidadosamente quién obtiene o pierde capacidades administrativas o sensibles antes de confirmar.
                  </p>
                </div>
              </div>

              <label className="acx-protected-check">
                <input
                  type="checkbox"
                  checked={protectedAcknowledged}
                  disabled={saving}
                  onChange={(event) => setProtectedAcknowledged(event.target.checked)}
                />
                <span>
                  Confirmo que revisé cada cambio en permisos protegidos o sensibles y autorizo su aplicación inmediata.
                </span>
              </label>
            </div>
          )}

          {groupedRows.length === 0 ? (
            <div className="acx-empty-box is-compact">
              <p>No quedan cambios pendientes en el borrador.</p>
            </div>
          ) : (
            <div className="acx-diff-groups">
              {groupedRows.map((group) => (
                <article key={group.key} className="acx-diff-row-card">
                  <header className="acx-diff-row-head">
                    <div>
                      <strong>{group.collaboratorName}</strong>
                      <small>
                        {getRoleLabel(group.collaboratorRole)} · {group.moduleLabel}
                        {group.revision ? ` · rev. ${group.revision.slice(0, 12)}` : ""}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="acx-btn acx-btn-mini"
                      disabled={saving}
                      onClick={() => onRemoveRow(group.uid, group.moduleId)}
                    >
                      Quitar fila
                    </button>
                  </header>

                  <ul className="acx-diff-items">
                    {group.items.map((item) => (
                      <li
                        key={`${item.uid}-${item.moduleId}-${item.key}`}
                        className={item.protected || item.sensitive ? "is-highlighted" : ""}
                      >
                        <div className="acx-diff-item-label">
                          <span>{item.permissionLabel}</span>
                          <small className="acx-mono">{item.key}</small>
                          {item.protected && (
                            <span className="acx-pill is-negative">Protegido</span>
                          )}
                          {!item.protected && item.sensitive && (
                            <span className="acx-pill is-amber">Sensible</span>
                          )}
                        </div>

                        <div className="acx-diff-item-right">
                          <span
                            className={`acx-value-chip is-${formatPermissionValueTone(
                              item.beforeConfigured
                            )}`}
                          >
                            {formatPermissionValueLabel(item.beforeConfigured)}
                          </span>
                          <span aria-hidden="true">→</span>
                          <span
                            className={`acx-value-chip is-${formatPermissionValueTone(
                              item.afterConfigured
                            )}`}
                          >
                            {formatPermissionValueLabel(item.afterConfigured)}
                          </span>
                          <button
                            type="button"
                            className="acx-icon-remove"
                            disabled={saving}
                            title="Quitar este cambio del borrador"
                            aria-label={`Quitar cambio de ${item.permissionLabel}`}
                            onClick={() => onRemoveItem(item.uid, item.moduleId, item.key)}
                          >
                            <AccessCenterIcon name="x" size={14} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )}
        </div>

        <footer className="acx-modal-footer">
          <button
            type="button"
            className="acx-btn acx-btn-ghost"
            disabled={saving}
            onClick={onClose}
          >
            Volver a editar
          </button>
          <button
            type="button"
            className="acx-btn acx-btn-primary"
            disabled={!canConfirm}
            onClick={onConfirm}
          >
            {saving ? "Guardando cambios..." : "Confirmar y aplicar cambios"}
          </button>
        </footer>
      </div>
    </div>
  );
}
