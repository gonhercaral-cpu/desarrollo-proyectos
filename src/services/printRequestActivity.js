import { useCallback, useEffect, useState } from "react";
import { and, collection, onSnapshot, or, query, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { getRequestTime } from "./printRequestManagement.js";
import { PRINT_REQUEST_TIME_ZONE } from "../utils/printRequestDateTime.js";

const displayedEvents = 5;
const requestReferenceTypes = ["request", "printRequest"];
const eventDateFormatter = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: PRINT_REQUEST_TIME_ZONE,
});
const emptyRows = Object.freeze([]);

function matchesRequest(event, requestId, folio) {
  if (event.requestId) return event.requestId === requestId;
  if (event.referenceId && requestReferenceTypes.includes(event.referenceType)) {
    return event.referenceId === requestId;
  }
  return Boolean(folio && event.requestFolio === folio);
}

function eventStyle(event) {
  const type = String(event.type || "");
  if (type.includes("CANCEL") || type.includes("DELET")) return { icon: "critical", tone: "red" };
  if (type.includes("DELIVER") || type === "REQUEST_CREATED" || type.endsWith("_SUBMITTED")) {
    return { icon: type.includes("DELIVER") ? "delivered" : "requests", tone: "green" };
  }
  if (type.includes("ASSIGN")) return { icon: "users", tone: "blue" };
  if (type.includes("PRINT") && event.module !== "requests") return { icon: "printshop", tone: "orange" };
  if (type.includes("PRODUCTION")) return { icon: "batches", tone: "orange" };
  if (type.includes("COMMENT") || type.includes("NOTE")) return { icon: "logs", tone: "purple" };
  if (type.includes("CERTIFICATE") || event.module === "certificates") return { icon: "certificates", tone: "blue" };
  return { icon: "history", tone: "blue" };
}

function buildActivityRows(documents, requestId, folio) {
  return documents
    .map((document) => ({ ...document.data(), id: document.id }))
    .filter((event) => matchesRequest(event, requestId, folio))
    .map((event) => ({ event, timestamp: getRequestTime(event.createdAt) }))
    .sort((left, right) => (right.timestamp ?? -Infinity) - (left.timestamp ?? -Infinity))
    .slice(0, displayedEvents)
    .map(({ event, timestamp }) => ({
      id: event.id,
      label: event.title || "Acción registrada",
      detail: [event.performedByName || event.performedByEmail, event.description || event.certificateFolio].filter(Boolean).join(" · "),
      time: timestamp === null ? "" : eventDateFormatter.format(timestamp),
      ...eventStyle(event),
    }));
}

export function usePrintRequestActivity(request, enabled = true) {
  const requestId = request?.id || "";
  const folio = request?.folio || "";
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const onRetry = useCallback(() => setAttempt((count) => count + 1), []);
  const key = enabled && requestId ? JSON.stringify([requestId, folio, attempt]) : "";

  useEffect(() => {
    if (!key) return undefined;
    const matches = [
      where("requestId", "==", requestId),
      and(where("referenceType", "in", requestReferenceTypes), where("referenceId", "==", requestId)),
    ];
    if (folio) matches.push(where("requestFolio", "==", folio));

    // La bitácora carece de índices compuestos de vínculo y fecha. Se lee
    // solo la solicitud abierta, y se ordena localmente antes de recortar.
    const relatedActivity = query(collection(db, "printshopLogs"), or(...matches));
    return onSnapshot(relatedActivity, { includeMetadataChanges: true }, (snapshot) => {
      // Una respuesta de caché puede preceder la verificación de permisos.
      if (snapshot.metadata.fromCache) return;
      setResult({ key, rows: buildActivityRows(snapshot.docs, requestId, folio), error: "" });
    }, (error) => {
      const message = error.code === "permission-denied"
        ? "Tu perfil no tiene acceso a la bitácora de Imprenta."
        : "No se pudo cargar la actividad de la solicitud.";
      setResult({ key, rows: emptyRows, error: message });
    });
  }, [key, requestId, folio]);

  const current = key && result?.key === key ? result : null;
  return {
    rows: current?.rows ?? emptyRows,
    loading: Boolean(key && !current),
    error: current?.error ?? "",
    onRetry,
  };
}
