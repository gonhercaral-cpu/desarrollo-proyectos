// Preparación de la imagen de firma que se persiste: siempre un PNG validado (≤ 2 MB, lados 1..4096,
// ≤ 8 Mpx). Un PNG dentro de esos límites (p. ej. el confirmado en el editor) pasa tal cual con sus
// dimensiones (si pesa más de 2 MB falla, no se reescala); JPEG/WebP y PNG fuera de límites se normalizan
// a 2000x1000 sin subir nunca el original.

import { createSignatureProcessor } from "./signatureImage.js";
import {
  SIGNATURE_EXPORT_MAX_BYTES,
  SIGNATURE_EXPORT_TOO_LARGE_MESSAGE,
  SIGNATURE_MAX_BYTES,
  SIGNATURE_MAX_OUTPUT_PIXELS,
  SIGNATURE_MAX_OUTPUT_SIDE,
  SIGNATURE_OUTPUT_HEIGHT,
  SIGNATURE_OUTPUT_WIDTH,
  SignatureImageError,
  inspectSignatureBytes,
} from "./signatureImageCore.js";

export const SIGNATURE_PERSIST_MAX_BYTES = SIGNATURE_EXPORT_MAX_BYTES;
// Relación 2:1 normalizada que usan las plantillas (cajas de firma con object-fit: contain).
export const SIGNATURE_ASPECT_RATIO = SIGNATURE_OUTPUT_WIDTH / SIGNATURE_OUTPUT_HEIGHT;

function isPersistablePng(info) {
  return info.format === "png"
    && info.width <= SIGNATURE_MAX_OUTPUT_SIDE
    && info.height <= SIGNATURE_MAX_OUTPUT_SIDE
    && info.width * info.height <= SIGNATURE_MAX_OUTPUT_PIXELS;
}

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
 * Devuelve el PNG a subir. Si el archivo ya es un PNG válido dentro de los límites (el confirmado en
 * el editor) se conserva con sus dimensiones; en cualquier otro caso se normaliza a 2000x1000 con el
 * procesador sin quitar fondo (conducta histórica).
 */
export async function prepareSignatureForUpload(file, { createProcessor = createSignatureProcessor } = {}) {
  const info = inspectSignatureBytes(await readBytes(file));
  // Un PNG con dimensiones permitidas nunca se reescala (el usuario pidió esas dimensiones): si pesa
  // más de 2 MB falla más abajo con un mensaje explícito. Solo se normalizan los demás formatos o PNG fuera de límites.
  const alreadyConfirmed = isPersistablePng(info);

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
    throw new SignatureImageError("output-too-large", SIGNATURE_EXPORT_TOO_LARGE_MESSAGE);
  }
  const output = inspectSignatureBytes(await readBytes(blob));
  if (!isPersistablePng(output)) {
    throw new SignatureImageError("output", "No se pudo generar un PNG válido de la firma.");
  }

  return {
    blob,
    naturalWidth: output.width,
    naturalHeight: output.height,
    aspectRatio: output.width / output.height,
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
