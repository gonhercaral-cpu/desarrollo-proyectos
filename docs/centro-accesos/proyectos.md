# Centro de Accesos · Desarrollo de Proyectos (contrato para la UI)

Callables separados de `listAccessCenter`/`saveAccessCenter` (`drive/accessCenterProjects.js`, codebase `drive`): `projectAccessCenterList` y `projectAccessCenterSave`. **Solo administrador activo** (`role` exactamente `"admin"`). Módulo de auditoría: `development-projects`. Pruebas: `node --test tests/access-center-projects.test.cjs` y `npm run test:rules`.

## Alcance: solo la pertenencia como colaborador

Se edita **una única cosa por proyecto**: si un usuario es colaborador asignado (`projects/{id}.collaboratorIds` / `collaboratorUids`). Es la misma pertenencia que ya aplican Firestore (`canAccessProject`, `canWorkOnProject`, evidencias, bitácora y avances), Storage (`evidence/{projectId}/**`) y las notificaciones. **No se cambian reglas**: quien no se edita conserva exactamente su acceso histórico.

No se edita nunca (y el callable lo rechaza): propietario/responsable (`assignedTo*`, `responsible*`), creador (`createdBy*`), sede, departamento o área solicitante, estado, y los administradores (su acceso viene del rol; no se añaden ni se quitan de las listas).

## Qué significa estar en cada lista

| Campo | Lo lee Firestore | Lo lee Storage | Lo escribe el Centro |
|---|---|---|---|
| `collaboratorIds`, `collaboratorUids` | sí | sí | **sí, siempre ambos** |
| `collaboratorsIds`, `collaborators` (heredados) | sí | **no** | solo para **quitar** |
| `collaboratorNames`, `collaboratorEmails` | no | no | sí, solo si ya existen y están alineadas con `collaboratorIds` |

Estado de pertenencia por usuario (`state`):

- `member`: está en `collaboratorIds` o `collaboratorUids` (acceso en todas las capas).
- `legacy`: solo en una lista heredada. Firestore le da acceso; **Storage no** (no puede subir ni leer evidencias). Guardar `member: true` lo normaliza; guardar `member: false` lo retira de todas las listas.
- `none`: sin pertenencia.

Responsables y creador nunca se editan (su acceso no depende de las listas). Quitar la pertenencia **no revoca** el acceso por el área solicitante (`requesterArea`/`responsibleArea`), que no es pertenencia y no se lista ni se cambia.

## `projectAccessCenterList({ projectId?, uid? })`

Sin `projectId`: hasta 500 proyectos no eliminados (`truncated` si hay más).

```jsonc
{ "limits": { "maxRecipients": 20 },
  "projects": [{ "id": "p1", "title": "Plan anual", "status": "En proceso", "historical": false, "memberCount": 3 }],
  "truncated": false }
```

Con `projectId`: añade `project` y `members` (responsables y creador primero, luego colaboradores por nombre, luego los heredados). Con `uid` además: `members` contiene solo a ese usuario aunque no pertenezca (así la UI obtiene la `revision` de un candidato para añadirlo).

```jsonc
{
  "limits": { "maxRecipients": 20 },
  "project": { "id": "p1", "title": "Plan anual", "status": "En proceso", "historical": false },
  "members": [{
    "uid": "u2", "name": "Ana", "email": "ana@x", "role": "collaborator", "active": true,
    "state": "member",                 // member | legacy | none
    "member": true,                    // state !== "none"
    "protected": null,                 // "assignee" | "creator" | "admin" | null: no editables
    "enforced": true,                  // false: legacy; Firestore sí, Storage no
    "capabilities": { "read": true, "work": true, "evidence": true },
    "editable": true, "reason": "…",   // reason presente cuando hay algo que advertir
    "revision": "9f2c…"
  }]
}
```

`capabilities` replica las reglas para esa vía de pertenencia: `read` (Firestore `canAccessProject`), `work` (`canWorkOnProject`; falso en proyectos históricos: `deleted`, `archived` o estado Eliminado/Finalizado/Terminado/Cancelado/Archivado, y para inactivos), `evidence` (Storage). No incluye el acceso por área solicitante, que no es pertenencia.

## `projectAccessCenterSave({ projectId, uid, member, revision })`

- Campos exactos; `member` booleano. `true` añade, `false` quita.
- Una sola `runTransaction`: revalida al administrador, lee proyecto y usuario, compara `revision` (hash del estado de las cuatro listas, vías protegidas y alineación de nombres) y escribe **solo** las listas de colaboradores (más nombres/correos alineados si existen) y `updatedAt`, `updatedBy`, `updatedByUid`, `updatedByName`, `updatedByEmail`. Añade una fila a `accessCenterAudit` (`moduleId: "development-projects"`, `key: "membership"`, `before`/`after` ∈ `"none" | "legacy" | "member"`, más `projectId`/`projectName`). Sin cambios reales no escribe nada.
- Respuesta: `{ updated: 0 | 1 }`.
- Límite: `assignedToUid`, `assignedToId` y colaboradores suman a lo sumo 20 destinatarios (límite de la supervisión de proyectos); más allá, `failed-precondition`.
- Errores: `invalid-argument` (forma), `unauthenticated`, `permission-denied` (no admin), `not-found` (proyecto o usuario), `failed-precondition` (responsable, creador, administrador, dispositivo, usuario inactivo/archivado/eliminado al **añadir**, proyecto eliminado, nombres/correos desalineados, listas dañadas, límite de destinatarios), `aborted` (revisión obsoleta: recargar).

## Efectos que ya existen (no son nuevos)

- Al **añadir**, el trigger `notifyProjectOperationalChanges` envía al nuevo colaborador «Nuevo proyecto asignado» (igual que la edición del proyecto). Al quitar no se notifica.
- `updateProjectSupervision` recalcula el resumen del proyecto porque `collaboratorIds` forma parte de su revisión.
- Los proyectos no guardan la pertenencia en ningún otro sitio: no hay copia en `users`.

## Pendiente para la UI

- Rutas separadas del resto del Centro (no usar `saveAccessCenter`). Para añadir, buscar al usuario en la UI, llamar a `list` con `projectId` + `uid` para obtener `revision` y deshabilitar las filas con `editable: false`.
- **Auditoría total**: `EditProject.jsx` sigue escribiendo `collaboratorIds` con `updateDoc` directo (sin transacción ni fila de auditoría) y puede pisar un cambio central concurrente. Cerrarlo exige que esa pantalla llame a `projectAccessCenterSave`, hoy solo para administradores. No se tocó para no cambiar lo que hace hoy.
- El historial (`listAccessCenterHistory`) ya devuelve estas filas (`before`/`after` son cadenas).
