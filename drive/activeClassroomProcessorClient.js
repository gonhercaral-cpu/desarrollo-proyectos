const { HttpsError } = require("firebase-functions/v2/https");
const { descriptor } = require("./activeClassroomFiles");
const { processingTargetPath, rasterTargetPath, PPTX_PROCESSOR_VERSION, sourceTooLargeError } = require("./activeClassroomProcessingModel");
const { validateAnimationPlan, prepareAnimationUploads, attachConvertedAnimations } = require("./activeClassroomAnimations");

function reusableSlides(plan, previous, edited, animationPlan) {
  if (!previous?.pages || previous.pages.length !== plan.slides.length || !edited?.length || edited.length === plan.slides.length || plan.selectiveRaster !== true) return null;
  const selected = new Set(edited);
  let offset = 0;
  for (const slide of plan.slides) {
    const page = previous.pages[slide.index];
    const states = [page, ...(page?.builds || [])];
    const revision = page?.rasterRevision || previous.revision;
    if (states.length !== slide.steps.length + 1 || states.some((state, index) => state?.download?.path !== rasterTargetPath(revision, offset + index))) return null;
    offset += states.length;
    if (selected.has(slide.index)) continue;
    const images = animationPlan.find(item => item.slideIndex === slide.index)?.images || [];
    const saved = page.animation?.images || [];
    if (images.length !== saved.length || images.some((image, index) => image.sha256 !== saved[index].download.checksums.sha256)) return null;
  }
  return selected;
}

// 200 slides x (50 builds + the base state): a structural bound, not a quota on animation states.
const MAX_RASTER_STATES = 200 * 51;
// Production measurements succeeded at 65 and timed out at 104 states in one request.
const BATCH_STATES = 51; // Fits the maximum existing slide (base plus 50 reveals).
const BATCH_ATTEMPTS = 3;
const CALL_BUDGET_MS = 500000; // processActiveClassroomDocument runs for at most 540 s
const MIN_BATCH_MS = 20000;

// Whole slides grouped in order up to BATCH_STATES states each (a slide is never split).
function batchSlides(slides, indexes, contiguous = false) {
  const batches = [];
  let current = []; let count = 0;
  for (const index of indexes) {
    const size = slides[index].steps.length + 1;
    if (current.length && (count + size > BATCH_STATES || (contiguous && current.at(-1) + 1 !== index))) { batches.push(current); current = []; count = 0; }
    current.push(index); count += size;
  }
  if (current.length) batches.push(current);
  return batches;
}

// Network failures, 5xx, 429 and processor timeouts may succeed on another attempt; validation errors never do.
function transientBatchError(error) {
  if (error instanceof HttpsError) return false;
  const status = error?.response?.status;
  return !status || status >= 500 || status === 429 || (status === 422 && error.response.data?.error === "conversion-timeout");
}

function createProcessorClient({ bucket, getUrl, getClient, clock = Date.now, retryWait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  async function send(data, { onStage = async () => {}, onProgress = async () => {}, slideIndex, preview = false, previous, editedSlides } = {}) {
    // The processor's request validation rejects originals above its cap (HTTP 422) before it downloads anything;
    // the snapshot itself was already downloaded upstream by Functions. Check the measured size first so
    // no capability is signed and no processor call is made.
    const tooLarge = sourceTooLargeError(data.original?.sizeBytes);
    if (tooLarge) throw tooLarge;
    const url = getUrl();
    if (!/^https:\/\/[a-zA-Z0-9-]+\.(?:[a-z0-9-]+\.)?run\.app$/.test(url)) throw new HttpsError("failed-precondition", "Configura el procesador privado de documentos antes de continuar.");
    await onStage("processor-auth");
    const client = await getClient(url);
    const path = processingTargetPath(data.revision); const target = bucket.file(path);
    const startedAt = clock();
    const expires = startedAt + 10 * 60 * 1000;
    await onStage("storage-sign");
    // Capabilities stay inside the private backend. Converter has no cloud data roles.
    const [sourceUrl] = await bucket.file(data.original.path).getSignedUrl({ version: "v4", action: "read", expires, queryParams: { generation: data.original.generation } });
    if (data.studioMedia && Object.keys(data.studioMedia).length) {
      const studioMedia = Object.fromEntries(await Promise.all(Object.entries(data.studioMedia).map(async ([id, file]) => {
        const [url] = await bucket.file(file.path).getSignedUrl({ version: "v4", action: "read", expires, queryParams: { generation: file.generation } });
        return [id, { file, url }];
      })));
      data = { ...data, studioMedia };
    }
    if (preview) {
      const { data: result } = await client.request({ url: `${url}/studio/preview`, method: "POST", data: { ...data, sourceUrl, slideIndex }, timeout: 90000 });
      if (typeof result?.png !== "string" || result.png.length > 4 * 1024 * 1024 || !result.png.startsWith("iVBORw0KGgo")) throw new HttpsError("data-loss", "Vista previa del procesador inválida.");
      return result;
    }
    const [uploadUrl] = await target.getSignedUrl({ version: "v4", action: "write", expires, contentType: "application/pdf", extensionHeaders: { "x-goog-if-generation-match": "0" } });
    if (slideIndex !== undefined) {
      const response = await client.request({ url: `${url}/studio/inspect`, method: "POST", data: { ...data, sourceUrl, uploadUrl, slideIndex }, timeout: 90000 });
      return response.data;
    }
    if (data.processorVersion === PPTX_PROCESSOR_VERSION) {
      const request = { ...data, sourceUrl, uploadUrl };
      await onStage("planning");
      const plan = (await client.request({ url: `${url}/plan`, method: "POST", data: request, timeout: 90000 })).data;
      if (!Array.isArray(plan?.slides) || !plan.slides.length || plan.slides.length > 200 || !Number.isInteger(plan.stateCount) || plan.stateCount > MAX_RASTER_STATES || plan.stateCount !== plan.slides.reduce((count, slide, index) => count + (slide.index === index && Array.isArray(slide.steps) && slide.steps.length <= 50 ? slide.steps.length + 1 : NaN), 0)) throw new HttpsError("data-loss", "Plan PPTX inválido.");
      let animationPlan = [];
      try {
        animationPlan = validateAnimationPlan(plan.animationPlan, plan.slides);
      } catch { /* An optional enhancement cannot prevent a complete static import. */ }
      const selective = reusableSlides(plan, previous, editedSlides, animationPlan);
      if (selective) animationPlan = animationPlan.filter(item => selective.has(item.slideIndex));
      let running = 0;
      const firstState = plan.slides.map(slide => { const start = running; running += slide.steps.length + 1; return start; });
      const wanted = plan.slides.filter(slide => !selective || selective.has(slide.index)).map(slide => slide.index);
      const batches = batchSlides(plan.slides, wanted, plan.selectiveSafe === false);
      const deadline = startedAt + CALL_BUDGET_MS;
      // States are rendered a batch of whole slides at a time: nothing is truncated or turned static, and
      // each batch is verified and retried on its own. The processor request carries global state indexes.
      const renderBatch = async (indexes) => {
        const files = new Map();
        for (const index of indexes) for (let step = 0; step <= plan.slides[index].steps.length; step++) files.set(firstState[index] + step, bucket.file(rasterTargetPath(data.revision, firstState[index] + step)));
        const slideSet = new Set(indexes);
        const batchAnimations = animationPlan.filter(item => slideSet.has(item.slideIndex));
        let uploads = { targets: [], uploads: [] };
        try {
          const remaining = deadline - clock();
          if (remaining < MIN_BATCH_MS) throw new HttpsError("deadline-exceeded", "La presentación necesita más tiempo del permitido en una sola conversión. Divídela en partes más pequeñas.");
          const stateUploadUrls = Array(plan.stateCount).fill(null);
          await Promise.all([...files].map(async ([index, file]) => { stateUploadUrls[index] = (await file.getSignedUrl({ version: "v4", action: "write", expires, contentType: "image/png", extensionHeaders: { "x-goog-if-generation-match": "0" } }))[0]; }));
          try { uploads = await prepareAnimationUploads(bucket, data.revision, batchAnimations); }
          catch { uploads = { targets: [], uploads: [] }; }
          const whole = indexes.length === plan.slides.length;
          const result = (await client.request({ url: `${url}/convert`, method: "POST", data: { ...request, stateUploadUrls, ...(whole ? {} : { studioRenderSlides: indexes }), ...(uploads.uploads.length ? { animationUploadUrls: uploads.uploads } : {}) }, timeout: Math.min(420000, remaining) })).data;
          if (result.revision !== data.revision || result.processorVersion !== PPTX_PROCESSOR_VERSION || result.pageCount !== plan.slides.length || JSON.stringify(result.slides) !== JSON.stringify(plan.slides) || !Array.isArray(result.states) || result.states.length !== plan.stateCount) throw new HttpsError("data-loss", "Estados PPTX inválidos.");
          const verified = new Map();
          for (const [index, state] of result.states.entries()) {
            const file = files.get(index);
            if (!file && state === null) continue;
            if (!file || !state || !/^[a-f0-9]{64}$/.test(state.sha256 || "") || !Number.isSafeInteger(state.sizeBytes) || state.sizeBytes < 24 || state.sizeBytes > 250 * 1024 * 1024 || !Number.isInteger(state.width) || state.width < 1 || state.width > 1600 || !Number.isInteger(state.height) || state.height < 1 || state.height > 1600) throw new HttpsError("data-loss", "Integridad PNG inválida.");
            await file.setMetadata({ cacheControl: "private, no-store", metadata: { sha256: state.sha256, deliveredName: `estado-${index}.png`, capturedAt: new Date(clock()).toISOString(), processingRevision: data.revision } });
            const [metadata] = await file.getMetadata();
            if (metadata.contentType !== "image/png" || Number(metadata.size) !== state.sizeBytes) throw new HttpsError("data-loss", "PNG incompleto.");
            verified.set(index, { download: descriptor(rasterTargetPath(data.revision, index), metadata), width: state.width, height: state.height });
          }
          if (verified.size !== files.size) throw new HttpsError("data-loss", "Estados PPTX incompletos.");
          return { states: verified, files: [...files.values()], animations: Array.isArray(result.animations) ? result.animations : [], animationTargets: uploads.targets };
        } catch (error) {
          await Promise.allSettled([...files.values(), ...uploads.targets].map(file => file.delete({ ignoreNotFound: true })));
          throw error;
        }
      };
      const rendered = new Map();
      const written = [];
      const animationTargets = [];
      const convertedAnimations = [];
      const total = wanted.reduce((count, index) => count + plan.slides[index].steps.length + 1, 0);
      const report = (retrying = false) => onProgress({ done: rendered.size, total, retrying });
      const renderWithRetry = async (indexes) => {
        for (let attempt = 1; ; attempt++) {
          let batch;
          try { batch = await renderBatch(indexes); }
          catch (error) {
            if (!transientBatchError(error)) throw error;
            const timedOut = error.response?.data?.error === "conversion-timeout";
            if (timedOut && indexes.length > 1) {
              await report(true);
              const middle = Math.ceil(indexes.length / 2);
              await renderWithRetry(indexes.slice(0, middle));
              await renderWithRetry(indexes.slice(middle));
              return;
            }
            if (attempt >= BATCH_ATTEMPTS) throw error;
            await report(true);
            // Allow a transient service or quota failure to recover before submitting again.
            await retryWait(500 * 2 ** (attempt - 1));
            continue;
          }
          for (const [index, state] of batch.states) rendered.set(index, state);
          written.push(...batch.files);
          animationTargets.push(...batch.animationTargets);
          convertedAnimations.push(...batch.animations);
          await report();
          return;
        }
      };
      let complete = false;
      try {
        await onStage("converting");
        await report();
        for (const indexes of batches) await renderWithRetry(indexes);
        await onStage("verifying");
        // Ordered, complete output: every wanted state exists exactly once and nothing else does.
        const states = Array.from({ length: plan.stateCount }, (_unused, index) => rendered.get(index) || null);
        for (const slide of plan.slides) for (let step = 0; step <= slide.steps.length; step++) {
          const present = states[firstState[slide.index] + step] !== null;
          if (present !== (!selective || selective.has(slide.index))) throw new HttpsError("data-loss", "Estados PPTX incompletos.");
        }
        let offset = 0;
        const pages = plan.slides.map((slide, index) => {
          if (selective && !selective.has(index)) {
            offset += slide.steps.length + 1;
            const saved = previous.pages[index];
            return { ...saved, rasterRevision: saved.rasterRevision || previous.revision };
          }
          const base = states[offset++];
          const builds = slide.steps.map((_step, buildIndex) => ({ order: buildIndex + 1, ...states[offset++] }));
          return { pageObjectId: `pptx-${index}`, index, ...base, builds, warnings: slide.warnings, storagePath: base.download.path, size: base.download.sizeBytes, sha256: base.download.checksums.sha256 };
        });
        try { await attachConvertedAnimations(bucket, data.revision, pages, animationPlan, convertedAnimations); }
        catch {
          for (const page of pages) if (!page.rasterRevision) { delete page.animation; page.warnings = [...(page.warnings || []), "gif-static-fallback"]; }
        }
        const candidates = new Set((Array.isArray(plan.animationPlan) ? plan.animationPlan : []).map(item => item?.slideIndex));
        for (const [index, page] of pages.entries()) if (!page.rasterRevision && candidates.has(index) && !page.animation) page.warnings = [...new Set([...(page.warnings || []), "gif-static-fallback"])];
        const retained = new Set(pages.flatMap(page => page.animation ? [page.animation.background.download.path, ...page.animation.images.map(image => image.download.path)] : []));
        await Promise.allSettled(animationTargets.filter(file => !retained.has(file.name)).map(file => file.delete({ ignoreNotFound: true })));
        complete = true;
        return { processorVersion: PPTX_PROCESSOR_VERSION, revision: data.revision, pageCount: pages.length, pages, download: pages[0].download };
      } finally {
        if (!complete) await Promise.allSettled([...written, ...animationTargets].map(file => file.delete({ ignoreNotFound: true })));
      }
    }
    await onStage("converting");
    const response = await client.request({ url: `${url}/convert`, method: "POST", data: { ...data, sourceUrl, uploadUrl }, timeout: 420000 });
    await onStage("verifying");
    const result = response.data;
    if (!/^[a-f0-9]{64}$/.test(result?.sha256 || "") || result.revision !== data.revision || result.processorVersion !== data.processorVersion || !Number.isInteger(result.pageCount) || result.pageCount < 1 || result.pageCount > 200 || !Number.isSafeInteger(result.sizeBytes) || result.sizeBytes < 5 || result.sizeBytes > 250 * 1024 * 1024) throw new HttpsError("data-loss", "Resultado del procesador inválido.");
    await target.setMetadata({ cacheControl: "private, no-store", metadata: { sha256: result.sha256, deliveredName: `${data.original.name.replace(/\.[^.]+$/, "").slice(0, 140)}.pdf`, capturedAt: new Date(clock()).toISOString(), processingRevision: data.revision, pageCount: String(result.pageCount) } });
    const [metadata] = await target.getMetadata();
    if (Number(metadata.size) !== result.sizeBytes) throw new HttpsError("data-loss", "Tamaño del PDF procesado inválido.");
    return { ...result, download: descriptor(path, metadata) };
  }
  send.inspect = async (original, slideIndex) => send(
    { original, revision: require("node:crypto").randomUUID(), processorVersion: PPTX_PROCESSOR_VERSION, extension: "pptx" },
    { slideIndex },
  );
  send.preview = async (original, slideIndex, edits, { hideId, studioMedia } = {}) => send(
    { original, revision: require("node:crypto").randomUUID(), processorVersion: PPTX_PROCESSOR_VERSION, extension: "pptx", ...(edits.length ? { studioEdits: edits, studioMedia } : {}), ...(hideId ? { hideId } : {}) },
    { slideIndex, preview: true },
  );
  return send;
}
module.exports = { createProcessorClient, reusableSlides, batchSlides, transientBatchError, MAX_RASTER_STATES };
