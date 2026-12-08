import assert from "node:assert/strict";
import test from "node:test";
import {
  filterRequestManagement,
  getRequestCommitment,
  hasRequestCommitment,
  sortManagedRequests,
} from "../src/services/printRequestManagement.js";

test("combina solicitante, novedades, compromiso y prioridad sin modificar el conjunto original", () => {
  const records = [
    { id: "a", requesterName: "Sofía López", priority: "Urgente", status: "Solicitud recibida", dueDate: "" },
    { id: "b", requesterName: "Sofía López", priority: "Urgente", status: "Cancelada", dueDate: "" },
    { id: "c", requesterName: "Sofía López", priority: "Urgente", status: "Entregada", dueDate: "" },
    { id: "d", requesterName: "Sofía López", priority: "Urgente", status: "En producción", dueDate: "2026-12-11" },
    { id: "e", requesterName: "Otra persona", priority: "Urgente", status: "Solicitud recibida" },
    { id: "f", requesterName: "Sofía López", priority: "Urgente", status: "Solicitud recibida" },
    { id: "g", requesterName: "Sofía López", priority: "Normal", status: "Solicitud recibida" },
  ];
  const matches = filterRequestManagement(records, {
    requester: "Sofia Lopez",
    urgentOnly: true,
    withNews: true,
    noCommitment: true,
  }, { notificationIds: new Set(["a", "b", "c", "d", "e", "g"]) });

  assert.deepEqual(matches.map(({ id }) => id), ["a"]);
  assert.equal(records.length, 7);
});

test("Asignadas a mí usa las relaciones canónicas e históricas de responsable y apoyo", () => {
  const records = [
    { id: "principal", assignedUserId: "eva" },
    { id: "apoyo", supportUserId: "eva" },
    { id: "histórica", supportCollaborators: [{ uid: "eva" }] },
    { id: "responsable-histórico", responsibleUid: "eva" },
    { id: "ajena", assignedUserId: "otra", supportUserId: "otro" },
    { id: "nombre-coincidente", assignedUserName: "eva" },
  ];
  assert.deepEqual(
    filterRequestManagement(records, { assignedOnly: true }, { uid: "eva" }).map(({ id }) => id),
    ["principal", "apoyo", "histórica", "responsable-histórico"],
  );
  assert.deepEqual(filterRequestManagement(records, { assignedOnly: true }), []);
});

test("Sin compromiso valida la fecha registrada y respeta que se haya quitado una fecha canónica", () => {
  assert.equal(getRequestCommitment({ requestedDeliveryDate: "2026-12-11" }), "2026-12-11");
  assert.equal(getRequestCommitment({ commitmentDate: "2026-12-11" }), "2026-12-11");
  assert.equal(getRequestCommitment({ dueDate: { toDate: () => new Date("2026-12-11T02:40:00Z") } }), "2026-12-10");
  assert.equal(hasRequestCommitment({ dueDate: "", requestedDeliveryDate: "2026-12-11" }), false);
  assert.equal(hasRequestCommitment({ dueDate: "2026-02-30" }), false);
  assert.equal(hasRequestCommitment({ dueDate: "Sin compromiso", requestDate: "2026-12-11", certificateIssueDate: "2026-12-11" }), false);
});

test("el orden por fechas respeta la fecha de creación y mantiene los registros sin fechas al final", () => {
  const records = [
    { id: "sin fecha" },
    { id: "legacy", requestDate: "2026-12-08" },
    { id: "primero", createdAt: { toDate: () => new Date("2026-12-07T21:00:00Z") }, requestDate: "2026-12-09" },
  ];
  assert.deepEqual(sortManagedRequests(records).map(({ id }) => id), ["legacy", "primero", "sin fecha"]);
  assert.deepEqual(
    sortManagedRequests(records, { key: "createdAt", direction: "asc" }).map(({ id }) => id),
    ["primero", "legacy", "sin fecha"],
  );
  assert.equal(records[0].id, "sin fecha");
});

test("el orden por prioridad usa la escala existente y mantiene el orden de empates", () => {
  const records = [
    { id: "normal", priority: "Normal" },
    { id: "urgente 1", priority: "Urgente" },
    { id: "sin prioridad" },
    { id: "alta", priority: "Alta" },
    { id: "urgente 2", priority: "Urgente" },
  ];
  assert.deepEqual(
    sortManagedRequests(records, { key: "priority", direction: "desc" }).map(({ id }) => id),
    ["urgente 1", "urgente 2", "alta", "normal", "sin prioridad"],
  );
});
