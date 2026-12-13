import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DEFAULT_SIGNATURE_SETTINGS,
  SIGNATURE_MAX_OUTPUT_SIDE,
  SIGNATURE_OUTPUT_HEIGHT,
  SIGNATURE_OUTPUT_WIDTH,
  createSignatureProcessor,
} from "../../utils/signatureImage";
import {
  DEFAULT_CUSTOM_INK_COLOR,
  FULL_CROP,
  SIGNATURE_EDITOR_ALLOWED_TYPES,
  SIGNATURE_HISTORY_LIMIT,
  SIGNATURE_INK_COLORS,
  SIGNATURE_PREVIEW_BACKGROUNDS,
  SIGNATURE_ZOOM_MAX,
  SIGNATURE_ZOOM_MIN,
  SIGNATURE_ZOOM_STEP,
  applyCropHandleDrag,
  areSignatureSettingsEqual,
  brushSizeToNormalizedRadius,
  buildExportSignatureFileName,
  clamp,
  cloneSignatureSettings,
  computePreviewFrameSize,
  createAutoEnhanceSettings,
  createBoundedSignatureBlobCache,
  createDefaultEditorSettings,
  createOriginalSignatureSettings,
  formatAspectRatio,
  formatEditorBytes,
  formatEditorDimensions,
  getCroppedDimensions,
  isFullCrop,
  isHexInkColor,
  isLightInkColor,
  isValidInkBounds,
  loadSignatureSourceBlob,
  normalizeCrop,
  normalizeRotation,
  parseHexColorInput,
  resolveInitialOutputDimensions,
  validateOutputDimensions,
  validateSignatureUploadFile,
} from "./signatureEditorHelpers";
import "./SignatureEditorModal.css";

const CROP_HANDLES = [
  { id: "nw", label: "Esquina superior izquierda" },
  { id: "n", label: "Borde superior" },
  { id: "ne", label: "Esquina superior derecha" },
  { id: "e", label: "Borde derecho" },
  { id: "se", label: "Esquina inferior derecha" },
  { id: "s", label: "Borde inferior" },
  { id: "sw", label: "Esquina inferior izquierda" },
  { id: "w", label: "Borde izquierdo" },
];

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function EditorIcon({ name }) {
  const icons = {
    undo: (
      <>
        <path d="M9 14 4 9l5-5" />
        <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
      </>
    ),
    redo: (
      <>
        <path d="m15 14 5-5-5-5" />
        <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
      </>
    ),
    crop: (
      <>
        <path d="M6 2v14a2 2 0 0 0 2 2h14" />
        <path d="M18 22V8a2 2 0 0 0-2-2H2" />
      </>
    ),
    autoCrop: (
      <>
        <path d="M4 9V5a1 1 0 0 1 1-1h4" />
        <path d="M15 4h4a1 1 0 0 1 1 1v4" />
        <path d="M20 15v4a1 1 0 0 1-1 1h-4" />
        <path d="M9 20H5a1 1 0 0 1-1-1v-4" />
        <rect x="8" y="8" width="8" height="8" rx="1" />
      </>
    ),
    spark: (
      <>
        <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z" />
        <path d="M19 3v3" />
        <path d="M20.5 4.5h-3" />
      </>
    ),
    eraser: (
      <>
        <path d="m7 21-4.3-4.3a2 2 0 0 1 0-2.8l9.2-9.2a2 2 0 0 1 2.8 0l5.6 5.6a2 2 0 0 1 0 2.8L12.4 21Z" />
        <path d="M22 21H7" />
        <path d="m5 11 9 9" />
      </>
    ),
    upload: (
      <>
        <path d="M12 15V4" />
        <path d="m7 9 5-5 5 5" />
        <path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
      </>
    ),
    restore: (
      <>
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
      </>
    ),
    reset: (
      <>
        <path d="M4 6h16" />
        <path d="M7 12h10" />
        <path d="M10 18h4" />
      </>
    ),
    rotateLeft: (
      <>
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
      </>
    ),
    rotateRight: (
      <>
        <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
        <path d="M21 3v5h-5" />
      </>
    ),
    warning: (
      <>
        <path d="M12 4v9" />
        <path d="M12 17.5h.01" />
        <path d="M10.4 3.5h3.2l6.5 15a2 2 0 0 1-1.8 2.8H5.7a2 2 0 0 1-1.8-2.8Z" />
      </>
    ),
    check: <path d="m5 13 4 4L19 7" />,
    close: (
      <>
        <path d="M6 6 18 18" />
        <path d="M18 6 6 18" />
      </>
    ),
    document: (
      <>
        <path d="M6 3h9l4 4v14H6Z" />
        <path d="M15 3v4h4" />
        <path d="M9 14h6" />
        <path d="M9 17h4" />
      </>
    ),
  };

  return (
    <svg
      className="sig-ed-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {icons[name] || null}
    </svg>
  );
}

function RangeControl({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit = "%",
  signed = false,
  disabled = false,
  defaultValue,
  onChange,
  onCommit,
}) {
  const formatted = `${signed && value > 0 ? "+" : ""}${value}${unit}`;
  return (
    <div className="sig-ed-range-field" data-disabled={disabled}>
      <div className="sig-ed-range-label">
        <label htmlFor={id}>{label}</label>
        <button
          type="button"
          className="sig-ed-range-value"
          title={defaultValue !== undefined ? `Restablecer ${label.toLowerCase()} a ${defaultValue}${unit}` : undefined}
          aria-label={`Restablecer ${label.toLowerCase()} a ${defaultValue}${unit}`}
          disabled={disabled || defaultValue === undefined || value === defaultValue}
          onClick={() => {
            if (defaultValue !== undefined) {
              onChange(defaultValue);
              onCommit(defaultValue);
            }
          }}
        >
          {formatted}
        </button>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={() => onCommit()}
        onKeyUp={() => onCommit()}
        onBlur={() => onCommit()}
      />
    </div>
  );
}

function CropOverlay({ crop, sourceSize, onChange }) {
  const containerRef = useRef(null);
  const dragRef = useRef(null);

  const normalized = normalizeCrop(crop);
  const dims = getCroppedDimensions(sourceSize, normalized);

  function startDrag(event, handle) {
    if (event.button !== 0 || !containerRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    dragRef.current = {
      pointerId: event.pointerId,
      handle,
      startX: event.clientX,
      startY: event.clientY,
      rect,
      startCrop: normalized,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event) {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const dxNorm = (event.clientX - active.startX) / active.rect.width;
    const dyNorm = (event.clientY - active.startY) / active.rect.height;
    onChange(applyCropHandleDrag(active.startCrop, active.handle, dxNorm, dyNorm));
  }

  function endDrag(event) {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }

  function handleBoxKeyDown(event) {
    const step = event.shiftKey ? 0.05 : 0.01;
    const resize = event.altKey;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onChange(applyCropHandleDrag(normalized, resize ? "e" : "move", -step, 0));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onChange(applyCropHandleDrag(normalized, resize ? "e" : "move", step, 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      onChange(applyCropHandleDrag(normalized, resize ? "s" : "move", 0, -step));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      onChange(applyCropHandleDrag(normalized, resize ? "s" : "move", 0, step));
    }
  }

  return (
    <div
      ref={containerRef}
      className="sig-ed-crop-overlay"
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div
        className="sig-ed-crop-box"
        style={{
          left: `${normalized.x * 100}%`,
          top: `${normalized.y * 100}%`,
          width: `${normalized.width * 100}%`,
          height: `${normalized.height * 100}%`,
        }}
        role="application"
        tabIndex={0}
        aria-label={`Área de recorte: ${dims.width} por ${dims.height} píxeles. Flechas para mover, Alt y flechas para redimensionar.`}
        onPointerDown={(event) => startDrag(event, "move")}
        onKeyDown={handleBoxKeyDown}
      >
        <span className="sig-ed-crop-grid" aria-hidden="true" />
        <span className="sig-ed-crop-dims" aria-hidden="true">
          {formatEditorDimensions(dims.width, dims.height)}
        </span>
        {CROP_HANDLES.map((handle) => (
          <button
            key={handle.id}
            type="button"
            className={`sig-ed-crop-handle is-${handle.id}`}
            aria-label={`Redimensionar recorte (${handle.label})`}
            onPointerDown={(event) => startDrag(event, handle.id)}
          />
        ))}
      </div>
    </div>
  );
}

function EraserOverlay({ strokes, brushSize, onCommitStroke }) {
  const overlayRef = useRef(null);
  const drawingRef = useRef(null);
  const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });
  const [activeStroke, setActiveStroke] = useState(null);
  const [cursor, setCursor] = useState(null);

  const normalizedRadius = brushSizeToNormalizedRadius(brushSize);

  useEffect(() => {
    const node = overlayRef.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        setBoxSize({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function getNormalizedPoint(event) {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
      px: event.clientX - rect.left,
      py: event.clientY - rect.top,
    };
  }

  function handlePointerDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    const point = getNormalizedPoint(event);
    if (!point) return;

    const stroke = {
      radius: normalizedRadius,
      points: [{ x: point.x, y: point.y }],
    };
    drawingRef.current = { pointerId: event.pointerId, stroke };
    setActiveStroke(stroke);
    setCursor({ px: point.px, py: point.py });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event) {
    const point = getNormalizedPoint(event);
    if (point) setCursor({ px: point.px, py: point.py });
    const active = drawingRef.current;
    if (!active || active.pointerId !== event.pointerId || !point) return;

    const points = active.stroke.points;
    const last = points[points.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) < 0.0025) return;

    const nextStroke = {
      ...active.stroke,
      points: [...points, { x: point.x, y: point.y }],
    };
    active.stroke = nextStroke;
    setActiveStroke(nextStroke);
  }

  function finishStroke(event, commit) {
    const active = drawingRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drawingRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setActiveStroke(null);
    if (commit && active.stroke.points.length > 0) {
      onCommitStroke(active.stroke);
    }
  }

  const width = Math.max(1, boxSize.width);
  const height = Math.max(1, boxSize.height);
  const minSide = Math.min(width, height);
  const allStrokes = activeStroke ? [...strokes, activeStroke] : strokes;

  return (
    <div
      ref={overlayRef}
      className="sig-ed-eraser-overlay"
      role="application"
      aria-label="Borrador sobre la imagen original. Arrastra para borrar manchas o líneas."
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishStroke(event, true)}
      onPointerCancel={(event) => finishStroke(event, false)}
      onPointerLeave={() => {
        if (!drawingRef.current) setCursor(null);
      }}
    >
      <svg className="sig-ed-eraser-svg" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        {allStrokes.map((stroke, index) => {
          const isCurrent = Boolean(activeStroke && index === allStrokes.length - 1);
          const strokeWidth = Math.max(2, stroke.radius * 2 * minSide);
          if (stroke.points.length === 1) {
            return (
              <circle
                key={isCurrent ? "active" : `s-${index}`}
                cx={stroke.points[0].x * width}
                cy={stroke.points[0].y * height}
                r={strokeWidth / 2}
                className={isCurrent ? "sig-ed-erase-mark is-active" : "sig-ed-erase-mark"}
              />
            );
          }
          const d = stroke.points
            .map((pt, ptIdx) => `${ptIdx === 0 ? "M" : "L"}${(pt.x * width).toFixed(2)} ${(pt.y * height).toFixed(2)}`)
            .join(" ");
          return (
            <path
              key={isCurrent ? "active" : `s-${index}`}
              d={d}
              fill="none"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={isCurrent ? "sig-ed-erase-path is-active" : "sig-ed-erase-path"}
            />
          );
        })}
        {cursor && (
          <circle
            cx={cursor.px}
            cy={cursor.py}
            r={Math.max(3, normalizedRadius * minSide)}
            className="sig-ed-eraser-cursor"
          />
        )}
      </svg>
    </div>
  );
}

function PrintPreviewSample({
  previewUrl,
  signerName,
  signerRole,
  empty,
  outputWidth,
  outputHeight,
  darkSurface,
}) {
  const ratioLabel = formatAspectRatio(outputWidth, outputHeight);
  const slotSize = computePreviewFrameSize(outputWidth, outputHeight, 240, 140);

  return (
    <section
      className="sig-ed-doc-sample"
      aria-label={`Vista previa de impresión en PNG ${outputWidth} por ${outputHeight} píxeles (${ratioLabel})`}
    >
      <div className="sig-ed-doc-sample-head">
        <span>
          <EditorIcon name="document" />
          Vista previa de impresión
        </span>
        <small>
          PNG · {formatEditorDimensions(outputWidth, outputHeight)} ({ratioLabel})
        </small>
      </div>
      <div className={`sig-ed-doc-sheet${darkSurface ? " is-dark-surface" : ""}`}>
        <div className="sig-ed-doc-lines" aria-hidden="true">
          <span className="is-short" />
          <span />
          <span className="is-mid" />
        </div>
        <div className="sig-ed-doc-signature-block">
          <div
            className="sig-ed-doc-slot"
            data-empty={!previewUrl || empty}
            style={{ width: `${slotSize.width}px`, height: `${slotSize.height}px` }}
          >
            {previewUrl && !empty ? (
              <img
                src={previewUrl}
                alt="Vista previa de impresión de la firma"
                draggable="false"
                decoding="async"
              />
            ) : (
              <span>Sin trazo visible</span>
            )}
          </div>
          <div className="sig-ed-doc-rule" aria-hidden="true" />
          <strong>{signerName?.trim() || "Nombre del firmante"}</strong>
          <small>{signerRole?.trim() || "Cargo / Firma autorizada"}</small>
        </div>
      </div>
    </section>
  );
}

export default function SignatureEditorModal({
  source,
  signerName = "",
  signerRole = "",
  onConfirm,
  onCancel,
}) {
  const titleId = useId();
  const controlPrefix = useId();

  const dialogRef = useRef(null);
  const replaceInputRef = useRef(null);
  const previouslyFocusedRef = useRef(null);

  const processorRef = useRef(null);
  const loadIdRef = useRef(0);
  const renderIdRef = useRef(0);
  const renderLoopRef = useRef({
    loadId: 0,
    cancelled: false,
    inFlight: false,
    pending: null,
    promise: Promise.resolve(),
  });
  const renderDebounceRef = useRef(null);
  const sourceUrlRef = useRef("");
  const processedUrlRef = useRef("");
  const blobCacheRef = useRef(createBoundedSignatureBlobCache());
  const confirmingRef = useRef(false);

  // Fuente inicial y activa estables durante la sesión (sin recargas por re-renders del padre).
  const [initialSource] = useState(() => ({
    id: 1,
    file: source?.file || null,
    dataUrl: source?.dataUrl || "",
    url: source?.url || "",
    preserveOutputDimensions: Boolean(source?.preserveOutputDimensions),
    fileName: source?.fileName || source?.file?.name || signerName || "firma",
    outputWidth: source?.outputWidth,
    outputHeight: source?.outputHeight,
    naturalWidth: source?.naturalWidth,
    naturalHeight: source?.naturalHeight,
    width: source?.width,
    height: source?.height,
  }));

  const initialDefaults = useMemo(
    () =>
      createDefaultEditorSettings({
        ...DEFAULT_SIGNATURE_SETTINGS,
        ...resolveInitialOutputDimensions(initialSource),
      }),
    [initialSource]
  );
  const initialOutputDimsRef = useRef({
    outputWidth: initialDefaults.outputWidth,
    outputHeight: initialDefaults.outputHeight,
  });

  const [activeSource, setActiveSource] = useState(initialSource);
  const [reloadAttempt, setReloadAttempt] = useState(0);
  const nextSourceIdRef = useRef(2);

  const [history, setHistory] = useState(() => ({
    entries: [initialDefaults],
    index: 0,
  }));
  const historyRef = useRef({
    entries: [initialDefaults],
    index: 0,
  });
  const [liveSettings, setLiveSettings] = useState(initialDefaults);
  const latestSettingsRef = useRef(initialDefaults);

  const [lastCustomInkColor, setLastCustomInkColor] = useState(DEFAULT_CUSTOM_INK_COLOR);
  const [hexDraft, setHexDraft] = useState(DEFAULT_CUSTOM_INK_COLOR);
  const [hexError, setHexError] = useState("");
  const [widthDraft, setWidthDraft] = useState(() => String(initialDefaults.outputWidth));
  const [heightDraft, setHeightDraft] = useState(() => String(initialDefaults.outputHeight));

  const [mode, setMode] = useState("view"); // "view" | "crop" | "erase"
  const [cropDraft, setCropDraft] = useState(() => normalizeCrop(initialDefaults.crop));
  const [brushSize, setBrushSize] = useState(26);
  const [background, setBackground] = useState("checker");
  const [originalZoom, setOriginalZoom] = useState(1);

  const [loadedSourceId, setLoadedSourceId] = useState(0);
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState("");
  const [sourceSize, setSourceSize] = useState(null);
  const [sourceBytes, setSourceBytes] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [replaceError, setReplaceError] = useState("");

  const [processedPreviewUrl, setProcessedPreviewUrl] = useState("");
  const [isRendering, setIsRendering] = useState(false);
  const [renderError, setRenderError] = useState("");
  const [renderMeta, setRenderMeta] = useState({
    inkBounds: null,
    lowResolution: false,
    empty: false,
  });
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");

  useEffect(() => {
    latestSettingsRef.current = liveSettings;
  }, [liveSettings]);

  const isLoadingSource = loadedSourceId !== activeSource.id && !loadError;
  const isReady = loadedSourceId === activeSource.id && !loadError;
  const canUndo = history.index > 0;
  const canRedo = history.index < history.entries.length - 1;
  const hasInkBounds = isValidInkBounds(renderMeta.inkBounds);
  const croppedDims = getCroppedDimensions(sourceSize, mode === "crop" ? cropDraft : liveSettings.crop);

  const isCustomInkColor = isHexInkColor(liveSettings.inkColor);
  const activeCustomColor = isCustomInkColor ? liveSettings.inkColor : lastCustomInkColor;
  const isLightInk = isLightInkColor(liveSettings.inkColor);
  const dimValidation = useMemo(
    () => validateOutputDimensions(widthDraft, heightDraft),
    [widthDraft, heightDraft]
  );
  const hasInvalidDimensions = !dimValidation.valid;
  const hasInvalidCustomHex = isCustomInkColor && Boolean(hexError);
  const hasBlockingError = hasInvalidDimensions || hasInvalidCustomHex;
  const outputSummary = `PNG · ${formatEditorDimensions(liveSettings.outputWidth, liveSettings.outputHeight)} (${formatAspectRatio(liveSettings.outputWidth, liveSettings.outputHeight)})`;
  const isStandardDims =
    liveSettings.outputWidth === SIGNATURE_OUTPUT_WIDTH &&
    liveSettings.outputHeight === SIGNATURE_OUTPUT_HEIGHT &&
    widthDraft.trim() === String(SIGNATURE_OUTPUT_WIDTH) &&
    heightDraft.trim() === String(SIGNATURE_OUTPUT_HEIGHT);

  const revokeUrl = useCallback((ref) => {
    if (ref.current && ref.current.startsWith("blob:")) {
      URL.revokeObjectURL(ref.current);
    }
    ref.current = "";
  }, []);

  // Libera la caché acotada de Blobs únicamente al desmontar el modal.
  useEffect(() => {
    const cache = blobCacheRef.current;
    return () => {
      cache.clear();
    };
  }, []);

  const executeRenderLoop = useCallback(
    (settingsToRender, loopState) => {
      if (
        !loopState ||
        loopState.cancelled ||
        loopState.loadId !== loadIdRef.current ||
        !processorRef.current
      ) {
        return;
      }

      const initialSnapshot = cloneSignatureSettings(
        settingsToRender,
        DEFAULT_SIGNATURE_SETTINGS
      );

      if (loopState.inFlight) {
        loopState.pending = initialSnapshot;
        return;
      }

      loopState.inFlight = true;
      setIsRendering(true);

      const task = (async () => {
        let nextSnapshot = initialSnapshot;
        try {
          while (nextSnapshot) {
            if (
              loopState.cancelled ||
              loopState.loadId !== loadIdRef.current ||
              !processorRef.current
            ) {
              break;
            }
            const myRenderId = ++renderIdRef.current;
            const result = await processorRef.current.render(nextSnapshot, { exportPng: false });
            if (
              loopState.cancelled ||
              loopState.loadId !== loadIdRef.current ||
              myRenderId !== renderIdRef.current
            ) {
              break;
            }

            const nextUrl = result?.blob ? URL.createObjectURL(result.blob) : "";
            revokeUrl(processedUrlRef);
            processedUrlRef.current = nextUrl;
            setProcessedPreviewUrl(nextUrl);
            setRenderMeta({
              inkBounds: isValidInkBounds(result?.inkBounds)
                ? normalizeCrop(result.inkBounds)
                : null,
              lowResolution: Boolean(result?.lowResolution),
              empty: Boolean(result?.empty),
            });
            setRenderError("");

            nextSnapshot = loopState.pending;
            loopState.pending = null;
          }
        } catch (error) {
          if (!loopState.cancelled && loopState.loadId === loadIdRef.current) {
            console.error("Error al previsualizar la firma:", error);
            setRenderError(error?.message || "No se pudo procesar la vista previa.");
          }
        } finally {
          loopState.inFlight = false;
          if (!loopState.cancelled && loopState.loadId === loadIdRef.current) {
            setIsRendering(false);
          }
        }
      })();

      loopState.promise = task;
    },
    [revokeUrl]
  );

  const scheduleRender = useCallback(
    (nextSettings, { immediate = false } = {}) => {
      if (renderDebounceRef.current) {
        clearTimeout(renderDebounceRef.current);
        renderDebounceRef.current = null;
      }
      const loopState = renderLoopRef.current;
      if (immediate) {
        executeRenderLoop(nextSettings, loopState);
        return;
      }
      renderDebounceRef.current = setTimeout(() => {
        renderDebounceRef.current = null;
        executeRenderLoop(nextSettings, loopState);
      }, 30);
    },
    [executeRenderLoop]
  );

  // Carga única de la fuente activa (File -> dataUrl -> fetch URL) con AbortController, dispose y revocación de URLs.
  useEffect(() => {
    const myLoadId = ++loadIdRef.current;
    renderIdRef.current += 1;
    if (renderDebounceRef.current) {
      clearTimeout(renderDebounceRef.current);
      renderDebounceRef.current = null;
    }

    const loopState = {
      loadId: myLoadId,
      cancelled: false,
      inFlight: false,
      pending: null,
      promise: Promise.resolve(),
    };
    renderLoopRef.current = loopState;

    const controller = new AbortController();
    let localProcessor = null;

    (async () => {
      try {
        let blob = blobCacheRef.current.get(activeSource.id);
        if (!blob) {
          blob = await loadSignatureSourceBlob(activeSource, { signal: controller.signal });
          if (controller.signal.aborted || loopState.cancelled || myLoadId !== loadIdRef.current) {
            return;
          }
        }
        blobCacheRef.current.set(activeSource.id, blob, {
          isOriginal: activeSource.id === initialSource.id,
        });

        localProcessor = createSignatureProcessor();
        const dimensions = await localProcessor.load(blob);

        if (controller.signal.aborted || loopState.cancelled || myLoadId !== loadIdRef.current) {
          localProcessor.dispose();
          return;
        }

        processorRef.current?.dispose();
        processorRef.current = localProcessor;
        localProcessor = null;

        const nextSourceUrl = URL.createObjectURL(blob);
        revokeUrl(sourceUrlRef);
        sourceUrlRef.current = nextSourceUrl;

        const loadedDims = {
          width: Number(dimensions?.width || 0),
          height: Number(dimensions?.height || 0),
        };
        const resolvedOutput = resolveInitialOutputDimensions(activeSource, loadedDims);
        initialOutputDimsRef.current = resolvedOutput;

        let settingsForRender = latestSettingsRef.current;
        if (
          historyRef.current.entries.length === 1 &&
          historyRef.current.index === 0 &&
          (settingsForRender.outputWidth !== resolvedOutput.outputWidth ||
            settingsForRender.outputHeight !== resolvedOutput.outputHeight)
        ) {
          settingsForRender = cloneSignatureSettings(
            { ...settingsForRender, ...resolvedOutput },
            DEFAULT_SIGNATURE_SETTINGS
          );
          const seededHistory = { entries: [settingsForRender], index: 0 };
          historyRef.current = seededHistory;
          latestSettingsRef.current = settingsForRender;
          setHistory(seededHistory);
          setLiveSettings(settingsForRender);
          setWidthDraft(String(settingsForRender.outputWidth));
          setHeightDraft(String(settingsForRender.outputHeight));
        }

        setSourcePreviewUrl(nextSourceUrl);
        setSourceSize(loadedDims);
        setSourceBytes(blob.size || 0);
        setLoadError("");
        setRenderError("");
        setConfirmError("");
        setLoadedSourceId(activeSource.id);

        executeRenderLoop(settingsForRender, loopState);
      } catch (error) {
        localProcessor?.dispose();
        if (controller.signal.aborted || loopState.cancelled || myLoadId !== loadIdRef.current) {
          return;
        }
        revokeUrl(sourceUrlRef);
        revokeUrl(processedUrlRef);
        setSourcePreviewUrl("");
        setProcessedPreviewUrl("");
        setIsRendering(false);
        console.error("No se pudo cargar la firma en el editor:", error);
        setLoadError(
          error?.message || "No se pudo cargar la firma. Reintenta o reemplaza la imagen."
        );
      }
    })();

    return () => {
      loopState.cancelled = true;
      loopState.pending = null;
      controller.abort();
      loadIdRef.current += 1;
      renderIdRef.current += 1;
      if (renderDebounceRef.current) {
        clearTimeout(renderDebounceRef.current);
        renderDebounceRef.current = null;
      }
      localProcessor?.dispose();
      processorRef.current?.dispose();
      processorRef.current = null;
      revokeUrl(sourceUrlRef);
      revokeUrl(processedUrlRef);
    };
  }, [activeSource, initialSource.id, reloadAttempt, executeRenderLoop, revokeUrl]);

  const commitSettings = useCallback(
    (nextSettings, { immediateRender = true } = {}) => {
      const normalized = cloneSignatureSettings(nextSettings, DEFAULT_SIGNATURE_SETTINGS);
      latestSettingsRef.current = normalized;
      setLiveSettings(normalized);
      setConfirmError("");

      const current = historyRef.current;
      const activeEntry = current.entries[current.index];
      if (!areSignatureSettingsEqual(activeEntry, normalized)) {
        const trimmed = current.entries.slice(0, current.index + 1);
        const nextEntries = [...trimmed, normalized].slice(-SIGNATURE_HISTORY_LIMIT);
        const nextHistory = { entries: nextEntries, index: nextEntries.length - 1 };
        historyRef.current = nextHistory;
        setHistory(nextHistory);
      }

      if (isReady) {
        scheduleRender(normalized, { immediate: immediateRender });
      }
    },
    [isReady, scheduleRender]
  );

  const updateLiveField = useCallback(
    (field, value) => {
      const next = cloneSignatureSettings(
        { ...latestSettingsRef.current, [field]: value },
        DEFAULT_SIGNATURE_SETTINGS
      );
      latestSettingsRef.current = next;
      setLiveSettings(next);
      setConfirmError("");
      if (isReady) {
        scheduleRender(next, { immediate: false });
      }
    },
    [isReady, scheduleRender]
  );

  const commitLiveSlider = useCallback(
    (field, overrideValue) => {
      const next =
        overrideValue !== undefined
          ? cloneSignatureSettings(
              { ...latestSettingsRef.current, [field]: overrideValue },
              DEFAULT_SIGNATURE_SETTINGS
            )
          : latestSettingsRef.current;
      commitSettings(next, { immediateRender: overrideValue !== undefined });
    },
    [commitSettings]
  );

  const handleUndo = useCallback(() => {
    const current = historyRef.current;
    if (current.index <= 0) return;
    const nextIndex = current.index - 1;
    const target = cloneSignatureSettings(current.entries[nextIndex], DEFAULT_SIGNATURE_SETTINGS);
    const nextHistory = { ...current, index: nextIndex };
    historyRef.current = nextHistory;
    latestSettingsRef.current = target;
    setHistory(nextHistory);
    setLiveSettings(target);
    setWidthDraft(String(target.outputWidth));
    setHeightDraft(String(target.outputHeight));
    if (isHexInkColor(target.inkColor)) {
      setLastCustomInkColor(target.inkColor);
      setHexDraft(target.inkColor);
    }
    setHexError("");
    setMode((activeMode) => (activeMode === "crop" ? "view" : activeMode));
    setConfirmError("");
    if (isReady) scheduleRender(target, { immediate: true });
  }, [isReady, scheduleRender]);

  const handleRedo = useCallback(() => {
    const current = historyRef.current;
    if (current.index >= current.entries.length - 1) return;
    const nextIndex = current.index + 1;
    const target = cloneSignatureSettings(current.entries[nextIndex], DEFAULT_SIGNATURE_SETTINGS);
    const nextHistory = { ...current, index: nextIndex };
    historyRef.current = nextHistory;
    latestSettingsRef.current = target;
    setHistory(nextHistory);
    setLiveSettings(target);
    setWidthDraft(String(target.outputWidth));
    setHeightDraft(String(target.outputHeight));
    if (isHexInkColor(target.inkColor)) {
      setLastCustomInkColor(target.inkColor);
      setHexDraft(target.inkColor);
    }
    setHexError("");
    setMode((activeMode) => (activeMode === "crop" ? "view" : activeMode));
    setConfirmError("");
    if (isReady) scheduleRender(target, { immediate: true });
  }, [isReady, scheduleRender]);

  const switchToSourceWithSettings = useCallback((nextSource, nextSettings) => {
    const freshHistory = { entries: [nextSettings], index: 0 };
    latestSettingsRef.current = nextSettings;
    historyRef.current = freshHistory;
    setReplaceError("");
    setLoadError("");
    setRenderError("");
    setConfirmError("");
    setIsRendering(false);
    setMode("view");
    setCropDraft(normalizeCrop(nextSettings.crop));
    setOriginalZoom(1);
    setHistory(freshHistory);
    setLiveSettings(nextSettings);
    setWidthDraft(String(nextSettings.outputWidth));
    setHeightDraft(String(nextSettings.outputHeight));
    setHexError("");
    setSourceSize(null);
    setSourceBytes(nextSource.file?.size || 0);
    setSourcePreviewUrl("");
    setProcessedPreviewUrl("");
    setRenderMeta({ inkBounds: null, lowResolution: false, empty: false });
    setActiveSource(nextSource);
  }, []);

  const handleRestoreOriginal = useCallback(() => {
    const neutral = createOriginalSignatureSettings(DEFAULT_SIGNATURE_SETTINGS);
    if (activeSource.id !== initialSource.id) {
      switchToSourceWithSettings({ ...initialSource }, neutral);
      return;
    }
    const restored = cloneSignatureSettings(
      { ...neutral, ...initialOutputDimsRef.current },
      DEFAULT_SIGNATURE_SETTINGS
    );
    setMode("view");
    setWidthDraft(String(restored.outputWidth));
    setHeightDraft(String(restored.outputHeight));
    setHexError("");
    commitSettings(restored);
  }, [activeSource.id, commitSettings, initialSource, switchToSourceWithSettings]);

  const handleResetDefaults = useCallback(() => {
    const defaults = createDefaultEditorSettings(DEFAULT_SIGNATURE_SETTINGS);
    setMode("view");
    setWidthDraft(String(defaults.outputWidth));
    setHeightDraft(String(defaults.outputHeight));
    setHexError("");
    commitSettings(defaults);
  }, [commitSettings]);

  const handleSelectInkColor = useCallback(
    (nextColor) => {
      setHexError("");
      setHexDraft(isHexInkColor(nextColor) ? nextColor : lastCustomInkColor);
      if (nextColor === "white" && background !== "dark") {
        setBackground("dark");
      }
      commitSettings({ ...latestSettingsRef.current, inkColor: nextColor });
    },
    [background, commitSettings, lastCustomInkColor]
  );

  const handleHexChange = useCallback(
    (raw) => {
      setHexDraft(raw);
      const exact = parseHexColorInput(raw, { allowShorthand: false });
      if (exact) {
        setLastCustomInkColor(exact);
        setHexError("");
        updateLiveField("inkColor", exact);
        return;
      }
      const trimmed = raw.trim();
      setHexError(trimmed && /^#?[0-9a-f]{1,6}$/i.test(trimmed) ? "" : "Usa #RRGGBB.");
    },
    [updateLiveField]
  );

  const handleHexCommit = useCallback(
    (raw) => {
      const parsed = parseHexColorInput(raw);
      if (!parsed) {
        setHexError("Usa #RRGGBB.");
        return;
      }
      setLastCustomInkColor(parsed);
      setHexDraft(parsed);
      setHexError("");
      commitSettings({ ...latestSettingsRef.current, inkColor: parsed });
    },
    [commitSettings]
  );

  const handleDimensionChange = useCallback(
    (axis, raw) => {
      const nextW = axis === "width" ? raw : widthDraft;
      const nextH = axis === "height" ? raw : heightDraft;
      setWidthDraft(nextW);
      setHeightDraft(nextH);
      const check = validateOutputDimensions(nextW, nextH);
      if (!check.valid) return;
      const next = cloneSignatureSettings(
        { ...latestSettingsRef.current, outputWidth: check.width, outputHeight: check.height },
        DEFAULT_SIGNATURE_SETTINGS
      );
      latestSettingsRef.current = next;
      setLiveSettings(next);
      setConfirmError("");
      if (isReady) scheduleRender(next, { immediate: false });
    },
    [heightDraft, isReady, scheduleRender, widthDraft]
  );

  const handleDimensionCommit = useCallback(() => {
    if (!dimValidation.valid) return;
    setWidthDraft(String(dimValidation.width));
    setHeightDraft(String(dimValidation.height));
    commitSettings(
      {
        ...latestSettingsRef.current,
        outputWidth: dimValidation.width,
        outputHeight: dimValidation.height,
      },
      { immediateRender: false }
    );
  }, [commitSettings, dimValidation]);

  const handleResetStandardDimensions = useCallback(() => {
    setWidthDraft(String(SIGNATURE_OUTPUT_WIDTH));
    setHeightDraft(String(SIGNATURE_OUTPUT_HEIGHT));
    commitSettings({
      ...latestSettingsRef.current,
      outputWidth: SIGNATURE_OUTPUT_WIDTH,
      outputHeight: SIGNATURE_OUTPUT_HEIGHT,
    });
  }, [commitSettings]);

  const handleAutoCrop = useCallback(() => {
    if (!hasInkBounds) return;
    const autoCrop = normalizeCrop(renderMeta.inkBounds);
    if (mode === "crop") {
      setCropDraft(autoCrop);
      return;
    }
    commitSettings({ ...latestSettingsRef.current, crop: autoCrop });
  }, [commitSettings, hasInkBounds, mode, renderMeta.inkBounds]);

  const handleAutoEnhance = useCallback(() => {
    setMode("view");
    const enhanced = createAutoEnhanceSettings(
      latestSettingsRef.current,
      renderMeta.inkBounds,
      DEFAULT_SIGNATURE_SETTINGS
    );
    commitSettings(enhanced);
  }, [commitSettings, renderMeta.inkBounds]);

  const enterCropMode = useCallback(() => {
    setCropDraft(normalizeCrop(latestSettingsRef.current.crop));
    setMode("crop");
  }, []);

  const cancelCropMode = useCallback(() => {
    setCropDraft(normalizeCrop(latestSettingsRef.current.crop));
    setMode("view");
  }, []);

  const confirmCropMode = useCallback(() => {
    const nextCrop = normalizeCrop(cropDraft);
    setMode("view");
    commitSettings({ ...latestSettingsRef.current, crop: nextCrop });
  }, [commitSettings, cropDraft]);

  const toggleEraserMode = useCallback(() => {
    if (mode === "erase") {
      setMode("view");
      return;
    }
    if (mode === "crop") {
      setCropDraft(normalizeCrop(latestSettingsRef.current.crop));
    }
    setMode("erase");
  }, [mode]);

  const handleCommitEraseStroke = useCallback(
    (stroke) => {
      commitSettings({
        ...latestSettingsRef.current,
        erase: [...latestSettingsRef.current.erase, stroke],
      });
    },
    [commitSettings]
  );

  const handleClearErase = useCallback(() => {
    if (latestSettingsRef.current.erase.length === 0) return;
    commitSettings({ ...latestSettingsRef.current, erase: [] });
  }, [commitSettings]);

  const handleRotateStep = useCallback(
    (delta) => {
      commitSettings({
        ...latestSettingsRef.current,
        rotation: normalizeRotation(latestSettingsRef.current.rotation + delta),
      });
    },
    [commitSettings]
  );

  const handleResetTransform = useCallback(() => {
    commitSettings({
      ...latestSettingsRef.current,
      scale: 100,
      offsetX: 0,
      offsetY: 0,
    });
  }, [commitSettings]);

  const handleZoomBy = useCallback((delta) => {
    setOriginalZoom((current) =>
      Math.round(clamp(current + delta, SIGNATURE_ZOOM_MIN, SIGNATURE_ZOOM_MAX) * 100) / 100
    );
  }, []);

  const handleReplaceFileSelected = useCallback(
    (event) => {
      const file = event.target.files?.[0] || null;
      event.target.value = "";
      if (!file) return;

      const error = validateSignatureUploadFile(file);
      if (error) {
        setReplaceError(error);
        return;
      }

      const nextId = nextSourceIdRef.current;
      nextSourceIdRef.current += 1;
      switchToSourceWithSettings(
        { id: nextId, file, dataUrl: "", url: "", fileName: file.name },
        createDefaultEditorSettings(DEFAULT_SIGNATURE_SETTINGS)
      );
    },
    [switchToSourceWithSettings]
  );

  const handleRetryLoad = useCallback(() => {
    blobCacheRef.current.delete(activeSource.id);
    setLoadError("");
    setRenderError("");
    setIsRendering(false);
    setReloadAttempt((value) => value + 1);
  }, [activeSource.id]);

  const handleConfirm = useCallback(async () => {
    if (
      confirmingRef.current ||
      !isReady ||
      !processorRef.current ||
      mode === "crop" ||
      renderMeta.empty ||
      hasBlockingError
    ) {
      return;
    }

    confirmingRef.current = true;
    setConfirming(true);
    setConfirmError("");

    if (renderDebounceRef.current) {
      clearTimeout(renderDebounceRef.current);
      renderDebounceRef.current = null;
    }

    const loopState = renderLoopRef.current;
    loopState.pending = null;
    const expectedLoadId = loadIdRef.current;

    try {
      await loopState.promise.catch(() => undefined);
      if (loopState.cancelled || expectedLoadId !== loadIdRef.current || !processorRef.current) {
        return;
      }

      const finalSettings = cloneSignatureSettings(
        latestSettingsRef.current,
        DEFAULT_SIGNATURE_SETTINGS
      );
      const exported = await processorRef.current.render(finalSettings, { exportPng: true });

      if (loopState.cancelled || expectedLoadId !== loadIdRef.current) {
        return;
      }

      if (exported?.empty || !exported?.blob || exported.blob.size === 0) {
        setConfirmError("La firma está vacía. Ajusta la sensibilidad, el recorte o el borrador.");
        return;
      }

      const fileName = buildExportSignatureFileName(
        activeSource.fileName || signerName || "firma"
      );
      const pngFile = new File([exported.blob], fileName, {
        type: "image/png",
        lastModified: Date.now(),
      });

      const sizeError = validateSignatureUploadFile(pngFile);
      if (sizeError) {
        setConfirmError(sizeError);
        return;
      }

      onConfirm(pngFile);
    } catch (error) {
      if (!loopState.cancelled) {
        console.error("No se pudo exportar la firma editada:", error);
        setConfirmError(error?.message || "No se pudo generar el PNG final de la firma.");
      }
    } finally {
      confirmingRef.current = false;
      if (!loopState.cancelled) {
        setConfirming(false);
      }
    }
  }, [
    activeSource.fileName,
    hasBlockingError,
    isReady,
    mode,
    onConfirm,
    renderMeta.empty,
    signerName,
  ]);

  // Foco inicial, bloqueo de scroll y restauración al cerrar.
  useEffect(() => {
    previouslyFocusedRef.current = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocusedRef.current?.focus?.();
    };
  }, []);

  // Atajos de teclado y focus trap accesible.
  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (confirmingRef.current) return;
        if (mode === "crop") cancelCropMode();
        else onCancel();
        return;
      }

      if (event.key === "Tab" && dialogRef.current) {
        const focusables = [...dialogRef.current.querySelectorAll(FOCUSABLE_SELECTOR)];
        if (focusables.length === 0) {
          event.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === dialogRef.current)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }

      const isMod = event.ctrlKey || event.metaKey;
      if (!isMod) return;
      const tag = document.activeElement?.tagName;
      const inputType = document.activeElement?.type;
      if (
        tag === "TEXTAREA" ||
        (tag === "INPUT" && (inputType === "text" || inputType === "number"))
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        handleRedo();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [cancelCropMode, handleRedo, handleUndo, mode, onCancel]);

  const controlsDisabled = !isReady || confirming;
  const isCropped = !isFullCrop(liveSettings.crop);
  const signerContext = [signerName?.trim(), signerRole?.trim()].filter(Boolean).join(" · ");

  const modalContent = (
    <div
      className="sig-ed-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !confirming) onCancel();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div
        ref={dialogRef}
        className="sig-ed-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="sig-ed-header">
          <div className="sig-ed-title-block">
            <h2 id={titleId}>Editor de firmas</h2>
            {signerContext && <p>{signerContext}</p>}
          </div>

          <div className="sig-ed-header-actions" role="toolbar" aria-label="Historial y archivo">
            <button
              type="button"
              className="sig-ed-btn"
              onClick={handleUndo}
              disabled={controlsDisabled || !canUndo}
              title="Deshacer (Ctrl+Z)"
            >
              <EditorIcon name="undo" />
              <span>Deshacer</span>
            </button>
            <button
              type="button"
              className="sig-ed-btn"
              onClick={handleRedo}
              disabled={controlsDisabled || !canRedo}
              title="Rehacer (Ctrl+Shift+Z)"
            >
              <EditorIcon name="redo" />
              <span>Rehacer</span>
            </button>
            <button
              type="button"
              className="sig-ed-btn"
              onClick={handleRestoreOriginal}
              disabled={controlsDisabled}
              title="Volver a la imagen original sin ajustes"
            >
              <EditorIcon name="restore" />
              <span>Restaurar original</span>
            </button>
            <button
              type="button"
              className="sig-ed-btn"
              onClick={handleResetDefaults}
              disabled={controlsDisabled}
              title="Restablecer a los valores predeterminados"
            >
              <EditorIcon name="reset" />
              <span>Restablecer ajustes</span>
            </button>
            <button
              type="button"
              className="sig-ed-btn"
              onClick={() => replaceInputRef.current?.click()}
              disabled={confirming}
            >
              <EditorIcon name="upload" />
              <span>Reemplazar imagen</span>
            </button>
            <input
              ref={replaceInputRef}
              type="file"
              hidden
              accept={SIGNATURE_EDITOR_ALLOWED_TYPES.join(",")}
              onChange={handleReplaceFileSelected}
            />
            <button
              type="button"
              className="sig-ed-icon-btn"
              onClick={onCancel}
              disabled={confirming}
              aria-label="Cerrar editor de firmas"
              title="Cerrar (Esc)"
            >
              <EditorIcon name="close" />
            </button>
          </div>
        </header>

        {replaceError && (
          <div className="sig-ed-banner is-error" role="alert">
            <EditorIcon name="warning" />
            <span>{replaceError}</span>
          </div>
        )}

        <div className="sig-ed-body">
          <div className="sig-ed-stage-column">
            <div className="sig-ed-stage-toolbar" role="toolbar" aria-label="Herramientas principales">
              <div className="sig-ed-tool-group" role="group" aria-label="Herramientas de firma">
                <button
                  type="button"
                  className="sig-ed-btn"
                  aria-pressed={mode === "crop"}
                  disabled={controlsDisabled}
                  onClick={mode === "crop" ? cancelCropMode : enterCropMode}
                >
                  <EditorIcon name="crop" />
                  <span>Recortar</span>
                </button>
                <button
                  type="button"
                  className="sig-ed-btn"
                  disabled={controlsDisabled || !hasInkBounds}
                  onClick={handleAutoCrop}
                >
                  <EditorIcon name="autoCrop" />
                  <span>Recorte automático</span>
                </button>
                <button
                  type="button"
                  className="sig-ed-btn"
                  aria-pressed={mode === "erase"}
                  disabled={controlsDisabled}
                  onClick={toggleEraserMode}
                >
                  <EditorIcon name="eraser" />
                  <span>Borrador</span>
                </button>
                <button
                  type="button"
                  className="sig-ed-btn is-accent"
                  disabled={controlsDisabled}
                  onClick={handleAutoEnhance}
                >
                  <EditorIcon name="spark" />
                  <span>Mejora automática</span>
                </button>
              </div>

              <div className="sig-ed-tool-group" role="group" aria-label="Fondo de vista previa">
                <span className="sig-ed-toolbar-label">Fondo:</span>
                {SIGNATURE_PREVIEW_BACKGROUNDS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    className={`sig-ed-bg-chip is-${bg.id}`}
                    aria-pressed={background === bg.id}
                    onClick={() => setBackground(bg.id)}
                  >
                    <i className={`sig-ed-bg-swatch is-${bg.id}`} aria-hidden="true" />
                    <span>{bg.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {mode === "crop" && (
              <div className="sig-ed-context-bar" role="region" aria-label="Recorte manual activo">
                <span className="sig-ed-context-copy">
                  <strong>Recorte manual</strong> · {formatEditorDimensions(croppedDims.width, croppedDims.height)}
                </span>
                <div className="sig-ed-context-actions">
                  <button
                    type="button"
                    className="sig-ed-btn"
                    onClick={() => setCropDraft({ ...FULL_CROP })}
                  >
                    Imagen completa
                  </button>
                  <button type="button" className="sig-ed-btn" onClick={cancelCropMode}>
                    Cancelar recorte
                  </button>
                  <button type="button" className="sig-ed-btn is-primary" onClick={confirmCropMode}>
                    <EditorIcon name="check" />
                    <span>Confirmar recorte</span>
                  </button>
                </div>
              </div>
            )}

            {mode === "erase" && (
              <div className="sig-ed-context-bar" role="region" aria-label="Borrador activo">
                <span className="sig-ed-context-copy">
                  <strong>Borrador</strong> · Traza sobre la imagen original
                </span>
                <div className="sig-ed-context-actions">
                  <label className="sig-ed-inline-range">
                    <span>Tamaño</span>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={brushSize}
                      aria-label="Tamaño del borrador"
                      onChange={(event) => setBrushSize(Number(event.target.value))}
                    />
                    <span className="sig-ed-brush-preview" aria-hidden="true">
                      <i
                        style={{
                          width: `${Math.max(6, Math.round(6 + (brushSize / 100) * 18))}px`,
                          height: `${Math.max(6, Math.round(6 + (brushSize / 100) * 18))}px`,
                        }}
                      />
                    </span>
                    <b>{brushSize}%</b>
                  </label>
                  <button
                    type="button"
                    className="sig-ed-btn"
                    onClick={handleClearErase}
                    disabled={liveSettings.erase.length === 0}
                  >
                    Limpiar borrado ({liveSettings.erase.length})
                  </button>
                  <button
                    type="button"
                    className="sig-ed-btn is-primary"
                    onClick={() => setMode("view")}
                  >
                    Terminar borrador
                  </button>
                </div>
              </div>
            )}

            <div className="sig-ed-comparison">
              <section className="sig-ed-pane" aria-label="Imagen original">
                <header className="sig-ed-pane-header">
                  <div>
                    <strong>Original</strong>
                    <small>
                      {sourceSize
                        ? formatEditorDimensions(sourceSize.width, sourceSize.height)
                        : isLoadingSource
                          ? "Cargando…"
                          : "—"}
                      {sourceBytes > 0 ? ` · ${formatEditorBytes(sourceBytes)}` : ""}
                    </small>
                  </div>
                  <div className="sig-ed-pane-zoom" role="group" aria-label="Zoom de imagen original">
                    <button
                      type="button"
                      className="sig-ed-mini-btn"
                      onClick={() => handleZoomBy(-SIGNATURE_ZOOM_STEP)}
                      disabled={controlsDisabled || originalZoom <= SIGNATURE_ZOOM_MIN}
                      aria-label="Alejar imagen original"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className="sig-ed-mini-btn"
                      onClick={() => setOriginalZoom(1)}
                      disabled={controlsDisabled}
                      aria-label="Restablecer zoom al 100 por ciento"
                    >
                      {Math.round(originalZoom * 100)}%
                    </button>
                    <button
                      type="button"
                      className="sig-ed-mini-btn"
                      onClick={() => handleZoomBy(SIGNATURE_ZOOM_STEP)}
                      disabled={controlsDisabled || originalZoom >= SIGNATURE_ZOOM_MAX}
                      aria-label="Acercar imagen original"
                    >
                      +
                    </button>
                  </div>
                </header>

                <div className="sig-ed-canvas-viewport is-original" data-mode={mode}>
                  {loadError ? (
                    <div className="sig-ed-state-box is-error" role="alert">
                      <EditorIcon name="warning" />
                      <p>{loadError}</p>
                      <div className="sig-ed-state-actions">
                        <button type="button" className="sig-ed-btn" onClick={handleRetryLoad}>
                          Reintentar carga
                        </button>
                        <button
                          type="button"
                          className="sig-ed-btn is-primary"
                          onClick={() => replaceInputRef.current?.click()}
                        >
                          Elegir otro archivo
                        </button>
                      </div>
                    </div>
                  ) : isLoadingSource || !sourcePreviewUrl ? (
                    <div className="sig-ed-state-box" role="status">
                      <span className="sig-ed-spinner" aria-hidden="true" />
                      <p>Cargando firma…</p>
                    </div>
                  ) : (
                    <div className="sig-ed-zoom-scroll">
                      <div
                        className="sig-ed-source-frame"
                        style={{ width: `${Math.round(originalZoom * 100)}%` }}
                      >
                        <img
                          src={sourcePreviewUrl}
                          alt="Imagen original de la firma"
                          draggable="false"
                          decoding="async"
                        />
                        {mode === "view" && isCropped && (
                          <div
                            className="sig-ed-crop-indicator"
                            aria-hidden="true"
                            style={{
                              left: `${liveSettings.crop.x * 100}%`,
                              top: `${liveSettings.crop.y * 100}%`,
                              width: `${liveSettings.crop.width * 100}%`,
                              height: `${liveSettings.crop.height * 100}%`,
                            }}
                          />
                        )}
                        {mode === "crop" && (
                          <CropOverlay
                            crop={cropDraft}
                            sourceSize={sourceSize}
                            onChange={setCropDraft}
                          />
                        )}
                        {mode === "erase" && (
                          <EraserOverlay
                            strokes={liveSettings.erase}
                            brushSize={brushSize}
                            onCommitStroke={handleCommitEraseStroke}
                          />
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </section>

              <section className="sig-ed-pane" aria-label="Firma procesada">
                <header className="sig-ed-pane-header">
                  <div>
                    <strong>Procesada</strong>
                    <small>{outputSummary}</small>
                  </div>
                  <span className="sig-ed-status-pill" data-busy={isRendering} role="status">
                    {isRendering ? "Actualizando…" : isReady ? "Lista" : "Cargando…"}
                  </span>
                </header>

                <div
                  className={`sig-ed-canvas-viewport is-processed is-bg-${background}`}
                  data-empty={renderMeta.empty}
                >
                  {renderError ? (
                    <div className="sig-ed-state-box is-error" role="alert">
                      <EditorIcon name="warning" />
                      <p>{renderError}</p>
                    </div>
                  ) : !processedPreviewUrl ? (
                    <div className="sig-ed-state-box" role="status">
                      <span className="sig-ed-spinner" aria-hidden="true" />
                      <p>{isLoadingSource ? "Cargando…" : "Procesando…"}</p>
                    </div>
                  ) : (
                    <div className="sig-ed-processed-stage">
                      <img
                        src={processedPreviewUrl}
                        alt="Vista previa procesada de la firma"
                        draggable="false"
                        decoding="async"
                      />
                      {renderMeta.empty && (
                        <div className="sig-ed-empty-overlay" role="status">
                          Sin tinta visible
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </div>

            <div className="sig-ed-info-strip">
              <div className="sig-ed-meta-chips" aria-label="Información de resolución">
                <span>
                  <b>Original:</b> {formatEditorDimensions(sourceSize?.width, sourceSize?.height)}
                </span>
                <span>
                  <b>Recorte:</b> {formatEditorDimensions(croppedDims.width, croppedDims.height)}
                </span>
                <span>
                  <b>Salida:</b> {outputSummary}
                </span>
                <span>
                  <b>Rotación:</b> {liveSettings.rotation}°
                </span>
                <span>
                  <b>Escala:</b> {liveSettings.scale}%
                </span>
                {liveSettings.erase.length > 0 && (
                  <span>
                    <b>Trazos borrados:</b> {liveSettings.erase.length}
                  </span>
                )}
              </div>

              {renderMeta.lowResolution && (
                <div className="sig-ed-banner is-warning" role="status">
                  <EditorIcon name="warning" />
                  <span>
                    Resolución baja: la firma podría imprimirse poco nítida. Reduce el recorte o carga una imagen mayor.
                  </span>
                </div>
              )}

              {renderMeta.empty && isReady && (
                <div className="sig-ed-banner is-error" role="alert">
                  <EditorIcon name="warning" />
                  <span>
                    No se detecta tinta visible. Reduce la sensibilidad, revisa el recorte o limpia el borrador.
                  </span>
                </div>
              )}
            </div>

            <PrintPreviewSample
              previewUrl={processedPreviewUrl}
              signerName={signerName}
              signerRole={signerRole}
              empty={renderMeta.empty}
              outputWidth={liveSettings.outputWidth}
              outputHeight={liveSettings.outputHeight}
              darkSurface={background === "dark"}
            />
          </div>

          <aside className="sig-ed-controls-column" aria-label="Controles de ajuste">
            <section className="sig-ed-card">
              <h3>Limpieza y tinta</h3>
              <label className="sig-ed-toggle-row">
                <input
                  type="checkbox"
                  checked={liveSettings.removeBackground}
                  disabled={controlsDisabled}
                  onChange={(event) =>
                    commitSettings({
                      ...latestSettingsRef.current,
                      removeBackground: event.target.checked,
                    })
                  }
                />
                <span>Quitar fondo</span>
              </label>

              <RangeControl
                id={`${controlPrefix}-sensitivity`}
                label="Sensibilidad"
                value={liveSettings.sensitivity}
                min={0}
                max={100}
                disabled={controlsDisabled || !liveSettings.removeBackground}
                defaultValue={initialDefaults.sensitivity}
                onChange={(value) => updateLiveField("sensitivity", value)}
                onCommit={(value) => commitLiveSlider("sensitivity", value)}
              />
              <RangeControl
                id={`${controlPrefix}-intensity`}
                label="Intensidad de tinta"
                value={liveSettings.intensity}
                min={0}
                max={100}
                disabled={controlsDisabled}
                defaultValue={initialDefaults.intensity}
                onChange={(value) => updateLiveField("intensity", value)}
                onCommit={(value) => commitLiveSlider("intensity", value)}
              />

              <div className="sig-ed-subfield">
                <span className="sig-ed-subfield-label">Color de tinta</span>
                <div className="sig-ed-color-grid" role="group" aria-label="Color de tinta">
                  {SIGNATURE_INK_COLORS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`sig-ed-color-btn is-${item.id}`}
                      aria-pressed={liveSettings.inkColor === item.id}
                      disabled={controlsDisabled}
                      onClick={() => handleSelectInkColor(item.id)}
                    >
                      <i className={`sig-ed-ink-dot is-${item.id}`} aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className="sig-ed-color-btn is-custom"
                    aria-pressed={isCustomInkColor}
                    disabled={controlsDisabled}
                    onClick={() => handleSelectInkColor(activeCustomColor)}
                  >
                    <i
                      className="sig-ed-ink-dot is-custom"
                      style={{ backgroundColor: activeCustomColor }}
                      aria-hidden="true"
                    />
                    <span>Personalizado</span>
                  </button>
                </div>

                <div className="sig-ed-custom-color-row" data-active={isCustomInkColor}>
                  <input
                    id={`${controlPrefix}-ink-picker`}
                    type="color"
                    className="sig-ed-color-picker"
                    value={activeCustomColor}
                    disabled={controlsDisabled}
                    aria-label="Selector de color de tinta"
                    onChange={(event) => {
                      const color = event.target.value;
                      setLastCustomInkColor(color);
                      setHexDraft(color);
                      setHexError("");
                      updateLiveField("inkColor", color);
                    }}
                    onBlur={() => commitLiveSlider("inkColor")}
                  />
                  <label className="sig-ed-sr-only" htmlFor={`${controlPrefix}-ink-hex`}>
                    Código hex
                  </label>
                  <input
                    id={`${controlPrefix}-ink-hex`}
                    type="text"
                    className="sig-ed-text-input is-hex"
                    value={hexDraft}
                    maxLength={9}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="#1d4ed8"
                    disabled={controlsDisabled}
                    aria-invalid={Boolean(hexError)}
                    aria-describedby={hexError ? `${controlPrefix}-ink-hex-error` : undefined}
                    onChange={(event) => handleHexChange(event.target.value)}
                    onPaste={(event) => {
                      const parsed = parseHexColorInput(event.clipboardData?.getData("text") || "");
                      if (!parsed) return;
                      event.preventDefault();
                      handleHexCommit(parsed);
                    }}
                    onBlur={(event) => {
                      if (isCustomInkColor || event.target.value.trim() !== activeCustomColor) {
                        handleHexCommit(event.target.value);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        handleHexCommit(event.currentTarget.value);
                      }
                    }}
                  />
                </div>

                {hexError && (
                  <p id={`${controlPrefix}-ink-hex-error`} className="sig-ed-field-error" role="alert">
                    {hexError}
                  </p>
                )}

                {isLightInk && background !== "dark" && (
                  <div className="sig-ed-inline-hint" role="status">
                    <span>Tinta clara.</span>
                    <button
                      type="button"
                      className="sig-ed-mini-btn"
                      onClick={() => setBackground("dark")}
                    >
                      Fondo oscuro
                    </button>
                  </div>
                )}
              </div>
            </section>

            <section className="sig-ed-card">
              <h3>Rotación</h3>
              <div className="sig-ed-quick-row">
                <button
                  type="button"
                  className="sig-ed-btn"
                  disabled={controlsDisabled}
                  aria-label="Girar 90 grados a la izquierda"
                  onClick={() => handleRotateStep(-90)}
                >
                  <EditorIcon name="rotateLeft" />
                  <span>−90°</span>
                </button>
                <button
                  type="button"
                  className="sig-ed-btn"
                  disabled={controlsDisabled || liveSettings.rotation === 0}
                  aria-label="Restablecer rotación a 0 grados"
                  onClick={() => commitSettings({ ...latestSettingsRef.current, rotation: 0 })}
                >
                  0°
                </button>
                <button
                  type="button"
                  className="sig-ed-btn"
                  disabled={controlsDisabled}
                  aria-label="Girar 90 grados a la derecha"
                  onClick={() => handleRotateStep(90)}
                >
                  <EditorIcon name="rotateRight" />
                  <span>+90°</span>
                </button>
              </div>
              <RangeControl
                id={`${controlPrefix}-rotation`}
                label="Ángulo"
                value={liveSettings.rotation}
                min={-180}
                max={180}
                step={1}
                unit="°"
                signed
                disabled={controlsDisabled}
                defaultValue={0}
                onChange={(value) => updateLiveField("rotation", value)}
                onCommit={(value) => commitLiveSlider("rotation", value)}
              />
            </section>

            <details className="sig-ed-details">
              <summary>Ajustes avanzados</summary>
              <div className="sig-ed-details-body">
                <RangeControl
                  id={`${controlPrefix}-brightness`}
                  label="Brillo"
                  value={liveSettings.brightness}
                  min={-100}
                  max={100}
                  signed
                  disabled={controlsDisabled}
                  defaultValue={initialDefaults.brightness}
                  onChange={(value) => updateLiveField("brightness", value)}
                  onCommit={(value) => commitLiveSlider("brightness", value)}
                />
                <RangeControl
                  id={`${controlPrefix}-contrast`}
                  label="Contraste"
                  value={liveSettings.contrast}
                  min={-100}
                  max={100}
                  signed
                  disabled={controlsDisabled}
                  defaultValue={initialDefaults.contrast}
                  onChange={(value) => updateLiveField("contrast", value)}
                  onCommit={(value) => commitLiveSlider("contrast", value)}
                />
                <RangeControl
                  id={`${controlPrefix}-noise`}
                  label="Reducción de ruido"
                  value={liveSettings.noise}
                  min={0}
                  max={100}
                  disabled={controlsDisabled}
                  defaultValue={initialDefaults.noise}
                  onChange={(value) => updateLiveField("noise", value)}
                  onCommit={(value) => commitLiveSlider("noise", value)}
                />
              </div>
            </details>

            <details className="sig-ed-details">
              <summary>
                <span className="sig-ed-summary-title">
                  <span>Tamaño y posición</span>
                  <small
                    className="sig-ed-summary-meta"
                    data-invalid={hasInvalidDimensions}
                  >
                    {hasInvalidDimensions
                      ? "Medida inválida"
                      : `${liveSettings.outputWidth}×${liveSettings.outputHeight}`}
                  </small>
                </span>
              </summary>
              <div className="sig-ed-details-body">
                <div className="sig-ed-dims-section">
                  <div className="sig-ed-dims-head">
                    <span className="sig-ed-subfield-label">Salida PNG</span>
                    <small className="sig-ed-dims-ratio">
                      {formatAspectRatio(liveSettings.outputWidth, liveSettings.outputHeight)}
                    </small>
                  </div>
                  <div className="sig-ed-dims-grid">
                    <div className="sig-ed-dim-field">
                      <label htmlFor={`${controlPrefix}-output-width`}>Ancho (px)</label>
                      <input
                        id={`${controlPrefix}-output-width`}
                        type="text"
                        inputMode="numeric"
                        className="sig-ed-text-input"
                        value={widthDraft}
                        disabled={controlsDisabled}
                        aria-invalid={Boolean(dimValidation.widthError || dimValidation.totalError)}
                        aria-describedby={
                          hasInvalidDimensions ? `${controlPrefix}-dims-error` : undefined
                        }
                        onChange={(event) => handleDimensionChange("width", event.target.value)}
                        onBlur={handleDimensionCommit}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            handleDimensionCommit();
                          }
                        }}
                      />
                    </div>
                    <div className="sig-ed-dim-field">
                      <label htmlFor={`${controlPrefix}-output-height`}>Alto (px)</label>
                      <input
                        id={`${controlPrefix}-output-height`}
                        type="text"
                        inputMode="numeric"
                        className="sig-ed-text-input"
                        value={heightDraft}
                        disabled={controlsDisabled}
                        aria-invalid={Boolean(dimValidation.heightError || dimValidation.totalError)}
                        aria-describedby={
                          hasInvalidDimensions ? `${controlPrefix}-dims-error` : undefined
                        }
                        onChange={(event) => handleDimensionChange("height", event.target.value)}
                        onBlur={handleDimensionCommit}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            handleDimensionCommit();
                          }
                        }}
                      />
                    </div>
                  </div>
                  {hasInvalidDimensions ? (
                    <p
                      id={`${controlPrefix}-dims-error`}
                      className="sig-ed-field-error"
                      role="alert"
                    >
                      {dimValidation.error}
                    </p>
                  ) : (
                    <p className="sig-ed-dims-hint">
                      1–{SIGNATURE_MAX_OUTPUT_SIDE} px por lado · máx. 8 M px
                    </p>
                  )}
                  <button
                    type="button"
                    className="sig-ed-btn"
                    disabled={controlsDisabled || isStandardDims}
                    onClick={handleResetStandardDimensions}
                  >
                    Restablecer a estándar (2000×1000)
                  </button>
                </div>

                <hr className="sig-ed-divider" />

                <RangeControl
                  id={`${controlPrefix}-scale`}
                  label="Escala"
                  value={liveSettings.scale}
                  min={25}
                  max={200}
                  disabled={controlsDisabled}
                  defaultValue={100}
                  onChange={(value) => updateLiveField("scale", value)}
                  onCommit={(value) => commitLiveSlider("scale", value)}
                />
                <RangeControl
                  id={`${controlPrefix}-offset-x`}
                  label="Posición horizontal"
                  value={liveSettings.offsetX}
                  min={-100}
                  max={100}
                  signed
                  disabled={controlsDisabled}
                  defaultValue={0}
                  onChange={(value) => updateLiveField("offsetX", value)}
                  onCommit={(value) => commitLiveSlider("offsetX", value)}
                />
                <RangeControl
                  id={`${controlPrefix}-offset-y`}
                  label="Posición vertical"
                  value={liveSettings.offsetY}
                  min={-100}
                  max={100}
                  signed
                  disabled={controlsDisabled}
                  defaultValue={0}
                  onChange={(value) => updateLiveField("offsetY", value)}
                  onCommit={(value) => commitLiveSlider("offsetY", value)}
                />
                <button
                  type="button"
                  className="sig-ed-btn"
                  disabled={
                    controlsDisabled ||
                    (liveSettings.scale === 100 &&
                      liveSettings.offsetX === 0 &&
                      liveSettings.offsetY === 0)
                  }
                  onClick={handleResetTransform}
                >
                  Restablecer escala y posición
                </button>
              </div>
            </details>
          </aside>
        </div>

        <footer className="sig-ed-footer">
          <div className="sig-ed-footer-note">
            {confirmError ? (
              <span className="sig-ed-footer-error" role="alert">
                <EditorIcon name="warning" />
                {confirmError}
              </span>
            ) : hasInvalidDimensions ? (
              <span className="sig-ed-footer-error" role="alert">
                <EditorIcon name="warning" />
                {dimValidation.error}
              </span>
            ) : hasInvalidCustomHex ? (
              <span className="sig-ed-footer-error" role="alert">
                <EditorIcon name="warning" />
                {hexError}
              </span>
            ) : mode === "crop" ? (
              <span>Confirma o cancela el recorte antes de aplicar la firma.</span>
            ) : (
              <span>Edición local; se sube al guardar el firmante.</span>
            )}
          </div>
          <div className="sig-ed-footer-actions">
            <button type="button" className="sig-ed-btn" onClick={onCancel} disabled={confirming}>
              Cancelar
            </button>
            <button
              type="button"
              className="sig-ed-btn is-primary"
              onClick={handleConfirm}
              disabled={
                controlsDisabled ||
                mode === "crop" ||
                renderMeta.empty ||
                hasBlockingError
              }
            >
              <EditorIcon name="check" />
              <span>{confirming ? "Exportando PNG…" : "Aplicar firma"}</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
}
