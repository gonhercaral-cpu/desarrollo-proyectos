import {
  collection, doc, getDocs, limit, onSnapshot, orderBy, query, startAfter, where,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "../services/firebase";
import { sourceNames } from "./views";

export { preparePrintDocument, getPrintDocumentBlob as previewDocument } from "../services/printDocuments";

function callable(name) {
  const invoke = httpsCallable(functions, name, { timeout: 120000 });
  return async (data) => (await invoke(data)).data;
}

export const saveJob = callable("printProductionSave");
export const jobAction = callable("printProductionAction");
export const saveSettings = callable("printProductionSettings");
const manageAgent = callable("printAgentAdmin");
const changeLibrary = callable("printProductionLibrary");
export const pairAgent = (name) => manageAgent({ action: "pair", name });
export const configurePrinter = (data) => manageAgent({ ...data, action: "configurePrinter" });
export const revokeAgent = (agentId) => manageAgent({ action: "revoke", agentId });
export const saveMaterial = (input) => changeLibrary({ requestId: crypto.randomUUID(), ...input, kind: "material" });
export const saveTemplate = (input) => changeLibrary({ requestId: crypto.randomUUID(), ...input, status: input.status || input.state || "draft", kind: "template" });
export const generateReport = callable("printProductionReport");

function records(snapshot) {
  return snapshot.docs.map((item) => ({ ...item.data(), id: item.id }));
}

export async function loadHistory({ cursor, from, to, pageSize = 50 } = {}) {
  const filters = [];
  if (from) filters.push(where("createdAt", ">=", new Date(from)));
  if (to) filters.push(where("createdAt", "<", new Date(to)));
  const count = Math.min(250, Math.max(1, Number(pageSize) || 50));
  const snapshot = await getDocs(query(collection(db, "printJobs"), ...filters,
    orderBy("createdAt", "desc"), ...(cursor ? [startAfter(cursor)] : []), limit(count)));
  return { jobs: records(snapshot), cursor: snapshot.size === count ? snapshot.docs.at(-1) : null };
}

export async function getEvents(jobId) {
  return records(await getDocs(query(collection(db, "printJobs", jobId, "events"),
    orderBy("createdAt", "desc"), limit(100))));
}

export const JOBS_LIMIT = 60;

// Grupos de escuchas: "core" sostiene la cola; "library" y "agents" se activan solo en su subpestaña.
export function subscribeProduction({ isAdmin, groups = ["core", "library", "agents"], onData, onError }) {
  const builders = {
    jobs: () => query(collection(db, "printJobs"), orderBy("updatedAt", "desc"), limit(JOBS_LIMIT)),
    printers: () => query(collection(db, "printPrinters"), limit(250)),
    materials: () => query(collection(db, "printMaterialLinks"), limit(500)),
    productionTemplates: () => query(collection(db, "printProductionTemplates"), limit(500)),
    agents: () => query(collection(db, "printAgents"), limit(250)),
  };
  const subscriptions = sourceNames(groups, isAdmin).filter((name) => builders[name]).map((name) =>
    onSnapshot(builders[name](), (snapshot) => onData(name, records(snapshot)), (err) => onError(name, err)));
  if (groups.includes("core")) {
    subscriptions.push(onSnapshot(doc(db, "printSettings", "production"),
      (snapshot) => onData("settings", snapshot.data() || {}), (err) => onError("settings", err)));
  }
  return () => subscriptions.forEach((unsubscribe) => unsubscribe());
}
