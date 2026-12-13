import {
  SIGNATURE_MAX_OUTPUT_PIXELS,
  SIGNATURE_MAX_OUTPUT_SIDE,
  SIGNATURE_OUTPUT_HEIGHT,
  SIGNATURE_OUTPUT_WIDTH,
  normalizeSignatureInkColor,
} from "../../utils/signatureImageCore.js";

export const SIGNATURE_EDITOR_ALLOWED_TYPES = Object.freeze([
  "image/png",
  "image/jpeg",
  "image/webp",
]);

export const SIGNATURE_EDITOR_MAX_BYTES = 5 * 1024 * 1024;
export const MIN_CROP_SIZE = 0.02;

export const FULL_CROP = Object.freeze({
  x: 0,
  y: 0,
  width: 1,
  height: 1,
});

export const SIGNATURE_PREVIEW_BACKGROUNDS = Object.freeze([
  { id: "checker", label: "Cuadriculado" },
  { id: "white", label: "Blanco" },
  { id: "cream", label: "Crema" },
  { id: "dark", label: "Oscuro" },
]);

export const SIGNATURE_INK_COLORS = Object.freeze([
  { id: "original", label: "Original" },
  { id: "black", label: "Negro" },
  { id: "blue", label: "Azul" },
  { id: "white", label: "Blanco" },
]);

export const DEFAULT_CUSTOM_INK_COLOR = "#1d4ed8";

export const SIGNATURE_ZOOM_MIN = 0.5;
export const SIGNATURE_ZOOM_MAX = 3;
export const SIGNATURE_ZOOM_STEP = 0.25;
export const SIGNATURE_HISTORY_LIMIT = 50;

const HEX_6_RE = /^#[0-9a-f]{6}$/;

const FALLBACK_SIGNATURE_SETTINGS = Object.freeze({
  crop: FULL_CROP,
  rotation: 0,
  removeBackground: true,
  brightness: 0,
  contrast: 0,
  sensitivity: 50,
  intensity: 50,
  noise: 0,
  inkColor: "original",
  scale: 100,
  offsetX: 0,
  offsetY: 0,
  outputWidth: SIGNATURE_OUTPUT_WIDTH,
  outputHeight: SIGNATURE_OUTPUT_HEIGHT,
  erase: [],
});

export function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

function roundCoord(value) {
  return Math.round(value * 10000) / 10000;
}

export function isHexInkColor(value) {
  return typeof value === "string" && HEX_6_RE.test(value);
}

export function parseHexColorInput(raw, { allowShorthand = true } = {}) {
  if (typeof raw !== "string") return "";
  const body = raw.trim().replace(/^#/, "");
  if (!allowShorthand && body.length !== 6) return "";
  const normalized = normalizeSignatureInkColor(`#${body}`);
  return isHexInkColor(normalized) ? normalized : "";
}

export function isLightInkColor(inkColor) {
  const normalized = normalizeSignatureInkColor(inkColor);
  if (normalized === "white") return true;
  if (!isHexInkColor(normalized)) return false;
  const n = Number.parseInt(normalized.slice(1), 16);
  const luma = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return luma >= 0.78;
}

function validateOutputSide(raw, label) {
  const text = typeof raw === "number" ? (Number.isInteger(raw) ? String(raw) : "x") : String(raw ?? "").trim();
  if (!text) return { value: null, error: `Ingresa el ${label} en px.` };
  if (!/^-?\d+$/.test(text)) return { value: null, error: `El ${label} debe ser entero.` };
  const value = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(value) || value < 1) return { value: null, error: `Mínimo 1 px de ${label}.` };
  if (value > SIGNATURE_MAX_OUTPUT_SIDE) {
    return { value: null, error: `Máximo ${SIGNATURE_MAX_OUTPUT_SIDE} px de ${label}.` };
  }
  return { value, error: "" };
}

export function validateOutputDimensions(widthInput, heightInput) {
  const w = validateOutputSide(widthInput, "ancho");
  const h = validateOutputSide(heightInput, "alto");
  const pixels = !w.error && !h.error ? w.value * h.value : 0;
  const totalError =
    pixels > SIGNATURE_MAX_OUTPUT_PIXELS ? "Máximo 8 000 000 px en total." : "";
  const error = w.error || h.error || totalError;
  return {
    valid: !error,
    width: !w.error ? w.value : null,
    height: !h.error ? h.value : null,
    pixels,
    widthError: w.error,
    heightError: h.error,
    totalError,
    error,
  };
}

export function resolveInitialOutputDimensions(source, loadedDimensions = null) {
  const explicitW = source?.outputWidth ?? source?.naturalWidth ?? source?.width;
  const explicitH = source?.outputHeight ?? source?.naturalHeight ?? source?.height;
  if (explicitW !== undefined && explicitH !== undefined) {
    const explicit = validateOutputDimensions(explicitW, explicitH);
    if (explicit.valid) {
      return { outputWidth: explicit.width, outputHeight: explicit.height };
    }
  }
  const preserveOutput = source?.preserveOutputDimensions || (!source?.file && (source?.url || source?.dataUrl));
  if (preserveOutput && loadedDimensions) {
    const loaded = validateOutputDimensions(loadedDimensions.width, loadedDimensions.height);
    if (loaded.valid) {
      return { outputWidth: loaded.width, outputHeight: loaded.height };
    }
  }
  return {
    outputWidth: SIGNATURE_OUTPUT_WIDTH,
    outputHeight: SIGNATURE_OUTPUT_HEIGHT,
  };
}

export function normalizeCrop(crop) {
  const source = crop && typeof crop === "object" ? crop : FULL_CROP;
  let width = clamp(Number.isFinite(Number(source.width)) ? Number(source.width) : 1, MIN_CROP_SIZE, 1);
  let height = clamp(Number.isFinite(Number(source.height)) ? Number(source.height) : 1, MIN_CROP_SIZE, 1);
  let x = clamp(Number.isFinite(Number(source.x)) ? Number(source.x) : 0, 0, 1 - MIN_CROP_SIZE);
  let y = clamp(Number.isFinite(Number(source.y)) ? Number(source.y) : 0, 0, 1 - MIN_CROP_SIZE);

  if (x + width > 1) width = Math.max(MIN_CROP_SIZE, 1 - x);
  if (y + height > 1) height = Math.max(MIN_CROP_SIZE, 1 - y);
  if (x + width > 1) x = Math.max(0, 1 - width);
  if (y + height > 1) y = Math.max(0, 1 - height);

  return {
    x: roundCoord(x),
    y: roundCoord(y),
    width: roundCoord(width),
    height: roundCoord(height),
  };
}

export function normalizeRotation(degrees) {
  const num = Number(degrees);
  if (!Number.isFinite(num)) return 0;
  let wrapped = ((num + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180 && num > 0) wrapped = 180;
  return Math.round(wrapped * 10) / 10;
}

export function normalizeEraseStrokes(erase) {
  if (!Array.isArray(erase)) return [];
  return erase
    .filter((stroke) => stroke && Array.isArray(stroke.points) && stroke.points.length > 0)
    .map((stroke) => ({
      radius: roundCoord(clamp(stroke.radius ?? 0.02, 0.002, 0.2)),
      points: stroke.points
        .filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)))
        .map((point) => ({
          x: roundCoord(clamp(point.x, 0, 1)),
          y: roundCoord(clamp(point.y, 0, 1)),
        })),
    }))
    .filter((stroke) => stroke.points.length > 0);
}

export function cloneSignatureSettings(settings, baseDefaults = null) {
  const defaults = baseDefaults && typeof baseDefaults === "object"
    ? { ...FALLBACK_SIGNATURE_SETTINGS, ...baseDefaults }
    : FALLBACK_SIGNATURE_SETTINGS;
  const source = settings && typeof settings === "object" ? settings : defaults;

  const inkColor = normalizeSignatureInkColor(source.inkColor ?? defaults.inkColor);
  const dimCheck = validateOutputDimensions(
    source.outputWidth ?? defaults.outputWidth,
    source.outputHeight ?? defaults.outputHeight
  );
  const fallbackDims = validateOutputDimensions(defaults.outputWidth, defaults.outputHeight);
  const outputWidth = dimCheck.valid
    ? dimCheck.width
    : fallbackDims.valid
      ? fallbackDims.width
      : SIGNATURE_OUTPUT_WIDTH;
  const outputHeight = dimCheck.valid
    ? dimCheck.height
    : fallbackDims.valid
      ? fallbackDims.height
      : SIGNATURE_OUTPUT_HEIGHT;

  return {
    crop: normalizeCrop(source.crop ?? defaults.crop),
    rotation: normalizeRotation(source.rotation ?? defaults.rotation),
    removeBackground: Boolean(source.removeBackground ?? defaults.removeBackground),
    brightness: Math.round(clamp(source.brightness ?? defaults.brightness, -100, 100)),
    contrast: Math.round(clamp(source.contrast ?? defaults.contrast, -100, 100)),
    sensitivity: Math.round(clamp(source.sensitivity ?? defaults.sensitivity, 0, 100)),
    intensity: Math.round(clamp(source.intensity ?? defaults.intensity, 0, 100)),
    noise: Math.round(clamp(source.noise ?? defaults.noise, 0, 100)),
    inkColor,
    scale: Math.round(clamp(source.scale ?? defaults.scale, 25, 200)),
    offsetX: Math.round(clamp(source.offsetX ?? defaults.offsetX, -100, 100)),
    offsetY: Math.round(clamp(source.offsetY ?? defaults.offsetY, -100, 100)),
    outputWidth,
    outputHeight,
    erase: normalizeEraseStrokes(source.erase ?? defaults.erase),
  };
}

export function createDefaultEditorSettings(baseDefaults) {
  return cloneSignatureSettings(baseDefaults, baseDefaults);
}

export function createOriginalSignatureSettings(baseDefaults) {
  return cloneSignatureSettings(
    {
      crop: { ...FULL_CROP },
      rotation: 0,
      removeBackground: false,
      brightness: 0,
      contrast: 0,
      sensitivity: 0,
      intensity: 0,
      noise: 0,
      inkColor: "original",
      scale: 100,
      offsetX: 0,
      offsetY: 0,
      outputWidth: SIGNATURE_OUTPUT_WIDTH,
      outputHeight: SIGNATURE_OUTPUT_HEIGHT,
      erase: [],
    },
    baseDefaults
  );
}

export function isFullCrop(crop) {
  const c = normalizeCrop(crop);
  return c.x <= 0.001 && c.y <= 0.001 && c.width >= 0.999 && c.height >= 0.999;
}

export function isValidInkBounds(inkBounds) {
  if (!inkBounds || typeof inkBounds !== "object") return false;
  const x = Number(inkBounds.x);
  const y = Number(inkBounds.y);
  const width = Number(inkBounds.width);
  const height = Number(inkBounds.height);
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0.001 &&
    height > 0.001
  );
}

export function createAutoEnhanceSettings(currentSettings, inkBounds, baseDefaults) {
  const next = cloneSignatureSettings(currentSettings, baseDefaults);
  next.removeBackground = true;
  next.brightness = 8;
  next.contrast = 26;
  next.sensitivity = 56;
  next.intensity = 68;
  next.noise = 24;
  if (isFullCrop(next.crop) && isValidInkBounds(inkBounds)) {
    next.crop = normalizeCrop(inkBounds);
  }
  return next;
}

export function areSignatureSettingsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.rotation !== b.rotation ||
    a.removeBackground !== b.removeBackground ||
    a.brightness !== b.brightness ||
    a.contrast !== b.contrast ||
    a.sensitivity !== b.sensitivity ||
    a.intensity !== b.intensity ||
    a.noise !== b.noise ||
    a.inkColor !== b.inkColor ||
    a.scale !== b.scale ||
    a.offsetX !== b.offsetX ||
    a.offsetY !== b.offsetY ||
    a.outputWidth !== b.outputWidth ||
    a.outputHeight !== b.outputHeight
  ) {
    return false;
  }
  if (
    a.crop.x !== b.crop.x ||
    a.crop.y !== b.crop.y ||
    a.crop.width !== b.crop.width ||
    a.crop.height !== b.crop.height
  ) {
    return false;
  }
  if (a.erase.length !== b.erase.length) return false;
  for (let i = 0; i < a.erase.length; i += 1) {
    const strokeA = a.erase[i];
    const strokeB = b.erase[i];
    if (strokeA.radius !== strokeB.radius || strokeA.points.length !== strokeB.points.length) {
      return false;
    }
    for (let j = 0; j < strokeA.points.length; j += 1) {
      if (strokeA.points[j].x !== strokeB.points[j].x || strokeA.points[j].y !== strokeB.points[j].y) {
        return false;
      }
    }
  }
  return true;
}

export function brushSizeToNormalizedRadius(sizePercent) {
  const clamped = clamp(sizePercent, 1, 100);
  return roundCoord(0.005 + ((clamped - 1) / 99) * 0.075);
}

export function applyCropHandleDrag(startCrop, handle, dxNorm, dyNorm) {
  const initial = normalizeCrop(startCrop);
  if (handle === "move") {
    const x = clamp(initial.x + dxNorm, 0, 1 - initial.width);
    const y = clamp(initial.y + dyNorm, 0, 1 - initial.height);
    return normalizeCrop({
      x,
      y,
      width: initial.width,
      height: initial.height,
    });
  }

  let left = initial.x;
  let top = initial.y;
  let right = initial.x + initial.width;
  let bottom = initial.y + initial.height;

  if (handle.includes("w")) {
    left = clamp(left + dxNorm, 0, right - MIN_CROP_SIZE);
  }
  if (handle.includes("e")) {
    right = clamp(right + dxNorm, left + MIN_CROP_SIZE, 1);
  }
  if (handle.includes("n")) {
    top = clamp(top + dyNorm, 0, bottom - MIN_CROP_SIZE);
  }
  if (handle.includes("s")) {
    bottom = clamp(bottom + dyNorm, top + MIN_CROP_SIZE, 1);
  }

  return normalizeCrop({
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  });
}

export function validateSignatureUploadFile(file) {
  if (!file) return "Selecciona un archivo de imagen.";
  if (!SIGNATURE_EDITOR_ALLOWED_TYPES.includes(file.type)) {
    return "Formato no permitido. Usa PNG, JPG o WEBP.";
  }
  if (file.size > SIGNATURE_EDITOR_MAX_BYTES) {
    return "La imagen supera el límite de 5 MB.";
  }
  return "";
}

export function buildExportSignatureFileName(rawName = "firma") {
  const cleaned = String(rawName || "firma")
    .replace(/\.[^.]+$/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 64);

  return `${cleaned || "firma"}.png`;
}

export function dataUrlToBlob(dataUrl) {
  const value = String(dataUrl || "").trim();
  const match = value.match(/^data:([^;,]+)?((?:;[^;,]+)*?),(.*)$/s);
  if (!match) {
    throw new Error("El formato dataUrl de la firma no es válido.");
  }

  const mime = match[1] || "image/png";
  const params = match[2] || "";
  const payload = match[3] || "";
  const isBase64 = /;base64(?:$|;)/i.test(params);

  if (isBase64) {
    const binary = globalThis.atob(payload.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  const decoded = decodeURIComponent(payload);
  return new Blob([decoded], { type: mime });
}

export async function loadSignatureSourceBlob(source, { signal, fetchImpl = globalThis.fetch } = {}) {
  if (!source) {
    throw new Error("No se indicó ninguna imagen de firma para editar.");
  }

  if (source.file instanceof Blob) {
    return source.file;
  }

  if (source.dataUrl) {
    try {
      return dataUrlToBlob(source.dataUrl);
    } catch (dataError) {
      if (!source.url) throw dataError;
    }
  }

  if (source.url) {
    if (typeof fetchImpl !== "function") {
      throw new Error("Este navegador no permite descargar la firma remota.");
    }
    const response = await fetchImpl(source.url, { mode: "cors", signal });
    if (!response.ok) {
      throw new Error(`No se pudo cargar la firma existente (HTTP ${response.status}).`);
    }
    const blob = await response.blob();
    if (!blob || blob.size === 0) {
      throw new Error("La firma descargada está vacía.");
    }
    return blob;
  }

  throw new Error("No hay una firma disponible para cargar.");
}

export function getCroppedDimensions(sourceSize, crop) {
  if (!sourceSize || sourceSize.width <= 0 || sourceSize.height <= 0) {
    return { width: 0, height: 0 };
  }
  const normalized = normalizeCrop(crop);
  return {
    width: Math.max(1, Math.round(sourceSize.width * normalized.width)),
    height: Math.max(1, Math.round(sourceSize.height * normalized.height)),
  };
}

export function createBoundedSignatureBlobCache() {
  let originalEntry = null;
  let activeEntry = null;

  return {
    get(sourceId) {
      if (activeEntry && activeEntry.id === sourceId) return activeEntry.blob;
      if (originalEntry && originalEntry.id === sourceId) return originalEntry.blob;
      return null;
    },
    set(sourceId, blob, { isOriginal = false } = {}) {
      const entry = { id: sourceId, blob };
      if (isOriginal || !originalEntry) {
        originalEntry = entry;
      }
      activeEntry = entry;
    },
    delete(sourceId) {
      if (activeEntry && activeEntry.id === sourceId) activeEntry = null;
      if (originalEntry && originalEntry.id === sourceId) originalEntry = null;
    },
    clear() {
      originalEntry = null;
      activeEntry = null;
    },
    size() {
      if (!originalEntry && !activeEntry) return 0;
      if (originalEntry && activeEntry && originalEntry.id !== activeEntry.id) return 2;
      return 1;
    },
  };
}

export function formatEditorBytes(bytes) {
  const size = Number(bytes || 0);
  if (size <= 0) return "";
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

export function formatEditorDimensions(width, height) {
  return width > 0 && height > 0 ? `${width} × ${height} px` : "—";
}

export function formatAspectRatio(width, height) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!(w > 0) || !(h > 0)) return "—";
  let a = w;
  let b = h;
  while (b !== 0) [a, b] = [b, a % b];
  const rw = w / a;
  const rh = h / a;
  if (rw <= 20 && rh <= 20) return `${rw}:${rh}`;
  return w >= h
    ? `${(w / h).toFixed(2).replace(/\.?0+$/, "")}:1`
    : `1:${(h / w).toFixed(2).replace(/\.?0+$/, "")}`;
}

export function computePreviewFrameSize(outputWidth, outputHeight, maxWidth = 240, maxHeight = 140) {
  const w = Number(outputWidth);
  const h = Number(outputHeight);
  if (!(w > 0) || !(h > 0)) return { width: maxWidth, height: Math.round(maxWidth / 2) };
  const scale = Math.min(maxWidth / w, maxHeight / h);
  return {
    width: Math.max(24, Math.min(maxWidth, Math.round(w * scale))),
    height: Math.max(24, Math.min(maxHeight, Math.round(h * scale))),
  };
}
