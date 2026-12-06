const assert = require("node:assert/strict");
const { test } = require("node:test");
const { findPublicCertificate } = require("../functions/publicCertificateLookup");
const { listPublicMaterialCorrectionLevels } = require("../functions/materialCorrections");

function memoryDb(records) {
  function reference(collection, id) {
    return {
      id,
      get: async () => ({
        id,
        exists: Boolean(records[collection]?.[id]),
        data: () => records[collection]?.[id],
      }),
    };
  }

  return {
    collection(name) {
      return {
        doc: (id) => reference(name, id),
        where(field, operator, value) {
          assert.equal(operator, "==");
          const get = async () => ({
            docs: await Promise.all(
              Object.entries(records[name] || {})
                .filter(([, record]) => record[field] === value)
                .map(([id]) => reference(name, id).get())
            ),
          });
          return { get, limit: () => ({ get }) };
        },
      };
    },
    getAll: (...references) => Promise.all(references.map((record) => record.get())),
  };
}

test("el catálogo público de niveles preserva plantillas anteriores y omite plantillas internas", async () => {
  const db = memoryDb({
    certificateTemplates: {
      legacy: { active: true, level: "A1", programName: "Journey", templateImageUrl: "https://example.invalid/base" },
      duplicate: { active: true, level: "A1", programName: "Journey" },
      public: { active: true, publicAvailable: true, level: "B2", programName: "B2" },
      private: { active: true, publicAvailable: false, level: "Pruebas" },
      removed: { active: true, deleted: true, level: "C1" },
      inactive: { active: false, level: "A2" },
    },
  });

  assert.deepEqual(await listPublicMaterialCorrectionLevels(db), [
    { id: "duplicate", name: "A1 Journey" },
    { id: "public", name: "B2" },
  ]);
});

test("el QR interno admite su código pero omite folios administrativos, datos de grupo e imágenes", async () => {
  const code = "CERT-2026-NA-IMP-001-4A6B8C";
  const db = memoryDb({
    printRequests: { privateRequest: { internalCertificateRequest: true } },
    publicCertificateValidations: {
      [code]: {
        requestId: "privateRequest", folio: "CERT-2026-NA-IMP-001", validationCode: code,
        studentName: "Persona ficticia", status: "Generado", campus: "Administración",
        productName: "Ceremonia privada", templateImageDataUrl: "data:image/png;base64,AAAA",
      },
    },
  });

  const preview = await findPublicCertificate(db, code);
  assert.equal(preview.studentName, "Persona ficticia");
  assert.equal("requestId" in preview, false);
  assert.equal("campus" in preview, false);
  assert.equal("productName" in preview, false);
  assert.equal("templateImageDataUrl" in preview, false);
  assert.equal(await findPublicCertificate(db, "CERT-2026-NA-IMP-001"), null);
});

test("el buscador mantiene el folio histórico y prioriza la revocación", async () => {
  const db = memoryDb({
    publicCertificateValidations: {
      first: { requestId: "", folio: "HIST-42", validationCode: "NO-DIRECTA", status: "Generado" },
      second: { requestId: "", folio: "HIST-42", validationCode: "SEGUNDO", deleted: true, status: "Cancelado" },
    },
  });
  assert.equal((await findPublicCertificate(db, "HIST-42")).deleted, true);
});

test("la reserva de folio no valida un documento que aún no tiene PDF", async () => {
  const code = "QR-RESERVADO";
  const db = memoryDb({
    publicCertificateValidations: {
      [code]: { validationCode: code, folio: "CERT-PENDIENTE", generationStatus: "pending" },
    },
  });
  assert.equal(await findPublicCertificate(db, code), null);
});
