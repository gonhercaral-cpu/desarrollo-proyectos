import assert from "node:assert/strict";
import test from "node:test";
import {
  credentialManagementCounts,
  credentialManagementOptions,
  credentialManagementRows,
  filterCredentialManagement,
} from "../src/services/printCredentialManagement.js";

test("cuenta la vigencia por fecha y excluye bajas sin cambiar el estado persistido", () => {
  const source = [
    { id: "hoy", status: "Generado", expiryDate: "2026-12-11" },
    { id: "anterior", status: "Entregado", expiryDate: "2026-12-10" },
    { id: "cancelada", status: "Cancelado", expiryDate: "2026-12-10" },
    { id: "inactiva", active: false },
    { id: "sin-fecha" },
    { id: "invalida", expiryDate: "2026-02-30" },
    { id: "eliminada", deleted: true },
  ];
  const rows = credentialManagementRows(source, { today: "2026-12-11" });

  assert.deepEqual(rows.map(({ id, state, stateLabel }) => [id, state, stateLabel]), [
    ["hoy", "active", "Activa"],
    ["anterior", "expired", "Vencida"],
    ["cancelada", "inactive", "Inactiva"],
    ["inactiva", "inactive", "Inactiva"],
    ["sin-fecha", "active", "Activa"],
    ["invalida", "active", "Activa"],
  ]);
  assert.equal(rows[1].status, "Entregado");
  assert.equal(source[1].state, undefined);
  assert.deepEqual(credentialManagementCounts(rows), { total: 6, active: 3, expired: 1, inactive: 2 });
});

test("considera el día local de Tijuana al cruzar medianoche", () => {
  const records = [{ id: "credencial", expiryDate: "2026-12-11" }];
  assert.equal(credentialManagementRows(records, {
    today: new Date("2026-12-12T07:59:59Z"),
  })[0].state, "active");
  assert.equal(credentialManagementRows(records, {
    today: new Date("2026-12-12T08:00:00Z"),
  })[0].state, "expired");
});

test("combina búsqueda por datos existentes con filtros de estado, área y plantilla", () => {
  const rows = credentialManagementRows([
    { id: "1", fullName: "Lucía Álvarez", employeeId: "EMP-024", department: "Administración", folio: "CRED-100", templateName: "Personal" },
    { id: "2", fullName: "Lucía Pérez", department: "Administración", templateName: "Personal", status: "Cancelado" },
    { id: "3", fullName: "Mario Ruiz", department: "Cómputo", templateName: "Soporte" },
  ], { today: "2026-12-11" });

  for (const search of ["alvarez  emp-024", "lucia administracion", "cred-100"]) {
    assert.deepEqual(filterCredentialManagement(rows, {
      search, state: "active", department: "ADMINISTRACION", template: "personal",
    }).map(({ id }) => id), ["1"]);
  }
  assert.deepEqual(filterCredentialManagement(rows, { search: "Lucía", state: "inactive" }).map(({ id }) => id), ["2"]);
  assert.deepEqual(filterCredentialManagement(rows, { search: "No coincide" }), []);
});

test("ofrece áreas y plantillas existentes sin duplicados ni opciones vacías", () => {
  const rows = [
    { department: "Imprenta ", templateName: " Personal" },
    { department: "impRénta", templateName: "personal" },
    { department: "Área 2" },
    { department: "Área 11", templateName: "Visita" },
    {},
  ];
  assert.deepEqual(credentialManagementOptions(rows), {
    departments: ["Área 2", "Área 11", "Imprenta"],
    templates: ["Personal", "Visita"],
  });
  assert.deepEqual(credentialManagementCounts([]), { total: 0, active: 0, expired: 0, inactive: 0 });
});
