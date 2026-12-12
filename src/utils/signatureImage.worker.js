import { browserCodec, createSignatureEngine } from "./signatureImageEngine.js";

const engine = createSignatureEngine(browserCodec);

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === "load") {
      self.postMessage({ id, ok: true, result: await engine.load(new Uint8Array(data.bytes)) });
    } else if (type === "render") {
      const result = await engine.render(data.settings, { exportPng: data.exportPng });
      self.postMessage({ id, ok: true, result });
    } else if (type === "dispose") {
      engine.dispose();
      self.postMessage({ id, ok: true, result: null });
    }
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: { code: error?.code || "error", message: error?.message || "No se pudo procesar la firma." },
    });
  }
};
