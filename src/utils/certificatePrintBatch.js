import { PDFDocument } from "pdf-lib";

export async function assembleCertificatePrintPdf(students, loadPdf) {
  if (!students.length) throw new Error("No hay certificados para imprimir.");
  const batch = await PDFDocument.create();
  let sheet;
  for (const [index, student] of students.entries()) {
    const blob = await loadPdf(student, index);
    try {
      const source = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false });
      if (!source.getPageCount()) throw new Error("El PDF está vacío.");
      for (const page of await batch.copyPages(source, source.getPageIndices())) {
        batch.addPage(page);
        const { width, height } = page.getSize();
        const rotation = Math.abs(page.getRotation().angle) % 180;
        const visible = rotation === 90 ? { width: height, height: width } : { width, height };
        if (sheet === undefined) sheet = visible;
        else if (sheet && (sheet.width !== visible.width || sheet.height !== visible.height)) sheet = null;
      }
    } catch (error) {
      throw new Error(`El PDF de ${student.name} no se pudo abrir.`, { cause: error });
    }
  }
  const bytes = await batch.save();
  return { blob: new Blob([bytes], { type: "application/pdf" }), sheet };
}
