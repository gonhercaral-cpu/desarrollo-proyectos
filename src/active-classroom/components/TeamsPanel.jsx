import { ClassroomMetrics, ClassroomInspector, ActionMenu } from "./ConsoleLayout";
import ActiveClassroomIcon from "./ActiveClassroomIcon";
import { canClassroom } from "../utils/permissions";
import { useEffect, useState } from "react";
import { deviceService } from "../services/deviceService";

const UNASSIGNED = "__unassigned";
const ONLINE_WINDOW = 6 * 60 * 1000;
function dateTime(value) {
  return value ? new Date(value).toLocaleString("es-MX") : "Sin registro";
}
function activationCode(value) {
  return value ? `${value.slice(0, 5)}-${value.slice(5)}` : "Sin código";
}
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

export default function TeamsPanel({ profile, api = deviceService, enrollRequest = 0, refreshRequest = 0 }) {
  const canManage = canClassroom(profile, "manageDevices");
  const [observedAt, setObservedAt] = useState(() => Date.now());
  const [devices, setDevices] = useState([]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [revision, setRevision] = useState(0);
  const [renaming, setRenaming] = useState(null);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [branchFilter, setBranchFilter] = useState("all");
  const [versionFilter, setVersionFilter] = useState("all");
  const [sort, setSort] = useState("seen");
  const [view, setView] = useState("table");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [enroll, setEnroll] = useState(false);
  const [activationNames, setActivationNames] = useState({});
  const [locationDraft, setLocationDraft] = useState(null);
  // Header buttons (Vincular / Actualizar equipos) arrive as counters; handled during render, no effects.
  const [handled, setHandled] = useState({ enrollRequest, refreshRequest });
  if (handled.enrollRequest !== enrollRequest) { setHandled({ ...handled, enrollRequest }); setEnroll(true); setFilter("pending"); }
  if (handled.refreshRequest !== refreshRequest) { setHandled({ ...handled, refreshRequest }); setRevision(value => value + 1); }

  useEffect(() => {
    if (!canManage) return undefined;
    let live = true;
    let querying = false;
    async function load() {
      if (querying) return;
      querying = true;
      try {
        const result = [];
        const visited = new Set();
        let cursor = null;
        do {
          const page = await api.list({ cursor });
          if (!live) return;
          result.push(...page.devices);
          cursor = page.nextCursor;
          if (cursor && visited.has(cursor)) throw new Error("No se pudo completar el listado de equipos.");
          if (cursor) visited.add(cursor);
        } while (cursor);
        if (live) { setObservedAt(Date.now()); setDevices(result); setLoadError(""); }
      } catch (failure) {
        if (live) setLoadError(failure?.message || "No se pudieron consultar los equipos.");
      } finally {
        querying = false;
        if (live) setLoading(false);
      }
    }
    void load();
    const timer = window.setInterval(() => { void load(); }, 30000);
    return () => { live = false; window.clearInterval(timer); };
  }, [api, canManage, revision]);

  // Institutional branches/rooms come from the existing technicalLocations catalog (read through the backend).
  useEffect(() => {
    if (!canManage || !api.locations) return undefined;
    let live = true;
    api.locations().then(result => { if (live) setLocations(result?.locations || []); }).catch(() => { if (live) setLocations([]); });
    return () => { live = false; };
  }, [api, canManage]);

  async function perform(deviceId, action, data, message) {
    if (busy) return;
    setBusy(deviceId); setError(""); setNotice("");
    try {
      await api[action](data);
      setRenaming(null); setNotice(message); setRevision((value) => value + 1);
    } catch (failure) {
      setError(failure?.message || "No se pudo actualizar el equipo. Reintenta.");
      setRevision((value) => value + 1);
    } finally { setBusy(""); }
  }
  function lifecycle(device, action) {
    const questions = {
      reauthorize: "¿Reautorizar este equipo? Desktop obtendrá una sesión nueva sin reinstalar.",
      unlink: "Este equipo perderá su autorización y deberá vincularse nuevamente. Las clases descargadas se conservarán. ¿Continuar?",
      remove: "¿Eliminar este equipo de la lista? Se conservará el historial mínimo de auditoría; deberá vincularse nuevamente. Las clases descargadas se conservarán.",
      revoke: "¿Revocar acceso? El equipo offline conocerá la revocación al reconectarse.",
    };
    if (window.confirm(questions[action])) void perform(device.deviceId, action, { deviceId: device.deviceId }, action === "reauthorize" ? "Equipo reautorizado. Desktop renovará su sesión automáticamente." : "Autorización del equipo actualizada.");
  }
  function actions(device) {
    return <div className="ac-device-actions"><button disabled={Boolean(busy)} onClick={() => setSelected(device.deviceId)}>Ver detalles</button><button disabled={Boolean(busy)} onClick={() => { setSelected(device.deviceId); setRenaming({ deviceId: device.deviceId, name: device.displayName || device.deviceName || "" }); }}>Renombrar</button>{device.status === "revoked" && <button disabled={Boolean(busy)} onClick={() => lifecycle(device, "reauthorize")}>Reautorizar</button>}{device.status === "authorized" && <button disabled={Boolean(busy)} onClick={() => lifecycle(device, "revoke")}>Revocar acceso</button>}<button disabled={Boolean(busy)} onClick={() => lifecycle(device, "unlink")}>Desvincular</button>{["revoked", "unlinked"].includes(device.status) && <button disabled={Boolean(busy)} onClick={() => lifecycle(device, "remove")}>Eliminar equipo</button>}</div>;
  }
  function handleRename(event) {
    event.preventDefault();
    if (renaming) void perform(renaming.deviceId, "rename", { deviceId: renaming.deviceId, displayName: renaming.name }, "Nombre visible actualizado.");
  }

  if (!canManage) return <section className="ac-section-panel"><h2>Equipos</h2><p role="alert">Se requiere permiso para gestionar equipos.</p></section>;
  const online = device => device.status === "authorized" && device.lastSeenAt && observedAt - device.lastSeenAt < ONLINE_WINDOW;
  const deviceLabel = device => device.status === "pending" ? "Pendiente" : device.status === "revoked" ? "Revocado" : device.status === "unlinked" ? "Desvinculado" : online(device) ? "En línea" : "Offline";
  const tone = device => online(device) ? "positive" : device.status === "revoked" ? "error" : "pending";
  const needsAttention = device => device.status === "pending";
  const nameOf = device => device.displayName || device.deviceName || device.name;
  const stateMatches = device => filter === "all" || (filter === "online" ? online(device) : filter === "offline" ? device.status === "authorized" && !online(device) : filter === "attention" ? needsAttention(device) : device.status === filter);
  const branchOf = device => device.branch || UNASSIGNED;
  const branchNames = [...new Set([...locations.map(location => location.campus), ...devices.map(device => device.branch)].filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
  const unassigned = devices.filter(device => !device.branch).length;
  const versions = [...new Set(devices.map(device => device.appVersion).filter(Boolean))].sort();
  const recency = device => (sort === "sync" ? device.lastSyncAt : device.lastSeenAt) || 0;
  const visible = devices.filter(device => (!search || [device.displayName, device.deviceName, device.name, device.deviceId].join(" ").toLowerCase().includes(search.toLowerCase())) && stateMatches(device) && (branchFilter === "all" || branchOf(device) === branchFilter) && (versionFilter === "all" || device.appVersion === versionFilter)).sort((a, b) => recency(b) - recency(a));
  const inspected = devices.find(device => device.deviceId === selected) || visible[0];
  const metricProps = (value, active = filter === value) => ({ active, onSelect: () => setFilter(active ? "all" : value) });
  const roomsFor = branch => locations.filter(location => location.campus === branch);
  const location = inspected ? (locationDraft?.deviceId === inspected.deviceId ? locationDraft : { deviceId: inspected.deviceId, branch: inspected.branch || "", locationId: inspected.locationId || "" }) : null;
  const branchTile = (value, label, count, icon) => <button type="button" key={value} className="ac-branch-choice" aria-pressed={branchFilter === value} onClick={() => setBranchFilter(value)}><ActiveClassroomIcon name={icon} /><span><strong>{label}</strong><small>{plural(count, "equipo", "equipos")}</small></span></button>;
  const locationText = device => <><ActiveClassroomIcon name="pin" /><span><strong>{device.branch || "Sin asignar"}</strong>{device.room && <small>{device.room}</small>}</span></>;
  const statusChip = device => <span className={`ac-console-status is-${tone(device)}`}>{deviceLabel(device)}</span>;
  return <><ClassroomMetrics items={[{ title: "Equipos vinculados", value: devices.filter(device => device.status === "authorized").length, detail: "dispositivos autorizados", icon: "teams", ...metricProps("authorized") }, { title: "En línea", value: devices.filter(online).length, detail: "conexión en los últimos 6 minutos", icon: "refresh", tone: "green", ...metricProps("online") }, { title: "Requieren atención", value: devices.filter(needsAttention).length, detail: "solicitudes de activación pendientes", icon: "info", tone: "orange", ...metricProps("attention") }, { title: "Desconectados", value: devices.filter(device => device.status === "authorized" && !online(device)).length, detail: "autorizados sin conexión reciente", icon: "monitor", tone: "orange", ...metricProps("offline") }]} />{(error || loadError) && <p className="ac-error-banner" role="alert">{error || loadError}</p>}{notice && <p role="status">{notice}</p>}
    <section className="ac-console-panel ac-branch-panel"><div className="ac-branch-title"><h2>Sucursales</h2><p>Organiza y filtra tus equipos por ubicación.</p></div><div className="ac-branch-filters ac-ux-branch-filters">{branchTile("all", "Todas", devices.length, "grid")}{branchNames.map(branch => branchTile(branch, branch, devices.filter(device => device.branch === branch).length, "pin"))}{branchTile(UNASSIGNED, "Sin asignar", unassigned, "monitor")}</div></section>
    <div className="ac-console-layout"><section className="ac-console-panel"><div className="ac-console-toolbar ac-ux-toolbar"><label><ActiveClassroomIcon name="search" /><input placeholder="Buscar por nombre, hostname o identificador…" value={search} onChange={event => setSearch(event.target.value)} /></label><select aria-label="Estado del equipo" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">Estado: Todos</option><option value="online">En línea</option><option value="offline">Desconectados</option><option value="attention">Requieren atención</option><option value="authorized">Autorizados</option><option value="pending">Pendientes</option><option value="revoked">Revocados</option><option value="unlinked">Desvinculados</option></select><select aria-label="Sucursal" value={branchFilter} onChange={event => setBranchFilter(event.target.value)}><option value="all">Sucursal: Todas</option>{branchNames.map(branch => <option key={branch} value={branch}>{branch}</option>)}<option value={UNASSIGNED}>Sin asignar</option></select><select aria-label="Ordenar equipos" value={sort} onChange={event => setSort(event.target.value)}><option value="seen">Última conexión</option><option value="sync">Última sincronización</option></select><div className="ac-view-buttons"><button type="button" aria-label="Vista de tabla" aria-pressed={view === "table"} className={view === "table" ? "is-active" : ""} onClick={() => setView("table")}><ActiveClassroomIcon name="list" /></button><button type="button" aria-label="Vista de tarjetas" aria-pressed={view === "cards"} className={view === "cards" ? "is-active" : ""} onClick={() => setView("cards")}><ActiveClassroomIcon name="grid" /></button></div><button type="button" className="ac-outline-button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}><ActiveClassroomIcon name="filter" />Filtrar</button></div>
      {filtersOpen && <div className="ac-console-extra-filters"><select aria-label="Versión de la aplicación" value={versionFilter} onChange={event => setVersionFilter(event.target.value)}><option value="all">Versión de app: Todas</option>{versions.map(version => <option key={version} value={version}>{version}</option>)}</select><button type="button" onClick={() => { setSearch(""); setFilter("all"); setBranchFilter("all"); setVersionFilter("all"); }}>Limpiar filtros</button></div>}
      {enroll && <p className="ac-permission-hint">Abre Desktop en el equipo y solicita activación. Selecciona aquí su solicitud y confirma el código mostrado en ese equipo.</p>}{loading && <p role="status">Cargando equipos…</p>}
      {view === "table" ? <div className="ac-console-table-scroll ac-ux-table"><table className="ac-console-table"><thead><tr><th>Equipo / Pantalla</th><th>Sucursal / Ubicación</th><th>Estado</th><th>Última conexión</th><th>Versión de app</th><th>Última sincronización</th><th>Acciones</th></tr></thead><tbody>{visible.map(device => <tr key={device.deviceId} className={inspected?.deviceId === device.deviceId ? "is-selected" : ""}><td><button onClick={() => setSelected(device.deviceId)}><ActiveClassroomIcon name="monitor" /><strong>{nameOf(device)}</strong></button><small>{device.deviceName}</small></td><td><span className="ac-device-location">{locationText(device)}</span></td><td>{statusChip(device)}</td><td>{dateTime(device.lastSeenAt)}</td><td>{device.appVersion || "No informada"}</td><td>{dateTime(device.lastSyncAt)}</td><td><ActionMenu label={`Acciones de ${device.displayName || device.deviceName || device.deviceId}`} className="ac-device-menu">{actions(device)}</ActionMenu></td></tr>)}</tbody></table>{!visible.length && !loading && <p className="ac-console-empty">Sin equipos en este filtro.</p>}</div>
        : <div className="ac-console-grid ac-ux-card-grid">{visible.map(device => <article key={device.deviceId} className={`ac-console-unit ac-device-card ${inspected?.deviceId === device.deviceId ? "is-selected" : ""}`}><button className="ac-card-select" aria-label={`Seleccionar ${nameOf(device)}`} onClick={() => setSelected(device.deviceId)}><span className="ac-device-preview"><ActiveClassroomIcon name="monitor" size={44} /></span><h3>{nameOf(device)}</h3></button><ActionMenu label={`Acciones de ${nameOf(device)}`} className="ac-device-menu">{actions(device)}</ActionMenu><small>{device.deviceName}</small><span className="ac-device-location">{locationText(device)}</span>{statusChip(device)}<div className="ac-unit-card-info"><span><ActiveClassroomIcon name="clock" />{dateTime(device.lastSeenAt)}</span><span><ActiveClassroomIcon name="tag" />{device.appVersion || "No informada"}</span></div></article>)}{!visible.length && !loading && <p className="ac-console-empty">Sin equipos en este filtro.</p>}</div>}</section>
      <ClassroomInspector collapsible>{inspected ? <div className="ac-inspector-body"><div className="ac-device-preview"><ActiveClassroomIcon name="laptop" size={62} /></div><div className="ac-inspector-heading"><h3>{nameOf(inspected)}</h3>{statusChip(inspected)}</div><dl><dt>Identificador</dt><dd>{inspected.deviceId}</dd><dt>Hostname</dt><dd>{inspected.deviceName || "No informado"}</dd><dt>Sucursal</dt><dd>{inspected.branch || "Sin asignar"}</dd><dt>Salón o ubicación</dt><dd>{inspected.room || "Sin asignar"}</dd><dt>Última conexión</dt><dd>{dateTime(inspected.lastSeenAt)}</dd><dt>Última sincronización</dt><dd>{dateTime(inspected.lastSyncAt)}</dd><dt>Versión de app</dt><dd>{inspected.appVersion || "No informada"}</dd>{inspected.lastSyncUnitId && <><dt>Última Unit sincronizada</dt><dd>{inspected.lastSyncUnitId} v{inspected.lastSyncVersion}</dd></>}</dl>
        {renaming?.deviceId === inspected.deviceId ? <form className="ac-device-actions" onSubmit={handleRename}><label>Nombre visible<input autoFocus maxLength={100} value={renaming.name} onChange={event => setRenaming({ ...renaming, name: event.target.value })} disabled={Boolean(busy)} /></label><button className="ac-primary-button" disabled={Boolean(busy)}>Guardar nombre</button><button type="button" className="ac-outline-button" onClick={() => setRenaming(null)}>Cancelar</button></form> : <button className="ac-outline-button" disabled={Boolean(busy)} onClick={() => setRenaming({ deviceId: inspected.deviceId, name: inspected.displayName ?? inspected.deviceName ?? "" })}>Renombrar pantalla</button>}
        {locations.length > 0 && <div className="ac-device-location-form"><h4>Sucursal y ubicación</h4><label>Sucursal<select value={location.branch} disabled={Boolean(busy)} onChange={event => setLocationDraft({ deviceId: inspected.deviceId, branch: event.target.value, locationId: "" })}><option value="">Sin asignar</option>{branchNames.map(branch => <option key={branch} value={branch}>{branch}</option>)}</select></label><label>Salón o ubicación<select value={location.locationId} disabled={Boolean(busy) || !location.branch} onChange={event => setLocationDraft({ ...location, locationId: event.target.value })}><option value="">Toda la sucursal</option>{roomsFor(location.branch).map(room => <option key={room.id} value={room.id}>{room.name}{room.area ? ` · ${room.area}` : ""}</option>)}</select></label><button className="ac-outline-button" disabled={Boolean(busy) || (location.branch === (inspected.branch || "") && location.locationId === (inspected.locationId || ""))} onClick={() => { void perform(inspected.deviceId, "assignLocation", location.locationId ? { deviceId: inspected.deviceId, locationId: location.locationId } : { deviceId: inspected.deviceId, branch: location.branch || undefined }, location.branch ? "Ubicación del equipo actualizada." : "Equipo marcado como sin asignar."); setLocationDraft(null); }}>Guardar ubicación</button></div>}
        {inspected.status === "pending" && <><h4>Código de vinculación</h4><p className="ac-device-code">{activationCode(inspected.code)}</p><small>Vence: {dateTime(inspected.expiresAt)}</small><label>Nombre visible<input maxLength={100} value={activationNames[inspected.deviceId] || ""} onChange={event => setActivationNames(current => ({ ...current, [inspected.deviceId]: event.target.value }))} /></label><button className="ac-primary-button" disabled={Boolean(busy) || !inspected.code || inspected.expiresAt <= observedAt} onClick={() => { if (window.confirm(`¿Autorizar este equipo? Confirma el código ${activationCode(inspected.code)} en Desktop.`)) void perform(inspected.deviceId, "approve", { code: inspected.code, displayName: activationNames[inspected.deviceId] ?? inspected.displayName ?? "" }, "Equipo autorizado."); }}>Autorizar equipo</button><button className="ac-outline-button" disabled={Boolean(busy)} onClick={() => { if (window.confirm("¿Rechazar esta solicitud de activación?")) void perform(inspected.deviceId, "reject", { deviceId: inspected.deviceId }, "Solicitud rechazada."); }}>Rechazar</button></>}{inspected.status === "authorized" && <button className="ac-danger-button" disabled={Boolean(busy)} onClick={() => { if (window.confirm("¿Revocar acceso? El equipo offline conocerá la revocación al reconectarse.")) void perform(inspected.deviceId, "revoke", { deviceId: inspected.deviceId }, "Acceso revocado."); }}>Revocar acceso</button>}{inspected.status === "unlinked" && actions(inspected)}{inspected.status === "authorized" && <button className="ac-outline-button" disabled={Boolean(busy)} onClick={() => lifecycle(inspected, "unlink")}>Desvincular</button>}{inspected.status === "revoked" && <div><p>Puede reautorizar este equipo o generar una vinculación nueva desde Desktop. Clases locales conservadas.</p>{actions(inspected)}</div>}</div> : <p>Selecciona un equipo.</p>}</ClassroomInspector></div></>;
}
