export function normalizeTemplateSignatureInk(value) {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : "";
}

// html2canvas no rasteriza filtros SVG. Aplica la tinta al PNG antes de capturar el PDF.
export async function tintCertificateSignature(source, inkColor) {
  const color = normalizeTemplateSignatureInk(inkColor);
  if (!color) return source;

  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = source;
  try {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch (error) {
    throw new Error("No se pudo aplicar el color de la firma en el PDF.", { cause: error });
  }
}
