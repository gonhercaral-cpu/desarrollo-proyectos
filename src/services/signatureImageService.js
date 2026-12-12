import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { storage } from "./firebase";
import { buildSignatureStorageFileName } from "../utils/signaturePersistence";

const SIGNER_FOLDERS = {
  Principal: "principals",
  Teacher: "teachers",
  reception_manager: "reception-managers",
};

export function getSignatureFolder(type) {
  return SIGNER_FOLDERS[type] || SIGNER_FOLDERS.Teacher;
}

// Sube únicamente el PNG confirmado (no el archivo original).
export async function uploadSignaturePng({ blob, type, uid, fileName }) {
  const storagePath = `printshop/signatures/${getSignatureFolder(type)}/${uid}/${buildSignatureStorageFileName(fileName)}`;
  const fileRef = ref(storage, storagePath);
  await uploadBytes(fileRef, blob, { contentType: "image/png" });
  try {
    return { storagePath, signatureUrl: await getDownloadURL(fileRef) };
  } catch (error) {
    await discardSignatureUpload(storagePath);
    throw error;
  }
}

// Limpieza de mejor esfuerzo si el guardado en Firestore falla tras subir el PNG nuevo.
export async function discardSignatureUpload(storagePath) {
  if (!storagePath) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch (error) {
    console.error("No se pudo limpiar la imagen de firma recién subida:", error);
  }
}
