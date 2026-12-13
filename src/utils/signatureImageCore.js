// Núcleo puro del editor de firmas: sin DOM ni Worker, por lo que se prueba en Node
// con búferes RGBA sintéticos. La decodificación/codificación de PNG vive en
// signatureImageEngine.js; aquí solo hay validación de bytes y transformación de píxeles.

export const SIGNATURE_OUTPUT_WIDTH = 2000;
export const SIGNATURE_OUTPUT_HEIGHT = 1000;
export const SIGNATURE_PREVIEW_WIDTH = 1000;
export const SIGNATURE_PREVIEW_HEIGHT = 500;
// Lado máximo de la vista previa: conserva la relación de la salida con resolución acotada.
export const SIGNATURE_PREVIEW_MAX_SIDE = 1000;
export const SIGNATURE_MAX_OUTPUT_SIDE = 4096;
export const SIGNATURE_MAX_OUTPUT_PIXELS = 8_000_000;

export const SIGNATURE_MAX_BYTES = 5 * 1024 * 1024;
// Tope del PNG exportado/persistido (las firmas se copian a solicitudes con este límite).
export const SIGNATURE_EXPORT_MAX_BYTES = 2 * 1024 * 1024;
export const SIGNATURE_EXPORT_TOO_LARGE_MESSAGE =
  "La firma exportada pesa más de 2 MB. Reduce las dimensiones de salida, quita el fondo, recorta o usa una imagen más sencilla.";
export const SIGNATURE_MAX_SIDE = 8000;
export const SIGNATURE_MAX_PIXELS = 24_000_000;
// Tope de trabajo: la imagen decodificada se reduce a este lado máximo antes de editarla.
export const SIGNATURE_WORKING_MAX_SIDE = 4096;
export const SIGNATURE_PREVIEW_SOURCE_MAX_SIDE = 1600;
export const SIGNATURE_MAX_ERASE_POINTS = 50_000;
// Sobremuestreo por encima del cual la salida se considera de baja resolución.
export const SIGNATURE_LOW_RESOLUTION_FACTOR = 1.5;

const INK_COLORS = {
  black: [0, 0, 0],
  blue: [18, 52, 168],
  white: [255, 255, 255],
};

const HEX_COLOR = /^#([0-9a-f]{6})$/;
const SHORT_HEX_COLOR = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/;

export const DEFAULT_SIGNATURE_SETTINGS = Object.freeze({
  crop: Object.freeze({ x: 0, y: 0, width: 1, height: 1 }),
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
  erase: Object.freeze([]),
});

export class SignatureImageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SignatureImageError";
    this.code = code;
  }
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function finite(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** "original" | "black" | "blue" | "white" | "#rrggbb" (minúsculas); cualquier otro valor → "original". */
export function normalizeSignatureInkColor(value) {
  if (typeof value !== "string") return "original";
  const text = value.trim().toLowerCase();
  if (text === "original" || Object.hasOwn(INK_COLORS, text)) return text;
  const short = SHORT_HEX_COLOR.exec(text);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return HEX_COLOR.test(text) ? text : "original";
}

function inkTint(inkColor) {
  if (Object.hasOwn(INK_COLORS, inkColor)) return INK_COLORS[inkColor];
  const match = HEX_COLOR.exec(inkColor);
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Enteros 1..4096 por lado y ≤ 8 Mpx; si excede, se reduce conservando la relación. */
export function normalizeSignatureOutputSize(width, height) {
  const side = (value, fallback) => Math.round(clamp(finite(value, fallback), 1, SIGNATURE_MAX_OUTPUT_SIDE));
  let w = side(width, SIGNATURE_OUTPUT_WIDTH);
  let h = side(height, SIGNATURE_OUTPUT_HEIGHT);
  if (w * h > SIGNATURE_MAX_OUTPUT_PIXELS) {
    const k = Math.sqrt(SIGNATURE_MAX_OUTPUT_PIXELS / (w * h));
    w = Math.max(1, Math.floor(w * k));
    h = Math.max(1, Math.floor(h * k));
  }
  return { width: w, height: h };
}

/** Vista previa con la relación de la salida, lado mayor ≤ 1000 y nunca mayor que la salida. */
export function computePreviewSize(outWidth, outHeight) {
  const k = Math.min(1, SIGNATURE_PREVIEW_MAX_SIDE / Math.max(outWidth, outHeight));
  return { width: Math.max(1, Math.round(outWidth * k)), height: Math.max(1, Math.round(outHeight * k)) };
}

// ---------------------------------------------------------------------------
// Validación de bytes

export function detectSignatureFormat(bytes) {
  if (!bytes || bytes.length < 12) return "";
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "webp";
  return "";
}

const readU16BE = (b, i) => (b[i] << 8) | b[i + 1];
const readU32BE = (b, i) => ((b[i] * 0x1000000) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]);
const readU24LE = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

function readPngSize(b) {
  if (b.length < 24 || readU32BE(b, 8) !== 13 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== "IHDR") return null;
  return { width: readU32BE(b, 16), height: readU32BE(b, 20) };
}

function readJpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i += 1; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const length = readU16BE(b, i + 2);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { height: readU16BE(b, i + 5), width: readU16BE(b, i + 7) };
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

// Orientación EXIF (1-8) de un JPEG; 1 si no hay o el APP1 es inválido. Solo lee los primeros 64 KB.
export function readJpegOrientation(b) {
  const limit = Math.min(b.length, 65536);
  let i = 2;
  while (i + 4 < limit) {
    if (b[i] !== 0xff) return 1;
    const marker = b[i + 1];
    if (marker === 0xda || marker === 0xd9) return 1;
    const length = readU16BE(b, i + 2);
    if (length < 2) return 1;
    if (marker === 0xe1 && String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]) === "Exif") {
      const tiff = i + 10;
      const little = b[tiff] === 0x49;
      const u16 = (o) => (little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (little
        ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000
        : b[o] * 0x1000000 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
      if (tiff + 8 >= limit || u16(tiff + 2) !== 42) return 1;
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 >= limit) return 1;
      const entries = Math.min(u16(ifd), 64);
      for (let n = 0; n < entries; n += 1) {
        const entry = ifd + 2 + n * 12;
        if (entry + 12 > limit) return 1;
        if (u16(entry) === 0x0112) {
          const value = u16(entry + 8);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
      return 1;
    }
    i += 2 + length;
  }
  return 1;
}

function readWebpSize(b) {
  if (b.length < 30) return null;
  const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (kind === "VP8X") return { width: readU24LE(b, 24) + 1, height: readU24LE(b, 27) + 1 };
  if (kind === "VP8L" && b[20] === 0x2f) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] * 0x1000000);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
    return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
  }
  return null;
}

/**
 * Valida tamaño, formato real (firma de bytes, no el MIME declarado), dimensiones
 * y memoria estimada ANTES de decodificar. Lanza SignatureImageError.
 */
export function inspectSignatureBytes(bytes, { maxBytes = SIGNATURE_MAX_BYTES } = {}) {
  if (!bytes || !bytes.length) throw new SignatureImageError("empty", "El archivo de firma está vacío.");
  if (bytes.length > maxBytes) {
    throw new SignatureImageError("too-large", `La firma debe pesar menos de ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }
  const format = detectSignatureFormat(bytes);
  if (!format) throw new SignatureImageError("format", "La firma debe ser una imagen PNG, JPG o WEBP válida.");
  const size = format === "png" ? readPngSize(bytes) : format === "jpeg" ? readJpegSize(bytes) : readWebpSize(bytes);
  if (!size || !(size.width > 0) || !(size.height > 0)) {
    throw new SignatureImageError("corrupt", "No se pudieron leer las dimensiones de la imagen; el archivo parece dañado.");
  }
  if (size.width > SIGNATURE_MAX_SIDE || size.height > SIGNATURE_MAX_SIDE || size.width * size.height > SIGNATURE_MAX_PIXELS) {
    throw new SignatureImageError("dimensions", "La imagen es demasiado grande. Usa una de hasta 24 megapíxeles.");
  }
  // Con EXIF 5-8 la imagen se muestra girada 90/270: el tamaño orientado intercambia ancho y alto.
  const swapped = format === "jpeg" && readJpegOrientation(bytes) >= 5;
  return {
    format,
    width: swapped ? size.height : size.width,
    height: swapped ? size.width : size.height,
    bytes: bytes.length,
  };
}

// ---------------------------------------------------------------------------
// Ajustes

export function normalizeSignatureSettings(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const crop = source.crop && typeof source.crop === "object" ? source.crop : {};
  const x = clamp(finite(crop.x, 0), 0, 1);
  const y = clamp(finite(crop.y, 0), 0, 1);
  const width = clamp(finite(crop.width, 1), 0.001, 1 - x);
  const height = clamp(finite(crop.height, 1), 0.001, 1 - y);
  let budget = SIGNATURE_MAX_ERASE_POINTS;
  const erase = [];
  for (const stroke of Array.isArray(source.erase) ? source.erase : []) {
    if (budget <= 0) break;
    const points = (Array.isArray(stroke?.points) ? stroke.points : [])
      .slice(0, budget)
      .map((p) => ({ x: clamp(finite(p?.x, NaN), 0, 1), y: clamp(finite(p?.y, NaN), 0, 1) }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (!points.length) continue;
    budget -= points.length;
    erase.push({ points, radius: clamp(finite(stroke.radius, 0.01), 0.0005, 0.25) });
  }
  const output = normalizeSignatureOutputSize(source.outputWidth, source.outputHeight);
  const rotation = finite(source.rotation, 0);
  return {
    crop: { x, y, width, height },
    rotation: ((((rotation + 180) % 360) + 360) % 360) - 180,
    removeBackground: source.removeBackground !== false,
    brightness: clamp(finite(source.brightness, 0), -100, 100),
    contrast: clamp(finite(source.contrast, 0), -100, 100),
    sensitivity: clamp(finite(source.sensitivity, 50), 0, 100),
    intensity: clamp(finite(source.intensity, 50), 0, 100),
    noise: clamp(finite(source.noise, 0), 0, 100),
    inkColor: normalizeSignatureInkColor(source.inkColor),
    scale: clamp(finite(source.scale, 100), 25, 200),
    offsetX: clamp(finite(source.offsetX, 0), -100, 100),
    offsetY: clamp(finite(source.offsetY, 0), -100, 100),
    outputWidth: output.width,
    outputHeight: output.height,
    erase,
  };
}

// ---------------------------------------------------------------------------
// Imágenes RGBA ({ width, height, data: Uint8ClampedArray })

export function createImage(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

// Reducción por promediado (premultiplicado) + bilineal final; conserva trazos finos.
export function resizeImage(image, targetWidth, targetHeight) {
  let current = image;
  const tw = Math.max(1, Math.round(targetWidth));
  const th = Math.max(1, Math.round(targetHeight));
  if (current.width === tw && current.height === th) return current;
  while (current.width >= tw * 2 || current.height >= th * 2) {
    current = halve(current, current.width >= tw * 2, current.height >= th * 2);
  }
  return current.width === tw && current.height === th ? current : bilinearResize(current, tw, th);
}

function halve(image, horizontal, vertical) {
  const nw = horizontal ? Math.max(1, image.width >> 1) : image.width;
  const nh = vertical ? Math.max(1, image.height >> 1) : image.height;
  const out = createImage(nw, nh);
  const sx = horizontal ? 2 : 1;
  const sy = vertical ? 2 : 1;
  for (let y = 0; y < nh; y += 1) {
    for (let x = 0; x < nw; x += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0; let n = 0;
      for (let dy = 0; dy < sy; dy += 1) {
        for (let dx = 0; dx < sx; dx += 1) {
          const px = Math.min(image.width - 1, x * sx + dx);
          const py = Math.min(image.height - 1, y * sy + dy);
          const i = (py * image.width + px) * 4;
          const alpha = image.data[i + 3];
          r += image.data[i] * alpha; g += image.data[i + 1] * alpha; b += image.data[i + 2] * alpha; a += alpha; n += 1;
        }
      }
      const o = (y * nw + x) * 4;
      if (a > 0) { out.data[o] = r / a; out.data[o + 1] = g / a; out.data[o + 2] = b / a; }
      out.data[o + 3] = a / n;
    }
  }
  return out;
}

function sampleBilinear(image, fx, fy, out, o) {
  const { width, height, data } = image;
  const x0 = Math.floor(fx); const y0 = Math.floor(fy);
  const tx = fx - x0; const ty = fy - y0;
  let r = 0; let g = 0; let b = 0; let a = 0;
  for (let k = 0; k < 4; k += 1) {
    const px = x0 + (k & 1); const py = y0 + (k >> 1);
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    const w = ((k & 1) ? tx : 1 - tx) * ((k >> 1) ? ty : 1 - ty);
    const i = (py * width + px) * 4;
    const alpha = data[i + 3] * w;
    r += data[i] * alpha; g += data[i + 1] * alpha; b += data[i + 2] * alpha; a += alpha;
  }
  if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a; }
}

function bilinearResize(image, tw, th) {
  const out = createImage(tw, th);
  for (let y = 0; y < th; y += 1) {
    const fy = Math.min(image.height - 1, Math.max(0, (y + 0.5) * image.height / th - 0.5));
    for (let x = 0; x < tw; x += 1) {
      const fx = Math.min(image.width - 1, Math.max(0, (x + 0.5) * image.width / tw - 0.5));
      sampleBilinear(image, fx, fy, out.data, (y * tw + x) * 4);
    }
  }
  return out;
}

export function limitImageSide(image, maxSide) {
  const side = Math.max(image.width, image.height);
  if (side <= maxSide) return image;
  const ratio = maxSide / side;
  return resizeImage(image, image.width * ratio, image.height * ratio);
}

function cropImage(image, crop) {
  const x0 = clamp(Math.round(crop.x * image.width), 0, image.width - 1);
  const y0 = clamp(Math.round(crop.y * image.height), 0, image.height - 1);
  const w = clamp(Math.round(crop.width * image.width), 1, image.width - x0);
  const h = clamp(Math.round(crop.height * image.height), 1, image.height - y0);
  if (x0 === 0 && y0 === 0 && w === image.width && h === image.height) return image;
  const out = createImage(w, h);
  for (let y = 0; y < h; y += 1) {
    const from = ((y0 + y) * image.width + x0) * 4;
    out.data.set(image.data.subarray(from, from + w * 4), y * w * 4);
  }
  return out;
}

function rotateImage(image, degrees) {
  if (Math.abs(degrees) < 0.01) return image;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad); const sin = Math.sin(rad);
  const nw = Math.max(1, Math.ceil(Math.abs(image.width * cos) + Math.abs(image.height * sin)));
  const nh = Math.max(1, Math.ceil(Math.abs(image.width * sin) + Math.abs(image.height * cos)));
  const out = createImage(nw, nh);
  const cx = image.width / 2; const cy = image.height / 2;
  const ncx = nw / 2; const ncy = nh / 2;
  for (let y = 0; y < nh; y += 1) {
    for (let x = 0; x < nw; x += 1) {
      const dx = x + 0.5 - ncx; const dy = y + 0.5 - ncy;
      const fx = dx * cos + dy * sin + cx - 0.5;
      const fy = -dx * sin + dy * cos + cy - 0.5;
      if (fx < -1 || fy < -1 || fx > image.width || fy > image.height) continue;
      sampleBilinear(image, fx, fy, out.data, (y * nw + x) * 4);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Etapa A: ajustes de tinta en el espacio de la fuente (independiente de recorte/giro/escala).

function eraseMask(width, height, strokes) {
  if (!strokes.length) return null;
  const mask = new Uint8Array(width * height);
  const unit = width; // el radio se normaliza al ancho de la fuente
  for (const { points, radius } of strokes) {
    const r = Math.max(0.5, radius * unit);
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i]; const b = points[i + 1] || a;
      const ax = a.x * width; const ay = a.y * height; const bx = b.x * width; const by = b.y * height;
      const minX = clamp(Math.floor(Math.min(ax, bx) - r), 0, width - 1);
      const maxX = clamp(Math.ceil(Math.max(ax, bx) + r), 0, width - 1);
      const minY = clamp(Math.floor(Math.min(ay, by) - r), 0, height - 1);
      const maxY = clamp(Math.ceil(Math.max(ay, by) + r), 0, height - 1);
      const vx = bx - ax; const vy = by - ay;
      const len2 = vx * vx + vy * vy;
      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          const t = len2 ? clamp(((x + 0.5 - ax) * vx + (y + 0.5 - ay) * vy) / len2, 0, 1) : 0;
          const dx = x + 0.5 - (ax + vx * t); const dy = y + 0.5 - (ay + vy * t);
          if (dx * dx + dy * dy <= r * r) mask[y * width + x] = 1;
        }
      }
    }
  }
  return mask;
}

function percentile(histogram, total, q) {
  const target = total * q;
  let acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += histogram[v];
    if (acc >= target) return v;
  }
  return 255;
}

// Mapa de fondo por bloques (percentil 90 de luminancia) para tolerar sombras de fotografías.
function backgroundMap(luma, width, height) {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < luma.length; i += 1) histogram[luma[i]] += 1;
  const global = Math.max(1, percentile(histogram, luma.length, 0.9));
  const block = Math.max(8, Math.round(Math.max(width, height) / 48));
  const bw = Math.ceil(width / block); const bh = Math.ceil(height / block);
  const grid = new Float32Array(bw * bh);
  const local = new Uint32Array(256);
  for (let by = 0; by < bh; by += 1) {
    for (let bx = 0; bx < bw; bx += 1) {
      local.fill(0);
      let count = 0;
      for (let y = by * block; y < Math.min(height, (by + 1) * block); y += 1) {
        for (let x = bx * block; x < Math.min(width, (bx + 1) * block); x += 1) {
          local[luma[y * width + x]] += 1; count += 1;
        }
      }
      grid[by * bw + bx] = clamp(percentile(local, count, 0.9), global * 0.7, 255);
    }
  }
  return (x, y) => {
    const gx = clamp(x / block - 0.5, 0, bw - 1); const gy = clamp(y / block - 0.5, 0, bh - 1);
    const x0 = Math.floor(gx); const y0 = Math.floor(gy);
    const x1 = Math.min(bw - 1, x0 + 1); const y1 = Math.min(bh - 1, y0 + 1);
    const tx = gx - x0; const ty = gy - y0;
    const top = grid[y0 * bw + x0] * (1 - tx) + grid[y0 * bw + x1] * tx;
    const bottom = grid[y1 * bw + x0] * (1 - tx) + grid[y1 * bw + x1] * tx;
    return Math.max(1, top * (1 - ty) + bottom * ty);
  };
}

function despeckle(alpha, width, height, minArea) {
  if (minArea <= 1) return;
  const visited = new Uint8Array(alpha.length);
  const queue = new Int32Array(alpha.length);
  for (let start = 0; start < alpha.length; start += 1) {
    if (visited[start] || alpha[start] < 90) continue;
    let head = 0; let tail = 0;
    queue[tail++] = start; visited[start] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % width; const y = (p - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx; const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (!visited[n] && alpha[n] >= 90) { visited[n] = 1; queue[tail++] = n; }
        }
      }
    }
    if (tail < minArea) {
      for (let k = 0; k < tail; k += 1) alpha[queue[k]] = 0;
    }
  }
}

// Transparencia real (≥1 % de píxeles casi transparentes) y fuente no mayoritariamente opaca;
// un papel opaco con esquinas transparentes sigue tratándose por luminancia.
function detectAlphaCoverage(data, total) {
  let transparent = 0;
  let opaque = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 16) transparent += 1;
    else if (data[i] > 200) opaque += 1;
  }
  return transparent >= total * 0.01 && opaque < total * 0.5;
}

/**
 * Aplica borrado, brillo/contraste, eliminación de fondo, ruido, intensidad y color de tinta.
 * Devuelve la imagen procesada y los límites de tinta normalizados a la fuente.
 */
export function applyInkAdjustments(source, settingsInput) {
  const s = normalizeSignatureSettings(settingsInput);
  const { width, height } = source;
  const total = width * height;
  const erased = eraseMask(width, height, s.erase);

  // Fuente con transparencia real (p. ej. tinta blanca sobre PNG transparente): la cobertura sale del
  // alfa, no de la luminancia, que sobre papel blanco la haría desaparecer.
  const alphaMode = detectAlphaCoverage(source.data, total);

  const brightnessShift = s.brightness * 1.275;
  const contrastFactor = 1 + s.contrast / 100;
  const rgb = new Float32Array(total * 3);
  const luma = new Uint8Array(total);
  for (let p = 0; p < total; p += 1) {
    const i = p * 4;
    const a = source.data[i + 3] / 255;
    for (let c = 0; c < 3; c += 1) {
      // Sobre blanco para que los píxeles transparentes no aporten color residual.
      const flat = alphaMode ? source.data[i + c] : source.data[i + c] * a + 255 * (1 - a);
      rgb[p * 3 + c] = clamp((flat - 128) * contrastFactor + 128 + brightnessShift, 0, 255);
    }
    luma[p] = Math.round(0.299 * rgb[p * 3] + 0.587 * rgb[p * 3 + 1] + 0.114 * rgb[p * 3 + 2]);
  }

  const background = backgroundMap(luma, width, height);
  const low = 0.02 + 0.28 * (1 - s.sensitivity / 100);
  const high = low + 0.2;
  const gamma = 2 ** ((50 - s.intensity) / 50);
  const inkAlpha = new Uint8Array(total);
  for (let p = 0; p < total; p += 1) {
    if (erased && erased[p]) continue;
    if (alphaMode) {
      inkAlpha[p] = Math.round(255 * (source.data[p * 4 + 3] / 255) ** gamma);
      continue;
    }
    const bg = background(p % width + 0.5, Math.floor(p / width) + 0.5);
    const darkness = clamp((bg - luma[p]) / bg, 0, 1);
    const t = clamp((darkness - low) / (high - low), 0, 1);
    inkAlpha[p] = Math.round(255 * (t * t * (3 - 2 * t)) ** gamma);
  }
  if (s.noise > 0) despeckle(inkAlpha, width, height, Math.ceil((s.noise / 100) * 0.0002 * total));

  const out = createImage(width, height);
  const tint = inkTint(s.inkColor);
  let minX = width; let minY = height; let maxX = -1; let maxY = -1;
  for (let p = 0; p < total; p += 1) {
    const i = p * 4;
    const ink = inkAlpha[p];
    if (ink > 25) {
      const x = p % width; const y = (p - x) / width;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const srcAlpha = source.data[i + 3];
    const keepPaper = !s.removeBackground;
    const alpha = keepPaper
      ? (erased && erased[p] ? 0 : srcAlpha)
      : alphaMode ? ink : Math.round((ink * srcAlpha) / 255);
    if (tint) {
      const amount = ink / 255;
      for (let c = 0; c < 3; c += 1) out.data[i + c] = keepPaper ? 255 * (1 - amount) + tint[c] * amount : tint[c];
    } else if (keepPaper || ink === 0 || alphaMode) {
      for (let c = 0; c < 3; c += 1) out.data[i + c] = rgb[p * 3 + c];
    } else {
      // Quita la mezcla con el papel en bordes suaves para evitar halos claros.
      const a = ink / 255;
      const bg = background(p % width + 0.5, Math.floor(p / width) + 0.5);
      for (let c = 0; c < 3; c += 1) out.data[i + c] = clamp((rgb[p * 3 + c] - (1 - a) * bg) / a, 0, 255);
    }
    out.data[i + 3] = alpha;
  }

  const empty = maxX < 0;
  let inkBounds = { x: 0, y: 0, width: 0, height: 0 };
  if (!empty) {
    inkBounds = padBounds({ minX, minY, maxX, maxY }, width, height);
  } else if (erased) {
    // El borrador dejó la imagen sin tinta: se devuelve la caja sin borrados para poder recuperar.
    inkBounds = applyInkAdjustments(source, { ...s, erase: [] }).inkBounds;
  }
  return { image: out, empty, inkBounds };
}

// Margen de seguridad del autorrecorte. Se aplica aquí, una sola vez: inkBounds ya viene listo
// para usarse como `crop` y no debe ampliarse de nuevo (repetir render con ese crop no lo cambia).
export const SIGNATURE_AUTOCROP_MARGIN = 0.02;

function padBounds({ minX, minY, maxX, maxY }, width, height) {
  const margin = Math.max(4, Math.round(Math.max(width, height) * SIGNATURE_AUTOCROP_MARGIN));
  const x0 = Math.max(0, minX - margin);
  const y0 = Math.max(0, minY - margin);
  const x1 = Math.min(width, maxX + 1 + margin);
  const y1 = Math.min(height, maxY + 1 + margin);
  return { x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height };
}

function hasVisibleInk(image) {
  const { data } = image;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 25) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Etapa B: recorte, giro, escala y colocación en el lienzo.

export function computeLayout(cropWidthPx, cropHeightPx, rotation, scale, outWidth, outHeight) {
  const rad = (rotation * Math.PI) / 180;
  const rw = Math.abs(cropWidthPx * Math.cos(rad)) + Math.abs(cropHeightPx * Math.sin(rad));
  const rh = Math.abs(cropWidthPx * Math.sin(rad)) + Math.abs(cropHeightPx * Math.cos(rad));
  const factor = Math.min(outWidth / rw, outHeight / rh) * (scale / 100);
  return { width: Math.max(1, Math.round(rw * factor)), height: Math.max(1, Math.round(rh * factor)), factor };
}

export function composeSignature(adjusted, settingsInput, { outWidth, outHeight, fullScaleSource } = {}) {
  const s = normalizeSignatureSettings(settingsInput);
  const cropped = cropImage(adjusted, s.crop);
  const rotated = rotateImage(cropped, s.rotation);
  const layout = computeLayout(rotated.width, rotated.height, 0, s.scale, outWidth, outHeight);
  const placed = resizeImage(rotated, layout.width, layout.height);
  const canvas = createImage(outWidth, outHeight);
  const x0 = Math.round((outWidth - placed.width) / 2 + (s.offsetX / 100) * (outWidth / 2));
  const y0 = Math.round((outHeight - placed.height) / 2 + (s.offsetY / 100) * (outHeight / 2));
  for (let y = 0; y < placed.height; y += 1) {
    const dy = y0 + y;
    if (dy < 0 || dy >= outHeight) continue;
    const sx0 = Math.max(0, -x0);
    const sx1 = Math.min(placed.width, outWidth - x0);
    if (sx1 <= sx0) continue;
    canvas.data.set(
      placed.data.subarray((y * placed.width + sx0) * 4, (y * placed.width + sx1) * 4),
      (dy * outWidth + x0 + sx0) * 4
    );
  }
  // Factor respecto a la fuente a tamaño de trabajo completo, para avisar de baja resolución real.
  const reference = fullScaleSource || adjusted;
  const refCropW = Math.max(1, s.crop.width * reference.width);
  const refCropH = Math.max(1, s.crop.height * reference.height);
  const exportLayout = computeLayout(
    refCropW, refCropH, s.rotation, s.scale, s.outputWidth, s.outputHeight
  );
  return {
    image: canvas,
    lowResolution: exportLayout.factor > SIGNATURE_LOW_RESOLUTION_FACTOR,
    // Vacío = nada de tinta visible tras recorte, borrado y desplazamiento.
    empty: !hasVisibleInk(canvas),
  };
}

export function settingsAffectingInk(settingsInput) {
  const s = normalizeSignatureSettings(settingsInput);
  return JSON.stringify([
    s.removeBackground, s.brightness, s.contrast, s.sensitivity, s.intensity, s.noise, s.inkColor, s.erase,
  ]);
}
