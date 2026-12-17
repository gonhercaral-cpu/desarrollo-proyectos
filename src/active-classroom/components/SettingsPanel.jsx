import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../../services/firebase";
import { canClassroom, CLASSROOM_PERMISSIONS } from "../utils/permissions";
import { statusTone } from "../utils/statusTone";
import { ClassroomMetrics } from "./ConsoleLayout";
import { readWebPreferences, writeWebPreferences } from "../utils/webPreferences";
import { ThumbnailSizeControl } from "./ThumbnailControls";
import { formatResourceDate } from "../utils/resourceTypes";
import UnitCover from "./UnitCover";
import ActiveClassroomIcon from "./ActiveClassroomIcon";
import AmbientMusicLibrary from "./AmbientMusicLibrary";
const FIELD_CHOICES = [["showCover", "Imagen de portada"], ["showName", "Nombre de la Unit"], ["showLevel", "Nivel"], ["showSlides", "Cantidad de diapositivas"], ["showResources", "Cantidad de recursos"], ["showStatus", "Estado"], ["showDate", "Fecha de última modificación"], ["showVersion", "Versión actual"]];
// Permission matrix grouping; any future permission key falls back to "Otros".
const PERMISSION_GROUPS = [["Acceso", ["access"]], ["Contenido", ["editUnits", "uploadMaterial", "orderMaterial", "importDrive", "processMaterial"]], ["Publicación", ["publishVersions"]], ["Administración", ["manageLevels", "manageDevices", "managePermissions"]]];
function permissionColumns() {
  const known = PERMISSION_GROUPS.flatMap(([, keys]) => keys);
  const groups = PERMISSION_GROUPS.map(([label, keys]) => [label, keys.filter(key => key in CLASSROOM_PERMISSIONS)]);
  const rest = Object.keys(CLASSROOM_PERMISSIONS).filter(key => !known.includes(key));
  return (rest.length ? [...groups, ["Otros", rest]] : groups).filter(([, keys]) => keys.length);
}
// Live sample card driven by the same preferences as the Biblioteca grid.
function CardPreview({ preferences, unit, resources }) {
  const show = key => preferences[key] !== false;
  const sample = unit || { id: "sample", name: "Unit de ejemplo", level: { name: "Nivel 1" }, document: { draft: { slides: [] } }, files: [], version: 1, state: "Publicado", updatedAt: null };
  return <div className={`ac-miniature-sample is-${preferences.thumbnailSize}`}><h3>Vista previa</h3><article className="ac-console-unit">
    {show("showCover") && (unit ? <UnitCover unit={sample} resources={resources} showLevel={show("showLevel")} /> : <div className="ac-console-cover"><ActiveClassroomIcon name="folder" size={46} />{show("showLevel") && <span className="ac-level-chip">{sample.level.name}</span>}</div>)}
    {show("showName") && <strong>{sample.name}</strong>}
    <div className="ac-unit-card-info">{!show("showCover") && show("showLevel") && sample.level?.name && <span><ActiveClassroomIcon name="layers" />{sample.level.name}</span>}{show("showSlides") && <span><ActiveClassroomIcon name="slides" />{sample.document.draft?.slides?.length || 0} diapositivas</span>}{show("showResources") && <span><ActiveClassroomIcon name="file" />{sample.files.length} recursos</span>}{show("showVersion") && <span><ActiveClassroomIcon name="tag" />{sample.version ? `v${sample.version}` : "Sin publicar"}</span>}</div>
    {show("showStatus") && <span className={`ac-console-status is-${statusTone(sample.state)}`}>{sample.state}</span>}
    {show("showDate") && <footer><span><ActiveClassroomIcon name="calendar" />{formatResourceDate(sample.updatedAt)}</span></footer>}
  </article>{!unit && <small>Se muestra un ejemplo hasta que existan Units.</small>}</div>;
}
export default function SettingsPanel({ profile, catalog = [], resources = [] }) {
  const [collaborators, setCollaborators] = useState([]); const [error, setError] = useState(""); const [busy, setBusy] = useState(""); const [notice, setNotice] = useState(""); const [adding, setAdding] = useState(false); const [selected, setSelected] = useState(""); const [preferences, setPreferences] = useState(() => readWebPreferences(profile?.uid));
  const allowed = canClassroom(profile, "managePermissions");
  useEffect(() => { let live = true; if (allowed) httpsCallable(functions, "listActiveClassroomCollaborators")({}).then(result => { if (live) setCollaborators(result.data.collaborators); }).catch(() => { if (live) setError("No se pudieron consultar permisos."); }); return () => { live = false; }; }, [allowed]);
  async function save(user, permissions) {
    if (busy) return; setBusy(user.uid); setError(""); setNotice("");
    try { const result = (await httpsCallable(functions, "setActiveClassroomPermissions")({ uid: user.uid, permissions, revision: user.revision })).data; setCollaborators(current => current.map(item => item.uid === user.uid ? { ...item, permissions: result.permissions, revision: result.revision } : item)); setAdding(false); setNotice("Permisos guardados. Se aplican en backend y reglas inmediatamente."); }
    catch (failure) { setError(failure.message || "No se pudieron guardar permisos."); }
    finally { setBusy(""); }
  }
  function preference(key, value) { const next = { ...preferences, [key]: value }; setPreferences(writeWebPreferences(next, profile?.uid)); }
  const granted = collaborators.filter(user => user.role === "admin" || user.permissions.access);
  const groups = permissionColumns();
  return <><ClassroomMetrics items={[{ title: "Permisos configurados", value: granted.filter(user => user.role !== "admin").length, detail: "colaboradores con acceso", icon: "settings" }, { title: "Administradores", value: granted.filter(user => user.role === "admin" && user.active).length, detail: "acceso completo al módulo", icon: "settings", tone: "green" }, { title: "Colaboradores autorizados", value: granted.filter(user => user.active).length, detail: "perfiles activos del módulo", icon: "teams" }]} />
    <AmbientMusicLibrary profile={profile}/>
    <div className="ac-ux-settings-grid">
      <section className="ac-console-panel ac-thumbnail-preferences"><div className="ac-panel-title"><span className="ac-section-icon"><ActiveClassroomIcon name="image" size={26} /></span><div><h2>Miniaturas de Biblioteca</h2><p>Preferencias de tu usuario en este navegador.</p></div></div><div className="ac-thumbnail-body"><div><ThumbnailSizeControl value={preferences.thumbnailSize} onChange={value => preference("thumbnailSize", value)} /><h4>Campos visibles en la cuadrícula:</h4><div className="ac-preference-checks">{FIELD_CHOICES.map(([key, label]) => <label key={key} className={`ac-check-chip ${preferences[key] ? "is-checked" : ""}`}><input type="checkbox" checked={preferences[key]} onChange={event => preference(key, event.target.checked)} />{label}</label>)}</div></div><CardPreview preferences={preferences} unit={catalog[0]} resources={resources} /></div></section>
      <aside className="ac-console-panel ac-web-preferences"><div className="ac-panel-title"><span className="ac-section-icon"><ActiveClassroomIcon name="sliders" size={26} /></span><div><h2>Preferencias generales</h2><p>Configura la Biblioteca en este navegador.</p></div></div><label>Vista por defecto<select value={preferences.view} onChange={event => preference("view", event.target.value)}><option value="grid">Cuadrícula</option><option value="list">Lista</option></select></label><label>Orden predeterminado<select value={preferences.sort} onChange={event => preference("sort", event.target.value)}><option value="name">Nombre</option><option value="date">Última modificación</option></select></label><label>Units por página<select value={preferences.pageSize} onChange={event => preference("pageSize", Number(event.target.value))}>{[12, 24, 48].map(size => <option key={size} value={size}>{size}</option>)}</select></label><small>Actualización de originales mediante Nube AES desde cada Unit. Las publicaciones conservan archivos congelados.</small></aside>
    </div>
    <div className="ac-settings-layout"><section className="ac-console-panel"><header className="ac-panel-title"><span className="ac-section-icon"><ActiveClassroomIcon name="teams" size={26} /></span><div><h2>Permisos de colaboradores</h2><p>Configura qué acciones puede realizar cada persona.</p></div>{allowed && <button className="ac-primary-button" onClick={() => setAdding(!adding)}>+ Agregar colaborador</button>}</header>{!allowed && <p>Solo usuarios con permiso Gestionar permisos pueden consultar o modificar autorizaciones.</p>}{error && <p className="ac-error-banner" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{adding && <form className="ac-permission-add" onSubmit={event => { event.preventDefault(); const user = collaborators.find(item => item.uid === selected); if (user) void save(user, { ...user.permissions, access: true }); }}><label>Colaborador<select required value={selected} onChange={event => setSelected(event.target.value)}><option value="">Selecciona una persona</option>{collaborators.filter(user => user.active && user.role !== "admin" && !user.permissions.access).map(user => <option key={user.uid} value={user.uid}>{user.name} · {user.email}</option>)}</select></label><button className="ac-primary-button" disabled={!selected || Boolean(busy)}>Autorizar acceso</button></form>}{allowed && <><p className="ac-permission-hint">Activa o desactiva permisos por colaborador. Administradores conservan acceso completo. Revocar acceso bloquea todas las operaciones.</p><div className="ac-console-table-scroll ac-ux-table"><table className="ac-console-table ac-permissions-table"><thead><tr><th rowSpan={2}>Colaborador</th><th rowSpan={2}>Rol</th>{groups.map(([label, keys]) => <th key={label} colSpan={keys.length} className="ac-permission-group">{label}</th>)}<th rowSpan={2}>Estado</th></tr><tr>{groups.flatMap(([, keys]) => keys).map(key => <th key={key}>{CLASSROOM_PERMISSIONS[key]}</th>)}</tr></thead><tbody>{granted.map(user => <tr key={user.uid}><td><strong>{user.name}</strong><small>{user.email}</small></td><td>{user.role === "admin" ? "Administrador" : "Colaborador"}</td>{groups.flatMap(([, keys]) => keys).map(key => <td key={key}><label className="ac-switch"><input type="checkbox" role="switch" aria-label={`${CLASSROOM_PERMISSIONS[key]}: ${user.name}`} checked={user.permissions[key] === true} disabled={user.role === "admin" || Boolean(busy) || !user.active} onChange={event => { void save(user, { ...user.permissions, [key]: event.target.checked }); }} /><span aria-hidden="true" /></label></td>)}<td><span className={`ac-console-status is-${user.active ? "positive" : "pending"}`}>{user.active ? "Activo" : "Inactivo"}</span></td></tr>)}</tbody></table></div></>}</section></div></>;
}
