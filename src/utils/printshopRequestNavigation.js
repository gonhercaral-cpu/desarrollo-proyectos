const modulePage = "print-shop";
const certificateTools = new Set(["individual", "history"]);
const moduleSections = new Set([
  "dashboard", "requests", "production", "credentials", "inventory",
  "batches", "supplies", "catalog", "templates", "signers", "logs",
]);

function requestDocumentId(value) {
  if (typeof value !== "string" || !value.trim() || value.includes("/") || value === "." || value === "..") return "";
  return value;
}

function knownSection(tab) {
  if (tab === "reports") return "production";
  return moduleSections.has(tab) ? tab : "dashboard";
}

export function readPrintshopLocation(search) {
  const params = new URLSearchParams(search);
  const tab = params.get("printTab");
  const previousCertificatesTab = tab === "certificates";
  const mayOpenRequest = tab === "requests" || previousCertificatesTab || (!tab && params.get("page") === modulePage);
  const hasCanonicalRequest = params.has("printRequest");
  const requestId = mayOpenRequest
    ? requestDocumentId(params.get(hasCanonicalRequest ? "printRequest" : "requestId"))
    : "";
  const tool = params.get("certTool");
  const section = requestId ? "requests" : knownSection(tab);
  const supportsCertificateTool = section === "dashboard" || section === "requests";

  return {
    section,
    requestId,
    certificateTool: supportsCertificateTool && certificateTools.has(tool)
      ? tool
      : previousCertificatesTab && !requestId ? "history" : "",
  };
}

/**
 * @param {string | URL} href
 * @param {{section?: string, requestId?: string, certificateTool?: string}} [location]
 */
export function writePrintshopLocation(href, { section, requestId, certificateTool } = {}) {
  const url = new URL(href, "https://printshop.local");
  const params = url.searchParams;
  const targetTab = knownSection(section);
  const targetId = targetTab === "requests" ? requestDocumentId(requestId) : "";

  params.set("page", modulePage);
  if (targetTab === "dashboard") params.delete("printTab");
  else params.set("printTab", targetTab);

  params.delete("requestId");
  if (targetId) params.set("printRequest", targetId);
  else params.delete("printRequest");

  if (["dashboard", "requests"].includes(targetTab) && certificateTools.has(certificateTool)) {
    params.set("certTool", certificateTool);
  } else {
    params.delete("certTool");
  }

  if (targetTab !== "batches") params.delete("batchId");
  if (targetTab !== "production") {
    params.delete("jobId");
    params.delete("reportId");
  }

  return url.pathname + url.search + url.hash;
}
