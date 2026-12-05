import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jsPDF } from "jspdf";

import {
  CERTIFICATE_PAGE,
  CERTIFICATE_SHEET_FORMATS,
  CERTIFICATE_STAGE_STYLE,
  convertLengthToMm,
  convertMmToUnit,
  describeCertificateSheet,
  getCertificatePage,
  getCertificatePageDataAttributes,
  getCertificatePageFromElement,
  getCertificatePageFromPdfMetadata,
  getCertificateStageStyle,
  getPdfFirstPageSize,
  isCertificatePdfPage,
  isLetterPortraitPdf,
  isValidCertificateSheet,
  normalizeCertificateSheet,
} from "../src/utils/certificatePage.js";

const source = readFileSync(new URL("../src/pages/printshop.jsx", import.meta.url), "utf8");
const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
const functionsSource = readFileSync(new URL("../functions/index.js", import.meta.url), "utf8");

function sheet(overrides = {}) {
  return {
    format: "letter",
    orientation: "portrait",
    widthMm: 215.9,
    heightMm: 279.4,
    unit: "in",
    backgroundFit: "cover",
    ...overrides,
  };
}

function buildPdf(page, pages = 1) {
  const pdf = new jsPDF({
    orientation: page.orientation,
    unit: "pt",
    format: [page.widthPt, page.heightPt],
  });

  for (let index = 1; index < pages; index += 1) {
    pdf.addPage([page.widthPt, page.heightPt], page.orientation);
  }

  return pdf.output("arraybuffer");
}

test("sin hoja conserva carta vertical con la forma anterior de CERTIFICATE_PAGE", () => {
  assert.deepEqual({ ...CERTIFICATE_PAGE }, {
    format: "letter",
    orientation: "portrait",
    widthIn: 8.5,
    heightIn: 11,
    widthPt: 612,
    heightPt: 792,
    renderDpi: 96,
    widthPx: 816,
    heightPx: 1056,
  });
  assert.deepEqual({ ...getCertificatePage(undefined) }, { ...CERTIFICATE_PAGE });
  assert.deepEqual({ ...getCertificatePage(null) }, { ...CERTIFICATE_PAGE });
  assert.deepEqual({ ...getCertificatePage({}) }, { ...CERTIFICATE_PAGE });
  assert.deepEqual({ ...CERTIFICATE_STAGE_STYLE }, {
    "--certificate-page-width": "816px",
    "--certificate-page-height": "1056px",
    aspectRatio: "8.5 / 11",
  });
  assert.deepEqual(getCertificateStageStyle(null), { ...CERTIFICATE_STAGE_STYLE });
});

test("catálogo de formatos expone etiqueta, medidas base en mm y unidad", () => {
  assert.deepEqual(
    Object.keys(CERTIFICATE_SHEET_FORMATS).sort(),
    ["a3", "a4", "a5", "custom", "legal", "letter", "oficio", "tabloid"]
  );

  for (const [key, format] of Object.entries(CERTIFICATE_SHEET_FORMATS)) {
    assert.equal(typeof format.label, "string", key);
    assert.ok(format.widthMm > 0 && format.heightMm > 0, key);
    assert.ok(["mm", "cm", "in"].includes(format.unit), key);
  }

  assert.equal(CERTIFICATE_SHEET_FORMATS.a4.widthMm, 210);
  assert.equal(CERTIFICATE_SHEET_FORMATS.a4.heightMm, 297);
  assert.equal(CERTIFICATE_SHEET_FORMATS.a3.heightMm, 420);
  assert.equal(CERTIFICATE_SHEET_FORMATS.a5.widthMm, 148);
  assert.equal(convertMmToUnit(CERTIFICATE_SHEET_FORMATS.legal.heightMm, "in"), 14);
  assert.equal(convertMmToUnit(CERTIFICATE_SHEET_FORMATS.tabloid.widthMm, "in"), 11);
  assert.equal(convertMmToUnit(CERTIFICATE_SHEET_FORMATS.tabloid.heightMm, "in"), 17);
});

test("la orientación intercambia los lados base al calcular la geometría", () => {
  const portrait = getCertificatePage(sheet({ format: "a4" }));
  const landscape = getCertificatePage(sheet({ format: "a4", orientation: "landscape" }));

  assert.equal(portrait.orientation, "portrait");
  assert.equal(landscape.orientation, "landscape");
  assert.equal(landscape.widthPt, portrait.heightPt);
  assert.equal(landscape.heightPt, portrait.widthPt);
  assert.equal(landscape.widthPx, portrait.heightPx);
  assert.equal(landscape.heightPx, portrait.widthPx);
  assert.ok(Math.abs(portrait.widthPt - 595.28) < 0.01);
  assert.ok(Math.abs(portrait.heightPt - 841.89) < 0.02);

  const letterLandscape = getCertificatePage(sheet({ orientation: "landscape" }));
  assert.equal(letterLandscape.widthPt, 792);
  assert.equal(letterLandscape.heightPt, 612);
  assert.equal(letterLandscape.widthIn, 11);
  assert.equal(letterLandscape.heightIn, 8.5);
});

test("cada formato conocido produce las dimensiones físicas esperadas en puntos", () => {
  const expected = {
    letter: [612, 792],
    legal: [612, 1008],
    tabloid: [792, 1224],
    a3: [841.89, 1190.55],
    a5: [419.53, 595.28],
  };

  for (const [format, [widthPt, heightPt]] of Object.entries(expected)) {
    const page = getCertificatePage({ format, orientation: "portrait", backgroundFit: "cover" });
    assert.ok(Math.abs(page.widthPt - widthPt) < 0.05, `${format} ancho`);
    assert.ok(Math.abs(page.heightPt - heightPt) < 0.05, `${format} alto`);
  }

  const oficio = getCertificatePage({ format: "oficio" });
  assert.equal(oficio.widthIn, 8.5);
  assert.ok(Math.abs(oficio.heightIn - 13.4) < 0.001);
});

test("convierte entre milímetros, centímetros y pulgadas sin perder precisión física", () => {
  assert.equal(convertLengthToMm(21, "cm"), 210);
  assert.equal(convertLengthToMm(8.5, "in"), 215.9);
  assert.equal(convertLengthToMm(210, "mm"), 210);
  assert.equal(convertMmToUnit(210, "cm"), 21);
  assert.equal(convertMmToUnit(215.9, "in"), 8.5);
  assert.ok(Number.isNaN(convertLengthToMm("abc", "mm")));

  const custom = (widthValue, unit) => getCertificatePage({
    format: "custom",
    orientation: "portrait",
    widthMm: convertLengthToMm(widthValue, unit),
    heightMm: 300,
    unit,
    backgroundFit: "contain",
  });
  assert.equal(custom(21, "cm").widthPt, custom(210, "mm").widthPt);
  assert.ok(Math.abs(custom(8.5, "in").widthPt - 612) < 0.01);
});

test("hoja personalizada respeta medidas, unidad y orientación", () => {
  const page = getCertificatePage({
    format: "custom",
    orientation: "landscape",
    widthMm: 100,
    heightMm: 200,
    unit: "mm",
    backgroundFit: "contain",
  });

  assert.equal(page.format, "custom");
  assert.ok(Math.abs(page.widthIn - 200 / 25.4) < 0.001);
  assert.ok(Math.abs(page.heightIn - 100 / 25.4) < 0.001);
  assert.equal(page.orientation, "landscape");
});

test("valida hojas y rechaza dimensiones inválidas, negativas, cero o fuera de rango", () => {
  assert.equal(isValidCertificateSheet(sheet()), true);
  assert.equal(isValidCertificateSheet(sheet({ format: "custom", widthMm: 100, heightMm: 100 })), true);

  for (const invalid of [
    null,
    undefined,
    "letter",
    [],
    sheet({ format: "folio" }),
    sheet({ orientation: "diagonal" }),
    sheet({ unit: "pt" }),
    sheet({ backgroundFit: "fill" }),
    sheet({ widthMm: 0 }),
    sheet({ heightMm: -5 }),
    sheet({ widthMm: NaN }),
    sheet({ widthMm: Infinity }),
    sheet({ widthMm: "" }),
    sheet({ widthMm: null }),
    sheet({ widthMm: true }),
    sheet({ widthMm: 49 }),
    sheet({ heightMm: 1201 }),
    sheet({ widthMm: undefined }),
  ]) {
    assert.equal(isValidCertificateSheet(invalid), false, JSON.stringify(invalid));
  }
});

test("normaliza hojas: completa, corrige datos inválidos y es idempotente", () => {
  assert.deepEqual(normalizeCertificateSheet(undefined), {
    format: "letter",
    orientation: "portrait",
    widthMm: 215.9,
    heightMm: 279.4,
    unit: "in",
    backgroundFit: "cover",
  });

  const a4 = normalizeCertificateSheet({ format: "a4", orientation: "landscape", backgroundFit: "contain" });
  assert.deepEqual(a4, {
    format: "a4",
    orientation: "landscape",
    widthMm: 210,
    heightMm: 297,
    unit: "mm",
    backgroundFit: "contain",
  });
  assert.deepEqual(normalizeCertificateSheet(a4), a4);
  assert.equal(isValidCertificateSheet(a4), true);

  // Un formato predefinido no puede cambiar sus medidas desde datos guardados.
  assert.equal(normalizeCertificateSheet({ format: "a4", widthMm: 999, heightMm: 999 }).widthMm, 210);

  // Medidas válidas con formato desconocido pasan a personalizado; medidas inválidas vuelven a carta.
  assert.equal(normalizeCertificateSheet({ widthMm: 100, heightMm: 150 }).format, "custom");
  assert.equal(normalizeCertificateSheet({ format: "custom", widthMm: -1, heightMm: 150 }).format, "letter");
  assert.deepEqual(
    getCertificatePage({ format: "custom", widthMm: -1, heightMm: 150 }),
    getCertificatePage(null)
  );
  assert.equal(normalizeCertificateSheet(sheet({ orientation: "x", unit: "x", backgroundFit: "x" })).orientation, "portrait");
});

test("la hoja guardada con carta vertical produce el mismo PDF que una plantilla sin hoja", () => {
  assert.deepEqual({ ...getCertificatePage(sheet()) }, { ...CERTIFICATE_PAGE });
  assert.deepEqual(getCertificateStageStyle(sheet()), { ...CERTIFICATE_STAGE_STYLE });
});

test("el escenario usa las dimensiones de la hoja y mantiene la proporción", () => {
  const style = getCertificateStageStyle(sheet({ format: "a4", orientation: "landscape" }));
  const page = getCertificatePage(sheet({ format: "a4", orientation: "landscape" }));

  assert.equal(style["--certificate-page-width"], `${page.widthPx}px`);
  assert.equal(style["--certificate-page-height"], `${page.heightPx}px`);
  assert.ok(page.widthPx > page.heightPx);
  assert.match(style.aspectRatio, /^\d+(\.\d+)? \/ \d+(\.\d+)?$/);
});

test("el PDF se genera con el tamaño físico exacto de cada hoja", () => {
  const cases = [
    sheet(),
    sheet({ orientation: "landscape" }),
    sheet({ format: "a4", unit: "mm" }),
    sheet({ format: "a4", unit: "mm", orientation: "landscape" }),
    sheet({ format: "a3", unit: "mm" }),
    sheet({ format: "legal" }),
    sheet({ format: "tabloid", orientation: "landscape" }),
    sheet({ format: "oficio" }),
    sheet({ format: "custom", widthMm: 100, heightMm: 250, unit: "mm" }),
    sheet({ format: "custom", widthMm: 300, heightMm: 120, unit: "cm", orientation: "landscape" }),
  ];

  for (const entry of cases) {
    const page = getCertificatePage(entry);
    const bytes = buildPdf(page);
    const size = getPdfFirstPageSize(bytes);

    assert.ok(Math.abs(size.widthPt - page.widthPt) < 0.01, `${entry.format} ${entry.orientation} ancho`);
    assert.ok(Math.abs(size.heightPt - page.heightPt) < 0.01, `${entry.format} ${entry.orientation} alto`);
    assert.equal(isCertificatePdfPage(bytes, entry), true);
    assert.equal(isCertificatePdfPage(bytes, page), true);
  }
});

test("un PDF consolidado conserva el mismo tamaño en todas las páginas", () => {
  const page = getCertificatePage(sheet({ format: "a4", unit: "mm", orientation: "landscape" }));
  const bytes = buildPdf(page, 3);
  const boxes = [...new TextDecoder("latin1").decode(new Uint8Array(bytes)).matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)];

  assert.ok(boxes.length >= 3);
  for (const [, box] of boxes) {
    const [, , right, top] = box.trim().split(/\s+/).map(Number);
    assert.ok(Math.abs(right - page.widthPt) < 0.01);
    assert.ok(Math.abs(top - page.heightPt) < 0.01);
  }
});

test("distingue PDFs carta vertical de horizontales y de otros formatos", () => {
  const letterPdf = buildPdf(CERTIFICATE_PAGE);
  const landscapePdf = buildPdf(getCertificatePage(sheet({ orientation: "landscape" })));
  const a4Pdf = buildPdf(getCertificatePage(sheet({ format: "a4", unit: "mm" })));

  assert.equal(isLetterPortraitPdf(letterPdf), true);
  assert.equal(isLetterPortraitPdf(landscapePdf), false);
  assert.equal(isLetterPortraitPdf(a4Pdf), false);
  assert.equal(isCertificatePdfPage(landscapePdf, sheet({ orientation: "landscape" })), true);
  assert.equal(isCertificatePdfPage(landscapePdf, sheet()), false);
  assert.equal(isCertificatePdfPage(a4Pdf, null), false);
  assert.equal(isCertificatePdfPage(null, null), false);
});

test("el escenario transporta la hoja para generar el PDF desde el propio elemento", () => {
  assert.deepEqual(getCertificatePageDataAttributes(null), {});
  assert.equal(getCertificatePageFromElement(null), CERTIFICATE_PAGE);
  assert.equal(getCertificatePageFromElement({ dataset: {} }), CERTIFICATE_PAGE);

  const attributes = getCertificatePageDataAttributes(sheet({ format: "a5", unit: "mm", orientation: "landscape" }));
  const element = { dataset: { certificateSheet: attributes["data-certificate-sheet"] } };

  assert.deepEqual(
    { ...getCertificatePageFromElement(element) },
    { ...getCertificatePage(sheet({ format: "a5", unit: "mm", orientation: "landscape" })) }
  );
  assert.equal(
    getCertificatePageFromElement({ dataset: { certificateSheet: "{no es json" } }),
    CERTIFICATE_PAGE
  );
});

test("certificados emitidos usan el tamaño guardado con su PDF", () => {
  assert.equal(getCertificatePageFromPdfMetadata({}), null);
  assert.equal(getCertificatePageFromPdfMetadata({ pdfPageWidthPt: 0, pdfPageHeightPt: 792 }), null);

  const stored = getCertificatePageFromPdfMetadata({ pdfPageWidthPt: 842, pdfPageHeightPt: 595 });
  assert.equal(stored.orientation, "landscape");
  assert.ok(Math.abs(stored.widthIn - 11.6944) < 0.001);
  assert.equal(isCertificatePdfPage(buildPdf({ ...stored, orientation: "landscape" }), stored), true);
});

test("resume las dimensiones efectivas de la hoja", () => {
  assert.deepEqual(describeCertificateSheet(sheet({ orientation: "landscape" })), {
    sizeLabel: "Carta",
    orientationLabel: "Horizontal",
    dimensionsLabel: "11 × 8.5 pulgadas",
  });
  assert.deepEqual(describeCertificateSheet(sheet({ format: "a4", unit: "mm" })), {
    sizeLabel: "A4",
    orientationLabel: "Vertical",
    dimensionsLabel: "210 × 297 mm",
  });
  assert.equal(
    describeCertificateSheet(sheet({ format: "custom", widthMm: 300, heightMm: 200, unit: "cm" })).dimensionsLabel,
    "30 × 20 cm"
  );
  assert.equal(describeCertificateSheet(undefined).dimensionsLabel, "8.5 × 11 pulgadas");
});

test("la generación de PDF, impresión y vista previa no fija carta en printshop", () => {
  const append = source.slice(
    source.indexOf("async function appendCertificateElementToPdf"),
    source.indexOf("async function buildDetachedCertificatePdfBlob")
  );
  const detached = source.slice(
    source.indexOf("async function buildDetachedCertificatePdfBlob"),
    source.indexOf("async function saveGeneratedCertificatePdfBlob")
  );
  const hidden = source.slice(
    source.indexOf("function HiddenBulkCertificateStages"),
    source.indexOf("function CertificateStaticStage")
  );
  const staticStage = source.slice(
    source.indexOf("function CertificateStaticStage"),
    source.indexOf("function CertificatePreviewCard")
  );
  const previewCard = source.slice(
    source.indexOf("function CertificatePreviewCard"),
    source.indexOf("function getCertificateLayerStyle")
  );
  const printWindow = source.slice(
    source.indexOf("function openCertificateActionWindow"),
    source.indexOf("function renderCertificateActionWindowError")
  );

  for (const [name, block] of Object.entries({ append, detached, hidden, staticStage, previewCard })) {
    assert.doesNotMatch(block, /CERTIFICATE_PAGE\b/, `${name} no debe fijar carta`);
    assert.doesNotMatch(block, /CERTIFICATE_STAGE_STYLE/, `${name} no debe usar el escenario carta`);
  }

  assert.match(append, /getCertificatePageFromElement\(element\)/);
  assert.match(append, /pdf\.addPage\(\[page\.widthPt, page\.heightPt\], page\.orientation\)/);
  assert.match(source, /async function buildCertificatePdfBlobFromElement\(element\) \{\s+const page = getCertificatePageFromElement\(element\)/);
  assert.match(detached, /getCertificateRenderPage\(certificateTemplate, request\)/);
  assert.match(staticStage, /getCertificatePageDataAttributes\(templateSheet\)/);
  assert.match(previewCard, /getCertificatePageDataAttributes\(templateSheet\)/);
  assert.match(previewCard, /getCertificateStageStyle\(templateSheet\)/);
  assert.match(previewCard, /templatePage\.widthPx/);
  assert.match(previewCard, /renderCertificatePrintWindow\([\s\S]*templatePage\s*\)/);
  assert.match(previewCard, /openCertificatePdfBlob\([\s\S]*templatePage\s*\)/);
  assert.doesNotMatch(printWindow, /Letter portrait/);
  assert.match(printWindow, /certificate-page-style/);
  assert.match(source, /pageCss: buildCertificatePrintPageCss\(page\)/);
});

test("el PDF consolidado, los metadatos y el historial usan la hoja de la plantilla", () => {
  const bulk = source.slice(
    source.indexOf("async function openCertificatesPrintPdf"),
    source.indexOf("async function openCertificatesPrintPdf") + 4500
  );

  assert.match(bulk, /const bulkPage = getCertificateRenderPage\(selectedCertificateTemplate, request\)/);
  assert.match(bulk, /format: \[bulkPage\.widthPt, bulkPage\.heightPt\]/);
  assert.equal(
    (source.match(/\.\.\.getCertificatePdfPageFields\(getCertificateRenderPage\(certificateTemplate, request\)\)/g) || []).length,
    2
  );
  assert.match(source, /getCertificatePageFromPdfMetadata\(certificate\) \|\| getCertificateRenderPage\(null, request\)/);
  assert.doesNotMatch(source, /isLetterPortraitPdf/);
});

test("las plantillas anteriores no reciben hoja y las nuevas guardan carta vertical explícita", () => {
  assert.match(source, /sheet: normalizeCertificateSheet\(null\),\s+layerOrder: \[\],/);
  assert.match(source, /function normalizeCertificateTemplateSheet\(sheet\) \{\s+return sheet && typeof sheet === "object" && !Array\.isArray\(sheet\)\s+\? normalizeCertificateSheet\(sheet\)\s+: null;/);
  assert.match(source, /certificateTemplateSheet: null,\s+certificateTemplateLayerOrder: \[\],/);
});

test("el padre expone handlers de hoja, capas y duplicación, y la imagen base no se recorta", () => {
  assert.match(source, /onTemplateSheetChange: handleTemplateSheetChange/);
  assert.match(source, /onTemplateLayerOrderChange: handleTemplateLayerOrderChange/);
  assert.match(source, /onDuplicateTemplate: duplicateCertificateTemplate/);

  const sheetHandler = source.slice(
    source.indexOf("function handleTemplateSheetChange"),
    source.indexOf("function handleTemplateLayerOrderChange")
  );
  assert.match(sheetHandler, /isValidCertificateSheet\(candidate\)/);
  assert.doesNotMatch(sheetHandler, /positions|customTexts|customImages|templateImage/);

  const duplicate = source.slice(
    source.indexOf("async function duplicateCertificateTemplate"),
    source.indexOf("function resetTemplateForm")
  );
  assert.match(duplicate, /addDoc\(collection\(db, "certificateTemplates"\)/);
  assert.doesNotMatch(duplicate, /updateDoc|deleteDoc/);
  assert.match(duplicate, /active: false/);
  assert.match(duplicate, /getCertificateTemplateFormatFields\(source\)/);

  assert.match(source, /readTemplateFileAsDataUrl\(\s*templateFile,\s*normalizeCertificateTemplateSheet\(templateForm\.sheet\)/);
  assert.match(source, /const preserveRatio = Boolean\(sheet\)/);
});

test("la plantilla, la solicitud y la función pública guardan hoja y capas en el snapshot", () => {
  assert.match(source, /certificateTemplateSheet: normalizeCertificateTemplateSheet\(request\.certificateTemplateSheet \|\| matchingTemplate\?\.sheet\)/);
  assert.match(source, /\.\.\.getCertificateTemplateSnapshotFormat\(\s*resolvedTemplate \|\|/);
  assert.match(source, /\.\.\.getCertificateTemplateSnapshotFormat\(certificateTemplate\)/);
  assert.match(functionsSource, /certificateTemplateSheet: templateData\.sheet/);
  assert.match(functionsSource, /certificateTemplateLayerOrder: templateData\.layerOrder/);
  assert.match(rules, /function validCertificateSheet\(sheet\)/);
  assert.match(rules, /validOptionalCertificateSheetField\(incomingData, "sheet"\)/);
  assert.match(rules, /validOptionalCertificateSheetField\(incomingData, "certificateTemplateSheet"\)/);
  assert.match(rules, /"certificateTemplateSheet",\s+"certificateTemplateLayerOrder",/);
});

test("el overlay respeta orden de capas y ajusta el fondo sin object-fit", () => {
  const overlay = source.slice(
    source.indexOf("function getCertificateLayerStyle"),
    source.indexOf("function CertificateSignatureBlock")
  );

  assert.match(overlay, /backgroundSize: sheet\.backgroundFit/);
  assert.match(overlay, /layerStyle\("studentName"\)/);
  assert.match(overlay, /layerStyle\("qr"\)/);
  assert.match(overlay, /layerStyle\(getTemplateCustomImageKey\(customImage\.id\)\)/);
  assert.match(overlay, /layerStyle\(getTemplateCustomTextKey\(customText\.id\)\)/);
});
