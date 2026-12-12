import { useEffect, useRef, useState } from "react";
import {
  collection,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  Timestamp,
  where,
} from "firebase/firestore";
import { db } from "./firebase.js";
import { normalizeActivityRecord, resolvePeriod } from "../utils/printshopActivityLog.js";

// Estrategia por periodo: lecturas puntuales (sin onSnapshot) sobre un rango
// de `createdAt`, que solo usa el índice de campo único. Se carga una primera
// tanda y el resto bajo demanda. Los totales exactos salen de agregaciones
// `count()` (1 lectura por cada 1000 entradas de índice), no de descargar
// documentos.
export const PAGE_SIZE = 500;
export const INITIAL_PAGES = 2;
export const MAX_RECORDS = 5000;
const CACHE_TTL_MS = 5 * 60 * 1000;

const cache = new Map();
const emptyRows = Object.freeze([]);

function rangeConstraints({ startMs, endMs }) {
  return [
    ...(startMs !== null ? [where("createdAt", ">=", Timestamp.fromMillis(startMs))] : []),
    ...(endMs !== null ? [where("createdAt", "<=", Timestamp.fromMillis(endMs))] : []),
  ];
}

async function fetchPage(range, cursor) {
  const snapshot = await getDocs(query(
    collection(db, "printshopLogs"),
    ...rangeConstraints(range),
    orderBy("createdAt", "desc"),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(PAGE_SIZE),
  ));
  return {
    records: snapshot.docs.map((document) => normalizeActivityRecord({ ...document.data(), id: document.id })),
    cursor: snapshot.docs[snapshot.docs.length - 1] || null,
    exhausted: snapshot.docs.length < PAGE_SIZE,
  };
}

async function countRange(range) {
  const snapshot = await getCountFromServer(query(collection(db, "printshopLogs"), ...rangeConstraints(range)));
  return snapshot.data().count;
}

function describeError(error) {
  return error?.code === "permission-denied"
    ? "Tu perfil no tiene acceso a la bitácora de Imprenta."
    : "No se pudo cargar la bitácora. Intenta de nuevo.";
}

function readCache(key) {
  const entry = cache.get(key);
  return entry && Date.now() - entry.at < CACHE_TTL_MS ? entry.value : null;
}

function writeCache(key, value) {
  cache.set(key, { at: Date.now(), value });
}

// Carga la bitácora de un periodo. `range` debe ser estable (useMemo) y
// `scope` identifica al usuario para que la caché nunca cruce permisos.
export function usePrintshopActivityLog({ enabled, range, scope }) {
  const key = JSON.stringify([scope, range.startMs, range.endMs]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [moreState, setMoreState] = useState({ key: "", loading: false, error: "" });
  const session = useRef(0);
  const active = Boolean(enabled && scope);

  const cached = active ? readCache(key) : null;
  const current = cached || (result?.key === key ? result : null);

  useEffect(() => {
    if (!active || cached) return undefined;
    const token = ++session.current;
    const stale = () => token !== session.current;

    (async () => {
      try {
        let records = [];
        let cursor = null;
        let exhausted = false;
        for (let page = 0; page < INITIAL_PAGES && !exhausted; page += 1) {
          const next = await fetchPage(range, cursor);
          if (stale()) return;
          records = records.concat(next.records);
          cursor = next.cursor;
          exhausted = next.exhausted;
        }
        // Conteos exactos independientes del filtro: un fallo aquí no debe
        // ocultar los registros, solo deja la cifra sin confirmar (null).
        const [periodTotal, todayTotal, historicTotal] = await Promise.all(
          [range, resolvePeriod("today"), { startMs: null, endMs: null }].map((target) => countRange(target).catch(() => null)),
        );
        if (stale()) return;
        const value = { key, records, cursor, complete: exhausted, periodTotal, todayTotal, historicTotal, error: "" };
        writeCache(key, value);
        setResult(value);
      } catch (error) {
        if (stale()) return;
        console.error("No se pudo cargar la bitácora de imprenta:", error);
        setResult({ key, records: emptyRows, cursor: null, complete: false, periodTotal: null, todayTotal: null, historicTotal: null, error: describeError(error) });
      }
    })();

    // Descarta la respuesta si el periodo cambia o el componente se desmonta.
    return () => { session.current += 1; };
  }, [active, cached, key, range, attempt]);

  async function loadMore() {
    if (!current || current.complete || !current.cursor || current.records.length >= MAX_RECORDS) return;
    const token = session.current;
    setMoreState({ key, loading: true, error: "" });
    try {
      const next = await fetchPage(range, current.cursor);
      if (token !== session.current) return;
      const value = { ...current, records: current.records.concat(next.records), cursor: next.cursor, complete: next.exhausted };
      writeCache(key, value);
      setResult(value);
      setMoreState({ key, loading: false, error: "" });
    } catch (error) {
      if (token !== session.current) return;
      setMoreState({ key, loading: false, error: describeError(error) });
    }
  }

  function refresh() {
    cache.delete(key);
    setResult(null);
    setAttempt((count) => count + 1);
  }

  const more = moreState.key === key ? moreState : { loading: false, error: "" };
  // Completo si se agotó la consulta o ya se cargó todo lo que indica el conteo exacto.
  const complete = Boolean(current && (current.complete || (current.periodTotal !== null && current.records.length >= current.periodTotal)));
  return {
    records: current?.records ?? emptyRows,
    complete,
    periodTotal: current?.periodTotal ?? null,
    todayTotal: current?.todayTotal ?? null,
    historicTotal: current?.historicTotal ?? null,
    loading: active && !current,
    loadingMore: more.loading,
    error: current?.error || more.error,
    canLoadMore: Boolean(current && !complete && current.cursor && current.records.length < MAX_RECORDS),
    atLimit: Boolean(current && !complete && current.records.length >= MAX_RECORDS),
    loadMore,
    refresh,
  };
}
