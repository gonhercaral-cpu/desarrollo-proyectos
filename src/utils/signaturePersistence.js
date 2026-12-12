// Preparación de la imagen de firma que se persiste: siempre un PNG validado de 2000x1000.
// Nunca se sube el archivo original sin normalizar; el PNG confirmado en el editor pasa tal cual.

import { createSignatureProcessor } from "./signatureImage.js";
import {
  SIGNATURE_MAX_BYTES,
  SIGNATURE_OUTPUT_HEIGHT,
  SIGNATURE_OUTPUT_WIDTH,
  SignatureImageError,
  inspectSignatureBytes,
} from "./signatureImageCore.js";

export const SIGNATURE_PERSIST_MAX_BYTES = 2 * 1024 * 1024;
export const SIGNATURE_ASPECT_RATIO =SIGNATURE_OUTPUT_WIDTH / SIGNATURE_OUTPUT_HEIGHT;

async function readBytes(blob) {
  if (!blob || typeof blob.arrayBuffer !== "function") {
    throw new SignatureImageError("empty", "Selecciona una imagen de firma.");
  }
  if (blob.size > SIGNATURE_MAX_BYTES) {
    throw new SignatureImageError("too-large", "La firma debe pesar menos de 5 MB.");
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Devuelve el PNG a subir. Si el archivo ya es el PNG confirmado (2000x1000) se conserva;
 * en cualquier otro caso se normaliza con el procesador sin quitar fondo (conducta histórica).
 */
export async function prepareSignatureForUpload(file, { createProcessor = createSignatureProcessor } = {}) {
  const info = inspectSignatureBytes(await readBytes(file));
  const alreadyConfirmed = info.format === "png"
    && info.width === SIGNATURE_OUTPUT_WIDTH
    && info.height === SIGNATURE_OUTPUT_HEIGHT;

  let blob = file;
  if (!alreadyConfirmed) {
    const processor = createProcessor();
    try {
      await processor.load(file);
      ({ blob } = await processor.render({ removeBackground: false }, { exportPng: true }));
    } finally {
      processor.dispose();
    }
  }

  // Las firmas internas se copian a solicitudes con límite de 2 MB; se exige el mismo tope aquí.
  if (blob.size > SIGNATURE_PERSIST_MAX_BYTES) {
    throw new SignatureImageError(
      "output-too-large",
      "La firma procesada pesa más de 2 MB. Quita el fondo, recorta o usa una imagen más sencilla."
    );
  }
  const output = inspectSignatureBytes(await readBytes(blob));
  if (output.format !== "png" || output.width !== SIGNATURE_OUTPUT_WIDTH || output.height !== SIGNATURE_OUTPUT_HEIGHT) {
    throw new SignatureImageError("output", "No se pudo generar un PNG válido de la firma.");
  }

  return {
    blob,
    naturalWidth: output.width,
    naturalHeight: output.height,
    aspectRatio: SIGNATURE_ASPECT_RATIO,
    normalizedAspectRatio: SIGNATURE_ASPECT_RATIO,
    reprocessed: !alreadyConfirmed,
  };
}

function randomNonce() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID().replaceAll("-", "").slice(0, 12);
  return Math.random().toString(36).slice(2, 14).padEnd(12, "0");
}

// Ruta única incluso con guardados simultáneos (misma marca de tiempo y mismo nombre).
export function buildSignatureStorageFileName(name, { now = Date.now(), nonce = randomNonce() } = {}) {
  const base = String(name || "firma")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\.[a-zA-Z0-9]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "firma";
  return `${now}-${nonce}-${base}.png`;
}

const DEFINITE_WRITE_FAILURES = new Set([
  "permission-denied",
  "invalid-argument",
  "failed-precondition",
  "not-found",
  "already-exists",
  "unauthenticated",
  "out-of-range",
]);

/**
 * Solo un rechazo definitivo de Firestore permite borrar el PNG recién subido. Con
 * unavailable/deadline-exceeded/cancelled la escritura pudo haberse aplicado: se conserva.
 */
export function isDefiniteWriteFailure(error) {
  return DEFINITE_WRITE_FAILURES.has(String(error?.code || "").replace(/^firestore\//, ""));
}

/**
 * Campos de Firestore para una imagen nueva. No incluye el PNG en base64: se deja
 * signatureDataUrl vacío (la imagen vive solo en Storage) y la URL anterior no se borra de Storage.
 */
export function buildSignatureImageFields({ prepared, signatureUrl, storagePath }) {
  return {
    signatureUrl,
    signatureDataUrl: "",
    storagePath,
    naturalWidth: prepared.naturalWidth,
    naturalHeight: prepared.naturalHeight,
    aspectRatio: prepared.aspectRatio,
    normalizedAspectRatio: prepared.normalizedAspectRatio,
  };
}

// Mensajes en español para errores del procesador; el resto cae en un mensaje genérico.
export function describeSignatureError(error) {
  if (error instanceof SignatureImageError) return error.message;
  return "No se pudo procesar la imagen de la firma.";
}
