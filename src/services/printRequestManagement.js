import { canManagePrintRequest } from "../utils/printRequestPermissions.js";
import { PRINT_REQUEST_TIME_ZONE } from "../utils/printRequestDateTime.js";

const priorities = ["Baja", "Normal", "Alta", "Urgente"];
const requestDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: PRINT_REQUEST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const collator = new Intl.Collator("es-MX", { numeric: true, sensitivity: "base" });

export const REQUEST_MANAGEMENT_DEFAULTS = Object.freeze({
  requester: "",
  assignedOnly: false,
  withNews: false,
  urgentOnly: false,
  noCommitment: false,
});

export function getRequestTime(value) {
  if (
    value == null || value === "" ||
    (typeof value !== "number" && typeof value !== "string" && !(value instanceof Date) && typeof value.toDate !== "function")
  ) return null;
  const date = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  const time = date.getTime();
  return Number.isFinite(time) ? time : null;
}

export function getRequestCommitment(request) {
  const value = request?.dueDate ?? request?.commitmentDate ?? request?.requestedDeliveryDate;
  if (typeof value === "string") {
    const date = value.trim();
    if (!date) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const time = getRequestTime(date);
      return time !== null && new Date(time).toISOString().slice(0, 10) === date ? date : "";
    }
  }
  const time = getRequestTime(value);
  if (time === null) return "";
  const { year, month, day } = Object.fromEntries(
    requestDateFormatter.formatToParts(time).map(({ type, value }) => [type, value])
  );
  return `${year}-${month}-${day}`;
}

export function hasRequestCommitment(request) {
  return Boolean(getRequestCommitment(request));
}

export function filterRequestManagement(
  records,
  { requester = "", assignedOnly = false, withNews = false, urgentOnly = false, noCommitment = false } = {},
  { uid = "", notificationIds = new Set() } = {},
) {
  return records.filter((record) => {
    const requesterName = String(record.requesterName || "").trim();
    if (requester && collator.compare(requesterName, requester) !== 0) return false;
    if (assignedOnly && !canManagePrintRequest(uid, record)) return false;
    if (withNews && !notificationIds.has(record.id)) return false;
    if (urgentOnly && (record.priority !== "Urgente" || ["Entregada", "Cancelada"].includes(record.status))) return false;
    return !noCommitment || !hasRequestCommitment(record);
  });
}

export function sortManagedRequests(records, { key = "createdAt", direction = "desc", getStatus = null } = {}) {
  const directionMultiplier = direction === "asc" ? 1 : -1;
  const priorityRank = (request) => {
    const rank = priorities.indexOf(request.priority);
    return rank < 0 ? null : rank;
  };
  const values = {
    createdAt: (request) => getRequestTime(request.createdAt) ?? getRequestTime(request.requestDate),
    dueDate: (request) => getRequestCommitment(request) || null,
    priority: priorityRank,
    status: (request) => getStatus?.(request) || request.status || "Solicitud recibida",
    folio: (request) => request.folio || null,
  };
  const getValue = Object.hasOwn(values, key) ? values[key] : values.createdAt;

  return records
    .map((request) => ({ request, value: getValue(request) }))
    .sort((left, right) => {
      if (left.value === null) return right.value === null ? 0 : 1;
      if (right.value === null) return -1;
      const order = typeof left.value === "number" && typeof right.value === "number"
        ? left.value - right.value
        : collator.compare(String(left.value), String(right.value));
      return order * directionMultiplier;
    })
    .map(({ request }) => request);
}
