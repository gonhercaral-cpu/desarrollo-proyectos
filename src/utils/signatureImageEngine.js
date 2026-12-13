// Motor de edición de firmas: orquesta núcleo + códec. Se ejecuta dentro del Worker
// (signatureImage.worker.js) o, si no hay Worker, en el hilo principal. El códec es
// inyectable para poder probarlo en Node sin navegador.

import {
  SIGNATURE_EXPORT_MAX_BYTES,
  SIGNATURE_EXPORT_TOO_LARGE_MESSAGE,
  SIGNATURE_MAX_BYTES,
  SIGNATURE_PREVIEW_SOURCE_MAX_SIDE,
  SIGNATURE_WORKING_MAX_SIDE,
  SignatureImageError,
  applyInkAdjustments,
  composeSignature,
  computePreviewSize,
  inspectSignatureBytes,
  limitImageSide,
  normalizeSignatureSettings,
  settingsAffectingInk,
} from "./signatureImageCore.js";

export function createSignatureEngine({ decode, encode }) {
  let full = null;
  let preview = null;
  const inkCache = { full: null, preview: null };

  function reset() {
    full = null;
    preview = null;
    inkCache.full = null;
    inkCache.preview = null;
  }

  return {
    async load(bytes) {
      reset();
      const info = inspectSignatureBytes(bytes, { maxBytes: SIGNATURE_MAX_BYTES });
      let decoded;
      try {
        decoded = await decode(bytes, {
          mime: `image/${info.format}`,
          maxSide: SIGNATURE_WORKING_MAX_SIDE,
          width: info.width,
          height: info.height,
        });
      } catch {
        throw new SignatureImageError("decode", "No se pudo leer la imagen de la firma. Prueba con otro archivo.");
      }
      if (!decoded?.width || !decoded?.height) {
        throw new SignatureImageError("decode", "No se pudo leer la imagen de la firma. Prueba con otro archivo.");
      }
      full = limitImageSide(decoded, SIGNATURE_WORKING_MAX_SIDE);
      preview = limitImageSide(full, SIGNATURE_PREVIEW_SOURCE_MAX_SIDE);
      return {
        width: full.width,
        height: full.height,
        originalWidth: info.width,
        originalHeight: info.height,
        format: info.format,
      };
    },

    async render(settingsInput, { exportPng = false } = {}) {
      if (!full) throw new SignatureImageError("not-loaded", "Carga una imagen antes de procesar la firma.");
      const settings = normalizeSignatureSettings(settingsInput);
      const key = exportPng ? "full" : "preview";
      const source = exportPng ? full : preview;
      const signature = settingsAffectingInk(settings);
      if (inkCache[key]?.signature !== signature) {
        inkCache[key] = { signature, ...applyInkAdjustments(source, settings) };
      }
      const { image: adjusted, inkBounds, empty: noInk } = inkCache[key];
      const target = exportPng
        ? { width: settings.outputWidth, height: settings.outputHeight }
        : computePreviewSize(settings.outputWidth, settings.outputHeight);
      const { image, lowResolution, empty: composedEmpty } = composeSignature(adjusted, settings, {
        outWidth: target.width,
        outHeight: target.height,
        fullScaleSource: full,
      });
      const blob = await encode(image);
      // La exportación se rechaza antes de confirmar: nunca se reescala en silencio.
      if (exportPng && blob.size > SIGNATURE_EXPORT_MAX_BYTES) {
        throw new SignatureImageError("output-too-large", SIGNATURE_EXPORT_TOO_LARGE_MESSAGE);
      }
      return { blob, inkBounds, lowResolution, empty: noInk || composedEmpty };
    },

    dispose: reset,
  };
}

// ---------------------------------------------------------------------------
// Códec de navegador (Worker u hilo principal)

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new Error("Sin soporte de canvas");
}

export const browserCodec = {
  async decode(bytes, { mime, maxSide, width, height }) {
    const blob = new Blob([bytes], { type: mime });
    const ratio = Math.min(1, maxSide / Math.max(width, height));
    // Se redimensiona durante la decodificación para no materializar la imagen completa.
    const bitmap = await createImageBitmap(
      blob,
      ratio < 1
        ? {
          resizeWidth: Math.max(1, Math.round(width * ratio)),
          resizeHeight: Math.max(1, Math.round(height * ratio)),
          resizeQuality: "high",
        }
        : undefined
    );
    try {
      const canvas = makeCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      return { width: bitmap.width, height: bitmap.height, data };
    } finally {
      bitmap.close?.();
    }
  },

  async encode(image) {
    const canvas = makeCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    context.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    if (typeof canvas.convertToBlob === "function") return await canvas.convertToBlob({ type: "image/png" });
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo codificar el PNG"))), "image/png");
    });
  },
};
