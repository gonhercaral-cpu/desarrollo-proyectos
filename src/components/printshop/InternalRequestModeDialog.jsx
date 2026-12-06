import { useEffect, useRef } from "react";
import "./internalCertificateRequest.css";

export function InternalRequestModeDialog({ onCancel, onSelectMaterial, onSelectCertificate }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="internal-cert-dialog"
      aria-labelledby="internal-cert-mode-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div className="internal-cert-dialog-content">
        <header>
          <h2 id="internal-cert-mode-title">Nueva solicitud</h2>
          <button type="button" className="internal-cert-dialog-close" aria-label="Cerrar" onClick={onCancel}>×</button>
        </header>
        <div className="internal-cert-mode-options">
          <button type="button" onClick={onSelectMaterial}>
            <strong>Material e impresiones</strong>
            <span>Solicita productos del catálogo y otros trabajos de impresión.</span>
          </button>
          <button type="button" onClick={onSelectCertificate}>
            <strong>Certificados y reconocimientos</strong>
            <span>Reúne plantillas, destinatarios y firmas en una sola solicitud interna.</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
