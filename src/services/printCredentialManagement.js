import { PRINT_REQUEST_TIME_ZONE } from "../utils/printRequestDateTime.js";
import { normalizeSupplySearchText as normalizeSearch } from "../utils/supplyStock.js";

const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: PRINT_REQUEST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const collator = new Intl.Collator("es-MX", { numeric: true, sensitivity: "base" });
const displayStates = {
  active: { label: "Activa", tone: "green" },
  expired: { label: "Vencida", tone: "orange" },
  inactive: { label: "Inactiva", tone: "red" },
};

function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function localCalendarDate(value) {
  const { year, month, day } = Object.fromEntries(
    calendar.formatToParts(value).map(({ type, value: part }) => [type, part])
  );
  return `${year}-${month}-${day}`;
}

function getCredentialState(record, today) {
  if (record.active === false || record.status === "Cancelado") return "inactive";
  if (isCalendarDate(record.expiryDate) && record.expiryDate < today) return "expired";
  return "active";
}

export function credentialManagementRows(records, { today = new Date() } = {}) {
  const currentDate = isCalendarDate(today) ? today : localCalendarDate(today);

  // Esta vigencia sirve para el listado interno y no cambia la validación pública del QR.
  return records.filter((record) => record && record.deleted !== true).map((record) => {
    const state = getCredentialState(record, currentDate);
    const { label, tone } = displayStates[state];
    return { ...record, state, stateLabel: label, tone };
  });
}

export function credentialManagementCounts(rows) {
  const counts = { total: rows.length, active: 0, expired: 0, inactive: 0 };
  for (const { state } of rows) counts[state] += 1;
  return counts;
}

export function filterCredentialManagement(rows, { search = "", state = "", department = "", template = "" } = {}) {
  const terms = normalizeSearch(search).split(" ").filter(Boolean);
  const departmentKey = normalizeSearch(department);
  const templateKey = normalizeSearch(template);

  return rows.filter((row) => {
    if (state && row.state !== state) return false;
    if (departmentKey && normalizeSearch(row.department) !== departmentKey) return false;
    if (templateKey && normalizeSearch(row.templateName) !== templateKey) return false;

    if (!terms.length) return true;
    const text = normalizeSearch([
      row.fullName, row.employeeId, row.department, row.folio, row.validationCode,
    ].filter(Boolean).join(" "));
    return terms.every((term) => text.includes(term));
  });
}

function getOptions(rows, field) {
  const values = new Map();
  for (const row of rows) {
    const label = row[field]?.trim();
    const key = normalizeSearch(label);
    if (key && !values.has(key)) values.set(key, label);
  }
  return [...values.values()].sort(collator.compare);
}

export function credentialManagementOptions(rows) {
  return {
    departments: getOptions(rows, "department"),
    templates: getOptions(rows, "templateName"),
  };
}
