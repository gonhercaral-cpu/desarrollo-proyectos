import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  groupInternalStudentsForPrint,
  isInternalCertificateRequest,
  needsInternalCertificatePdfRefresh,
  resolveInternalCertificateContext,
} from "../src/utils/internalCertificateContext.js";

const request = {
  id: "internal-1",
  internalCertificateRequest: true,
  folio: "IMP-INT-2026-AAAA",
  productName: "Reconocimientos",
  requestType: "Certificado",
  certificateIssueDate: "2026-12-18",
  students: [
    { id: "s1", name: "María", groupId: "g1", issueDate: "2026-12-18", fields: { program: "", level: "", title: "" } },
    { id: "s2", name: "Juan", groupId: "g2", issueDate: "2026-12-20", fields: { program: "Excelencia", level: "", title: "Docente del año" } },
    { id: "s3", name: "Ana", groupId: "g1", issueDate: "2026-12-18", fields: {} },
  ],
};

const groups = [
  {
    groupId: "g1",
    templateId: "tpl-a",
    issueDate: "2026-12-18",
    signatureSlots: ["principalSignature", "teacherSignature"],
    signatures: {
      principalSignature: { mode: "registered", signerId: "sg1", name: "Dirección", role: "Directora", signatureDataUrl: "data:image/png;base64,AA==" },
      teacherSignature: { mode: "none" },
    },
    template: {
      name: "Heartbreaker", level: "No aplica", programName: "Reconocimiento", certificateType: "Certificado",
      positions: { principalSignature: { active: true }, teacherSignature: { active: true } },
      sheet: { format: "a4", orientation: "landscape" }, imageDataUrl: "data:image/png;base64,AA==",
    },
  },
  {
    groupId: "g2",
    templateId: "tpl-b",
    issueDate: "2026-12-20",
    signatureSlots: ["principalSignature", "teacherSignature", "directorSignature"],
    signatures: {
      directorSignature: { mode: "custom", name: "Invitado", role: "Director", signatureDataUrl: "data:image/png;base64,BB==" },
    },
    template: { name: "Excelencia", level: "No aplica", programName: "Docente", certificateType: "Diploma", positions: {}, sheet: { format: "letter", orientation: "portrait" } },
  },
];

describe("contexto de render por alumno de solicitudes internas", () => {
  it("identifica solicitudes internas", () => {
    assert.equal(isInternalCertificateRequest(request), true);
    assert.equal(isInternalCertificateRequest({ requestType: "Certificado" }), false);
  });

  it("aísla plantilla, firmas y fecha de cada grupo", () => {
    const first = resolveInternalCertificateContext(request, request.students[0], groups);
    const second = resolveInternalCertificateContext(request, request.students[1], groups);
    assert.equal(first.certificateTemplateName, "Heartbreaker");
    assert.equal(first.principalSignerName, "Dirección");
    assert.equal(first.certificateTemplatePositions.teacherSignature.active, false);
    assert.equal(first.certificateTemplatePositions.principalSignature.active, true);
    assert.equal(first.certificateTemplateSheet.orientation, "landscape");
    assert.equal(second.certificateTemplateName, "Excelencia");
    assert.equal(second.principalSignerName, "");
    assert.equal(second.principalSignatureDataUrl, "");
    assert.equal(second.extraSignatures.directorSignature.name, "Invitado");
    assert.equal(second.certificateIssueDate, "2026-12-20");
    assert.equal(second.requestType, "Diploma");
    assert.equal(second.certificateTemplateProgramName, "Excelencia");
    assert.equal(second.productName, "Docente del año");
  });

  it("no muta la plantilla del snapshot al ocultar firmas", () => {
    resolveInternalCertificateContext(request, request.students[0], groups);
    assert.equal(groups[0].template.positions.teacherSignature.active, true);
  });

  it("devuelve null si el grupo del alumno no existe", () => {
    assert.equal(resolveInternalCertificateContext(request, { id: "x", groupId: "nope" }, groups), null);
  });

  it("permite corregir PDFs previos sin que cambie la plantilla", () => {
    assert.equal(needsInternalCertificatePdfRefresh({}, 0, true), true);
    assert.equal(needsInternalCertificatePdfRefresh({}, 0, false), false);
    assert.equal(needsInternalCertificatePdfRefresh({ internalPdfRenderVersion: 1 }, 0, true), false);
    assert.equal(needsInternalCertificatePdfRefresh({ internalPdfRenderVersion: 1 }, 1, true), true);
    assert.equal(needsInternalCertificatePdfRefresh({ internalPdfRenderVersion: 1, internalLayoutRevision: 1 }, 1, true), false);
  });

  it("agrupa para impresión por hoja física sin mezclar tamaños y por plantilla", () => {
    const bySheet = groupInternalStudentsForPrint(request, groups, "sheet");
    assert.equal(bySheet.length, 2);
    assert.deepEqual(bySheet.find((bucket) => bucket.groupIds.includes("g1")).students.map((student) => student.id), ["s1", "s3"]);
    assert.equal(groupInternalStudentsForPrint(request, groups, "template").length, 2);
    assert.equal(groupInternalStudentsForPrint(request, groups, "group").length, 2);
  });
});
