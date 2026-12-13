import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SIGNATURE_MAX_OUTPUT_PIXELS,
  SIGNATURE_MAX_OUTPUT_SIDE,
  SIGNATURE_OUTPUT_HEIGHT,
  SIGNATURE_OUTPUT_WIDTH,
  normalizeSignatureInkColor,
} from "../src/utils/signatureImageCore.js";
import {
  FULL_CROP,
  MIN_CROP_SIZE,
  SIGNATURE_EDITOR_MAX_BYTES,
  SIGNATURE_INK_COLORS,
  applyCropHandleDrag,
  areSignatureSettingsEqual,
  brushSizeToNormalizedRadius,
  buildExportSignatureFileName,
  cloneSignatureSettings,
  computePreviewFrameSize,
  createAutoEnhanceSettings,
  createBoundedSignatureBlobCache,
  createDefaultEditorSettings,
  createOriginalSignatureSettings,
  dataUrlToBlob,
  formatAspectRatio,
  getCroppedDimensions,
  isHexInkColor,
  isLightInkColor,
  loadSignatureSourceBlob,
  normalizeCrop,
  normalizeRotation,
  parseHexColorInput,
  resolveInitialOutputDimensions,
  validateOutputDimensions,
  validateSignatureUploadFile,
} from "../src/components/printshop/signatureEditorHelpers.js";

// PNG sintético transparente de 1×1 px (sin datos reales).
const SYNTHETIC_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const MOCK_DEFAULTS = {
  crop: { x: 0, y: 0, width: 1, height: 1 },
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
  erase: [],
};

describe("editor local de firmas: carga de fuentes sintéticas", () => {
  it("prefiere dataUrl sobre URL remota sin invocar fetch", async () => {
    let fetchCalled = false;
    const blob = await loadSignatureSourceBlob(
      {
        dataUrl: SYNTHETIC_PNG_DATA_URL,
        url: "https://example.invalid/firma.png",
      },
      {
        fetchImpl: async () => {
          fetchCalled = true;
          throw new Error("No debería llamar fetch si existe dataUrl");
        },
      }
    );

    assert.equal(fetchCalled, false);
    assert.equal(blob.type, "image/png");
    assert.ok(blob.size > 0);
  });

  it("usa fetch(url) cuando no existe dataUrl y reporta error HTTP", async () => {
    const syntheticBlob = dataUrlToBlob(SYNTHETIC_PNG_DATA_URL);
    let requestedUrl = "";
    const loaded = await loadSignatureSourceBlob(
      { url: "https://example.invalid/firma-existente.png" },
      {
        fetchImpl: async (url) => {
          requestedUrl = url;
          return { ok: true, status: 200, blob: async () => syntheticBlob };
        },
      }
    );

    assert.equal(requestedUrl, "https://example.invalid/firma-existente.png");
    assert.equal(loaded.size, syntheticBlob.size);

    await assert.rejects(
      () =>
        loadSignatureSourceBlob(
          { url: "https://example.invalid/404.png" },
          {
            fetchImpl: async () => ({ ok: false, status: 404, blob: async () => new Blob() }),
          }
        ),
      /HTTP 404/
    );
  });

  it("retorna directamente el archivo local si source.file es Blob", async () => {
    const localBlob = dataUrlToBlob(SYNTHETIC_PNG_DATA_URL);
    const loaded = await loadSignatureSourceBlob({ file: localBlob });
    assert.equal(loaded, localBlob);
  });

  it("limita la caché de Blobs a la fuente original y la activa actual sin acumular reemplazos", () => {
    const cache = createBoundedSignatureBlobCache();
    const b1 = new Blob(["orig"], { type: "image/png" });
    const b2 = new Blob(["rep1"], { type: "image/png" });
    const b3 = new Blob(["rep2"], { type: "image/png" });
    const b4 = new Blob(["rep3"], { type: "image/png" });

    cache.set(1, b1, { isOriginal: true });
    assert.equal(cache.size(), 1);
    assert.equal(cache.get(1), b1);

    cache.set(2, b2);
    assert.equal(cache.size(), 2);
    assert.equal(cache.get(1), b1);
    assert.equal(cache.get(2), b2);

    cache.set(3, b3);
    cache.set(4, b4);
    assert.equal(cache.size(), 2);
    assert.equal(cache.get(1), b1);
    assert.equal(cache.get(2), null);
    assert.equal(cache.get(3), null);
    assert.equal(cache.get(4), b4);

    // Al volver a activar la fuente original, se descarta el último reemplazo.
    cache.set(1, b1, { isOriginal: true });
    assert.equal(cache.size(), 1);
    assert.equal(cache.get(4), null);
    assert.equal(cache.get(1), b1);

    cache.clear();
    assert.equal(cache.size(), 0);
    assert.equal(cache.get(1), null);
  });
});

describe("editor local de firmas: recorte, ajustes e historial inmutable", () => {
  it("mantiene el recorte dentro de [0, 1] y respeta tamaño mínimo en todos los bordes", () => {
    const start = { x: 0.2, y: 0.2, width: 0.5, height: 0.4 };

    const moved = applyCropHandleDrag(start, "move", 0.6, -0.5);
    assert.equal(moved.x, 0.5);
    assert.equal(moved.y, 0);
    assert.equal(moved.width, 0.5);
    assert.equal(moved.height, 0.4);

    const shrunk = applyCropHandleDrag(start, "nw", 0.9, 0.9);
    assert.ok(shrunk.width >= MIN_CROP_SIZE);
    assert.ok(shrunk.height >= MIN_CROP_SIZE);
    assert.ok(shrunk.x + shrunk.width <= 1);
    assert.ok(shrunk.y + shrunk.height <= 1);

    const expanded = applyCropHandleDrag(start, "se", 2, 2);
    assert.equal(expanded.x + expanded.width, 1);
    assert.equal(expanded.y + expanded.height, 1);
  });

  it("calcula dimensiones recortadas en píxeles", () => {
    const dims = getCroppedDimensions(
      { width: 2000, height: 1000 },
      { x: 0.1, y: 0.2, width: 0.5, height: 0.5 }
    );
    assert.deepEqual(dims, { width: 1000, height: 500 });
  });

  it("aplica mejora automática usando inkBounds cuando el recorte es completo y respeta recorte manual", () => {
    const defaults = createDefaultEditorSettings(MOCK_DEFAULTS);
    const inkBounds = { x: 0.15, y: 0.25, width: 0.7, height: 0.4 };

    const enhancedAuto = createAutoEnhanceSettings(defaults, inkBounds, MOCK_DEFAULTS);
    assert.equal(enhancedAuto.removeBackground, true);
    assert.deepEqual(enhancedAuto.crop, normalizeCrop(inkBounds));
    assert.ok(enhancedAuto.contrast > 0);

    const manualCropSettings = {
      ...defaults,
      crop: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
    };
    const enhancedManual = createAutoEnhanceSettings(manualCropSettings, inkBounds, MOCK_DEFAULTS);
    assert.deepEqual(enhancedManual.crop, { x: 0.1, y: 0.1, width: 0.4, height: 0.4 });
  });

  it("diferencia restaurar original vs restablecer predeterminados y clona sin mutaciones", () => {
    const original = createOriginalSignatureSettings(MOCK_DEFAULTS);
    const defaults = createDefaultEditorSettings(MOCK_DEFAULTS);

    assert.equal(original.removeBackground, false);
    assert.deepEqual(original.crop, FULL_CROP);
    assert.equal(defaults.removeBackground, true);
    assert.equal(areSignatureSettingsEqual(original, defaults), false);

    const withStroke = cloneSignatureSettings(
      {
        ...defaults,
        erase: [{ radius: 0.02, points: [{ x: 0.2, y: 0.3 }, { x: 0.5, y: 0.4 }] }],
      },
      MOCK_DEFAULTS
    );
    const copy = cloneSignatureSettings(withStroke, MOCK_DEFAULTS);
    assert.equal(areSignatureSettingsEqual(withStroke, copy), true);

    copy.erase[0].points[0].x = 0.9;
    assert.equal(withStroke.erase[0].points[0].x, 0.2);
    assert.equal(areSignatureSettingsEqual(withStroke, copy), false);
  });

  it("normaliza rotación, radio del borrador, nombres PNG y validaciones de archivo", () => {
    assert.equal(normalizeRotation(270), -90);
    assert.equal(normalizeRotation(-270), 90);
    assert.equal(normalizeRotation(180), 180);

    const smallRadius = brushSizeToNormalizedRadius(1);
    const largeRadius = brushSizeToNormalizedRadius(100);
    assert.ok(smallRadius > 0 && smallRadius < largeRadius && largeRadius <= 0.1);

    assert.equal(buildExportSignatureFileName("Firma María José.jpg"), "firma-maria-jose.png");
    assert.equal(buildExportSignatureFileName("   "), "firma.png");

    assert.equal(
      validateSignatureUploadFile({ type: "image/png", size: 1024 }),
      ""
    );
    assert.match(
      validateSignatureUploadFile({ type: "image/gif", size: 1024 }),
      /Formato no permitido/
    );
    assert.match(
      validateSignatureUploadFile({ type: "image/png", size: SIGNATURE_EDITOR_MAX_BYTES + 1 }),
      /5 MB/
    );
  });
});

describe("editor local de firmas: color de tinta (blanco y personalizado hex)", () => {
  it("mantiene original por defecto e incluye blanco en los preajustes", () => {
    const defaults = createDefaultEditorSettings(MOCK_DEFAULTS);
    assert.equal(defaults.inkColor, "original");
    assert.deepEqual(
      SIGNATURE_INK_COLORS.map((item) => item.id),
      ["original", "black", "blue", "white"]
    );
  });

  it("reutiliza normalizeSignatureInkColor y preserva blanco y #rrggbb en minúsculas", () => {
    assert.equal(normalizeSignatureInkColor("original"), "original");
    assert.equal(normalizeSignatureInkColor("black"), "black");
    assert.equal(normalizeSignatureInkColor("blue"), "blue");
    assert.equal(normalizeSignatureInkColor("white"), "white");
    assert.equal(normalizeSignatureInkColor("#FF00AA"), "#ff00aa");
    assert.equal(normalizeSignatureInkColor("  #0A1b2C  "), "#0a1b2c");
    assert.equal(normalizeSignatureInkColor("magenta"), "original");
    assert.equal(isHexInkColor("#0a1b2c"), true);
    assert.equal(isHexInkColor("#0A1B2C"), false);
    assert.equal(isHexInkColor("white"), false);

    const cloned = cloneSignatureSettings({ ...MOCK_DEFAULTS, inkColor: "#AB12CD" }, MOCK_DEFAULTS);
    assert.equal(cloned.inkColor, "#ab12cd");

    const clonedWhite = cloneSignatureSettings({ ...MOCK_DEFAULTS, inkColor: "white" }, MOCK_DEFAULTS);
    assert.equal(clonedWhite.inkColor, "white");
    assert.equal(areSignatureSettingsEqual(cloned, clonedWhite), false);
  });

  it("permite pegar cualquier tono hex válido e identifica tintas claras", () => {
    assert.equal(parseHexColorInput("#FF3366"), "#ff3366");
    assert.equal(parseHexColorInput("  00aacc  "), "#00aacc");
    assert.equal(parseHexColorInput("#f0a"), "#ff00aa");
    assert.equal(parseHexColorInput("FFF"), "#ffffff");
    assert.equal(parseHexColorInput("#f0a", { allowShorthand: false }), "");
    assert.equal(parseHexColorInput("#12345g"), "");
    assert.equal(parseHexColorInput("rgb(255,0,0)"), "");
    assert.equal(parseHexColorInput(""), "");

    assert.equal(isLightInkColor("white"), true);
    assert.equal(isLightInkColor("#ffffff"), true);
    assert.equal(isLightInkColor("#f1f5f9"), true);
    assert.equal(isLightInkColor("original"), false);
    assert.equal(isLightInkColor("black"), false);
    assert.equal(isLightInkColor("blue"), false);
    assert.equal(isLightInkColor("#1d4ed8"), false);
  });
});

describe("editor local de firmas: dimensiones de salida, reapertura y vista previa", () => {
  it("usa 2000x1000 por defecto y valida enteros 1..4096 y máximo 8 000 000 píxeles", () => {
    const defaults = createDefaultEditorSettings(MOCK_DEFAULTS);
    assert.equal(defaults.outputWidth, SIGNATURE_OUTPUT_WIDTH);
    assert.equal(defaults.outputHeight, SIGNATURE_OUTPUT_HEIGHT);

    assert.equal(validateOutputDimensions(1, 1).valid, true);
    assert.equal(validateOutputDimensions(SIGNATURE_MAX_OUTPUT_SIDE, 1).valid, true);
    assert.equal(validateOutputDimensions(1, SIGNATURE_MAX_OUTPUT_SIDE).valid, true);
    assert.equal(validateOutputDimensions(4096, 1953).valid, true);
    assert.equal(validateOutputDimensions(2000, 4000).pixels, SIGNATURE_MAX_OUTPUT_PIXELS);
    assert.equal(validateOutputDimensions(2000, 4000).valid, true);

    assert.match(validateOutputDimensions("", "1000").widthError, /Ingresa el ancho/);
    assert.match(validateOutputDimensions("1200.5", "600").widthError, /entero/);
    assert.match(validateOutputDimensions("0", "1000").widthError, /Mínimo 1 px/);
    assert.match(validateOutputDimensions("1000", "-20").heightError, /Mínimo 1 px/);
    assert.match(validateOutputDimensions("4097", "1000").widthError, /Máximo 4096 px/);
    assert.match(validateOutputDimensions("1000", "5000").heightError, /Máximo 4096 px/);
    assert.match(validateOutputDimensions("4096", "1954").totalError, /8 000 000/);
    assert.match(validateOutputDimensions(3000, 3000).error, /8 000 000/);
  });

  it("mantiene dimensiones guardadas al reabrir una firma existente y usa 2000x1000 para nueva imagen", () => {
    // Reapertura por URL remota (blanca o cualquier color) usa dimensiones reales cargadas
    assert.deepEqual(
      resolveInitialOutputDimensions(
        { url: "https://example.invalid/firma-blanca.png" },
        { width: 1200, height: 800 }
      ),
      { outputWidth: 1200, outputHeight: 800 }
    );

    // Reapertura por dataUrl conserva sus dimensiones reales
    assert.deepEqual(
      resolveInitialOutputDimensions(
        { dataUrl: SYNTHETIC_PNG_DATA_URL },
        { width: 1000, height: 1000 }
      ),
      { outputWidth: 1000, outputHeight: 1000 }
    );

    // Metadato explícito en source prevalece desde la apertura
    assert.deepEqual(
      resolveInitialOutputDimensions({ naturalWidth: 1600, naturalHeight: 600 }, null),
      { outputWidth: 1600, outputHeight: 600 }
    );

    // Imagen nueva desde archivo local usa estándar 2000x1000
    assert.deepEqual(
      resolveInitialOutputDimensions(
        { file: new Blob(["img"], { type: "image/png" }) },
        { width: 3200, height: 1800 }
      ),
      { outputWidth: 2000, outputHeight: 1000 }
    );
  });

  it("propaga color y dimensiones en settings, igualdad de historial, auto-mejora y preview sin deformación", () => {
    const base = createDefaultEditorSettings(MOCK_DEFAULTS);
    const custom = cloneSignatureSettings(
      { ...base, inkColor: "#14B8A6", outputWidth: 1200, outputHeight: 800 },
      MOCK_DEFAULTS
    );
    assert.equal(custom.inkColor, "#14b8a6");
    assert.equal(custom.outputWidth, 1200);
    assert.equal(custom.outputHeight, 800);
    assert.equal(areSignatureSettingsEqual(base, custom), false);

    // Valores fuera de contrato caen de forma segura al estándar al clonar
    const invalidDims = cloneSignatureSettings(
      { ...base, outputWidth: 4096, outputHeight: 4096 },
      MOCK_DEFAULTS
    );
    assert.equal(invalidDims.outputWidth, 2000);
    assert.equal(invalidDims.outputHeight, 1000);

    // Mejora automática conserva color y dimensiones elegidas
    const enhanced = createAutoEnhanceSettings(
      custom,
      { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
      MOCK_DEFAULTS
    );
    assert.equal(enhanced.inkColor, "#14b8a6");
    assert.equal(enhanced.outputWidth, 1200);
    assert.equal(enhanced.outputHeight, 800);

    // Proporción y marco de preview sin deformación
    assert.equal(formatAspectRatio(2000, 1000), "2:1");
    assert.equal(formatAspectRatio(1000, 1000), "1:1");
    assert.equal(formatAspectRatio(1200, 800), "3:2");
    assert.equal(formatAspectRatio(800, 1200), "2:3");
    assert.equal(formatAspectRatio(1920, 1081), "1.78:1");

    assert.deepEqual(computePreviewFrameSize(2000, 1000, 240, 140), { width: 240, height: 120 });
    assert.deepEqual(computePreviewFrameSize(1000, 1000, 240, 140), { width: 140, height: 140 });
    assert.deepEqual(computePreviewFrameSize(600, 1200, 240, 140), { width: 70, height: 140 });
  });
});
