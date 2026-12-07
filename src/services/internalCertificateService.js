import { collection, doc, getDocFromServer, getDocs, query, where } from "firebase/firestore";
import { getBlob, ref as storageRef } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import { db, functions, storage } from "./firebase";

const callable = (name, timeout = 120000) => httpsCallable(functions, name, { timeout });

const saveDraftCallable = callable("saveInternalCertificateDraft");
const deleteDraftCallable = callable("deleteInternalCertificateDraft");
const submitCallable = callable("submitInternalCertificateRequest");
const generateFoliosCallable = callable("generateInternalCertificateFolios");

async function run(operation, payload, fallbackMessage) {
  try {
    const result = await operation(payload);
    return result?.data || {};
  } catch (error) {
    throw new Error(error?.message?.replace(/^.*?:\s*/, "") || fallbackMessage, { cause: error });
  }
}

/** Guarda (crea o actualiza) el borrador. Devuelve el borrador normalizado; las firmas personalizadas quedan en `imageStoragePath`. */
export async function saveInternalCertificateDraft(draft) {
  const data = await run(saveDraftCallable, { draft }, "No se pudo guardar el borrador.");
  return data.draft;
}

export async function deleteInternalCertificateDraft(draftId) {
  return run(deleteDraftCallable, { draftId }, "No se pudo eliminar el borrador.");
}

/** Envía la solicitud. Idempotente por `draft.id`: reintentos/doble clic devuelven la misma solicitud (`duplicate: true`). */
export async function submitInternalCertificateRequest(draft) {
  return run(submitCallable, { draft }, "No se pudo enviar la solicitud.");
}

/** Reserva folios solo de los documentos pendientes (opcionalmente por grupo o ids). Reintentable. */
export async function generateInternalCertificateFolios({ requestId, groupId = "", studentIds = null }) {
  return run(generateFoliosCallable, { requestId, groupId, studentIds }, "No se pudieron asignar los folios.");
}

const addRecipientsCallable = callable("addInternalCertificateRecipients");

export async function addInternalCertificateRecipients(payload) {
  const result = await addRecipientsCallable(payload);
  return result.data;
}

export async function refreshInternalCertificateGroupLayout(requestId, groupId) {
  return run(callable("refreshInternalCertificateGroupLayout"), { requestId, groupId }, "No se pudo cargar la plantilla corregida.");
}

/** Borradores del usuario actual (reglas: solo el autor administrador). */
export async function listInternalCertificateDrafts(ownerUid) {
  const snapshot = await getDocs(query(collection(db, "internalCertificateDrafts"), where("ownerUid", "==", ownerUid)));
  return snapshot.docs
    .map((document) => ({ key: document.id, ...document.data() }))
    .filter((item) => item.status === "draft" && item.draft)
    .sort((first, second) => (second.updatedAt?.toMillis?.() || 0) - (first.updatedAt?.toMillis?.() || 0));
}

/** Versiones de plantilla vigentes por grupo de una solicitud interna. */
export async function loadInternalCertificateGroups(requestId) {
  const snapshot = await getDocs(collection(db, "printRequests", requestId, "certificateGroups"));
  return snapshot.docs
    .map((document) => ({ groupId: document.id, ...document.data() }))
    .sort((first, second) => (first.order || 0) - (second.order || 0));
}

export async function loadInternalCertificateGroup(requestId, groupId) {
  const snapshot = await getDocFromServer(doc(db, "printRequests", requestId, "certificateGroups", groupId));
  if (!snapshot.exists()) throw new Error("No se encontró el grupo de la solicitud.");
  return hydrateInternalGroupAssets({ ...snapshot.data(), groupId: snapshot.id });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function storageDataUrl(path) {
  return blobToDataUrl(await getBlob(storageRef(storage, path)));
}

/**
 * Descarga (getBlob, sin URL pública) las imágenes que viven en Storage y las deja como data URL en el grupo,
 * para que `resolveInternalCertificateContext` sea síncrono. No modifica el objeto original.
 */
export async function hydrateInternalGroupAssets(group) {
  const template = { ...(group.template || {}) };
  if (!template.imageDataUrl && template.imageStoragePath) template.imageDataUrl = await storageDataUrl(template.imageStoragePath);
  template.customImages = await Promise.all((template.customImages || []).map(async (item) => (
    !item.imageDataUrl && item.storagePath ? { ...item, imageDataUrl: await storageDataUrl(item.storagePath) } : item
  )));
  const signatures = {};
  for (const [key, signature] of Object.entries(group.signatures || {})) {
    signatures[key] = !signature.signatureDataUrl && signature.signatureStoragePath
      ? { ...signature, signatureDataUrl: await storageDataUrl(signature.signatureStoragePath) }
      : signature;
  }
  return { ...group, template, signatures };
}

/** Miniatura/imagen de una firma personalizada guardada en un borrador. */
export async function loadDraftSignatureDataUrl(imageStoragePath) {
  return storageDataUrl(imageStoragePath);
}
