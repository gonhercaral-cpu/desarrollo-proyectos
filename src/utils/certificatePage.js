const MM_PER_INCH = 25.4;
const PT_PER_INCH = 72;
const PX_PER_INCH = 96;

export const CERTIFICATE_SHEET_MIN_MM = 50;
export const CERTIFICATE_SHEET_MAX_MM = 1200;
export const CERTIFICATE_SHEET_UNITS = Object.freeze(["mm", "cm", "in"]);
export const CERTIFICATE_SHEET_ORIENTATIONS = Object.freeze(["portrait", "landscape"]);
export const CERTIFICATE_SHEET_BACKGROUND_FITS = Object.freeze(["contain", "cover"]);

// Lados base en milímetros; la orientación los intercambia al calcular la geometría.
export const CERTIFICATE_SHEET_FORMATS = Object.freeze({
  letter: Object.freeze({ label: "Carta", widthMm: 215.9, heightMm: 279.4, unit: "in" }),
  oficio: Object.freeze({ label: "Oficio", widthMm: 215.9, heightMm: 340.36, unit: "in" }),
  legal: Object.freeze({ label: "Legal", widthMm: 215.9, heightMm: 355.6, unit: "in" }),
  a4: Object.freeze({ label: "A4", widthMm: 210, heightMm: 297, unit: "mm" }),
  a3: Object.freeze({ label: "A3", widthMm: 297, heightMm: 420, unit: "mm" }),
  a5: Object.freeze({ label: "A5", widthMm: 148, heightMm: 210, unit: "mm" }),
  tabloid: Object.freeze({ label: "Tabloide", widthMm: 279.4, heightMm: 431.8, unit: "in" }),
  custom: Object.freeze({ label: "Personalizado", widthMm: 215.9, heightMm: 279.4, unit: "mm" }),
});

const DEFAULT_SHEET_BACKGROUND_FIT = "cover";

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function isValidSheetLength(value) {
  const number = Number(value);

  return (
    value !== null &&
    value !== "" &&
    typeof value !== "boolean" &&
    Number.isFinite(number) &&
    number >= CERTIFICATE_SHEET_MIN_MM &&
    number <= CERTIFICATE_SHEET_MAX_MM
  );
}

export function convertLengthToMm(value, unit = "mm") {
  const number = Number(value);
  if (!Number.isFinite(number)) return NaN;
  if (unit === "cm") return roundTo(number * 10, 3);
  if (unit === "in") return roundTo(number * MM_PER_INCH, 3);
  return roundTo(number, 3);
}

export function convertMmToUnit(mm, unit = "mm") {
  const number = Number(mm);
  if (!Number.isFinite(number)) return NaN;
  if (unit === "cm") return roundTo(number / 10, 3);
  if (unit === "in") return roundTo(number / MM_PER_INCH, 3);
  return roundTo(number, 3);
}

// Valida una hoja explícita. La ausencia de hoja (plantillas anteriores) no es una hoja válida:
// quien la reciba debe normalizarla con normalizeCertificateSheet.
export function isValidCertificateSheet(sheet) {
  if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) return false;

  return (
    Object.prototype.hasOwnProperty.call(CERTIFICATE_SHEET_FORMATS, sheet.format) &&
    CERTIFICATE_SHEET_ORIENTATIONS.includes(sheet.orientation) &&
    CERTIFICATE_SHEET_UNITS.includes(sheet.unit) &&
    CERTIFICATE_SHEET_BACKGROUND_FITS.includes(sheet.backgroundFit) &&
    isValidSheetLength(sheet.widthMm) &&
    isValidSheetLength(sheet.heightMm)
  );
}

// Devuelve siempre una hoja completa. Sin hoja o con datos inválidos conserva el
// comportamiento anterior: carta vertical.
export function normalizeCertificateSheet(sheet) {
  const source = sheet && typeof sheet === "object" && !Array.isArray(sheet) ? sheet : {};
  const letter = CERTIFICATE_SHEET_FORMATS.letter;
  const hasValidSize = isValidSheetLength(source.widthMm) && isValidSheetLength(source.heightMm);
  const knownFormat = Object.prototype.hasOwnProperty.call(CERTIFICATE_SHEET_FORMATS, source.format)
    ? source.format
    : "";
  const format = knownFormat === "custom" && !hasValidSize
    ? "letter"
    : knownFormat || (hasValidSize ? "custom" : "letter");
  const orientation = CERTIFICATE_SHEET_ORIENTATIONS.includes(source.orientation)
    ? source.orientation
    : "portrait";
  const backgroundFit = CERTIFICATE_SHEET_BACKGROUND_FITS.includes(source.backgroundFit)
    ? source.backgroundFit
    : DEFAULT_SHEET_BACKGROUND_FIT;

  if (format !== "custom") {
    const preset = CERTIFICATE_SHEET_FORMATS[format];

    return {
      format,
      orientation,
      widthMm: preset.widthMm,
      heightMm: preset.heightMm,
      unit: preset.unit,
      backgroundFit,
    };
  }

  return {
    format: "custom",
    orientation,
    widthMm: hasValidSize ? roundTo(Number(source.widthMm), 3) : letter.widthMm,
    heightMm: hasValidSize ? roundTo(Number(source.heightMm), 3) : letter.heightMm,
    unit: CERTIFICATE_SHEET_UNITS.includes(source.unit) ? source.unit : "mm",
    backgroundFit,
  };
}

// Lados efectivos en mm: la orientación horizontal intercambia los lados base.
function getEffectiveSheetSidesMm(normalized) {
  return normalized.orientation === "landscape"
    ? { widthMm: normalized.heightMm, heightMm: normalized.widthMm }
    : { widthMm: normalized.widthMm, heightMm: normalized.heightMm };
}

// Geometría física de la hoja. `orientation` es la efectiva (según el ancho y alto finales),
// que es la que necesita jsPDF.
export function getCertificatePage(sheet) {
  const normalized = normalizeCertificateSheet(sheet);
  const { widthMm, heightMm } = getEffectiveSheetSidesMm(normalized);
  const widthIn = roundTo(widthMm / MM_PER_INCH, 4);
  const heightIn = roundTo(heightMm / MM_PER_INCH, 4);

  return Object.freeze({
    format: normalized.format,
    orientation: widthMm > heightMm ? "landscape" : "portrait",
    widthIn,
    heightIn,
    widthPt: roundTo((widthMm / MM_PER_INCH) * PT_PER_INCH, 2),
    heightPt: roundTo((heightMm / MM_PER_INCH) * PT_PER_INCH, 2),
    renderDpi: PX_PER_INCH,
    widthPx: Math.round(widthIn * PX_PER_INCH),
    heightPx: Math.round(heightIn * PX_PER_INCH),
  });
}

export const CERTIFICATE_PAGE = getCertificatePage(null);

export const CERTIFICATE_PAGE_VERSION = 1;

export function getCertificateStageStyle(sheet) {
  const page = getCertificatePage(sheet);

  return {
    "--certificate-page-width": `${page.widthPx}px`,
    "--certificate-page-height": `${page.heightPx}px`,
    aspectRatio: `${page.widthIn} / ${page.heightIn}`,
  };
}

export const CERTIFICATE_STAGE_STYLE = Object.freeze(getCertificateStageStyle(null));

// Atributo del escenario para que la generación de PDF lea la hoja desde el propio elemento.
export function getCertificatePageDataAttributes(sheet) {
  return sheet ? { "data-certificate-sheet": JSON.stringify(normalizeCertificateSheet(sheet)) } : {};
}

export function getCertificatePageFromElement(element) {
  const raw = element?.dataset?.certificateSheet || element?.getAttribute?.("data-certificate-sheet");
  if (!raw) return CERTIFICATE_PAGE;

  try {
    return getCertificatePage(JSON.parse(raw));
  } catch {
    return CERTIFICATE_PAGE;
  }
}

// Hoja de un certificado ya emitido, según los metadatos guardados con su PDF.
export function getCertificatePageFromPdfMetadata(record) {
  const widthPt = Number(record?.pdfPageWidthPt);
  const heightPt = Number(record?.pdfPageHeightPt);

  if (!(widthPt > 0) || !(heightPt > 0)) return null;

  return {
    widthPt,
    heightPt,
    widthIn: roundTo(widthPt / PT_PER_INCH, 4),
    heightIn: roundTo(heightPt / PT_PER_INCH, 4),
    orientation: widthPt > heightPt ? "landscape" : "portrait",
  };
}

const SHEET_UNIT_LABELS = Object.freeze({ mm: "mm", cm: "cm", in: "pulgadas" });

// Resumen de dimensiones efectivas, p. ej. "11 × 8.5 pulgadas" para carta horizontal.
export function describeCertificateSheet(sheet) {
  const normalized = normalizeCertificateSheet(sheet);
  const sides = getEffectiveSheetSidesMm(normalized);
  const width = convertMmToUnit(sides.widthMm, normalized.unit);
  const height = convertMmToUnit(sides.heightMm, normalized.unit);

  return {
    sizeLabel: CERTIFICATE_SHEET_FORMATS[normalized.format].label,
    orientationLabel: normalized.orientation === "landscape" ? "Horizontal" : "Vertical",
    dimensionsLabel: `${roundTo(width, 2)} × ${roundTo(height, 2)} ${SHEET_UNIT_LABELS[normalized.unit]}`,
  };
}

export function getPdfFirstPageSize(bytes) {
  if (!bytes) return null;

  const source = typeof bytes === "string"
    ? bytes
    : new TextDecoder("latin1").decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const mediaBox = source.match(
    /\/MediaBox\s*\[\s*(-?\d+(?:\.\d*)?)\s+(-?\d+(?:\.\d*)?)\s+(-?\d+(?:\.\d*)?)\s+(-?\d+(?:\.\d*)?)\s*\]/
  );

  if (!mediaBox) return null;

  const left = Number(mediaBox[1]);
  const bottom = Number(mediaBox[2]);
  const right = Number(mediaBox[3]);
  const top = Number(mediaBox[4]);

  if (![left, bottom, right, top].every(Number.isFinite)) return null;

  return {
    widthPt: Math.abs(right - left),
    heightPt: Math.abs(top - bottom),
  };
}

export function isCertificatePdfPage(bytes, sheetOrPage, tolerancePt = 1) {
  const size = getPdfFirstPageSize(bytes);
  const page = sheetOrPage && Number.isFinite(sheetOrPage.widthPt)
    ? sheetOrPage
    : getCertificatePage(sheetOrPage);

  return Boolean(
    size &&
    Math.abs(size.widthPt - page.widthPt) <= tolerancePt &&
    Math.abs(size.heightPt - page.heightPt) <= tolerancePt
  );
}

export function isLetterPortraitPdf(bytes, tolerancePt = 1) {
  return isCertificatePdfPage(bytes, CERTIFICATE_PAGE, tolerancePt);
}
