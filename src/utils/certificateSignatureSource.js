// Prioridad de la imagen de firma al dibujar un certificado.
// - Documento emitido (con folio): manda el snapshot guardado en la solicitud; la firma actual
//   del firmante solo se usa si el snapshot no trae imagen. Así una firma editada después no
//   reescribe documentos ya emitidos.
// - Borrador/vista previa sin folio: manda la firma vigente del firmante seleccionado.
// `storagePath` solo se devuelve cuando la imagen elegida es la del firmante actual; un snapshot
// histórico nunca debe resolverse con la ruta de Storage de la firma vigente.

export function isIssuedCertificate(student) {
  const folio = String(student?.certificateFolio || "").trim();
  return Boolean(folio) && folio !== "MUESTRA";
}

export function resolveCertificateSignatureSource({
  issued = false,
  snapshotDataUrl = "",
  snapshotUrl = "",
  signer = null,
  fallback = "",
} = {}) {
  const fromSnapshot = snapshotDataUrl || snapshotUrl || "";
  const fromSigner = signer?.signatureDataUrl || signer?.signatureUrl || "";
  const signerStoragePath = String(signer?.storagePath || "");

  if (issued && fromSnapshot) return { src: fromSnapshot, storagePath: "", origin: "snapshot" };
  if (fromSigner) return { src: fromSigner, storagePath: signerStoragePath, origin: "signer" };
  if (fromSnapshot) return { src: fromSnapshot, storagePath: "", origin: "snapshot" };
  return { src: fallback, storagePath: "", origin: "default" };
}
