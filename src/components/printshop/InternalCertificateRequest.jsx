import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { describeCertificateSheet } from "../../utils/certificatePage";
import {
  findDefaultCertificateSigner,
  getCertificateSignerTypeLabel,
  normalizeSignatureSlotCategories,
  signerMatchesSlotCategory,
} from "../../utils/certificatePeople";
import "./internalCertificateRequest.css";

const PRIORITIES = [
  { value: "Baja", label: "Baja" },
  { value: "Normal", label: "Normal" },
  { value: "Alta", label: "Alta" },
  { value: "Urgente", label: "Urgente" },
];

const DELIVERY_TYPES = [
  { value: "Impreso", label: "Impreso" },
  { value: "Digital", label: "Digital" },
  { value: "Ambos", label: "Impreso + Digital" },
];

const SIGNATURE_MODES = [
  { value: "registered", label: "Firmante registrado" },
  { value: "custom", label: "Personalizada (PNG)" },
  { value: "default", label: "Predeterminada de plantilla" },
  { value: "none", label: "Sin firma" },
];

const EDITOR_TABS = [
  { key: "template", label: "Plantilla" },
  { key: "fields", label: "Campos" },
  { key: "recipients", label: "Destinatarios" },
  { key: "signatures", label: "Firmas" },
];

const SLOT_LABELS = {
  principalSignature: "Firma principal",
  teacherSignature: "Firma docente",
};

const EMPTY_FIELDS = { program: "", level: "", title: "" };
const FIELD_LABELS = { program: "Programa", level: "Nivel", title: "Título del reconocimiento" };

function CertificateFields({ fields, fieldKeys, idPrefix, onChange, inheritedFields }) {
  return [...fieldKeys].map((key) => {
    const label = FIELD_LABELS[key];
    const id = idPrefix + "-" + key;
    return (
      <div className="internal-cert-field" key={key}>
        <label htmlFor={id}>{label}{inheritedFields ? " individual" : ""}</label>
        <input
          id={id}
          className="internal-cert-input"
          type="text"
          value={fields[key] || ""}
          placeholder={inheritedFields ? inheritedFields[key] || "Heredar del grupo" : undefined}
          onChange={(event) => onChange(key, event.target.value)}
        />
      </div>
    );
  });
}

async function optimizeSignaturePng(file) {
  if (file.type !== "image/png" && !file.name.toLowerCase().endsWith(".png")) {
    throw new Error("Selecciona una imagen de firma en formato PNG.");
  }
  if (file.size > 3 * 1024 * 1024) {
    throw new Error("La imagen PNG no debe pesar más de 3 MB.");
  }
  const pngSignature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (pngSignature.join(",") !== "137,80,78,71,13,10,26,10") {
    throw new Error("El archivo seleccionado no es una imagen PNG válida.");
  }

  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar la imagen de firma.");
    const side = Math.max(bitmap.width, bitmap.height);
    for (const limit of [960, 640, 480, 320, 200]) {
      const scale = Math.min(1, limit / side);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/png");
      if (dataUrl.length < 230_000) return dataUrl;
    }
    throw new Error("La firma no cabe en la solicitud después de reducirla.");
  } finally {
    bitmap.close();
  }
}

function inspectPreviewText(root) {
  const page = root.querySelector(".certificate-preview-stage");
  if (!page) return "";
  const bounds = page.getBoundingClientRect();
  const layers = page.querySelectorAll(
    ".certificate-template-student-name, .certificate-preview-name, .certificate-template-body-text, .certificate-template-custom-text"
  );
  for (const layer of layers) {
    if (layer.scrollWidth > layer.clientWidth + 1 || layer.scrollHeight > layer.clientHeight + 1) {
      return "Hay texto que supera el espacio de su campo. Revisa la vista previa.";
    }
    const text = document.createRange();
    text.selectNodeContents(layer);
    const textBounds = text.getBoundingClientRect();
    if (textBounds.width && (
      textBounds.left < bounds.left - 1 || textBounds.right > bounds.right + 1 ||
      textBounds.top < bounds.top - 1 || textBounds.bottom > bounds.bottom + 1
    )) {
      return "Hay texto fuera de los límites de la hoja. Revisa la vista previa.";
    }
    if (layer.matches(".certificate-template-student-name, .certificate-preview-name") &&
      new Set(Array.from(text.getClientRects(), (rect) => Math.round(rect.top))).size > 1) {
      return "El nombre ocupa varias líneas. Comprueba que no se superponga a otros elementos.";
    }
  }
  return "";
}

function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function createId(prefix) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeNameKey(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFC")
    .toLocaleLowerCase("es");
}

function isTemplateInternalAvailable(template) {
  return Boolean(template && template.active !== false && template.deleted !== true && template.internalAvailable !== false);
}

function isTemplatePublicAvailable(template) {
  return Boolean(template && template.active !== false && template.deleted !== true && template.publicAvailable !== false);
}

function formatTemplateSheet(template) {
  if (!template) return "";
  const { sizeLabel, orientationLabel, dimensionsLabel } = describeCertificateSheet(template.sheet);
  return [sizeLabel, orientationLabel, dimensionsLabel].join(" · ");
}

function getTemplateThumbnail(template) {
  return template?.templateImageDataUrl || template?.thumbnailUrl || template?.templateImageUrl || "";
}

function getTemplateFieldKeys(template) {
  if (!template) return new Set();
  const body = [
    template.bodyText,
    ...(template.bodySegments || []).map((segment) => segment.text),
    ...(template.customTexts || []).filter((text) => text.active !== false).flatMap((text) => [
      text.text,
      ...(text.segments || []).map((segment) => segment.text),
    ]),
  ].filter(Boolean).join(" ");
  return new Set(Object.keys(EMPTY_FIELDS).filter((key) =>
    template.positions?.[key]?.active !== false &&
      (template.positions?.[key] || body.toLowerCase().includes("{" + key + "}"))
  ));
}

function canonicalOption(value, options, fallback) {
  return options.find((option) => option.value.toLowerCase() === String(value || "").toLowerCase())?.value || fallback;
}

function formatSlotLabel(key, config) {
  if (config && typeof config === "object" && (config.label || config.name)) {
    return config.label || config.name;
  }
  if (SLOT_LABELS[key]) return SLOT_LABELS[key];
  return String(key)
    .replace(/Signature$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/^./, (c) => c.toUpperCase()) || "Firma adicional";
}

function getTemplateSignatureSlots(template) {
  if (!template) return [];

  const slotMap = new Map();

  if (Array.isArray(template.signatureSlots)) {
    template.signatureSlots.forEach((slot) => {
      if (typeof slot === "string") {
        slotMap.set(slot, { key: slot, label: formatSlotLabel(slot, null) });
      } else if (slot && slot.key && slot.enabled !== false && slot.visible !== false && slot.active !== false) {
        slotMap.set(slot.key, { key: slot.key, label: formatSlotLabel(slot.key, slot) });
      }
    });
  }

  const positions = template.positions;
  if (positions && typeof positions === "object" && !Array.isArray(positions)) {
    Object.entries(positions).forEach(([key, cfg]) => {
      if (!cfg || cfg === false) return;
      if (typeof cfg === "object" && (cfg.enabled === false || cfg.visible === false || cfg.active === false)) return;
      const isKnown = key === "principalSignature" || key === "teacherSignature";
      const isDynamic =
        /signature|firma/i.test(key) ||
        (typeof cfg === "object" &&
          (cfg.type === "signature" || cfg.kind === "signature" || cfg.isSignature === true));
      if (isKnown || isDynamic) {
        if (!slotMap.has(key)) {
          slotMap.set(key, { key, label: formatSlotLabel(key, cfg) });
        }
      }
    });
  } else if (slotMap.size === 0) {
    slotMap.set("principalSignature", {
      key: "principalSignature",
      label: SLOT_LABELS.principalSignature,
    });
    slotMap.set("teacherSignature", {
      key: "teacherSignature",
      label: SLOT_LABELS.teacherSignature,
    });
  }

  const ordered = [];
  if (slotMap.has("principalSignature")) {
    ordered.push(slotMap.get("principalSignature"));
    slotMap.delete("principalSignature");
  }
  if (slotMap.has("teacherSignature")) {
    ordered.push(slotMap.get("teacherSignature"));
    slotMap.delete("teacherSignature");
  }
  slotMap.forEach((slot) => ordered.push(slot));
  // Categoría exigida por la plantilla para este espacio ("" = cualquier firmante, conducta histórica).
  const categories = normalizeSignatureSlotCategories(template.signatureSlotCategories);
  return ordered.map((slot) => ({ ...slot, category: categories[slot.key] || "" }));
}

function createEmptySignature(mode = "default") {
  return {
    mode,
    signerId: "",
    name: "",
    role: "",
    imageDataUrl: "",
  };
}

function ensureSignaturesForTemplate(existingSignatures, template) {
  const slots = getTemplateSignatureSlots(template);
  const next = {};
  slots.forEach(({ key }) => {
    const prev = existingSignatures?.[key];
    next[key] = prev
      ? {
          mode: prev.mode || "default",
          signerId: prev.signerId || "",
          name: prev.name || "",
          role: prev.role || "",
          imageDataUrl: prev.imageDataUrl || "",
          imageStoragePath: prev.imageStoragePath || "",
        }
      : createEmptySignature("default");
  });
  return next;
}

function createEmptyGroup(defaultTemplate = null) {
  return {
    id: createId("grp"),
    templateId: defaultTemplate?.id || "",
    issueDate: "",
    deliveryType: "Impreso",
    fields: { ...EMPTY_FIELDS },
    signatures: ensureSignaturesForTemplate({}, defaultTemplate),
    recipients: [],
    allowDuplicateNames: false,
  };
}

function normalizeRecipient(rec) {
  return {
    id: rec?.id || createId("rec"),
    name: String(rec?.name || ""),
    issueDate: String(rec?.issueDate || ""),
    fields: {
      program: String(rec?.fields?.program || ""),
      level: String(rec?.fields?.level || ""),
      title: String(rec?.fields?.title || ""),
    },
  };
}

function normalizeDraft(initialDraft, requesterName, templates) {
  const today = todayISO();
  const templateById = new Map((templates || []).map((t) => [t.id, t]));
  const firstAvailable = (templates || []).find((t) => isTemplateInternalAvailable(t)) || null;

  const baseGroups =
    Array.isArray(initialDraft?.groups) && initialDraft.groups.length > 0
      ? initialDraft.groups.map((grp) => {
          const tpl = templateById.get(grp?.templateId) || null;
          return {
            id: grp?.id || createId("grp"),
            templateId: grp?.templateId || "",
            issueDate: String(grp?.issueDate || ""),
            deliveryType: canonicalOption(grp?.deliveryType, DELIVERY_TYPES, "Impreso"),
            fields: {
              program: String(grp?.fields?.program || ""),
              level: String(grp?.fields?.level || ""),
              title: String(grp?.fields?.title || ""),
            },
            signatures: tpl
              ? ensureSignaturesForTemplate(grp?.signatures, tpl)
              : { ...(grp?.signatures || {}) },
            recipients: Array.isArray(grp?.recipients)
              ? grp.recipients.map(normalizeRecipient)
              : [],
            allowDuplicateNames: Boolean(grp?.allowDuplicateNames),
          };
        })
      : [createEmptyGroup(firstAvailable)];

  return {
    id: initialDraft?.id || createId("req"),
    title: String(initialDraft?.title || ""),
    requesterName: String(initialDraft?.requesterName || requesterName || ""),
    requestDate: String(initialDraft?.requestDate || today),
    issueDate: String(initialDraft?.issueDate || today),
    dueDate: String(initialDraft?.dueDate || ""),
    priority: canonicalOption(initialDraft?.priority, PRIORITIES, "Normal"),
    notes: String(initialDraft?.notes || ""),
    campus: String(initialDraft?.campus || ""),
    department: String(initialDraft?.department || ""),
    groups: baseGroups,
  };
}

function getDuplicateNamesInfo(recipients) {
  const counts = new Map();
  const displayNames = new Map();
  (recipients || []).forEach((rec) => {
    const key = normalizeNameKey(rec.name);
    if (!key) return;
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!displayNames.has(key)) {
      displayNames.set(key, rec.name.trim());
    }
  });
  const duplicates = [];
  counts.forEach((count, key) => {
    if (count > 1) {
      duplicates.push({ key, name: displayNames.get(key), count });
    }
  });
  return {
    duplicateKeys: new Set(duplicates.map((d) => d.key)),
    duplicates,
  };
}

function splitDelimitedLine(line, delimiter) {
  const cells = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseRecipientsInput(rawText, csv = false) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const first = lines[0].replace(/^\uFEFF/, "");
  let delimiter = null;
  if (first.includes("\t")) delimiter = "\t";
  else if (csv && first.includes(";")) delimiter = ";";
  else if (csv && first.includes(",")) delimiter = ",";

  const parsed = [];
  lines.forEach((line, index) => {
    const cells = delimiter ? splitDelimitedLine(line, delimiter) : [line];
    const firstCell = (cells[0] || "").replace(/^\uFEFF/, "").trim();
    if (!firstCell) return;

    if (
      index === 0 &&
      (csv || cells.length > 1) &&
      /^(nombre|destinatario|alumno|participante|name)$/i.test(firstCell)
    ) {
      return;
    }

    const rawDate = (cells[1] || "").trim();
    const issueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : "";
    parsed.push({
      id: createId("rec"),
      name: firstCell,
      issueDate,
      fields: {
        program: (cells[2] || "").trim(),
        level: (cells[3] || "").trim(),
        title: (cells[4] || "").trim(),
      },
    });
  });

  return parsed;
}

function validateGroup(group, templateById) {
  const errors = [];
  const template = templateById.get(group.templateId);
  if (!group.templateId || !template) {
    errors.push("Selecciona una plantilla válida.");
  } else if (!isTemplateInternalAvailable(template)) {
    errors.push("La plantilla seleccionada no está habilitada para imprenta interna.");
  }

  if (!group.recipients || group.recipients.length === 0) {
    errors.push("Agrega al menos un destinatario.");
  } else {
    const emptyNames = group.recipients.filter((r) => !String(r.name || "").trim()).length;
    if (emptyNames > 0) {
      errors.push(`Hay ${emptyNames} destinatario(s) sin nombre.`);
    }
    const { duplicates } = getDuplicateNamesInfo(group.recipients);
    if (duplicates.length > 0 && !group.allowDuplicateNames) {
      errors.push("Confirma o corrige los nombres duplicados.");
    }
  }

  if (template) {
    const slots = getTemplateSignatureSlots(template);
    slots.forEach(({ key, label }) => {
      const sig = group.signatures?.[key];
      if (!sig) return;
      if (sig.mode === "registered" && !sig.signerId) {
        errors.push(`${label}: selecciona un firmante registrado.`);
      }
      if (sig.mode === "custom") {
        if (!String(sig.name || "").trim()) {
          errors.push(`${label}: ingresa el nombre de la firma personalizada.`);
        }
        if (!sig.imageDataUrl) {
          errors.push(`${label}: carga una imagen PNG para la firma personalizada.`);
        }
      }
    });
  }

  return errors;
}

function validateDraft(draft, templateById) {
  const errors = [];
  if (!String(draft.title || "").trim()) {
    errors.push("Ingresa un título para la solicitud.");
  }
  if (!String(draft.requesterName || "").trim()) {
    errors.push("Ingresa el nombre del solicitante.");
  }
  if (!draft.groups || draft.groups.length === 0) {
    errors.push("La solicitud debe contener al menos un grupo.");
  } else {
    draft.groups.forEach((group, index) => {
      const groupErrors = validateGroup(group, templateById);
      groupErrors.forEach((err) => errors.push(`Grupo ${index + 1}: ${err}`));
    });
  }
  return errors;
}


export default function InternalCertificateRequest({
  templates = [],
  signers = [],
  initialDraft = null,
  requesterName = "",
  onSaveDraft,
  onSubmit,
  onCancel,
  renderPreview,
}) {
  const [draft, setDraft] = useState(() => normalizeDraft(initialDraft, requesterName, templates));
  const [activeGroupId, setActiveGroupId] = useState(() => draft.groups[0]?.id || "");
  const [activeTab, setActiveTab] = useState("template");
  const [previewIndex, setPreviewIndex] = useState(0);
  const [templateSearch, setTemplateSearch] = useState("");
  const [templateVisibility, setTemplateVisibility] = useState("internal");
  const [templateType, setTemplateType] = useState("");
  const [pendingImport, setPendingImport] = useState([]);
  const [quickRecipientName, setQuickRecipientName] = useState("");
  const [quickRecipientDate, setQuickRecipientDate] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [expandedRecipientId, setExpandedRecipientId] = useState("");
  const [showGeneral, setShowGeneral] = useState(true);
  const [isDirty, setIsDirty] = useState(false);
  const [draftSaved, setDraftSaved] = useState(Boolean(initialDraft?.id));
  const [isSaving, setIsSaving] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPreparingSignature, setIsPreparingSignature] = useState(false);
  const operationInProgress = useRef(false);
  const [feedback, setFeedback] = useState(null);
  const [validationErrors, setValidationErrors] = useState([]);

  const csvInputRef = useRef(null);
  const previewRef = useRef(null);
  const [previewWarning, setPreviewWarning] = useState("");
  const busy = isSaving || isSubmitting || isPreparingSignature;

  useEffect(() => {
    if (!isDirty && !busy) return undefined;
    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const guardNavigation = (event) => {
      const target = event.target.closest?.("a[href], button");
      if (!target || target.closest(".internal-cert")) return;
      if (!target.closest(".printshop-section-tabs, .sidebar-nav, .mobile-bottom-nav") && target.tagName !== "A") return;
      if (target.matches(".active, [aria-current=page]")) return;
      if (busy || !window.confirm("Hay cambios sin guardar. ¿Quieres salir de la solicitud?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", guardNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", guardNavigation, true);
    };
  }, [isDirty, busy]);

  const templateById = useMemo(
    () => new Map((templates || []).map((t) => [t.id, t])),
    [templates]
  );

  const signerById = useMemo(
    () => new Map(signers.filter((signer) => signer.active !== false && signer.deleted !== true).map((signer) => [signer.id, signer])),
    [signers]
  );

  const activeGroup = useMemo(() => {
    return draft.groups.find((g) => g.id === activeGroupId) || draft.groups[0] || null;
  }, [draft.groups, activeGroupId]);

  const activeTemplate = useMemo(() => {
    return activeGroup ? templateById.get(activeGroup.templateId) || null : null;
  }, [activeGroup, templateById]);

  const activeSlots = useMemo(
    () => getTemplateSignatureSlots(activeTemplate),
    [activeTemplate]
  );

  const activeFieldKeys = getTemplateFieldKeys(activeTemplate);

  const activeDuplicateInfo = useMemo(
    () => getDuplicateNamesInfo(activeGroup?.recipients || []),
    [activeGroup]
  );

  const groupValidationMap = useMemo(() => {
    const map = new Map();
    draft.groups.forEach((grp) => {
      map.set(grp.id, validateGroup(grp, templateById));
    });
    return map;
  }, [draft.groups, templateById]);

  const totalRecipients = useMemo(
    () => draft.groups.reduce((acc, g) => acc + (g.recipients?.length || 0), 0),
    [draft.groups]
  );

  const readyGroupsCount = useMemo(
    () => draft.groups.filter((g) => (groupValidationMap.get(g.id) || []).length === 0).length,
    [draft.groups, groupValidationMap]
  );

  const uniqueRecipientCount = new Set(
    draft.groups.flatMap((group) => group.recipients.map((recipient) => normalizeNameKey(recipient.name))).filter(Boolean)
  ).size;
  const uniqueTemplateCount = new Set(draft.groups.map((group) => group.templateId).filter(Boolean)).size;
  const templateTypes = [...new Set(templates.map((template) => template.certificateType).filter(Boolean))].sort();

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLocaleLowerCase("es");
    return (templates || []).filter((tpl) => {
      const internalOk = isTemplateInternalAvailable(tpl);
      const publicOk = isTemplatePublicAvailable(tpl);
      if (templateType && tpl.certificateType !== templateType) return false;
      if (templateVisibility === "internal" && !internalOk) return false;
      if (templateVisibility === "public" && !publicOk) return false;
      if (templateVisibility === "internal_only" && !(internalOk && !publicOk)) return false;
      if (templateVisibility === "unavailable" && internalOk) return false;
      if (!q) return true;
      const haystack = [
        tpl.name,
        tpl.title,
        tpl.code,
        tpl.certificateType,
        tpl.audience,
        tpl.level,
        tpl.programName,
        formatTemplateSheet(tpl),
        tpl.sheetSize,
        tpl.paperSize,
        tpl.orientation,
        tpl.status,
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("es");
      return haystack.includes(q);
    });
  }, [templates, templateSearch, templateVisibility, templateType]);

  const recipientsCount = activeGroup?.recipients?.length || 0;
  const safePreviewIndex = recipientsCount > 0 ? Math.min(previewIndex, recipientsCount - 1) : 0;
  const activePreviewRecipient =
    recipientsCount > 0 ? activeGroup.recipients[safePreviewIndex] : null;

  const updateDraftField = useCallback((field, value) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    setIsDirty(true);
    setFeedback(null);
  }, []);

  const updateActiveGroup = useCallback(
    (updater) => {
      if (!activeGroup) return;
      const targetId = activeGroup.id;
      setDraft((prev) => ({
        ...prev,
        groups: prev.groups.map((grp) => (grp.id === targetId ? updater(grp) : grp)),
      }));
      setIsDirty(true);
      setFeedback(null);
    },
    [activeGroup]
  );

  const handleAddGroup = () => {
    const defaultTpl = (templates || []).find((t) => isTemplateInternalAvailable(t)) || null;
    const nextGroup = createEmptyGroup(defaultTpl);
    setDraft((prev) => ({ ...prev, groups: [...prev.groups, nextGroup] }));
    setActiveGroupId(nextGroup.id);
    setPendingImport([]);
    setActiveTab("template");
    setPreviewIndex(0);
    setIsDirty(true);
  };

  const handleDuplicateGroup = (groupToCopy) => {
    const cloned = {
      ...groupToCopy,
      id: createId("grp"),
      fields: { ...groupToCopy.fields },
      signatures: Object.fromEntries(
        Object.entries(groupToCopy.signatures || {}).map(([k, v]) => [k, { ...v }])
      ),
      recipients: (groupToCopy.recipients || []).map((rec) => ({
        ...rec,
        id: createId("rec"),
        fields: { ...rec.fields },
      })),
    };
    setDraft((prev) => ({ ...prev, groups: [...prev.groups, cloned] }));
    setActiveGroupId(cloned.id);
    setPendingImport([]);
    setPreviewIndex(0);
    setIsDirty(true);
  };

  const handleRemoveGroup = (groupId) => {
    if (draft.groups.length <= 1) return;
    const nextGroups = draft.groups.filter((g) => g.id !== groupId);
    setDraft((prev) => ({ ...prev, groups: nextGroups }));
    if (activeGroupId === groupId) {
      setActiveGroupId(nextGroups[0]?.id || "");
      setPendingImport([]);
      setPreviewIndex(0);
    }
    setIsDirty(true);
  };

  const handleSelectTemplate = (template) => {
    if (!isTemplateInternalAvailable(template)) return;
    updateActiveGroup((grp) => ({
      ...grp,
      templateId: template.id,
      signatures: ensureSignaturesForTemplate({}, template),
    }));
  };

  const handleGroupFieldChange = (field, value) => {
    updateActiveGroup((grp) => ({
      ...grp,
      fields: { ...grp.fields, [field]: value },
    }));
  };

  const handleAddQuickRecipient = () => {
    const cleanName = quickRecipientName.trim();
    if (!cleanName) return;
    const nextRec = {
      id: createId("rec"),
      name: cleanName,
      issueDate: quickRecipientDate,
      fields: { ...EMPTY_FIELDS },
    };
    updateActiveGroup((grp) => ({
      ...grp,
      recipients: [...grp.recipients, nextRec],
    }));
    setQuickRecipientName("");
    setQuickRecipientDate("");
    setPreviewIndex(recipientsCount);
  };

  const handleImportBulk = () => {
    const parsed = parseRecipientsInput(bulkText);
    setPendingImport(parsed);
    if (parsed.length === 0) setFeedback({ type: "warn", text: "Pega al menos un nombre." });
  };

  const confirmRecipientImport = () => {
    updateActiveGroup((group) => ({ ...group, recipients: [...group.recipients, ...pendingImport] }));
    setBulkText("");
    setPendingImport([]);
  };

  const handleCsvFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      const parsed = parseRecipientsInput(content, file.type === "text/csv" || /\.csv$/i.test(file.name));
      if (parsed.length === 0) {
        setFeedback({
          type: "warn",
          text: "No se encontraron destinatarios válidos en el archivo CSV.",
        });
        return;
      }
      setPendingImport(parsed);
    };
    reader.onerror = () => {
      setFeedback({ type: "error", text: "No se pudo leer el archivo seleccionado." });
    };
    reader.readAsText(file, "UTF-8");
  };

  const handleRecipientChange = (recipientId, patch) => {
    updateActiveGroup((grp) => ({
      ...grp,
      recipients: grp.recipients.map((rec) =>
        rec.id === recipientId ? { ...rec, ...patch } : rec
      ),
    }));
  };

  const handleRecipientFieldChange = (recipientId, field, value) => {
    updateActiveGroup((grp) => ({
      ...grp,
      recipients: grp.recipients.map((rec) =>
        rec.id === recipientId
          ? { ...rec, fields: { ...rec.fields, [field]: value } }
          : rec
      ),
    }));
  };

  const handleRemoveRecipient = (recipientId) => {
    updateActiveGroup((grp) => ({
      ...grp,
      recipients: grp.recipients.filter((rec) => rec.id !== recipientId),
    }));
  };

  const handleClearRecipients = () => {
    if (!activeGroup || activeGroup.recipients.length === 0) return;
    if (!window.confirm("¿Vaciar todos los destinatarios de este grupo?")) return;
    updateActiveGroup((grp) => ({
      ...grp,
      recipients: [],
      allowDuplicateNames: false,
    }));
    setPreviewIndex(0);
  };

  const handleSignatureModeChange = (slotKey, mode) => {
    updateActiveGroup((group) => ({
      ...group,
      signatures: {
        ...group.signatures,
        [slotKey]: createEmptySignature(mode),
      },
    }));
  };

  const handleSelectRegisteredSigner = (slotKey, signerId) => {
    const signer = signerById.get(signerId) || null;
    updateActiveGroup((grp) => ({
      ...grp,
      signatures: {
        ...grp.signatures,
        [slotKey]: {
          mode: "registered",
          signerId: signer?.id || "",
          name: signer?.name || "",
          role: signer?.role || signer?.title || "",
          imageDataUrl: "",
        },
      },
    }));
  };

  const handleCustomSignaturePatch = (slotKey, patch) => {
    updateActiveGroup((grp) => {
      const current = grp.signatures?.[slotKey] || createEmptySignature("custom");
      return {
        ...grp,
        signatures: {
          ...grp.signatures,
          [slotKey]: { ...current, ...patch },
        },
      };
    });
  };

  const handleCustomSignaturePng = async (slotKey, event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || operationInProgress.current) return;
    operationInProgress.current = true;
    setIsPreparingSignature(true);
    try {
      const imageDataUrl = await optimizeSignaturePng(file);
      handleCustomSignaturePatch(slotKey, { imageDataUrl });
    } catch (error) {
      setFeedback({ type: "error", text: error.message || "No se pudo leer la imagen de firma." });
    } finally {
      operationInProgress.current = false;
      setIsPreparingSignature(false);
    }
  };

  const handleSaveDraftClick = async () => {
    if (typeof onSaveDraft !== "function" || operationInProgress.current) return;
    operationInProgress.current = true;
    setIsSaving(true);
    setFeedback(null);
    try {
      const savedDraft = await onSaveDraft(draft);
      if (!savedDraft?.id) throw new Error("No se confirmó el guardado del borrador.");
      setDraft((current) => ({ ...current, ...savedDraft }));
      setDraftSaved(true);
      setIsDirty(false);
      setFeedback({ type: "success", text: "Borrador guardado correctamente." });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || "No se pudo guardar el borrador.",
      });
    } finally {
      operationInProgress.current = false;
      setIsSaving(false);
    }
  };

  const handleSubmitClick = async () => {
    const errors = validateDraft(draft, templateById);
    setValidationErrors(errors);
    if (errors.length > 0) {
      setFeedback({
        type: "error",
        text: "Revisa los campos pendientes antes de enviar la solicitud.",
      });
      return;
    }
    if (typeof onSubmit !== "function" || operationInProgress.current) return;
    operationInProgress.current = true;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const submitted = await onSubmit(draft);
      if (!submitted?.requestId) throw new Error("No se confirmó el envío de la solicitud.");
      setIsDirty(false);
      setValidationErrors([]);
      setFeedback({ type: "success", text: "Solicitud enviada a Imprenta." });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || "Ocurrió un error al enviar la solicitud.",
      });
    } finally {
      operationInProgress.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCancelClick = () => {
    if (operationInProgress.current) return;
    if (isDirty) {
      const confirmed = window.confirm(
        "Tienes cambios sin guardar. ¿Seguro que deseas salir y descartar los cambios?"
      );
      if (!confirmed) return;
    }
    if (typeof onCancel === "function") {
      onCancel();
    }
  };

  const effectiveIssueDate =
    activePreviewRecipient?.issueDate || activeGroup?.issueDate || draft.issueDate || "";
  const effectiveFields = {
    program: activePreviewRecipient?.fields?.program || activeGroup?.fields?.program || "",
    level: activePreviewRecipient?.fields?.level || activeGroup?.fields?.level || "",
    title: activePreviewRecipient?.fields?.title || activeGroup?.fields?.title || "",
  };

  const previewNode = useMemo(() => {
    if (typeof renderPreview !== "function" || !activeGroup) return null;
    return renderPreview({
      draft,
      group: activeGroup,
      recipient: activePreviewRecipient,
    });
  }, [renderPreview, draft, activeGroup, activePreviewRecipient]);

  useEffect(() => {
    const root = previewRef.current;
    if (!root) return undefined;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPreviewWarning(inspectPreviewText(root)));
    };
    const size = new ResizeObserver(measure);
    size.observe(root);
    const content = new MutationObserver(measure);
    content.observe(root, { childList: true, subtree: true, characterData: true });
    measure();
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      content.disconnect();
    };
  }, [previewNode]);

  return (
    <div className="internal-cert">


      <header className="internal-cert-header">
        <div className="internal-cert-header-title">
          <h1>Imprenta · Nueva solicitud interna</h1>
          <div className="internal-cert-header-meta">
            <span>{draftSaved ? "Borrador guardado" : "Nuevo borrador"}</span>
            {isDirty ? (
              <span className="internal-cert-badge internal-cert-badge--warn">
                Cambios sin guardar
              </span>
            ) : (
              <span className="internal-cert-badge internal-cert-badge--success">
                Sin cambios pendientes
              </span>
            )}
          </div>
        </div>

        <div className="internal-cert-actions">
          <button
            type="button"
            className="internal-cert-btn"
            onClick={handleCancelClick}
            disabled={busy}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="internal-cert-btn"
            onClick={handleSaveDraftClick}
            disabled={busy || typeof onSaveDraft !== "function"}
          >
            {isSaving ? "Guardando..." : "Guardar borrador"}
          </button>
          <button
            type="button"
            className="internal-cert-btn internal-cert-btn--primary"
            onClick={handleSubmitClick}
            disabled={busy || typeof onSubmit !== "function"}
          >
            {isSubmitting ? "Enviando..." : "Enviar solicitud"}
          </button>
        </div>
      </header>

      {feedback && (
        <div className={`internal-cert-alert internal-cert-alert--${feedback.type}`}>
          <strong>{feedback.text}</strong>
        </div>
      )}

      {validationErrors.length > 0 && (
        <div className="internal-cert-alert internal-cert-alert--error">
          <strong>Pendientes antes de enviar ({validationErrors.length}):</strong>
          <ul>
            {validationErrors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="internal-cert-card">
        <div className="internal-cert-card-header">
          <h2>Datos generales de la solicitud</h2>
          <button
            type="button"
            className="internal-cert-btn internal-cert-btn--sm"
            onClick={() => setShowGeneral((v) => !v)}
          >
            {showGeneral ? "Ocultar" : "Mostrar"}
          </button>
        </div>

        {showGeneral && (
          <fieldset className="internal-cert-card-body internal-cert-general-fields" disabled={busy} aria-label="Datos de la solicitud">
            <div className="internal-cert-grid-general">
              <div className="internal-cert-field internal-cert-field--wide">
                <label htmlFor="ic-title">Título de la solicitud *</label>
                <input
                  id="ic-title"
                  className="internal-cert-input"
                  type="text"
                  placeholder="Ej. Diplomas cierre ciclo primavera 2026"
                  value={draft.title}
                  onChange={(e) => updateDraftField("title", e.target.value)}
                />
              </div>

              <div className="internal-cert-field">
                <label htmlFor="ic-requester">Solicitante *</label>
                <input
                  id="ic-requester"
                  className="internal-cert-input"
                  type="text"
                  placeholder="Nombre del solicitante"
                  value={draft.requesterName}
                  onChange={(e) => updateDraftField("requesterName", e.target.value)}
                />
              </div>

              <div className="internal-cert-field">
                <label htmlFor="ic-priority">Prioridad</label>
                <select
                  id="ic-priority"
                  className="internal-cert-select"
                  value={draft.priority}
                  onChange={(e) => updateDraftField("priority", e.target.value)}
                >
                  {PRIORITIES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="internal-cert-field">
                <label htmlFor="ic-request-date">Fecha administrativa</label>
                <input
                  id="ic-request-date"
                  className="internal-cert-input"
                  type="date"
                  value={draft.requestDate}
                  onChange={(e) => updateDraftField("requestDate", e.target.value)}
                />
              </div>

              <div className="internal-cert-field">
                <label htmlFor="ic-issue-date">Fecha de emisión general</label>
                <input
                  id="ic-issue-date"
                  className="internal-cert-input"
                  type="date"
                  value={draft.issueDate}
                  onChange={(e) => updateDraftField("issueDate", e.target.value)}
                />
              </div>

              <div className="internal-cert-field">
                <label htmlFor="ic-due-date">Fecha de entrega requerida</label>
                <input
                  id="ic-due-date"
                  className="internal-cert-input"
                  type="date"
                  value={draft.dueDate}
                  onChange={(e) => updateDraftField("dueDate", e.target.value)}
                />
              </div>

              <div className="internal-cert-field">
                <label htmlFor="ic-campus">Sucursal / Plantel</label>
                <input
                  id="ic-campus"
                  className="internal-cert-input"
                  type="text"
                  placeholder="Ej. Campus Norte"
                  value={draft.campus}
                  onChange={(e) => updateDraftField("campus", e.target.value)}
                />
              </div>

              <div className="internal-cert-field">
                <label htmlFor="ic-department">Departamento</label>
                <input
                  id="ic-department"
                  className="internal-cert-input"
                  type="text"
                  placeholder="Ej. Coordinación Académica"
                  value={draft.department}
                  onChange={(e) => updateDraftField("department", e.target.value)}
                />
              </div>

              <div className="internal-cert-field internal-cert-field--wide">
                <label htmlFor="ic-notes">Observaciones</label>
                <textarea
                  id="ic-notes"
                  className="internal-cert-textarea"
                  placeholder="Indicaciones de papel, acabado, empaque o entrega..."
                  value={draft.notes}
                  onChange={(e) => updateDraftField("notes", e.target.value)}
                />
              </div>
            </div>
          </fieldset>
        )}
      </section>

      <fieldset className="internal-cert-workspace" disabled={busy} aria-label="Configuración de grupos">
        <aside className="internal-cert-card">
          <div className="internal-cert-card-header">
            <h2>Resumen y grupos</h2>
            <button
              type="button"
              className="internal-cert-btn internal-cert-btn--sm internal-cert-btn--primary"
              onClick={handleAddGroup}
            >
              Agregar otra plantilla
            </button>
          </div>

          <div className="internal-cert-card-body">
            <div className="internal-cert-summary-grid">
              <div className="internal-cert-kpi">
                <div className="internal-cert-kpi-label">Grupos</div>
                <div className="internal-cert-kpi-value">{draft.groups.length}</div>
              </div>
              <div className="internal-cert-kpi">
                <div className="internal-cert-kpi-label">Documentos</div>
                <div className="internal-cert-kpi-value">{totalRecipients}</div>
              </div>
              <div className="internal-cert-kpi">
                <div className="internal-cert-kpi-label">Grupos listos</div>
                <div className="internal-cert-kpi-value">
                  {readyGroupsCount}/{draft.groups.length}
                </div>
              </div>
              <div className="internal-cert-kpi">
                <div className="internal-cert-kpi-label">Entrega</div>
                <div className="internal-cert-kpi-value" style={{ fontSize: 13, paddingTop: 4 }}>
                  {draft.dueDate || "Sin fecha"}
                </div>
              </div>
            </div>

            <p className="internal-cert-muted">{uniqueTemplateCount} plantillas distintas · {uniqueRecipientCount} destinatarios únicos</p>
            <div className="internal-cert-group-list">
              {draft.groups.map((grp, idx) => {
                const tpl = templateById.get(grp.templateId);
                const errs = groupValidationMap.get(grp.id) || [];
                const isSelected = activeGroup?.id === grp.id;
                const dups = getDuplicateNamesInfo(grp.recipients).duplicates.length;

                return (
                  <div
                    key={grp.id}
                    className={`internal-cert-group-item ${
                      isSelected ? "internal-cert-group-item--active" : ""
                    }`}
                  >
                    <button
                      type="button"
                      className="internal-cert-group-select"
                      aria-pressed={isSelected}
                      onClick={() => {
                        setActiveGroupId(grp.id);
                        setPendingImport([]);
                        setPreviewIndex(0);
                      }}
                    >
                      {getTemplateThumbnail(tpl) && <img src={getTemplateThumbnail(tpl)} alt="" loading="lazy" />}
                      <span className="internal-cert-group-title">
                        Grupo {idx + 1} · {tpl?.name || "Sin plantilla"}
                      </span>
                      <span className={`internal-cert-badge ${errs.length ? "internal-cert-badge--warn" : "internal-cert-badge--success"}`}>
                        {errs.length ? "Pendiente" : "Listo"}
                      </span>
                    </button>
                    {tpl && <small>{formatTemplateSheet(tpl)}</small>}
                    <small>Emisión: {grp.issueDate || draft.issueDate || "Sin fecha"}</small>
                    <div className="internal-cert-group-meta">
                      <span>{grp.recipients.length} dest.</span>
                      <span>·</span>
                      <span>
                        {DELIVERY_TYPES.find((d) => d.value === grp.deliveryType)?.label ||
                          grp.deliveryType}
                      </span>
                      {dups > 0 && (
                        <span className="internal-cert-badge internal-cert-badge--warn">
                          {grp.allowDuplicateNames ? "Duplicados OK" : `${dups} dup.`}
                        </span>
                      )}
                    </div>

                    <small>
                      {Object.values(grp.signatures).map((signature) => {
                        if (signature.mode === "registered") return signerById.get(signature.signerId)?.name;
                        if (signature.mode === "custom") return signature.name;
                        if (signature.mode === "default") return "Predeterminada";
                        return "";
                      }).filter(Boolean).join(" · ") || "Sin firma"}
                    </small>
                    <div className="internal-cert-actions">
                      <button
                        type="button"
                        className="internal-cert-btn internal-cert-btn--sm"
                        aria-label={`Duplicar grupo ${idx + 1}`}
                        onClick={() => handleDuplicateGroup(grp)}
                      >
                        Duplicar
                      </button>
                      {draft.groups.length > 1 && (
                        <button
                          type="button"
                          className="internal-cert-btn internal-cert-btn--sm internal-cert-btn--danger"
                          aria-label={`Eliminar grupo ${idx + 1}`}
                          onClick={() => handleRemoveGroup(grp.id)}
                        >
                          Eliminar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        <section className="internal-cert-card">
          <div className="internal-cert-card-header">
            <h2>
              Editor del grupo{" "}
              {activeGroup ? draft.groups.findIndex((g) => g.id === activeGroup.id) + 1 : ""}
            </h2>
            {activeGroup && (
              <span className="internal-cert-muted">
                {activeTemplate?.name || activeTemplate?.title || "Selecciona una plantilla"}
              </span>
            )}
          </div>

          <div className="internal-cert-tabs" role="tablist">
            {EDITOR_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                className={`internal-cert-tab ${
                  activeTab === tab.key ? "internal-cert-tab--active" : ""
                }`}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
                {tab.key === "recipients" && activeGroup ? ` (${activeGroup.recipients.length})` : ""}
                {tab.key === "signatures" ? ` (${activeSlots.length})` : ""}
              </button>
            ))}
          </div>

          {activeGroup && (
            <div className="internal-cert-card-body">
              {activeTab === "template" && (
                <>
                  <div className="internal-cert-filter-bar">
                    <input
                      type="search"
                      className="internal-cert-input"
                      style={{ flex: "1 1 200px" }}
                      aria-label="Buscar plantilla"
                      placeholder="Buscar plantilla por nombre o categoría"
                      value={templateSearch}
                      onChange={(e) => setTemplateSearch(e.target.value)}
                    />
                    <select
                      className="internal-cert-select"
                      style={{ width: "auto", minWidth: 185 }}
                      aria-label="Disponibilidad de plantilla"
                      value={templateVisibility}
                      onChange={(e) => setTemplateVisibility(e.target.value)}
                    >
                      <option value="internal">Disponibles en imprenta</option>
                      <option value="all">Todas las plantillas</option>
                      <option value="public">Visibles públicas</option>
                      <option value="internal_only">Solo internas</option>
                      <option value="unavailable">No disponibles para uso interno</option>
                    </select>
                    <select className="internal-cert-select" aria-label="Tipo de plantilla" value={templateType} onChange={(event) => setTemplateType(event.target.value)}>
                      <option value="">Todos los tipos</option>
                      {templateTypes.map((type) => <option key={type}>{type}</option>)}
                    </select>
                  </div>

                  {filteredTemplates.length === 0 ? (
                    <div className="internal-cert-muted">
                      No hay plantillas que coincidan con el filtro actual.
                    </div>
                  ) : (
                    <div className="internal-cert-template-grid">
                      {filteredTemplates.map((tpl) => {
                        const internalOk = isTemplateInternalAvailable(tpl);
                        const publicOk = isTemplatePublicAvailable(tpl);
                        const isSelected = activeGroup.templateId === tpl.id;
                        const thumb = getTemplateThumbnail(tpl);
                        const sheetInfo = formatTemplateSheet(tpl);

                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            disabled={!internalOk}
                            className={`internal-cert-template-card ${
                              isSelected ? "internal-cert-template-card--selected" : ""
                            } ${!internalOk ? "internal-cert-template-card--disabled" : ""}`}
                            aria-pressed={isSelected}
                            onClick={() => handleSelectTemplate(tpl)}
                          >
                            <div className="internal-cert-template-thumb">
                              {thumb ? (
                                <img src={thumb} alt="" loading="lazy" />
                              ) : (
                                <span>Sin miniatura</span>
                              )}
                            </div>
                            <div className="internal-cert-template-body">
                              <div className="internal-cert-template-name">
                                {tpl.name || tpl.title || tpl.id}
                              </div>
                              <div className="internal-cert-template-sheet">
                                {sheetInfo}
                              </div>
                              <div className="internal-cert-template-sheet">
                                {[tpl.certificateType, tpl.audience, tpl.programName || tpl.level].filter(Boolean).join(" · ")}
                              </div>
                              <div className="internal-cert-template-badges">
                                <span
                                  className={`internal-cert-badge ${
                                    internalOk
                                      ? "internal-cert-badge--success"
                                      : "internal-cert-badge--danger"
                                  }`}
                                >
                                  {internalOk ? "Interna" : "Bloqueada interna"}
                                </span>
                                <span
                                  className={`internal-cert-badge ${
                                    publicOk ? "internal-cert-badge--primary" : ""
                                  }`}
                                >
                                  {publicOk ? "Pública" : "Privada"}
                                </span>
                                <span className="internal-cert-badge">{tpl.active === false ? "Inactiva" : "Activa"}</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {activeTab === "fields" && (
                <>
                  <div className="internal-cert-grid-general">
                    <div className="internal-cert-field">
                      <label htmlFor="ic-grp-delivery">Tipo de entrega</label>
                      <select
                        id="ic-grp-delivery"
                        className="internal-cert-select"
                        value={activeGroup.deliveryType}
                        onChange={(e) =>
                          updateActiveGroup((grp) => ({
                            ...grp,
                            deliveryType: e.target.value,
                          }))
                        }
                      >
                        {DELIVERY_TYPES.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="internal-cert-field">
                      <label htmlFor="ic-grp-issue-date">
                        Fecha de emisión del grupo (opcional)
                      </label>
                      <input
                        id="ic-grp-issue-date"
                        className="internal-cert-input"
                        type="date"
                        value={activeGroup.issueDate}
                        onChange={(e) =>
                          updateActiveGroup((grp) => ({
                            ...grp,
                            issueDate: e.target.value,
                          }))
                        }
                      />
                    </div>

                    <CertificateFields fields={activeGroup.fields} fieldKeys={activeFieldKeys} idPrefix="ic-grp" onChange={handleGroupFieldChange} />
                  </div>
                  {activeFieldKeys.size > 0 && (
                    <p className="internal-cert-muted">
                      Los destinatarios pueden heredar estos valores o usar valores propios.
                    </p>
                  )}
                </>
              )}

              {activeTab === "recipients" && (
                <>
                  <div className="internal-cert-row">
                    <div className="internal-cert-field" style={{ flex: "2 1 220px" }}>
                      <label htmlFor="ic-quick-name">Agregar destinatario</label>
                      <input
                        id="ic-quick-name"
                        className="internal-cert-input"
                        type="text"
                        placeholder="Nombre completo del destinatario"
                        value={quickRecipientName}
                        onChange={(e) => setQuickRecipientName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddQuickRecipient();
                          }
                        }}
                      />
                    </div>
                    <div className="internal-cert-field" style={{ flex: "1 1 140px" }}>
                      <label htmlFor="ic-quick-date">Fecha individual</label>
                      <input
                        id="ic-quick-date"
                        className="internal-cert-input"
                        type="date"
                        value={quickRecipientDate}
                        onChange={(e) => setQuickRecipientDate(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="internal-cert-btn internal-cert-btn--primary"
                      onClick={handleAddQuickRecipient}
                    >
                      Agregar
                    </button>
                  </div>

                  <div className="internal-cert-field">
                    <label htmlFor="ic-bulk-paste">
                      Pegado rápido o CSV sencillo (uno por línea o: nombre,YYYY-MM-DD,programa,nivel,título)
                    </label>
                    <textarea
                      id="ic-bulk-paste"
                      className="internal-cert-textarea"
                      placeholder={"Ana María López\nCarlos Pérez,2026-06-15,Robótica,Intermedio,Diploma"}
                      value={bulkText}
                      onChange={(e) => setBulkText(e.target.value)}
                    />
                    <div className="internal-cert-actions">
                      <button
                        type="button"
                        className="internal-cert-btn internal-cert-btn--sm"
                        onClick={handleImportBulk}
                        disabled={!bulkText.trim()}
                      >
                        Agregar pegados
                      </button>
                      <button
                        type="button"
                        className="internal-cert-btn internal-cert-btn--sm"
                        onClick={() => csvInputRef.current?.click()}
                      >
                        Cargar CSV / TXT
                      </button>
                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv,.txt,text/csv,text/plain"
                        style={{ display: "none" }}
                        onChange={handleCsvFileChange}
                      />
                      {activeGroup.recipients.length > 0 && (
                        <button
                          type="button"
                          className="internal-cert-btn internal-cert-btn--sm internal-cert-btn--danger"
                          onClick={handleClearRecipients}
                        >
                          Vaciar lista
                        </button>
                      )}
                    </div>
                  </div>

                  {activeDuplicateInfo.duplicates.length > 0 && (
                    <div className="internal-cert-alert internal-cert-alert--warn">
                      <div>
                        <strong>Nombres duplicados detectados:</strong>{" "}
                        {activeDuplicateInfo.duplicates
                          .map((d) => `${d.name} (${d.count}x)`)
                          .join(", ")}
                      </div>
                      <label className="internal-cert-checkbox">
                        <input
                          type="checkbox"
                          checked={Boolean(activeGroup.allowDuplicateNames)}
                          onChange={(e) =>
                            updateActiveGroup((grp) => ({
                              ...grp,
                              allowDuplicateNames: e.target.checked,
                            }))
                          }
                        />
                        <span>Confirmar que los nombres duplicados son intencionales</span>
                      </label>
                    </div>
                  )}

                  {pendingImport.length > 0 && (
                    <section className="internal-cert-alert internal-cert-import-review" aria-label="Revisión de destinatarios">
                      <strong>{pendingImport.length} nombres para revisar</strong>
                      <ol>
                        {pendingImport.map((recipient) => <li key={recipient.id}>{recipient.name}</li>)}
                      </ol>
                      <div className="internal-cert-actions">
                        <button type="button" className="internal-cert-btn" onClick={() => setPendingImport([])}>Descartar importación</button>
                        <button type="button" className="internal-cert-btn internal-cert-btn--primary" onClick={confirmRecipientImport}>Confirmar destinatarios</button>
                      </div>
                    </section>
                  )}

                  {activeGroup.recipients.length === 0 ? (
                    <div className="internal-cert-muted">
                      Aún no hay destinatarios en este grupo. Agrega uno arriba o pega una lista.
                    </div>
                  ) : (
                    <div style={{ overflowX: "auto" }}>
                      <table className="internal-cert-recipient-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Nombre</th>
                            <th>Fecha emisión</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeGroup.recipients.map((rec, idx) => {
                            const isDup = activeDuplicateInfo.duplicateKeys.has(
                              normalizeNameKey(rec.name)
                            );
                            const isPreviewed = idx === safePreviewIndex;
                            const isExpanded = expandedRecipientId === rec.id;

                            return (
                              <Fragment key={rec.id}>
                                <tr
                                  className={
                                    isDup
                                      ? "internal-cert-recipient-row--dup"
                                      : isPreviewed
                                        ? "internal-cert-recipient-row--preview"
                                        : undefined
                                  }
                                >
                                  <td>{idx + 1}</td>
                                  <td>
                                    <input
                                      className="internal-cert-input"
                                      type="text"
                                      value={rec.name}
                                      onChange={(e) =>
                                        handleRecipientChange(rec.id, { name: e.target.value })
                                      }
                                    />
                                  </td>
                                  <td>
                                    <input
                                      className="internal-cert-input"
                                      type="date"
                                      value={rec.issueDate}
                                      onChange={(e) =>
                                        handleRecipientChange(rec.id, {
                                          issueDate: e.target.value,
                                        })
                                      }
                                    />
                                  </td>
                                  <td>
                                    <div className="internal-cert-actions">
                                      <button
                                        type="button"
                                        className="internal-cert-btn internal-cert-btn--sm"
                                        onClick={() => setPreviewIndex(idx)}
                                      >
                                        Ver
                                      </button>
                                      {activeFieldKeys.size > 0 && <button
                                        type="button"
                                        className="internal-cert-btn internal-cert-btn--sm"
                                        aria-expanded={isExpanded}
                                        onClick={() => setExpandedRecipientId(isExpanded ? "" : rec.id)}
                                      >
                                        {isExpanded ? "Ocultar" : "Campos"}
                                      </button>}
                                      <button
                                        type="button"
                                        className="internal-cert-btn internal-cert-btn--sm internal-cert-btn--danger"
                                        onClick={() => handleRemoveRecipient(rec.id)}
                                      >
                                        Quitar
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                                {isExpanded && activeFieldKeys.size > 0 && (
                                  <tr>
                                    <td colSpan={4}>
                                      <div className="internal-cert-grid-general">
                                        <CertificateFields
                                          fields={rec.fields}
                                          fieldKeys={activeFieldKeys}
                                          idPrefix={"ic-rec-" + rec.id}
                                          inheritedFields={activeGroup.fields}
                                          onChange={(field, value) => handleRecipientFieldChange(rec.id, field, value)}
                                        />
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {activeTab === "signatures" && (
                <>
                  {activeSlots.length === 0 ? (
                    <div className="internal-cert-muted">
                      La plantilla seleccionada no define espacios activos para firmas.
                    </div>
                  ) : (
                    activeSlots.map((slot) => {
                      const sig = activeGroup.signatures?.[slot.key] || createEmptySignature("default");
                      const selectedSigner = sig.mode === "registered" ? signerById.get(sig.signerId) : null;
                      const defaultSigner = sig.mode === "default" && slot.category
                        ? findDefaultCertificateSigner([...signerById.values()], slot.category, draft.campus)
                        : null;
                      const signatureImage = selectedSigner
                        ? selectedSigner.signatureDataUrl || selectedSigner.signatureUrl
                        : sig.mode === "custom" ? sig.imageDataUrl : "";
                      const signatureId = "ic-signature-" + slot.key;

                      return (
                        <div key={slot.key} className="internal-cert-sig-card">
                          <div className="internal-cert-group-top">
                            <strong>{slot.label}</strong>
                          </div>

                          <div className="internal-cert-grid-general">
                            <div className="internal-cert-field">
                              <label htmlFor={signatureId}>{slot.label}</label>
                              <select
                                id={signatureId}
                                className="internal-cert-select"
                                value={sig.mode}
                                onChange={(e) =>
                                  handleSignatureModeChange(slot.key, e.target.value)
                                }
                              >
                                {SIGNATURE_MODES.map((m) => (
                                  <option key={m.value} value={m.value}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {sig.mode === "registered" && (
                              <div className="internal-cert-field internal-cert-field--wide">
                                <label htmlFor={signatureId + "-signer"}>
                                  Firmante registrado
                                  {slot.category ? ` (${getCertificateSignerTypeLabel(slot.category)})` : ""}
                                </label>
                                <select
                                  id={signatureId + "-signer"}
                                  className="internal-cert-select"
                                  value={sig.signerId}
                                  onChange={(e) =>
                                    handleSelectRegisteredSigner(slot.key, e.target.value)
                                  }
                                >
                                  <option value="">Selecciona un firmante...</option>
                                  {[...signerById.values()]
                                    .filter((signer) => signer.id === sig.signerId || signerMatchesSlotCategory(signer, slot.category))
                                    .map((signer) => (
                                    <option key={signer.id} value={signer.id}>
                                      {signer.name}
                                      {signer.role || signer.title
                                        ? ` — ${signer.role || signer.title}`
                                        : ""}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {sig.mode === "custom" && (
                              <>
                                <div className="internal-cert-field">
                                  <label htmlFor={signatureId + "-name"}>Nombre del firmante</label>
                                  <input
                                    id={signatureId + "-name"}
                                    className="internal-cert-input"
                                    type="text"
                                    placeholder="Nombre completo"
                                    value={sig.name}
                                    onChange={(e) =>
                                      handleCustomSignaturePatch(slot.key, {
                                        name: e.target.value,
                                      })
                                    }
                                  />
                                </div>

                                <div className="internal-cert-field">
                                  <label htmlFor={signatureId + "-role"}>Cargo del firmante</label>
                                  <input
                                    id={signatureId + "-role"}
                                    className="internal-cert-input"
                                    type="text"
                                    placeholder="Ej. Director Académico"
                                    value={sig.role}
                                    onChange={(e) =>
                                      handleCustomSignaturePatch(slot.key, {
                                        role: e.target.value,
                                      })
                                    }
                                  />
                                </div>

                                <div className="internal-cert-field internal-cert-field--wide">
                                  <label htmlFor={signatureId + "-file"}>Imagen de firma (PNG)</label>
                                  <input
                                    id={signatureId + "-file"}
                                    className="internal-cert-input"
                                    type="file"
                                    accept="image/png"
                                    onChange={(e) => handleCustomSignaturePng(slot.key, e)}
                                  />
                                </div>
                              </>
                            )}
                          </div>

                          {signatureImage && (
                              <div className="internal-cert-sig-preview">
                                <img src={signatureImage} alt={`Firma ${slot.label}`} />
                                <div>
                                  <strong>{selectedSigner?.name || sig.name || "Sin nombre"}</strong>
                                  <p className="internal-cert-muted">{selectedSigner?.role || sig.role || "Sin cargo"}</p>
                                </div>
                                {sig.mode === "custom" && (
                                  <button
                                    type="button"
                                    className="internal-cert-btn internal-cert-btn--sm internal-cert-btn--danger"
                                    onClick={() =>
                                      handleCustomSignaturePatch(slot.key, { imageDataUrl: "" })
                                    }
                                  >
                                    Quitar PNG
                                  </button>
                                )}
                              </div>
                            )}

                          {sig.mode === "default" && (
                            <div className="internal-cert-muted">
                              {defaultSigner
                                ? `Se utilizará la firma de ${defaultSigner.name} (${getCertificateSignerTypeLabel(slot.category)}).`
                                : slot.category
                                  ? `Selecciona un firmante registrado si no hay un único firmante de la categoría ${getCertificateSignerTypeLabel(slot.category)} para este plantel.`
                                  : "Se utilizará la firma predeterminada de la plantilla."}
                            </div>
                          )}

                          {sig.mode === "none" && (
                            <div className="internal-cert-muted">
                              Este espacio se omitirá en la generación del certificado.
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </>
              )}
            </div>
          )}
        </section>

        <aside className="internal-cert-card">
          <div className="internal-cert-card-header">
            <h2>Vista previa</h2>
            <span className="internal-cert-badge internal-cert-badge--primary">
              {recipientsCount > 0 ? `${safePreviewIndex + 1} / ${recipientsCount}` : "Muestra"}
            </span>
          </div>

          <div className="internal-cert-card-body">
            <div className="internal-cert-preview-nav">
              <button
                type="button"
                className="internal-cert-btn internal-cert-btn--sm"
                disabled={recipientsCount <= 1 || safePreviewIndex <= 0}
                onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
              >
                ← Anterior
              </button>

              {recipientsCount > 0 ? (
                <select
                  className="internal-cert-select"
                  style={{ flex: 1 }}
                  aria-label="Destinatario en vista previa"
                  value={safePreviewIndex}
                  onChange={(e) => setPreviewIndex(Number(e.target.value))}
                >
                  {activeGroup.recipients.map((rec, idx) => (
                    <option key={rec.id} value={idx}>
                      {idx + 1}. {rec.name || "(Sin nombre)"}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="internal-cert-muted">Sin destinatarios aún</span>
              )}

              <button
                type="button"
                className="internal-cert-btn internal-cert-btn--sm"
                disabled={recipientsCount <= 1 || safePreviewIndex >= recipientsCount - 1}
                onClick={() => setPreviewIndex((i) => Math.min(recipientsCount - 1, i + 1))}
              >
                Siguiente →
              </button>
            </div>

            <div className="internal-cert-preview-stage" ref={previewRef}>
              {previewNode ? (
                previewNode
              ) : (
                <div className="internal-cert-muted" style={{ textAlign: "center" }}>
                  {activeTemplate
                    ? "Selecciona un destinatario para ver su documento."
                    : "Selecciona una plantilla para previsualizar el certificado."}
                </div>
              )}
            </div>

            {previewWarning && <p className="internal-cert-alert internal-cert-alert--warn" role="status">{previewWarning}</p>}
            <div className="internal-cert-muted">
              <div>
                <strong>Emisión efectiva:</strong> {effectiveIssueDate || "Sin definir"}
              </div>
              {[...activeFieldKeys].map((key) => (
                <div key={key}><strong>{FIELD_LABELS[key]}:</strong> {effectiveFields[key] || "Sin definir"}</div>
              ))}
            </div>
          </div>
        </aside>
      </fieldset>
    </div>
  );
}
