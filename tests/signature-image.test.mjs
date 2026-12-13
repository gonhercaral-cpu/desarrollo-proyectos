import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SIGNATURE_SETTINGS,
  SIGNATURE_EXPORT_MAX_BYTES,
  SIGNATURE_MAX_OUTPUT_PIXELS,
  SIGNATURE_MAX_OUTPUT_SIDE,
  createSignatureProcessor,
  inspectSignatureBytes,
  normalizeSignatureInkColor,
  normalizeSignatureSettings,
} from "../src/utils/signatureImage.js";
import {
  SIGNATURE_MAX_BYTES,
  applyInkAdjustments,
  composeSignature,
  createImage,
} from "../src/utils/signatureImageCore.js";
import { createSignatureEngine } from "../src/utils/signatureImageEngine.js";
import {
  buildSignatureImageFields,
  buildSignatureStorageFileName,
  isDefiniteWriteFailure,
  prepareSignatureForUpload,
} from "../src/utils/signaturePersistence.js";
import {
  isIssuedCertificate,
  resolveCertificateSignatureSource,
} from "../src/utils/certificateSignatureSource.js";
import {
  CERTIFICATE_SIGNER_TYPES,
  RECEPTION_MANAGER_TYPE,
  getCertificateSignerTypeLabel,
  getDefaultCertificateSignerRole,
  normalizeCertificateSignerType,
  normalizeSignatureSlotCategories,
  signerMatchesSlotCategory,
} from "../src/utils/certificatePeople.js";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  buildPublicCertificatePeople,
  normalizeCertificateSignerType: normalizeBackendType,
} = require("../functions/certificatePeople.js");

// --- Fixtures sintéticos (sin firmas reales) -------------------------------

function pngBytes(width, height, total = 64) {
  const bytes = new Uint8Array(total);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

function setPixel(image, x, y, [r, g, b, a = 255]) {
  const i = (y * image.width + x) * 4;
  image.data.set([r, g, b, a], i);
}

function alphaAt(image, x, y) {
  return image.data[(y * image.width + x) * 4 + 3];
}

// Papel blanco con trazo diagonal oscuro y una línea fina gris claro.
function paperWithStroke({ width = 600, height = 300 } = {}) {
  const image = createImage(width, height);
  for (let i = 0; i < width * height; i += 1) image.data.set([250, 250, 248, 255], i * 4);
  for (let x = 100; x < 500; x += 1) {
    const y = 100 + Math.round((x - 100) / 4);
    for (let t = -2; t <= 2; t += 1) setPixel(image, x, y + t, [20, 20, 30]);
  }
  for (let x = 120; x < 480; x += 1) setPixel(image, x, 220, [170, 170, 170]);
  return image;
}

const fakeCodec = (image) => ({
  decode: async () => image,
  encode: async (out) => ({ encoded: true, ...out }),
});

// --- Validación -------------------------------------------------------------

test("inspectSignatureBytes lee formato real y dimensiones de PNG", () => {
  const info = inspectSignatureBytes(pngBytes(800, 400));
  assert.deepEqual({ format: info.format, width: info.width, height: info.height }, { format: "png", width: 800, height: 400 });
});

test("rechaza archivos vacíos, otros formatos y MIME falsificado", () => {
  assert.throws(() => inspectSignatureBytes(new Uint8Array(0)), { code: "empty" });
  const gif = new Uint8Array(64);
  gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  assert.throws(() => inspectSignatureBytes(gif), { code: "format" });
  const texto = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg> contenido");
  assert.throws(() => inspectSignatureBytes(texto), { code: "format" });
});

test("rechaza imágenes dañadas, demasiado pesadas o con dimensiones excesivas", () => {
  assert.throws(() => inspectSignatureBytes(pngBytes(0, 0)), { code: "corrupt" });
  assert.throws(() => inspectSignatureBytes(pngBytes(9000, 100)), { code: "dimensions" });
  assert.throws(() => inspectSignatureBytes(pngBytes(6000, 5000)), { code: "dimensions" });
  assert.throws(() => inspectSignatureBytes(new Uint8Array(SIGNATURE_MAX_BYTES + 1)), { code: "too-large" });
});

test("lee dimensiones de JPEG y WEBP", () => {
  const jpeg = new Uint8Array(40);
  jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x90, 0x03, 0x20]);
  assert.deepEqual(
    (({ format, width, height }) => ({ format, width, height }))(inspectSignatureBytes(jpeg)),
    { format: "jpeg", width: 800, height: 400 }
  );
  const webp = new Uint8Array(40);
  webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
  webp.set([0x1f, 0x03, 0x00], 24); // ancho-1 = 799
  webp.set([0x8f, 0x01, 0x00], 27); // alto-1 = 399
  assert.deepEqual(
    (({ format, width, height }) => ({ format, width, height }))(inspectSignatureBytes(webp)),
    { format: "webp", width: 800, height: 400 }
  );
});

function jpegWithOrientation(width, height, orientation, { little = false } = {}) {
  const u16 = (v) => (little ? [v & 255, v >> 8] : [v >> 8, v & 255]);
  const u32 = (v) => (little ? [v & 255, (v >> 8) & 255, 0, 0] : [0, 0, (v >> 8) & 255, v & 255]);
  const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1),
    ...u16(0x0112), ...u16(3), ...(little ? [1, 0, 0, 0] : [0, 0, 0, 1]), ...u16(orientation), 0, 0, ...u32(0)];
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255, ...exif,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);
}

test("JPEG con EXIF 5-8 reporta dimensiones orientadas; 1-4 y sin EXIF no cambian", () => {
  // Foto de cámara 6000x4000 con giro 90/270: se muestra como 4000x6000 (no se deforma al reducir).
  for (const little of [false, true]) {
    for (const o of [5, 6, 7, 8]) {
      const info = inspectSignatureBytes(jpegWithOrientation(6000, 4000, o, { little }));
      assert.deepEqual([info.width, info.height], [4000, 6000], `orientación ${o}`);
    }
    for (const o of [1, 2, 3, 4]) {
      const info = inspectSignatureBytes(jpegWithOrientation(6000, 4000, o, { little }));
      assert.deepEqual([info.width, info.height], [6000, 4000], `orientación ${o}`);
    }
  }
  // Proporción tras limitar el lado a 4096 conserva la relación orientada (2:3).
  const { width, height } = inspectSignatureBytes(jpegWithOrientation(6000, 4000, 6));
  const ratio = Math.min(1, 4096 / Math.max(width, height));
  assert.ok(Math.abs(Math.round(width * ratio) / Math.round(height * ratio) - 2 / 3) < 0.001);
});

test("normalizeSignatureSettings acota valores y descarta puntos inválidos", () => {
  const s = normalizeSignatureSettings({
    crop: { x: 0.9, y: -1, width: 5, height: 0 },
    rotation: 450,
    brightness: 500,
    scale: 1,
    inkColor: "rojo",
    erase: [{ points: [{ x: 2, y: 0.5 }, { x: "a", y: 0 }], radius: 9 }, { points: [] }],
  });
  assert.ok(s.crop.x + s.crop.width <= 1 && s.crop.height > 0 && s.crop.y === 0);
  assert.equal(s.rotation, 90);
  assert.equal(s.brightness, 100);
  assert.equal(s.scale, 25);
  assert.equal(s.inkColor, "original");
  assert.equal(s.erase.length, 1);
  assert.deepEqual(s.erase[0].points, [{ x: 1, y: 0.5 }]);
  assert.equal(s.erase[0].radius, 0.25);
  assert.equal(normalizeSignatureSettings(DEFAULT_SIGNATURE_SETTINGS).removeBackground, true);
});

// --- Procesamiento de píxeles ----------------------------------------------

test("elimina el fondo conservando trazos oscuros y finos", () => {
  const { image, inkBounds, empty } = applyInkAdjustments(paperWithStroke(), { sensitivity: 70 });
  assert.equal(empty, false);
  assert.equal(alphaAt(image, 5, 5), 0);
  assert.equal(alphaAt(image, 300, 100 + 50), 255);
  assert.ok(alphaAt(image, 300, 220) > 100, "la línea fina debe sobrevivir");
  // Tinta en x=100..499, y=98..220 de 600x300 más margen de seguridad de 12 px por lado.
  assert.ok(inkBounds.x > 0.14 && inkBounds.x < 0.16);
  assert.ok(inkBounds.width > 0.69 && inkBounds.width < 0.73);
  assert.ok(inkBounds.y > 0.27 && inkBounds.y < 0.30);
});

test("mayor sensibilidad conserva más trazo tenue que menor sensibilidad", () => {
  const strong = applyInkAdjustments(paperWithStroke(), { sensitivity: 100 }).image;
  const weak = applyInkAdjustments(paperWithStroke(), { sensitivity: 0 }).image;
  assert.ok(alphaAt(strong, 300, 220) > alphaAt(weak, 300, 220));
});

test("sin quitar fondo conserva el papel opaco", () => {
  const { image } = applyInkAdjustments(paperWithStroke(), { removeBackground: false });
  assert.equal(alphaAt(image, 5, 5), 255);
});

test("el ruido elimina motas pero no el trazo", () => {
  const source = paperWithStroke();
  setPixel(source, 30, 30, [10, 10, 10]);
  setPixel(source, 31, 30, [10, 10, 10]);
  const noisy = applyInkAdjustments(source, { noise: 0 });
  const clean = applyInkAdjustments(source, { noise: 100 });
  assert.ok(alphaAt(noisy.image, 30, 30) > 0);
  assert.equal(alphaAt(clean.image, 30, 30), 0);
  assert.equal(alphaAt(clean.image, 300, 150), 255);
  assert.ok(clean.inkBounds.x > noisy.inkBounds.x, "las motas no deben ampliar inkBounds");
});

test("borrar con trazos normalizados elimina tinta y reduce límites", () => {
  const base = applyInkAdjustments(paperWithStroke(), {});
  const erased = applyInkAdjustments(paperWithStroke(), {
    erase: [{ points: [{ x: 0.6, y: 0.2 }, { x: 0.9, y: 0.9 }], radius: 0.08 }],
  });
  assert.equal(alphaAt(erased.image, 400, 175), 0);
  assert.ok(erased.inkBounds.width < base.inkBounds.width);
});

test("inkColor azul/negro recolorea sin perder alfa", () => {
  const blue = applyInkAdjustments(paperWithStroke(), { inkColor: "blue" }).image;
  const i = (150 * blue.width + 300) * 4;
  assert.ok(blue.data[i + 2] > blue.data[i] && blue.data[i + 3] === 255);
  const black = applyInkAdjustments(paperWithStroke(), { inkColor: "black" }).image;
  assert.deepEqual([...black.data.slice(i, i + 3)], [0, 0, 0]);
});

test("imagen en blanco se reporta vacía", () => {
  const blank = createImage(100, 50);
  blank.data.fill(255);
  const result = applyInkAdjustments(blank, {});
  assert.equal(result.empty, true);
  assert.deepEqual(result.inkBounds, { x: 0, y: 0, width: 0, height: 0 });
});

test("fotografías con sombra de fondo no se convierten en tinta", () => {
  const photo = createImage(400, 200);
  for (let y = 0; y < 200; y += 1) {
    for (let x = 0; x < 400; x += 1) {
      const v = 255 - Math.round((x / 400) * 60);
      photo.data.set([v, v, v, 255], (y * 400 + x) * 4);
    }
  }
  assert.equal(applyInkAdjustments(photo, {}).empty, true);
});

// --- Composición y motor -----------------------------------------------------

test("exporta 2000x1000, centra la tinta y respeta escala/desplazamiento", () => {
  const { image: adjusted, inkBounds } = applyInkAdjustments(paperWithStroke(), {});
  const crop = { x: inkBounds.x, y: inkBounds.y, width: inkBounds.width, height: inkBounds.height };
  const base = composeSignature(adjusted, { crop }, { outWidth: 2000, outHeight: 1000 });
  assert.equal(base.image.width, 2000);
  assert.equal(base.image.height, 1000);
  const half = composeSignature(adjusted, { crop, scale: 50 }, { outWidth: 2000, outHeight: 1000 });
  const shifted = composeSignature(adjusted, { crop, scale: 50, offsetX: 50 }, { outWidth: 2000, outHeight: 1000 });
  const count = (img, from, to) => {
    let n = 0;
    for (let x = from; x < to; x += 1) for (let y = 0; y < 1000; y += 1) if (alphaAt(img, x, y) > 0) n += 1;
    return n;
  };
  assert.ok(count(half.image, 0, 1000) > 0 && count(half.image, 1000, 2000) > 0, "centrada");
  assert.equal(count(shifted.image, 0, 400), 0, "desplazada a la derecha");
  assert.ok(count(shifted.image, 1000, 2000) > count(half.image, 1000, 2000));
});

test("el giro de 90 grados intercambia proporciones y no recorta tinta", () => {
  const source = createImage(400, 100);
  source.data.fill(255);
  for (let x = 20; x < 380; x += 1) for (let y = 45; y < 55; y += 1) setPixel(source, x, y, [0, 0, 0]);
  const { image } = applyInkAdjustments(source, {});
  const rotated = composeSignature(image, { rotation: 90 }, { outWidth: 2000, outHeight: 1000 });
  let minX = 2000; let maxX = 0; let minY = 1000; let maxY = 0;
  for (let y = 0; y < 1000; y += 1) for (let x = 0; x < 2000; x += 1) {
    if (alphaAt(rotated.image, x, y) > 128) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  }
  assert.ok(maxY - minY > (maxX - minX) * 5, "ahora es vertical");
  // 360 de 400 px de largo original → ~90 % del alto del lienzo, sin recortarse.
  assert.ok(maxY - minY > 800 && minY >= 0 && maxY <= 999);
});

test("lowResolution avisa al ampliar mucho un recorte pequeño", () => {
  const image = createImage(300, 150);
  const small = composeSignature(image, { crop: { x: 0.3, y: 0.3, width: 0.1, height: 0.1 } }, { outWidth: 2000, outHeight: 1000, fullScaleSource: image });
  assert.equal(small.lowResolution, true);
  const full = composeSignature(createImage(3000, 1500), {}, { outWidth: 2000, outHeight: 1000 });
  assert.equal(full.lowResolution, false);
});

test("el procesador valida bytes, renderiza vista previa y exportación y libera memoria", async () => {
  const source = paperWithStroke();
  const processor = createSignatureProcessor({ createWorker: () => null, codec: fakeCodec(source) });
  const bytes = pngBytes(600, 300);
  const blob = new Blob([bytes], { type: "image/png" });

  const info = await processor.load(blob);
  assert.equal(info.width, 600);

  const preview = await processor.render(DEFAULT_SIGNATURE_SETTINGS);
  assert.equal(preview.blob.width, 1000);
  assert.equal(preview.empty, false);
  assert.ok(preview.inkBounds.width > 0);

  const exported = await processor.render({ ...DEFAULT_SIGNATURE_SETTINGS, crop: preview.inkBounds }, { exportPng: true });
  assert.equal(exported.blob.width, 2000);
  assert.equal(exported.blob.height, 1000);

  await assert.rejects(processor.load(new Blob([new Uint8Array(20)])), { code: "format" });
  processor.dispose();
  await assert.rejects(processor.render(DEFAULT_SIGNATURE_SETTINGS), { code: "disposed" });
});

test("render marca empty si recorte o borrador vacían el resultado y conserva inkBounds para recuperar", async () => {
  const processor = createSignatureProcessor({ createWorker: () => null, codec: fakeCodec(paperWithStroke()) });
  await processor.load(new Blob([pngBytes(600, 300)]));
  const base = await processor.render(DEFAULT_SIGNATURE_SETTINGS);
  assert.equal(base.empty, false);

  const cropped = await processor.render({ ...DEFAULT_SIGNATURE_SETTINGS, crop: { x: 0, y: 0, width: 0.05, height: 0.05 } });
  assert.equal(cropped.empty, true);
  assert.deepEqual(cropped.inkBounds, base.inkBounds);

  const wiped = await processor.render({
    ...DEFAULT_SIGNATURE_SETTINGS,
    erase: [{ points: [{ x: 0.5, y: 0.5 }], radius: 0.25 }, { points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }], radius: 0.25 }],
  }, { exportPng: true });
  assert.equal(wiped.empty, true);
  assert.ok(wiped.inkBounds.width > 0.5, "inkBounds sin borrados para poder deshacer");
  processor.dispose();
});

test("el margen de autorrecorte se aplica una sola vez", async () => {
  const processor = createSignatureProcessor({ createWorker: () => null, codec: fakeCodec(paperWithStroke()) });
  await processor.load(new Blob([pngBytes(600, 300)]));
  const first = await processor.render(DEFAULT_SIGNATURE_SETTINGS);
  const second = await processor.render({ ...DEFAULT_SIGNATURE_SETTINGS, crop: first.inkBounds });
  assert.deepEqual(second.inkBounds, first.inkBounds);
  assert.equal(second.empty, false);
  processor.dispose();
});

test("render sin cargar y fallo de decodificación producen errores controlados", async () => {
  const engine = createSignatureEngine({ decode: async () => { throw new Error("boom"); }, encode: async () => null });
  await assert.rejects(engine.render({}), { code: "not-loaded" });
  await assert.rejects(engine.load(pngBytes(100, 100)), { code: "decode" });
});

// --- Persistencia y categoría -------------------------------------------------

test("el PNG confirmado 2000x1000 se sube tal cual y los demás se normalizan sin subir el original", async () => {
  const confirmed = new Blob([pngBytes(2000, 1000)], { type: "image/png" });
  let processed = 0;
  const createProcessor = () => ({
    load: async () => {},
    render: async (settings, opts) => {
      processed += 1;
      assert.equal(settings.removeBackground, false);
      assert.equal(opts.exportPng, true);
      return { blob: new Blob([pngBytes(2000, 1000)], { type: "image/png" }) };
    },
    dispose: () => { processed += 100; },
  });

  const same = await prepareSignatureForUpload(confirmed, { createProcessor });
  assert.equal(same.blob, confirmed);
  assert.equal(same.reprocessed, false);
  assert.equal(processed, 0);

  const raw = new Blob([pngBytes(5000, 3000)], { type: "image/png" });
  const normalized = await prepareSignatureForUpload(raw, { createProcessor });
  assert.notEqual(normalized.blob, raw);
  assert.equal(normalized.reprocessed, true);
  assert.equal(processed, 101, "el procesador se libera siempre");
  assert.equal(normalized.normalizedAspectRatio, 2);
});

test("la persistencia rechaza archivos no PNG/JPG/WEBP y salidas inválidas", async () => {
  const fake = new Blob([new TextEncoder().encode("MZ no soy una imagen en absoluto")], { type: "image/png" });
  await assert.rejects(prepareSignatureForUpload(fake), { code: "format" });
  const badOutput = () => ({
    load: async () => {},
    render: async () => ({ blob: new Blob([pngBytes(4096, 4096)]) }),
    dispose: () => {},
  });
  await assert.rejects(
    prepareSignatureForUpload(new Blob([pngBytes(5000, 3000)]), { createProcessor: badOutput }),
    { code: "output" }
  );
});

test("los campos de Firestore no duplican la imagen en base64 y conservan la URL nueva", () => {
  const fields = buildSignatureImageFields({
    prepared: { naturalWidth: 2000, naturalHeight: 1000, aspectRatio: 2, normalizedAspectRatio: 2 },
    signatureUrl: "https://example.test/nueva.png",
    storagePath: "printshop/signatures/reception-managers/u1/1-firma.png",
  });
  assert.equal(fields.signatureDataUrl, "");
  assert.equal(fields.signatureUrl, "https://example.test/nueva.png");
  assert.equal(buildSignatureStorageFileName("Firma Ñandú.JPG", { now: 5, nonce: "ab" }), "5-ab-Firma-Nandu.png");
});

test("guardados simultáneos con mismo nombre y marca de tiempo usan rutas distintas", () => {
  const names = new Set(Array.from({ length: 50 }, () => buildSignatureStorageFileName("firma", { now: 1 })));
  assert.equal(names.size, 50);
});

test("solo un rechazo definitivo de Firestore permite limpiar el PNG nuevo", () => {
  for (const code of ["permission-denied", "invalid-argument", "firestore/failed-precondition"]) {
    assert.equal(isDefiniteWriteFailure({ code }), true, code);
  }
  for (const code of ["unavailable", "deadline-exceeded", "cancelled", "unknown", ""]) {
    assert.equal(isDefiniteWriteFailure({ code }), false, code);
  }
  assert.equal(isDefiniteWriteFailure(new Error("sin código")), false);
});

test("la persistencia rechaza PNG procesados de más de 2 MB", async () => {
  const big = new Uint8Array(2 * 1024 * 1024 + 1);
  big.set(pngBytes(2000, 1000));
  const bigProcessor = () => ({
    load: async () => {},
    render: async () => ({ blob: new Blob([big], { type: "image/png" }) }),
    dispose: () => {},
  });
  await assert.rejects(
    prepareSignatureForUpload(new Blob([big], { type: "image/png" }), { createProcessor: bigProcessor }),
    { code: "output-too-large" }
  );
  const ok = new Uint8Array(2 * 1024 * 1024);
  ok.set(pngBytes(2000, 1000));
  assert.equal((await prepareSignatureForUpload(new Blob([ok], { type: "image/png" }))).reprocessed, false);
});

test("snapshot histórico manda sobre la firma actual solo en documentos emitidos", () => {
  const signer = { signatureDataUrl: "", signatureUrl: "https://actual/nueva.png", storagePath: "printshop/signatures/teachers/u/nueva.png" };
  const snapshot = { snapshotDataUrl: "", snapshotUrl: "https://historica/vieja.png" };
  const issued = resolveCertificateSignatureSource({ issued: true, signer, ...snapshot, fallback: "def" });
  assert.deepEqual(issued, { src: "https://historica/vieja.png", storagePath: "", origin: "snapshot" });
  const draft = resolveCertificateSignatureSource({ issued: false, signer, ...snapshot, fallback: "def" });
  assert.equal(draft.src, "https://actual/nueva.png");
  assert.equal(draft.storagePath, signer.storagePath);
  assert.equal(resolveCertificateSignatureSource({ issued: true, signer, fallback: "def" }).origin, "signer");
  assert.equal(resolveCertificateSignatureSource({ issued: true, fallback: "def" }).src, "def");
  assert.equal(isIssuedCertificate({ certificateFolio: "MUESTRA" }), false);
  assert.equal(isIssuedCertificate({ certificateFolio: "A-001" }), true);
});

test("categoría por espacio: Principal/Teacher conservan slots y reception_manager se elige explícitamente", () => {
  const cats = normalizeSignatureSlotCategories({
    teacherSignature: "reception_manager",
    principalSignature: "Superuser",
    "bad key": "Teacher",
    directorSignature: "Principal",
  });
  assert.deepEqual(cats, { teacherSignature: "reception_manager", directorSignature: "Principal" });
  const reception = { type: "reception_manager" };
  const teacher = { type: "Teacher" };
  assert.equal(signerMatchesSlotCategory(reception, cats.teacherSignature), true);
  assert.equal(signerMatchesSlotCategory(teacher, cats.teacherSignature), false);
  assert.equal(signerMatchesSlotCategory(teacher, ""), true, "sin categoría = comportamiento histórico");
  assert.equal(getCertificateSignerTypeLabel("reception_manager"), "Encargado de recepción");
});

test("camino UI → plantilla → generación para reception_manager", () => {
  const read = (file) => readFileSync(file, "utf8");
  const page = read("src/pages/printshop.jsx");
  // UI del estudio de plantillas internas guarda la categoría en el formulario…
  assert.match(page, /signatureSlotCategory-\$\{key\}/);
  assert.match(page, /signatureSlotCategories: normalizeSignatureSlotCategories\(templateForm\.signatureSlotCategories\)/);
  // …la solicitud interna filtra firmantes por categoría…
  assert.match(read("src/components/printshop/InternalCertificateRequest.jsx"), /signerMatchesSlotCategory\(signer, slot\.category\)/);
  // …y el backend la exige y la congela en el snapshot del grupo.
  const backend = read("functions/internalCertificates.js");
  assert.match(backend, /signerMatchesTemplateSlot\(template, elementKey, signer\)/);
  assert.match(backend, /signatureSlotCategories: normalizeSignatureSlotCategories\(template\.signatureSlotCategories\)/);
  // El formulario público no se modifica.
  assert.doesNotMatch(read("src/pages/PublicCertificateRequest.jsx"), /signatureSlotCategories|reception_manager/);

  const internal = require("../functions/internalCertificates.js");
  const template = { signatureSlotCategories: { teacherSignature: "reception_manager" } };
  assert.equal(internal.signerMatchesTemplateSlot(template, "teacherSignature", { type: "reception_manager" }), true);
  assert.equal(internal.signerMatchesTemplateSlot(template, "teacherSignature", { type: "Teacher" }), false);
  assert.equal(internal.signerMatchesTemplateSlot(template, "principalSignature", { type: "Teacher" }), true);
  assert.equal(internal.signerMatchesTemplateSlot({}, "teacherSignature", { type: "Teacher" }), true);
});

test("CertificateSignersView muestra la etiqueta en selector, filtro, búsqueda y tabla", () => {
  const page = readFileSync("src/pages/printshop.jsx", "utf8");
  const view = page.slice(page.indexOf("function CertificateSignersView"));
  assert.match(view, /getCertificateSignerTypeLabel\(type\)\}<\/option>/);
  assert.match(view, /label: getCertificateSignerTypeLabel\(type\)/);
  assert.match(view, /<small>\{getCertificateSignerTypeLabel\(signer\.type\)\}<\/small>/);
  assert.match(page, /getCertificateSignerTypeLabel\(signer\.type\), signer\.campus\]\.filter\(Boolean\)\.join\(" "\)/);
});

test("reception_manager se reconoce en cliente y backend sin romper Principal ni Teacher", () => {
  for (const value of ["reception_manager", "Encargado de recepción", "encargada de recepcion", "Reception Manager"]) {
    assert.equal(normalizeCertificateSignerType(value), RECEPTION_MANAGER_TYPE, value);
    assert.equal(normalizeBackendType({ type: value }), "reception_manager", value);
  }
  assert.equal(normalizeCertificateSignerType("Directora"), "Principal");
  assert.equal(normalizeCertificateSignerType("Maestra"), "Teacher");
  assert.equal(normalizeCertificateSignerType("reception_manager", "Principal"), "reception_manager");
  assert.equal(normalizeBackendType({ role: "Teacher" }), "Teacher");
  assert.equal(getDefaultCertificateSignerRole("reception_manager"), "Encargado de recepción");
  assert.equal(getDefaultCertificateSignerRole("Principal"), "Principal");
  assert.ok(CERTIFICATE_SIGNER_TYPES.includes("reception_manager"));
});

test("el formulario público nunca recibe reception_manager", () => {
  const people = buildPublicCertificatePeople([
    { id: "r1", name: "Recepción", type: "reception_manager", active: true },
    { id: "t1", name: "Maestra", type: "Teacher", active: true },
  ]);
  assert.deepEqual(people.map((person) => person.id), ["t1"]);
});

test("imágenes grandes se reducen al tamaño de trabajo", async () => {
  const big = createImage(5000, 100);
  big.data.fill(255);
  const engine = createSignatureEngine(fakeCodec(big));
  const info = await engine.load(pngBytes(5000, 100));
  assert.equal(info.width, 4096);
  assert.equal(info.originalWidth, 5000);
});

// --- Color de tinta, dimensiones de salida y persistencia con dimensiones reales --------

test("normalizeSignatureInkColor acepta presets y hex canónico en minúsculas", () => {
  for (const v of ["original", "black", "blue", "white"]) assert.equal(normalizeSignatureInkColor(v), v);
  assert.equal(normalizeSignatureInkColor("#AABBCC"), "#aabbcc");
  assert.equal(normalizeSignatureInkColor(" #1A2 "), "#11aa22");
  for (const bad of ["red", "#12345", "#gggggg", "toString", "constructor", null, 7]) {
    assert.equal(normalizeSignatureInkColor(bad), "original", String(bad));
  }
  assert.equal(normalizeSignatureSettings({ inkColor: "#FF0000" }).inkColor, "#ff0000");
});

test("tinta blanca y hex recolorean conservando el alfa", () => {
  const i = (150 * 600 + 300) * 4;
  const white = applyInkAdjustments(paperWithStroke(), { inkColor: "white" });
  assert.deepEqual([...white.image.data.slice(i, i + 4)], [255, 255, 255, 255]);
  assert.equal(white.empty, false, "el vacío depende de la cobertura, no del color");
  const custom = applyInkAdjustments(paperWithStroke(), { inkColor: "#336699" }).image;
  assert.deepEqual([...custom.data.slice(i, i + 3)], [0x33, 0x66, 0x99]);
  assert.equal(alphaAt(custom, 0, 0), 0, "el papel sigue siendo transparente");
});

test("tinta blanca sobre PNG transparente se detecta por alfa, con bordes antialias", () => {
  const image = createImage(300, 150);
  for (let x = 50; x < 250; x += 1) {
    for (let t = -2; t <= 2; t += 1) {
      const a = Math.abs(t) === 2 ? 90 : 255;
      setPixel(image, x, 75 + t, [255, 255, 255, a]);
    }
  }
  const result = applyInkAdjustments(image, { inkColor: "original" });
  assert.equal(result.empty, false);
  assert.equal(alphaAt(result.image, 150, 75), 255);
  assert.ok(alphaAt(result.image, 150, 77) > 0 && alphaAt(result.image, 150, 77) < 255, "antialias conservado");
  const o = (75 * 300 + 150) * 4;
  assert.deepEqual([...result.image.data.slice(o, o + 3)], [255, 255, 255]);
  assert.equal(alphaAt(result.image, 10, 10), 0);
});

test("papel blanco opaco con esquinas transparentes no se convierte en tinta", () => {
  const image = createImage(200, 100);
  image.data.fill(255);
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 20; x += 1) setPixel(image, x, y, [255, 255, 255, 0]);
  assert.equal(applyInkAdjustments(image, {}).empty, true);
});

test("normaliza outputWidth/outputHeight: enteros, 1..4096 y máximo 8 Mpx", () => {
  assert.equal(SIGNATURE_MAX_OUTPUT_SIDE, 4096);
  assert.equal(SIGNATURE_MAX_OUTPUT_PIXELS, 8_000_000);
  const s = normalizeSignatureSettings({});
  assert.deepEqual([s.outputWidth, s.outputHeight], [2000, 1000]);
  const odd = normalizeSignatureSettings({ outputWidth: 999.6, outputHeight: -5 });
  assert.deepEqual([odd.outputWidth, odd.outputHeight], [1000, 1]);
  const big = normalizeSignatureSettings({ outputWidth: 99999, outputHeight: 4096 });
  assert.ok(big.outputWidth <= 4096 && big.outputHeight <= 4096);
  assert.ok(big.outputWidth * big.outputHeight <= SIGNATURE_MAX_OUTPUT_PIXELS);
  assert.ok(Number.isInteger(big.outputWidth) && Number.isInteger(big.outputHeight));
  const junk = normalizeSignatureSettings({ outputWidth: "abc", outputHeight: NaN });
  assert.deepEqual([junk.outputWidth, junk.outputHeight], [2000, 1000]);
});

test("exporta con dimensiones exactas y la vista previa conserva relación sin superar la salida", async () => {
  const processor = createSignatureProcessor({ createWorker: () => null, codec: fakeCodec(paperWithStroke()) });
  await processor.load(new Blob([pngBytes(600, 300)], { type: "image/png" }));
  const settings = { ...DEFAULT_SIGNATURE_SETTINGS, outputWidth: 900, outputHeight: 1200 };
  const exported = await processor.render(settings, { exportPng: true });
  assert.deepEqual([exported.blob.width, exported.blob.height], [900, 1200]);
  const preview = await processor.render(settings);
  assert.deepEqual([preview.blob.width, preview.blob.height], [750, 1000]);
  const small = await processor.render({ ...settings, outputWidth: 300, outputHeight: 100 });
  assert.deepEqual([small.blob.width, small.blob.height], [300, 100]);
  const wide = await processor.render({ ...settings, outputWidth: 4000, outputHeight: 1000 });
  assert.deepEqual([wide.blob.width, wide.blob.height], [1000, 250]);
  processor.dispose();
});

test("el contenido no se deforma al cambiar la relación de salida", () => {
  const { image: adjusted, inkBounds } = applyInkAdjustments(paperWithStroke(), {});
  const crop = { ...inkBounds };
  const ratio = (img) => {
    let x0 = img.width; let x1 = -1; let y0 = img.height; let y1 = -1;
    for (let y = 0; y < img.height; y += 1) {
      for (let x = 0; x < img.width; x += 1) {
        if (alphaAt(img, x, y) > 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      }
    }
    return (x1 - x0) / (y1 - y0);
  };
  const wide = ratio(composeSignature(adjusted, { crop }, { outWidth: 2000, outHeight: 1000 }).image);
  const square = ratio(composeSignature(adjusted, { crop }, { outWidth: 1000, outHeight: 1000 }).image);
  assert.ok(Math.abs(wide - square) / wide < 0.03);
});

test("la advertencia de nitidez usa la salida real", () => {
  const { image: adjusted } = applyInkAdjustments(paperWithStroke(), {});
  const small = composeSignature(adjusted, { outputWidth: 600, outputHeight: 300 }, { outWidth: 600, outHeight: 300 });
  const large = composeSignature(adjusted, { outputWidth: 4096, outputHeight: 1953 }, { outWidth: 1000, outHeight: 500 });
  assert.equal(small.lowResolution, false);
  assert.equal(large.lowResolution, true);
});

test("el PNG confirmado conserva sus dimensiones y guarda ratio real y 2:1 normalizado", async () => {
  const noProcessor = () => { throw new Error("no debe reprocesar"); };
  for (const [w, h] of [[1200, 1200], [4096, 1000], [2000, 1000]]) {
    const file = new Blob([pngBytes(w, h)], { type: "image/png" });
    const prepared = await prepareSignatureForUpload(file, { createProcessor: noProcessor });
    assert.equal(prepared.blob, file);
    assert.deepEqual([prepared.naturalWidth, prepared.naturalHeight], [w, h]);
    assert.equal(prepared.aspectRatio, w / h);
    assert.equal(prepared.normalizedAspectRatio, 2);
    const fields = buildSignatureImageFields({ prepared, signatureUrl: "u", storagePath: "p" });
    assert.equal(fields.aspectRatio, w / h);
    assert.equal(fields.normalizedAspectRatio, 2);
  }
});

test("PNG fuera de límites se normaliza y un procesado fuera de límites se rechaza", async () => {
  let rendered = 0;
  const createProcessor = () => ({
    load: async () => {},
    render: async () => { rendered += 1; return { blob: new Blob([pngBytes(2000, 1000)], { type: "image/png" }) }; },
    dispose: () => {},
  });
  const prepared = await prepareSignatureForUpload(new Blob([pngBytes(4096, 4096)]), { createProcessor });
  assert.equal(rendered, 1);
  assert.deepEqual([prepared.naturalWidth, prepared.naturalHeight], [2000, 1000]);
  const tooBigOut = () => ({
    load: async () => {},
    render: async () => ({ blob: new Blob([pngBytes(4096, 4096)], { type: "image/png" }) }),
    dispose: () => {},
  });
  await assert.rejects(
    prepareSignatureForUpload(new Blob([pngBytes(5000, 3000)]), { createProcessor: tooBigOut }),
    { code: "output" }
  );
});

test("un PNG de más de 2 MB con dimensiones permitidas falla explícitamente y nunca se reescala", async () => {
  const big = new Uint8Array(2 * 1024 * 1024 + 10);
  big.set(pngBytes(1500, 1500));
  let rendered = 0;
  const createProcessor = () => ({
    load: async () => {},
    render: async () => { rendered += 1; return { blob: new Blob([pngBytes(2000, 1000)], { type: "image/png" }) }; },
    dispose: () => {},
  });
  await assert.rejects(
    prepareSignatureForUpload(new Blob([big], { type: "image/png" }), { createProcessor }),
    (error) => error.code === "output-too-large" && /2 MB/.test(error.message)
  );
  assert.equal(rendered, 0);
});

test("un JPEG/WebP heredado sigue normalizándose a 2000x1000", async () => {
  const jpeg = new Uint8Array(64);
  jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x01, 0xf4, 0x03, 0x20, 3]);
  let rendered = 0;
  const createProcessor = () => ({
    load: async () => {},
    render: async () => { rendered += 1; return { blob: new Blob([pngBytes(2000, 1000)], { type: "image/png" }) }; },
    dispose: () => {},
  });
  const prepared = await prepareSignatureForUpload(new Blob([jpeg], { type: "image/jpeg" }), { createProcessor });
  assert.equal(rendered, 1);
  assert.equal(prepared.reprocessed, true);
});

test("engine.render exportPng rechaza antes de confirmar un PNG de más de 2 MB; la vista previa no", async () => {
  assert.equal(SIGNATURE_EXPORT_MAX_BYTES, 2 * 1024 * 1024);
  const codec = {
    decode: async () => paperWithStroke(),
    encode: async (out) => ({ ...out, size: SIGNATURE_EXPORT_MAX_BYTES + 1 }),
  };
  const processor = createSignatureProcessor({ createWorker: () => null, codec });
  await processor.load(new Blob([pngBytes(600, 300)], { type: "image/png" }));
  await assert.rejects(
    processor.render({ ...DEFAULT_SIGNATURE_SETTINGS, outputWidth: 3000, outputHeight: 1500 }, { exportPng: true }),
    (error) => error.code === "output-too-large" && /2 MB/.test(error.message)
  );
  assert.equal((await processor.render(DEFAULT_SIGNATURE_SETTINGS)).blob.width, 1000);
  processor.dispose();
});
