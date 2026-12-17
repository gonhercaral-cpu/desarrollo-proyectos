# Centro de Accesos · Editor Editorial (contrato para la UI)

Callables separados de `listAccessCenter`/`saveAccessCenter` (`drive/accessCenterEditorial.js`, codebase `drive`). **Solo administrador activo** (`role` exactamente `"admin"`, igual que el resto del Centro). Pruebas: `node --test tests/access-center-editorial.test.cjs` y `npm run test:rules`.

## Alcance: solo tres niveles

La ACL vive en `editorialProjects/{id}.editorialPermissions.users.{uid}`. El cliente conoce siete niveles, pero las reglas solo distinguen **lectura, comentario y edición** (y publicación). Solo se exponen los niveles cuyo efecto está probado en **todas** las capas:

| Nivel (`level`) | Etiqueta | Firestore | Storage `editorial/**` | Functions |
|---|---|---|---|---|
| `viewer` | Lector | Lee todo el proyecto; ninguna escritura (contenido, comentarios, plantillas, recursos, metadatos del proyecto) **una vez marcado por el Centro** (ver abajo) | Lee; no crea, actualiza ni borra (borrar, solo con marca) | Sin escrituras editoriales (solo notificaciones, no mutan el documento) |
| `commenter` | Comentarista | Igual que `viewer` + crea/edita/borra comentarios | Igual que `viewer` | Igual |
| `content_editor` | Editor de contenido | Lectura, comentarios y edición de contenido, plantillas de proyecto, recursos y metadatos; **no publica** | Lee y escribe sus archivos | Igual |
| `null` (quitar) | Heredado | Equivale a `content_editor` (compatibilidad Fases 1–6) | Ídem | Ídem |

**No se exponen** `designer`, `reviewer`, `publisher` ni `manager`: las reglas los tratan igual que `content_editor` (los dos últimos solo añaden publicar) y `manager` no confiere administrar la ACL, por lo que ofrecerlos prometería una capacidad que ninguna capa aplica. Un nivel ya guardado que no esté en la lista (p. ej. `publisher`) se **muestra tal cual** (`exposed: false`, con sus `capabilities` reales) y puede sustituirse por uno de los tres niveles, pero nunca se escribe.

Los niveles por departamento (`editorialPermissions.departments`) los ignoran las reglas; el Centro no los lee ni los modifica.

## Reglas endurecidas y marca `centralEditorialRestrictions`

Antes, `viewer`/`commenter` solo estaban bloqueados en contenido, comentarios y exportaciones. Seguían pudiendo escribir plantillas de proyecto, `editorialAssets`, campos del documento del proyecto (`name`, `size`, márgenes…) y borrar sus archivos de Storage. Cerrar eso para todas las ACL existentes habría quitado accesos efectivos a perfiles actuales, así que el cierre es **opt-in por la marca**: al guardar `viewer` o `commenter`, el Centro escribe `editorialProjects/{id}.centralEditorialRestrictions.{uid} = true` (y la retira al guardar `content_editor` o `null`). Con marca, `canEditEditorialProject` (plantillas, recursos, metadatos del proyecto) y el borrado/plantillas de Storage exigen un nivel distinto de `viewer`/`commenter`. Sin marca (ACL histórica escrita por el propietario) todo se conserva tal cual. Los comentarios usan una función propia (`viewer` bloqueado, `commenter` permitido). El cliente no puede crear ni modificar la marca (ni siquiera propietario o administrador desde el SDK). Propietario y administradores nunca dependen de la ACL. Si el propietario cambia después el nivel local a uno superior, el nivel prevalece sobre la marca; si lo vuelve a bajar, la marca sigue aplicando.

Por eso un `viewer`/`commenter` guardado localmente **no es equivalente en todas las capas** hasta que se guarda desde el Centro: la lista lo marca con `enforced: false` y `capabilities.resources: true`. Guardar el mismo nivel desde el Centro lo aplica (devuelve `updated: 1`).

## `editorialAccessCenterList({ projectId? })`

Sin `projectId`: proyectos (hasta 500, `truncated` si hay más).

```jsonc
{
  "levels": [{ "value": "viewer", "label": "Lector", "capabilities": ["read"] },
             { "value": "commenter", "label": "Comentarista", "capabilities": ["read","comment"] },
             { "value": "content_editor", "label": "Editor de contenido", "capabilities": ["read","comment","edit"] }],
  "projects": [{ "id": "p1", "name": "Libro", "ownerUid": "u1", "memberCount": 3, "archived": false }],
  "truncated": false
}
```

Con `projectId`: añade `project` y `members` (propietario primero, luego colaboradores, luego entradas huérfanas):

```jsonc
{
  "levels": [...],
  "project": { "id": "p1", "name": "Libro", "ownerUid": "u1" },
  "members": [{
    "uid": "u2", "name": "Ana", "email": "ana@x", "role": "collaborator", "active": true,
    "member": true,                  // false = entrada en la ACL sin pertenecer al proyecto (no tiene efecto)
    "protected": null,               // "owner" | "admin" | null: no editables
    "configured": "viewer",          // valor guardado o null (heredado); cadena rara/ilegible → "invalid"
    "exposed": true,                 // false: nivel guardado que el Centro no ofrece
    "inherited": false,
    "effectiveLevel": "viewer",      // viewer | commenter | content_editor | publisher | blocked | none
    "enforced": true,                // false: viewer/commenter local sin marca; aún escribe plantillas/recursos/metadatos
    "capabilities": { "read": true, "comment": false, "edit": false, "publish": false, "resources": false },
    "editable": true, "reason": "…", // reason presente cuando hay algo que advertir (no editable, inactivo, enforced:false)
    "revision": "9f2c…"
  }]
}
```

`effectiveLevel` replica lo que aplican las reglas: usuario inactivo → `none` (sin capacidades); ACL ilegible (`editorialPermissions`/`users` no es un mapa) → `blocked` (las reglas niegan comentar/editar a los colaboradores); propietario y administrador activos → capacidades completas.

## `editorialAccessCenterSave({ projectId, uid, level, revision })`

- Campos exactos; `level` ∈ `"viewer" | "commenter" | "content_editor" | null` (`null` quita la entrada → heredado).
- Una sola `runTransaction`: revalida al administrador, lee proyecto y usuario, compara `revision` (hash del nivel guardado + pertenencia + marca) y escribe **solo** `editorialPermissions.users.{uid}` y `centralEditorialRestrictions.{uid}` (campos anidados; el resto de la ACL, los departamentos y `collaboratorUids` no se tocan) más `updatedAt`/`updatedBy`. Guardar el nivel actual cuando la marca no corresponde (p. ej. `viewer` local sin marca) sí escribe y audita. Añade una fila a `accessCenterAudit` (`moduleId: "editorial-projects"`, `key: "level"`, `before`/`after` = nivel o `null`, y `projectId`/`projectName`). Sin cambios reales no escribe nada.
- Respuesta: `{ updated: 0 | 1 }`.
- Errores: `invalid-argument` (forma), `unauthenticated`, `permission-denied` (no admin), `not-found` (proyecto o usuario), `failed-precondition` (propietario, administrador, dispositivo, **no es colaborador del proyecto** —un nivel no sustituye la membresía—, o ACL ilegible), `aborted` (revisión obsoleta: recargar).

El historial (`listAccessCenterHistory`) ya devuelve estas filas; el cliente puede mostrar `projectId`/`projectName` cuando existan. Los valores de `before`/`after` aquí son cadenas, no booleanos.

## Pendiente para la UI

- Rutas separadas del resto del Centro (no usar `saveAccessCenter`). Mostrar solo `levels` del backend y deshabilitar filas con `editable: false`.
- **Auditoría total**: el propietario aún puede reescribir `editorialPermissions` desde `EditorialPermissionsDialog` con `updateDoc` directo (sin transacción ni auditoría), y esa escritura puede pisar un cambio central concurrente. Para cerrarlo, la edición local debe llamar a `editorialAccessCenterSave`, que hoy es solo-admin; abrirlo al propietario requiere ampliar la autorización del callable. No se cambió para no alterar lo que el propietario puede hacer hoy.
- El Centro no envía la notificación `EDITORIAL_PERMISSIONS_CHANGED` que sí envía la edición local.
