// API pública del editor de firmas (contrato compartido con el modal de Imprenta).
//
//   const processor = createSignatureProcessor();
//   const { width, height } = await processor.load(blob);
//   const { blob, inkBounds, lowResolution, empty } = await processor.render(settings, { exportPng });
//   processor.dispose();
//
// Convenciones de settings (ver DEFAULT_SIGNATURE_SETTINGS):
//   - crop y erase.points en coordenadas 0-1 normalizadas a la fuente; erase.radius es fracción del ancho de la fuente.
//   - brightness, contrast, offsetX, offsetY: -100..100; sensitivity, intensity, noise: 0..100; scale: 25..200 (%).
//   - offsetX/offsetY desplazan la firma ±100 % de la mitad del lienzo de salida.
//   - rotation en grados; inkColor: "original" | "black" | "blue" | "white" | "#rrggbb".
//   - outputWidth/outputHeight: enteros 1..4096 y ≤ 8 Mpx (si excede se reduce conservando la relación); 2000x1000 por defecto.
// inkBounds = caja de tinta normalizada a la fuente (ignora recorte y giro), lista para usarse como crop.
// Salida: PNG transparente de outputWidth x outputHeight al exportar; la vista previa conserva la misma
// relación con el lado mayor ≤ 1000 (1000x500 por defecto).

import { browserCodec, createSignatureEngine } from "./signatureImageEngine.js";
import {
  DEFAULT_SIGNATURE_SETTINGS,
  SIGNATURE_MAX_BYTES,
  SignatureImageError,
} from "./signatureImageCore.js";

export {
  DEFAULT_SIGNATURE_SETTINGS,
  SIGNATURE_EXPORT_MAX_BYTES,
  SIGNATURE_MAX_OUTPUT_PIXELS,
  SIGNATURE_MAX_OUTPUT_SIDE,
  SIGNATURE_OUTPUT_HEIGHT,
  SIGNATURE_OUTPUT_WIDTH,
  SignatureImageError,
  inspectSignatureBytes,
  normalizeSignatureInkColor,
  normalizeSignatureSettings,
} from "./signatureImageCore.js";

function defaultCreateWorker() {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./signatureImage.worker.js", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
}

/**
 * @param {{ createWorker?: () => (Worker|null), codec?: object }} [options] Solo para pruebas/inyección.
 */
export function createSignatureProcessor({ createWorker = defaultCreateWorker, codec = browserCodec } = {}) {
  let worker = null;
  let engine = null;
  let disposed = false;
  let sequence = 0;
  const pending = new Map();

  function failAll(error) {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  }

  function ensureBackend() {
    if (disposed) throw new SignatureImageError("disposed", "El procesador de firmas ya fue cerrado.");
    if (worker || engine) return;
    worker = createWorker();
    if (worker) {
      worker.onmessage = ({ data }) => {
        const entry = pending.get(data.id);
        if (!entry) return;
        pending.delete(data.id);
        if (data.ok) entry.resolve(data.result);
        else entry.reject(new SignatureImageError(data.error?.code || "error", data.error?.message));
      };
      worker.onerror = () => {
        failAll(new SignatureImageError("worker", "El procesador de firmas se detuvo inesperadamente."));
        worker?.terminate();
        worker = null;
      };
    } else {
      engine = createSignatureEngine(codec);
    }
  }

  function callWorker(message, transfer = []) {
    return new Promise((resolve, reject) => {
      if (!worker) {
        reject(new SignatureImageError("worker", "El procesador de firmas no está disponible; vuelve a cargar la imagen."));
        return;
      }
      sequence += 1;
      pending.set(sequence, { resolve, reject });
      worker.postMessage({ ...message, id: sequence }, transfer);
    });
  }

  return {
    async load(blob) {
      if (!blob || typeof blob.arrayBuffer !== "function") {
        throw new SignatureImageError("empty", "Selecciona una imagen de firma.");
      }
      // Se rechaza por tamaño antes de leer los bytes a memoria.
      if (blob.size > SIGNATURE_MAX_BYTES) {
        throw new SignatureImageError("too-large", "La firma debe pesar menos de 5 MB.");
      }
      ensureBackend();
      const buffer = await blob.arrayBuffer();
      if (disposed) throw new SignatureImageError("disposed", "El procesador de firmas ya fue cerrado.");
      if (engine) return await engine.load(new Uint8Array(buffer));
      return await callWorker({ type: "load", bytes: buffer }, [buffer]);
    },

    async render(settings = DEFAULT_SIGNATURE_SETTINGS, { exportPng = false } = {}) {
      ensureBackend();
      if (engine) return await engine.render(settings, { exportPng });
      return await callWorker({ type: "render", settings, exportPng: Boolean(exportPng) });
    },

    dispose() {
      disposed = true;
      failAll(new SignatureImageError("disposed", "El procesador de firmas ya fue cerrado."));
      engine?.dispose();
      engine = null;
      worker?.terminate();
      worker = null;
    },
  };
}
