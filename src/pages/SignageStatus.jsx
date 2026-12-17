import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../services/firebase";

export default function SignageStatus() {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    httpsCallable(functions, "signageStatusList")({}).then(({ data }) => {
      if (active) setResult({ data, checkedAt: Date.now() });
    }).catch((error) => {
      if (active) setResult({ error: error.message || "No se pudo consultar el estado de las pantallas." });
    });
    return () => { active = false; };
  }, [revision]);

  return (
    <section className="visual-panel">
      <h1>Estado de pantallas</h1>
      <button type="button" className="visual-outline-button" onClick={() => { setResult(null); setRevision(value => value + 1); }}>
        Actualizar estado
      </button>
      {!result && <p role="status">Consultando pantallas…</p>}
      {result?.error && <p role="alert">{result.error}</p>}
      {result?.data?.truncated && <p>Se muestran hasta 500 pantallas.</p>}
      {result?.data?.devices?.length === 0 && <p>Sin pantallas registradas.</p>}
      {result?.data?.devices?.length > 0 && (
        <div className="visual-table-wrap">
          <table className="visual-table">
            <thead><tr><th>Pantalla</th><th>Plantel</th><th>Estado</th><th>Último contacto</th></tr></thead>
            <tbody>
              {result.data.devices.map(device => (
                <tr key={device.id}>
                  <td>{device.name}</td><td>{device.plantel || "—"}</td>
                  <td>{!device.active ? "Desactivada" : result.checkedAt - device.lastSeenAt < 120000 ? "En línea" : "Sin conexión"}</td>
                  <td>{device.lastSeenAt > 0 ? new Date(device.lastSeenAt).toLocaleString("es-MX") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
