# Auditoría previa del Centro de Accesos y Permisos

Fase de **solo auditoría**. No se modificó código, reglas, tests ni configuración. No hay commit, push ni deploy.

- Base auditada: rama `codex/centro-accesos` en `c82d71c` («Habilita Firmas para colaboradores de Imprenta (#99)»). Sin cambios locales al empezar.
- Fecha: 2026-12-16.
- Convención de referencias: `archivo:línea`, líneas medidas sobre `c82d71c`. Si el código cambia, las líneas se desplazan.

## 0. Límites de esta auditoría

Para que Codex sepa cuánto apoyarse en cada parte:

- **No ejecuté `scripts/actualizar-checkout.sh`.** El entorno pidió aprobación para ejecutarlo y se indicó que el checkout ya estaba sincronizado. `git status` mostraba la rama alineada con `origin/main` según la última referencia local, **sin nuevo `fetch`**. No afirmo que la base esté actualizada contra el remoto en este momento.
- **No ejecuté tests, lint ni emuladores.** Todo lo afirmado sale de leer código. Los hallazgos están marcados como **[V]** (verificado por lectura directa del código citado), **[I]** (inferido, falta confirmarlo con una prueba) o **[P]** (inspección parcial).
- **Profundidad desigual.** Revisé a fondo Active Classroom, Firmas/Imprenta (reglas, Storage, cliente y Functions) y los helpers de acceso. Los módulos de Proyectos, Compras, Ideas, Reporte de errores, Agenda, Mensajes y Anuncios solo los revisé a nivel de reglas y navegación **[P]**. Hay que completarlos antes de migrarlos.
- No auditados: `active-classroom-desktop/` (Tauri, `admin-web`), `active-classroom-processor/` (Python) ni `as-print-agent/`. Solo confirmé que dependen de callables y claims de dispositivo, y no de roles de `users`.

## 1. Resumen ejecutivo

1. **Hoy no existe un modelo único de acceso.** El mismo concepto («es Imprenta», «es admin», «está activo») se calcula con al menos 6 implementaciones distintas en 5 capas: cliente, `firestore.rules`, `storage.rules`, `functions/` y `drive/`. Además, `backend-protect/` valida el rol por su cuenta. Las divergencias detectadas están en §4.
2. **Active Classroom ya tiene un contrato de permisos** (10 permisos granulares en `activeClassroomPermissions/{uid}`) y es el mejor candidato para el primer adaptador. Está implementado en 4 lugares con la misma semántica, salvo la normalización del rol (§5).
3. **Firmas (#99)** concede escritura a colaboradores de Imprenta con rules + Storage + UI. Funciona según sus tests, pero deja huecos de integridad y de consistencia entre capas (§6).
4. **Hay un modelo de permisos adicional ya existente** en Imprenta: `printSettings/production.permissions`, con `allowUids`, `denyUids` y `operator` por acción (`functions/printProduction.js:226`). El Centro debe absorberlo o convivir con él, no pisarlo.
5. **El rol «admin» se compara de tres formas distintas**: normalizado (trim + minúsculas), con `lower()` simple y estricto `=== "admin"`. Los datos válidos creados por `createUserByAdmin` son siempre minúsculas (`functions/index.js:323`), así que la divergencia es latente. Aun así, hay que fijar una regla canónica antes de centralizar.
6. **Restricción técnica clave:** `functions/` y `drive/` son dos codebases desplegadas con `source` independiente (`firebase.json:62-78`). Un módulo compartido fuera de esas carpetas **no se empaqueta** en el deploy. Las reglas de Firestore y Storage no pueden importar JS. El contrato necesita un catálogo de datos y un mecanismo de sincronización con verificación de deriva (§9).

### Hallazgos priorizados

| Id | Sev. | Hallazgo | Estado |
|---|---|---|---|
| H-01 | Alta | Firmas: un colaborador de Imprenta puede reescribir `signatureUrl`/`storagePath` de **cualquier** firmante con strings arbitrarios (las reglas solo exigen string no vacío). Afecta a la firma que se usará en certificados nuevos. | [V] §6 |
| H-02 | Media | Firmas: la limpieza de la imagen subida (`discardSignatureUpload`) usa `deleteObject`, pero Storage solo permite borrar a admin. Para colaboradores de Imprenta la limpieza falla en silencio y deja PNG huérfanos. | [V] §6 |
| H-03 | Media | Firmas: las reglas de Firestore y Storage no comprueban `deleted`/`archived` del perfil. El cliente y Functions sí. Un colaborador archivado de Imprenta sigue pudiendo escribir firmas. | [V] §6 |
| H-04 | Media | Firmas: #99 estrechó la lectura de `certificateSigners` a `canAccessPrintshop()`. Quien entra a Imprenta solo por tener solicitudes asignadas (`hasPrintshopAssignment`) ya no puede leer firmantes, y el listener se abre siempre. | [V] cod., [I] impacto |
| H-05 | Media | Storage define «personal de Imprenta» **solo por `area` con mayúsculas exactas** (`storage.rules:244-251`). Firestore usa 6 campos sin distinguir mayúsculas. Un usuario con `department: "Imprenta"` y otra `area` pasa en Firestore y falla en Storage. | [V] |
| H-06 | Media | Dashboard oculta Imprenta a quien está en «Impresión» (solo mira «imprenta» y «soporte tecnico»). Las reglas y `printshop.jsx` sí lo aceptan. | [V] |
| H-07 | Media | Soporte Técnico: el cliente exige coincidencia exacta con «soporte tecnico». Las reglas y Functions aceptan «Soporte Técnico / Imprenta». Ese usuario tiene acceso real pero no ve el módulo. | [V] |
| H-08 | Baja | Active Classroom: el cliente y `drive/` comparan `role === "admin"` estricto. Reglas, Storage y `AuthContext` normalizan. Con un rol «Admin»/« admin» heredado el admin ve el módulo en el Dashboard pero no el contenido. | [V], latente |
| H-09 | Baja | Active Classroom: borrar un recurso en Firestore exige `orderMaterial` y borrar su objeto en Storage exige admin (`storage.rules:1064-1066`). No verifiqué si algún cliente borra el objeto directamente. | [I] |
| H-10 | Baja | `isAdmin` de `AuthContext` no mira `active`. Las reglas y Functions sí. Un admin inactivo vería la UI de admin con todo denegado. `ProtectedSystem` no bloquea perfiles inactivos. | [V] |
| H-11 | Baja | Un admin puede escribir `users` directamente desde el cliente (`firestore.rules:2681-2720`, catch-all) y no solo vía `createUserByAdmin`/`updateUserByAdmin`. Cualquier garantía del Centro sobre cambios de rol/departamento debe contar con esa vía. | [V] |
| H-12 | Info | Funciones de `drive/` no comprueban `active` del perfil en `getUserProfile` (`drive/index.js:115-134`). Lo cubre que `updateUserByAdmin` deshabilita la cuenta de Auth (`functions/index.js:1086,1203`). | [V] |

## 2. Modelo actual de identidad y alcance

### 2.1 Fuente de verdad
Documento `users/{uid}`. Campos que intervienen en acceso:

- `role`: `admin | collaborator | requester` (`ALLOWED_ROLES`, `functions/index.js:323`).
- `active` (bool). También `deleted` y `archived`, solo respetados por algunas capas.
- **Departamento, 11 variantes de campo:** `area`, `department`, `departmentName`, `team`, `departmentNames[]`, `departments[]`, `departmentId`, `primaryDepartmentId`, `areaId`, `departmentIds[]`, y `position` (solo en el cliente de Imprenta y Dashboard).
- Banderas puntuales: `printshopProductionEligible`, `printshopAssignmentRole` (asignación automática, `functions/productionBatches.js:681`).

Colecciones de concesiones ya existentes:

| Colección / doc | Qué concede | Escritura |
|---|---|---|
| `activeClassroomPermissions/{uid}` | 10 permisos de Active Classroom | Solo callable `setActiveClassroomPermissions`; reglas `write: false` |
| `printSettings/production.permissions` | por acción de producción: `operator`, `allowUids[]`, `denyUids[]` | Callable `printProductionSettings` |
| `editorialProjects/*.editorialPermissions.users` | nivel por usuario en cada proyecto editorial | Reglas |
| `driveDepartmentFolders`, shares de Nube AES | carpetas por departamento y compartidos | Callables de `drive/` |
| `projects` (`collaboratorIds`, asignaciones) | alcance por proyecto | Reglas |

### 2.2 Autoprotección de `users`
Un usuario solo puede actualizar su propio `phone`, `bio`, `photoURL`, `notificationPreferences`, `profileUpdatedAt` (`firestore.rules:2880-2900`). No puede cambiarse `role` ni departamentos. Cualquier perfil activo puede **listar** todos los `users` activos (directorio).

### 2.3 Principales no humanos
`ac-device-*` con claim `activeClassroomDevice`. Las reglas de Firestore y Storage los excluyen en `signedIn()` (`firestore.rules:5-9`, `storage.rules:6-10`). Las Functions los tratan aparte (`drive/activeClassroomDevices.js:8`, `drive/index.js:120`). El Centro **no** debe evaluar dispositivos como usuarios.

## 3. Inventario de navegación y módulos

`Dashboard.jsx` es el único árbol de navegación autenticado. Rutas públicas y `/editorial` viven en `src/App.jsx`. La navegación se construye en `getDashboardNavigationItems` (`src/pages/Dashboard.jsx:300-352`). El saneo de páginas está en `getSafeDashboardPage` (`:391-413`). Se aplica al restaurar la página guardada y en `goToPage`, así que una URL o un valor de `localStorage` no abre un módulo sin permiso en el cliente.

### 3.1 Rutas públicas (sin sesión)

| Ruta (`App.jsx`) | Qué hace | Control |
|---|---|---|
| `/solicitar-certificados`, `/certificados/seguimiento/:id` | solicitud pública de certificados | reglas `validCertificateRequestCreate`, `publicCertificate*`, Functions `publicPrintRequest`, `lookupPublicCertificate` |
| `/reportar-error-material`, `/seguimiento-error-material/:folio` | reporte público de correcciones | Functions de `materialCorrections.js` con honeypot/rate-limit |
| `/validar-certificado/*`, `/validar-credencial/*` | verificación | colecciones `public*Validations` (lectura `true`) |
| `/signage/setup`, `/signage/player/:deviceToken` | pantallas de Digital Signage | token de dispositivo, `digitalSignage.js` |

Estas rutas no entran al Centro como «permisos de usuario», pero sí deben figurar en el inventario como **superficies sin autenticación**.

### 3.2 Módulos autenticados

| Módulo (`page`) | Visibilidad en cliente (`Dashboard.jsx`) | Firestore | Storage | Functions |
|---|---|---|---|---|
| Dashboard ejecutivo `executive-dashboard` | admin (`adminOnlyPages`) | admin en reglas de agregados **[P]** | n/a | n/a |
| Tablero `workspace-dashboard`, Mensajes, Anuncios, Notificaciones | todos | `hasProfile()` + pertenencia a conversación/departamento **[P]** | adjuntos de `dashboard/*` **[P]** | `operationalNotifications` |
| Agenda `team-agenda` | todos | `workSchedules`, `scheduleRequests`, … **[P]** | n/a | n/a |
| Incubadora `ideas-incubator` | todos | `ideas` (create propio, list admin) **[P]** | `ideas/*/evidence` | n/a |
| Mis proyectos / proyecto / edición | todos | `canAccessProject` (asignado, colaborador, creador, área solicitante) `:746` | `evidence/*` | `projectSupervision` (admin) |
| Alta, Todos, Historial, Colaboradores, Departamentos, Suscripciones | `isAdmin` | `isAdmin()` | n/a | `createUserByAdmin`, `updateUserByAdmin` (`assertAdmin`) |
| Editor Editorial `/editorial` | `canAccessEditorial` (`utils/departmentMembership.js`) | `canAccessEditorialProject*`, niveles por proyecto `:403-495` | `editorial/*` | `createEditorialNotifications` |
| Correcciones de material `material-corrections` | `canAccessEditorial` | `canAccessMaterialCorrections` `:384` | evidencias | `materialCorrections.js:236,254` |
| Compras `purchase-requests` | todos | `canReadPurchaseRequest` `:2119` | n/a | n/a |
| Imprenta `print-shop` | admin, o dept «imprenta»/«soporte tecnico», o con solicitudes asignadas (`:422-462`) | `canAccessPrintshop` `:628` (+ asignación en `printRequests`) | `canAccessPrintshop` (solo `area`) | varias, ver §4 |
| ↳ Gestor de Impresiones | `canProfileCreatePrintProduct` + activo, sin archivado/borrado | `canReadPrintProduction` `:3005` | `canUseProductionWorkspace` `storage.rules:852` | `getPrintProductionActor` + `canDo` |
| ↳ Plantillas | admin | `isAdmin` | `isAdmin` | n/a |
| ↳ Firmas | admin o `canManageSigners` (#99) | `certificateSigners` `:3144` | `printshop/signatures` `storage.rules:763` | solo lectura (Admin SDK) |
| Soporte técnico `technical-support` | `canAccessTechnicalSupport` (`Dashboard.jsx:7959`) | `canManageTechnicalSupport` `:612` | `isTechnicalSupportUser` (solo `area`) | `supportTools.js` |
| Nube AES `drive-manager` | admin o `role === "collaborator"` | `driveDepartmentFolders` (admin) | n/a | `drive/index.js` (`isAdmin`/`isCollaborator` estrictos) |
| Active Classroom `active-classroom` | admin, o `useClassroomPermissions` → `canClassroom(profile)` | `canClassroom(action)` `:325` | `canClassroom` `storage.rules:74` | `drive/activeClassroom*.js` |
| Digital Signage `digital-signage` | admin | `isAdmin` | admin / token | `digitalSignage.js:58-64` |
| UniFi Protect `protect-cameras` | admin **y** `ENABLE_UNIFI_CAMERAS_MODULE` (hoy `false`, `Dashboard.jsx:69`) | n/a | n/a | `backend-protect/index.js:124` (admin estricto) |
| Reporte de errores `bug-reports` | todos | `bugReports` (create propio, lectura admin) **[P]** | `bugReports/*` | n/a |

**Observaciones sobre navegación**

- La visibilidad es solo comodidad. Cada módulo debe poder defenderse sin la UI (lo hace, ver §4).
- Active Classroom aparece en dos secciones distintas según el rol (`Administración` para admin, `Operación` para colaboradores con permiso, `Dashboard.jsx:208,216`).
- `canUseClassroom` es `undefined` mientras carga la concesión. `getSafeDashboardPage` solo redirige con `=== false`, para no expulsar durante la carga (`Dashboard.jsx:405`). **Un adaptador debe preservar el estado tri-valente (cargando / sí / no).**

## 4. Equivalencias de predicados entre capas

Cada fila es un concepto que hoy se calcula por separado. «Canon» es lo que propongo como comportamiento objetivo, **pendiente de decisión de producto** cuando cambie la conducta actual.

### 4.1 Administrador activo

| Capa | Implementación | Normaliza rol | Exige `active` |
|---|---|---|---|
| Cliente `AuthContext.jsx` | `normalizeRole(role) === "admin"` (`isAdmin`) | sí (trim + min.) | **no** (`isActive` aparte) |
| Reglas Firestore `isAdmin()` `:332` / `profileDataHasAdminRole` `:236` | regex `^ *admin *$` sobre `lower()` | sí | sí |
| Storage `isAdmin()` `:35` | `role.lower() == "admin"` | min. sin trim | sí (`hasProfile`) |
| `functions/index.js assertAdmin` `:333` | `cleanString(role).toLowerCase()` | sí | sí |
| `functions/digitalSignage.js:58` | trim + min. | sí | sí |
| `functions/projectSupervision.js:34` | `role !== "admin"` | **no** | sí |
| `drive/index.js isAdmin` `:136` | `role === "admin"` | **no** | **no** en `getUserProfile` |
| `drive/activeClassroomPermissions.js:4` | `role === "admin"` | **no** | sí |
| `backend-protect/index.js:124` | `role !== "admin" \|\| active !== true` | **no** | sí |
| Cliente Active Classroom `utils/permissions.js:2` | `role === "admin"` | **no** | sí |

Canon: `trim().toLowerCase() === "admin"` y `active === true`. Divergencia [V]: H-08, H-10, H-12.

### 4.2 «Personal de Imprenta»

| Capa | Campos considerados | Mayúsculas / acentos | Extras |
|---|---|---|---|
| Cliente `Dashboard.jsx:422` | `area, department, departmentName, position, team, departmentNames, departments` | NFD sin acentos + min. | solo «imprenta», «soporte tecnico» (**sin «impresion»**) + `hasPrintshopAssignment` |
| Cliente `printshop.jsx:4011` (`canProfileAccessPrintshop`) | mismos | NFD + min. | «imprenta», «impresion», «soporte tecnico» y `.includes("imprenta")`; exige `active !== false` |
| Reglas `profileDataIsPrintshop` `:287` | `area, department, departmentName, team, departmentNames, departments` | `lower()`; listas con mayúsculas exactas | Imprenta, Impresión/Impresion, Soporte Técnico (3 grafías); **sin `position`**, sin `departmentIds` |
| Storage `isPrintshopUser` `:244` | **solo `area`** | **exacto** | Imprenta, Impresión, Impresion |
| `functions/productionBatches.js:673` `canActiveProfileAccessPrintshop` | `area, department, departmentName, departments, departmentNames` | NFD + min. | + «soporte tecnico», `split(" ").includes("imprenta")`; excluye `deleted/archived` |
| `functions/certificatePersonOperations.js:92` `isPrintshopProfile` | similar | NFD | `department.includes(allowed)`; excluye `deleted/archived` |
| `functions/index.js:370` `getPrintProductionActor` | `area, department, departmentName, team, departments, departmentNames` | min. | **exige `role == collaborator`** (admin aparte); excluye `deleted/archived` |

Divergencias [V]: H-05 (Storage), H-06 (Dashboard sin «Impresión»), `position` solo en cliente, `.includes` solo en cliente y en `certificatePersonOperations`.

**Familia «puede producir/administrar firmas»** (`canCreatePrintProduct` en reglas):

| Capa | Predicado |
|---|---|
| Reglas `:638` | admin, o `role.lower()=="collaborator"` + dept ∈ {Imprenta, Impresión, Impresion}; **sin `deleted/archived`** |
| Reglas `canReadPrintProduction` `:3005` | lo anterior **+** `deleted != true`, `archived != true` |
| Storage `canManagePrintshopSignatures` `:270` | admin, o `hasProfile` + collaborator + `userHasDepartmentName(Imprenta/Impresión/Impresion)`; **sin `deleted/archived`** |
| Storage `canUseProductionWorkspace` `:852` | lo anterior **+** `deleted`/`archived` |
| Cliente `printshop.jsx:4023,4081` | admin, o activo + collaborator + dept «imprenta»/«impresion» (incluye `position`); `canUseProduction` añade `!archived && !deleted` |
| `getPrintProductionActor` | igual que cliente, sin `position` |

### 4.3 Soporte Técnico

| Capa | Predicado |
|---|---|
| Cliente `Dashboard.jsx:7959` | admin, o algún nombre normalizado **== «soporte tecnico»** (incluye `position`) |
| Reglas `profileDataIsTechnicalSupport` `:268` | 4 grafías, incluye «Soporte Técnico / Imprenta» |
| Storage `isTechnicalSupportUser` `:254` | solo `area` exacta, 3 grafías (sin «/ Imprenta») |
| `functions/supportTools.js:46` (`getSupportToolActor`) | admin, o algún valor `.includes("soporte tecnico"/"soporte técnico")` |

Divergencia [V]: H-07.

### 4.4 Desarrollo de Material (Editor Editorial y Correcciones)

| Capa | Campos |
|---|---|
| Cliente `canAccessEditorial` | `userBelongsToDepartmentId`: `departmentId, primaryDepartmentId, areaId, departmentIds` + etiquetas legacy (`department, area, departmentName, team, departmentNames, departments`), con slug canónico; exige `collaborator` o admin; `active !== false` |
| Reglas / Storage `isMaterialDevelopmentDepartment` `:339` | `area, department, departmentName` (dos grafías), `primaryDepartmentId`, `departmentIds`, `departments`; **sin `team`, `departmentNames`, `departmentId`, `areaId`** |
| `functions/materialCorrections.js:236` | `normalizeDepartmentValue` sobre `area, department, departmentName, team, departments, departmentNames, departmentIds` |

Divergencia [V]: el cliente reconoce campos que las reglas no (p. ej. `team`, `departmentNames`); un perfil con solo esos campos ve el módulo y recibe denegación en Firestore. Las reglas del Editor Editorial usan además niveles por proyecto (no solo departamento).

### 4.5 Activo
Cliente: mezcla `active !== false` (`departmentMembership.js isActiveProfile`, `printshop.jsx:4010`) y `active === true` (`AuthContext`, `useClassroomPermissions`). Reglas, Storage y Functions: `active == true`. Canon: `active === true`.

## 5. Active Classroom (prioridad 1)

### 5.1 Contrato vigente
- Catálogo de 10 permisos: `drive/activeClassroomPermissions.json` (etiquetas en español). **El cliente lo importa directamente desde `drive/`** (`src/active-classroom/utils/permissions.js:1`, `import … with { type: "json" }`) y `drive/` lo `require`. Es la única fuente compartida entre cliente y Functions y marca el precedente a seguir.
- Concesión: `activeClassroomPermissions/{uid}` = `{ schemaVersion: 1, permissions: {…boolean}, updatedAt, updatedByUid }`. Se escribe **solo** desde el callable `setActiveClassroomPermissions` (`drive/activeClassroomPermissions.js:save`) y las reglas fijan `write: false` (`firestore.rules:2808-2812`).
- Semántica uniforme en 4 lugares: **admin activo = todo; otro = `active` && `permissions.access === true` && `permissions[acción] === true`.** Es decir, `access` es condición previa de cualquier acción.
- No se pueden conceder permisos a admins (`failed-precondition`), a UIDs `ac-device-*` ni con claves fuera del catálogo; los valores deben ser booleanos.

### 5.2 Matriz permiso × puntos de enforcement [V]

| Permiso | Cliente | Reglas Firestore | Storage | Functions (`drive/`) |
|---|---|---|---|---|
| `access` | `useClassroomPermissions` → `Dashboard` (nav + redirección); lectura general | `activeClassroomFolders` get/list `:2770`, `activeClassroomResources` get/list `:2784` (y duplicado en catch-all `:2716`), `activeClassroomUnits`+`publications` read `:2814-2822`, `activeClassroomPermissions` get propio | lectura de `resources` `:1055`, `level-covers` `:1040` | `unit.save` `authorize(request)`; `activeClassroomBuildPreview.js:10`; `activeClassroomDesktop.js:41,81` (si no es dispositivo); ambient `preview` (`editor(request,"access")`) |
| `editUnits` | crear Unit, editar nombre/metadatos | folder `kind:"unit"` create `:2515`, update `:2551`, delete `:2774`; cambio de `name` en recurso `:2645` | n/a | `activeClassroomUnit.js:152,161,184` |
| `uploadMaterial` | subir en `UnitEditor`/ambient | recurso create `:2574` | `resources` create `:1057` | `activeClassroomUploadCleanup.js:8`; ambient `upload` `:55` |
| `orderMaterial` | reordenar, archivar, sustituir | cambio de `position` de Unit `:2555`; cambio de `archived` `:2629`; **delete de recurso** `:2785` | n/a (**delete = admin**, H-09) | `activeClassroomUnit.js:162`; `activeClassroomProcessing.js:145`; Studio asignar `:222`; ambient `edit`, `migrate`, `replaceId` |
| `importDrive` | importar desde Nube AES | n/a (el alta Drive la hace Admin SDK) | n/a | `activeClassroom.js:43`; `index.js:1364,1373`; `activeClassroomUnit.js:350`; ambient `imported` `:47` |
| `processMaterial` | botones de procesar (7 usos en `UnitEditor`) | n/a | n/a | `activeClassroomProcessing.js:142` |
| `publishVersions` | publicar/restaurar | cambio de `published` `:2628`; update de recursos Drive `:2657` | n/a | `activeClassroomPublicationJobs.js:65,99`; `activeClassroomUnit.js:193,230,389`; `activeClassroomTestDelivery.js:16` |
| `manageLevels` | `LevelsPanel` | folder `kind:"level"` create/update `:2515,2551` | `level-covers` create/delete `:1041-1050` | `activeClassroomLevels.js:9` (callable de alta/edición/borrado de niveles) |
| `manageDevices` | `TeamsPanel`, vincular equipo | n/a (colecciones de dispositivos sin regla = denegado) | n/a | `activeClassroomDevices.js:37`; `activeClassroomTestDelivery.js:17` |
| `managePermissions` | `SettingsPanel` (Ajustes) | `activeClassroomPermissions` get/list `:2808-2812` | n/a | `listActiveClassroomCollaborators`, `setActiveClassroomPermissions`; Studio asignación `:219` |

Notas de comportamiento a **preservar**:
- `activeClassroomFileSnapshots`, `…VideoSnapshots` y `…DeviceHistory`: `read, write: false` (solo backend). Cualquier colección de dispositivos o Studio sin regla queda denegada por defecto.
- `delete` de folder `unit` exige que no exista aún `activeClassroomUnits/{id}`; el borrado completo pasa por `deleteActiveClassroomUnit` (callable).
- Los dispositivos pasan por `authorizeDevice` con claims (`deviceGeneration`) y nunca por `canClassroom`.
- `listActiveClassroomCollaborators` devuelve a **todos** los usuarios (excepto `ac-device-*`) con sus 10 permisos resueltos (los admin salen con todo en `true`). Esa lista es la base de la UI actual de permisos.

### 5.3 Divergencias específicas
- **H-08:** `role === "admin"` estricto en cliente (`utils/permissions.js`, `hooks/useClassroomPermissions.js:8,12`), `drive/activeClassroomPermissions.js:4,26,31` y `drive/index.js:136`, frente a regex/`lower()` en reglas y Storage.
- **H-09:** delete de recurso: Firestore `orderMaterial` vs Storage `isAdmin`. El flujo normal usa `discardActiveClassroomUpload` (Admin SDK), por lo que no se manifiesta, pero el contrato debería declarar un solo permiso por acción.
- Las reglas no exigen `access` en `validActiveClassroomDriveUpdate` por separado, pero `canClassroom("publishVersions")` ya lo exige (`:325-330`). Sin hueco.
- `useClassroomPermissions` no escucha cambios si el rol es admin (`:8`). Si el rol de un usuario pasa a admin en caliente, el listener de concesión se corta. Es correcto, pero debe tenerse en cuenta en el adaptador de cliente.

### 5.4 Tests existentes (base de caracterización)
`tests/active-classroom-permissions.test.cjs` (admin completo, concesión independiente, rechazo directo en Functions, `managePermissions` sin administración global). Reglas en `tests/firebase-rules.test.mjs`. Además `tests/active-classroom-{console,device,drive,admin,unit,redesign,studio}-*.test.*`. `npm run test:active-classroom` agrupa los de unidad.

## 6. Firmas (PR #99, prioridad 2)

### 6.1 Qué cambió
- Reglas `certificateSigners` (`firestore.rules:3144`): lectura (`get, list`) solo `canAccessPrintshop()`. Antes, cualquier `hasProfile()`.
  - **Admin:** crea y actualiza con `validCertificateSignerData()`, además de soft-delete (`validPrintshopSoftDeleteUpdate`).
  - **Colaborador de Imprenta** (`canCreatePrintProduct()`): **crear** con `active == true` y sin claves `deleted*`. **Actualizar** solo si el doc no está borrado y cambian únicamente `name, role, type, campus, notes, signatureUrl, signatureDataUrl, storagePath, naturalWidth, naturalHeight, aspectRatio, normalizedAspectRatio, updatedAt, updatedBy*`.
  - Activar/desactivar y soft-delete: solo admin (`isAdmin()` en `validPrintshopSoftDeleteUpdate`). `delete` físico: solo admin (catch-all `:2681`).
- Storage `printshop/signatures/{signerType}/{userUid}/{fileName}` (`storage.rules:763`): lectura `canAccessPrintshop() || canManagePrintshopSignatures()`; `create, update` para `canManagePrintshopSignatures()` con `auth.uid == userUid`, tipo ∈ {principals, teachers, reception-managers} y `validSignatureImage()`; `delete` solo admin.
- Cliente: `canManageSigners = isAdmin || canUseProduction` (`printshop.jsx:4083`). La pestaña, formulario y edición dependen de él. Activar/desactivar y eliminar siguen siendo `isAdmin` en UI.
- Tests: `tests/firebase-rules.test.mjs:1675-1760` (admin, printer, tech, collab, outsider, inactive, unauth; rutas de Storage).

### 6.2 Tabla de comportamiento verificada por los tests (preservar)

| Actor | Leer firmantes | Crear/editar | Activar/desactivar, soft-delete, borrar | Subir PNG propio | Borrar PNG |
|---|---|---|---|---|---|
| admin | sí | sí | sí | sí | sí |
| colaborador Imprenta (`printer`) | sí | sí (campos acotados) | **no** | sí (`userUid` propio) | **no** |
| Soporte Técnico (`tech`) | sí | no | no | no | no |
| colaborador otra área (`collab`) | no | no | no | no | no |
| solicitante / sin perfil / inactivo / sin sesión | no | no | no | no | no |

### 6.3 Hallazgos
- **H-01 (Alta) [V]:** `validCertificateSignerData` (`:1449`) solo exige `signatureUrl` string no vacío y `storagePath` string. Un colaborador de Imprenta puede asignar cualquier URL/ruta, incluso fuera de `printshop/signatures/`, y modificar firmantes ajenos (incluidos los creados por admin). El flujo de certificados nuevos prefiere la firma vigente del firmante (`utils/certificateSignatureSource.js`), y los documentos ya emitidos conservan su snapshot. Mitigación sugerida para la fase de implementación: validar en reglas que `storagePath` empiece por `printshop/signatures/` y que la URL pertenezca al bucket. Evaluar también que `createdBy*` en `create` sea igual a `request.auth.uid`.
- **H-02 (Media) [V]:** `src/services/signatureImageService.js` (`discardSignatureUpload`) llama a `deleteObject`. Storage lo permite solo a admin. Se invoca en `printshop.jsx:7364,7403` ante fallos definitivos de escritura y en `uploadSignaturePng` si falla `getDownloadURL`. El error se traga y solo se registra en consola. Para un colaborador de Imprenta, el PNG queda huérfano. Opciones: permitir `delete` al autor (`request.auth.uid == userUid` y `canManagePrintshopSignatures()`) solo si no está referenciado, o mover la limpieza a un callable.
- **H-03 (Media) [V]:** `canCreatePrintProduct` (`:638`) y `canManagePrintshopSignatures` (`storage.rules:270`) no revisan `deleted`/`archived`. El cliente (`printshop.jsx:4081-4082`) y `getPrintProductionActor` sí. `canReadPrintProduction` (`:3005`) añade la comprobación y `canUseProductionWorkspace` (`storage.rules:852`) también. Hay un patrón inconsistente dentro de las mismas reglas.
- **H-04 (Media) [V]/[I]:** el listener `onSnapshot(certificateSigners)` (`printshop.jsx:4619`) corre para todo usuario que abra el módulo. Un usuario que entra por `hasPrintshopAssignment` (`Dashboard.jsx:462`) pero no es del departamento ya no puede leer firmantes tras #99. La UI muestra el error «No se pudieron cargar las firmas». **Por confirmar con producto:** si esos usuarios deben ver o previsualizar firmas de las solicitudes que tienen asignadas. Las Functions de certificados exigen perfil de Imprenta (`certificatePersonOperations.js:92`), por lo que probablemente sea consistente.
- **[V] `position`:** el cliente considera `position` como departamento. Reglas y Storage no. Un perfil con `position: "Imprenta"` y sin otros campos ve la pestaña **Firmas** y recibe `permission-denied` al guardar.
- **[V] Clasificación de fallos de Storage:** `canManagePrintshopSignatures` usa `userHasDepartmentName` (6 campos), mientras `canAccessPrintshop` usa solo `area`. La lectura de firmas se resuelve con `||` entre ambos, lo que **enmascara** H-05 para colaboradores. La lectura de plantillas y credenciales (`storage.rules:779,796`) **sí** queda expuesta a H-05.
- **Selección por categoría (#96):** `functions/certificatePeople.js:97` (`findDefaultCertificateSigner`) elige firmante por `type` + `campus`. Como los colaboradores de Imprenta pueden cambiar `type` y `campus`, también pueden alterar qué firma se elige por defecto en certificados nuevos. Es coherente con #99, pero hay que documentarlo en el contrato como parte de «gestionar firmas».

### 6.4 Consumidores de `certificateSigners` (impacto al migrar)
Cliente: `printshop.jsx` (lista, edición, vistas previas, plantillas internas). Functions (Admin SDK, no pasan por reglas): `functions/index.js:451-503` (`syncPublicCertificateSigner`, `getActiveCertificateSigner`), `functions/internalCertificates.js:401-440`, `functions/certificatePeople.js:97`, `functions/materialCorrections.js:471`. Esos consumidores **no** se verán afectados por un cambio de reglas, pero sí dependen del esquema (`type`, `campus`, `active`, `deleted`, `signatureUrl`, `storagePath`).

## 7. Puntos de enforcement (catálogo)

### 7.1 Firestore Rules (`firestore.rules`, 4116 líneas)
Helpers de identidad: `signedIn` `:5`, `hasProfile` `:226`, `profileDataHasAdminRole` `:236`, `profileDataHasAnyDepartmentName` `:241`, `profileDataIsTechnicalSupport` `:268`, `profileDataIsPrintshop` `:287`, `isAdminRole` `:320`, `canClassroom` `:325`, `isAdmin` `:332`, `isMaterialDevelopmentDepartment` `:339`, `canAccessMaterialCorrections` `:384`, `canManageTechnicalSupport` `:612`, `canAccessPrintshop` `:628`, `canCreatePrintProduct` `:638`, `canAccessProject*` `:746-775`, `canReadPrintProduction` `:3005`, `canReadPurchaseRequest` `:2119`.

**Reglas genéricas de acceso por lista (`:2672-2730`)**: dos bloques `match /{collectionName}/{documentId}` y `match /{adminCollection}/{adminDocumentId}` agrupan ~80 colecciones con `collectionName in [...]`. Parecen **generados o mantenidos por tabla**. Un inventario de acceso debe leerlos como datos, no como código. Ejemplos: `users` (create/update/list admin), `digitalSignage*` (admin), `technical*` (`canAccessTechnicalSupport`), `print*` (`canAccessPrintshop`), `driveDepartmentFolders` y `systemSettings` (`isAdminRole`), `publicCredentialValidations` (público). Verificar con el emulador, porque `allow` en bloques distintos se combinan con OR.

Redundancia: `activeClassroomResources` get/list aparece en el bloque genérico (`:2716`) y en su `match` propio (`:2784`).

Sin regla = denegado: `activeClassroomDevices*`, `activeClassroomAmbientMusic`, drafts de Studio, `digitalSignageControl*` (`false` explícito).

### 7.2 Storage Rules (`storage.rules`, 1078 líneas)
Helpers duplicados de Firestore: `hasProfile` `:25`, `isAdmin` `:35`, `userHasDepartmentName` `:41`, `userMatchesDepartmentId` `:58`, `canClassroom` `:74`, `isMaterialDevelopmentDepartment` `:102`, `isPrintshopUser` `:244`, `isTechnicalSupportUser` `:254`, `canAccessPrintshop` `:264`, `canManagePrintshopSignatures` `:270`, `canUseProductionWorkspace` `:852`. Regla final `match /{allPaths=**}` deniega todo lo no listado (`:1074`).

### 7.3 Functions, `functions/` (codebase `default`)
- Identidad/admin: `assertAdmin` (`index.js:333`), `createUserByAdmin` (`:1032`), `updateUserByAdmin` (`:1144`).
- Imprenta: `getPrintProductionActor` (`:370`) y `canDo` (`printProduction.js:226`); `getActiveBatchActor` (`:386`) y `canActiveProfileAccessPrintshop` (`productionBatches.js:673`); `isPrintshopProfile`/`isAdmin`/`canManageCertificateStudents` (`certificatePersonOperations.js:92-115`); `canManagePrintRequest` (`printRequestAssignments.js:109`); `printAgent`, `printReports`, `printLibrary`, `printDocuments` (cada uno con sus `permission-denied`).
- Soporte Técnico: `getSupportToolActor` (`supportTools.js`).
- Material: `canProfileAccessMaterialCorrections`, `assertInternalActor` (`materialCorrections.js:236,254`).
- Signage: `admin()` (`digitalSignage.js:58`) más identidades de dispositivo por hash.
- Supervisión: `admin()` (`projectSupervision.js:30`).
- Funciones públicas: `publicPrintRequest`, `lookupPublicCertificate`, `publicCertificateLookup`.

### 7.4 Functions, `drive/` (codebase `drive`)
`getUserProfile` `:115`, `assertAdmin` `:99`, `isAdmin`/`isCollaborator` `:136-142`, `getAllowedDepartmentFolders` `:~160`, `getAuthorizedFolderAccess` `:303`, `assertCanAccessDriveItem` `:1010`, `getClassroomProfile` `:1351`. Todos los callables `drive*` y los 40+ de `ActiveClassroom*` (`:1357-1525`). Aislamiento por carpeta privada/compartida en `accessControl.js`.

### 7.5 Otros backends
- `backend-protect/index.js:106-128`: Bearer ID token → lee `users/{uid}` → exige admin estricto y activo.
- `active-classroom-desktop` y `admin-web`: usan callables y claims de dispositivo **[no auditado]**.

### 7.6 Cliente (decisiones de acceso)
`AuthContext.jsx:470-495` (flags de rol), `Dashboard.jsx` (nav, `getSafeDashboardPage`, helpers `canUse*`), `App.jsx` (`ProtectedEditorialSystem`), `utils/departmentMembership.js`, `utils/printRequestPermissions.js`, `pages/printshop.jsx:3987-4083` (acceso Imprenta, producción, firmas, reportes), `active-classroom/utils/permissions.js` + `hooks/useClassroomPermissions.js`, y módulos con comprobaciones propias (`TechnicalSupport.jsx`, `DriveManager.jsx`, `CollaboratorsAdmin.jsx`, `MaterialCorrections.jsx` **[P]**).

## 8. Qué debe preservarse

Invariantes que cualquier implementación del Centro debe mantener, con la prueba que ya los cubre cuando existe:

1. **Sin regresión de seguridad:** la matriz de §6.2 (Firmas) y los tests de `activeClassroom*`. Todo cambio de predicado debe demostrar `permitido_nuevo ⊆ permitido_actual ∪ cambios_aprobados`.
2. **Denegación por omisión** en Firestore y Storage (`{allPaths=**}` y colecciones sin regla).
3. **Defensa en profundidad:** cada acción sigue protegida en reglas **y** Functions (§5.2). La UI nunca es el único control.
4. **Concesiones solo vía callable** (`activeClassroomPermissions` es `write: false`). Los admin no reciben ni pierden permisos AC por concesión.
5. **Los dispositivos AC no son usuarios** (`ac-device-*` y claim) en las tres capas.
6. **Estado tri-valente de carga** del cliente (`undefined` mientras carga la concesión; no expulsar durante la carga).
7. **Restauración de página guardada** protegida por `getSafeDashboardPage` (URL, `localStorage`).
8. **Rutas públicas** y sus controles anti-abuso.
9. **Admin de Imprenta conserva** Plantillas, activar/desactivar y borrar firmantes, y borrar imágenes.
10. **Modelo de permisos de producción** (`allowUids/denyUids/operator`) sigue funcionando sin migración obligatoria.
11. **Datos históricos:** certificados ya emitidos conservan el snapshot de firma (`certificateSignatureSource.js`). No se reescriben.
12. **Compatibilidad con roles/valores heredados** de `users` (campos de departamento múltiples; `role` con variaciones de mayúsculas) hasta tener un backfill.
13. **Textos de UI en español**, tono actual.

Suites relevantes a mantener en verde: `npm run test:rules`, `npm run test:active-classroom`, `npm run test:signatures`, `npm run test:internal-certificates`, `npm run test:material-corrections`, `tests/print-request-permissions.test.mjs`, `tests/department-membership.test.mjs`, `tests/certificate-person-permissions.test.cjs`, `npm run lint`.

## 9. Propuesta de contrato y adaptadores

### 9.1 Principios
- Un **catálogo de capacidades** como dato (JSON), y un **evaluador puro** (sin Firebase) que recibe un `Principal` normalizado y una `capacidad`.
- **Adaptadores finos** por capa que construyen el `Principal` desde su fuente (perfil + concesiones) y llaman al evaluador. Las reglas no pueden ejecutar JS: su «adaptador» es un conjunto de funciones de reglas **generadas o verificadas por una matriz de paridad**.
- **Primero caracterizar, luego unificar.** Las divergencias de §4 se declaran explícitamente como `legacy` por capa. Ninguna se corrige silenciosamente.

### 9.2 `Principal` normalizado (campos y reglas de normalización)

```
Principal {
  uid: string
  kind: "user" | "device"            // los dispositivos nunca se evalúan como user
  active: boolean                    // === true
  deleted: boolean, archived: boolean
  role: "admin" | "collaborator" | "requester" | ""   // trim + lowercase
  departments: { ids: string[], keys: string[] }       // ver abajo
  grants: { [moduleId]: { [capability]: boolean } }    // p. ej. activeClassroom
}
```

- `departments.keys`: unión de todos los campos de §2.1 (con o sin `position`, a decidir), normalizados con NFD sin acentos, minúsculas y trim. En reglas no existe NFD, así que **propongo** que `updateUserByAdmin`/`createUserByAdmin` mantengan un campo derivado `departmentKeys[]` (slug canónico). Así las reglas comparan por pertenencia exacta con un solo campo y se elimina el problema de las 11 variantes. Requiere backfill y es la decisión de diseño más importante: **aprobación de producto/arquitectura antes de implementarlo**.
- Mientras no exista backfill, el evaluador aplica una política `legacy` por capa para reproducir hoy el comportamiento exacto (§4).

### 9.3 Catálogo de capacidades (identificadores)
Formato `modulo.accion`. Semilla derivada de esta auditoría:

- `activeClassroom.access|editUnits|uploadMaterial|orderMaterial|importDrive|processMaterial|publishVersions|manageLevels|manageDevices|managePermissions` (exactamente las 10 claves de `activeClassroomPermissions.json`).
- `printshop.access`, `printshop.production.use`, `printshop.signatures.read`, `printshop.signatures.manage`, `printshop.signatures.toggleDelete`, `printshop.templates.manage`, `printshop.report.generate`, y `printshop.production.<create|manage|quality|reprint|reconcile|inventory|supplies>` (las 7 claves de `PERMISSION_KEYS`).
- `technicalSupport.access|manage`, `materialCorrections.access`, `editorial.access`, `drive.use`, `digitalSignage.admin`, `protect.admin`, `admin.users.manage`, `admin.executive`, `projectSupervision.admin`.

Cada entrada declara: `id`, `módulo`, etiqueta en español, `requiere` (rol/departamento/concesión) y la lista de **puntos de enforcement** que la implementan (sirve para la verificación de paridad de §9.6).

### 9.4 Adaptadores

| Adaptador | Entrada | Salida | Notas |
|---|---|---|---|
| **Evaluador puro** (`shared/access`) | `Principal`, `capability` | `{allowed, reason}` | Sin dependencias; ES module + copia CJS |
| **Cliente** | `profile` de `AuthContext` + hook por módulo (p. ej. `useClassroomPermissions`) | `can(capability)` ∈ `true/false/undefined` | Mantiene estado de carga tri-valente. `getSafeDashboardPage` y la navegación consumen el catálogo |
| **Functions `default` / `drive`** | `request.auth.uid` → `getPrincipal(db, uid)` | `requireCapability()` (lanza `HttpsError`) | Reemplaza las 8+ copias de `assertAdmin`/`canDo`/`isPrintshopProfile`. `drive` conserva `getClassroomProfile` como proveedor de `grants` |
| **Reglas Firestore / Storage** | funciones por capacidad (`canPrintshopSignaturesManage()`…) | `bool` | Hoy duplicadas entre ambos archivos. Generar ambas desde el catálogo o validarlas con la matriz de §9.6 |
| **backend-protect** | ID token → `Principal` | 403 | Mismo evaluador vía copia empaquetada |
| **Concesiones** | `activeClassroomPermissions` (se conserva como **proveedor** de `grants.activeClassroom`) | n/a | No migrar la colección en la primera fase |

**Restricción de empaquetado:** `functions/` y `drive/` se despliegan por separado, así que no pueden `require("../shared")`. La opción compatible con el precedente actual es un catálogo JSON canónico más un script de sincronización que copie el evaluador a cada paquete, con un test que falle si las copias divergen byte a byte. El cliente puede importarlo directamente, como ya hace con `drive/activeClassroomPermissions.json`. Decidir ubicación canónica (propuesta: `shared/access/`).

### 9.5 Contrato de decisión (forma de la respuesta)
```
decide(principal, capability, context?) ->
  { allowed: boolean, reason: "ok"|"inactive"|"role"|"department"|"grant-missing"|"archived"|"device"|"denied-by-override",
    layerHints?: {...} }
```
`context` opcional para recurso (p. ej. `projectId`, `printRequestId`). Los accesos por recurso (proyectos, solicitudes asignadas, editorial por proyecto) **no** se modelan en la primera fase: el Centro cubre acceso a módulo y acciones globales, y los de alcance por recurso siguen en sus reglas.

### 9.6 Verificación de equivalencia (lo que da confianza)
1. **Fixture canónico de perfiles** (extender el de `firebase-rules.test.mjs:79`): admin, admin inactivo, `" Admin "`, collaborator de Imprenta por `area`/`department`/`departmentNames`/`team`/`position`, «Impresión», Imprenta con `deleted`/`archived`, Soporte Técnico (3 grafías + «/ Imprenta»), Desarrollo de Material (cada campo), solicitante, sin perfil, dispositivo.
2. **Matriz perfil × capacidad** ejecutada contra: evaluador JS, adaptador de cliente, adaptador de Functions, reglas (emulador) y Storage (emulador). La salida es una tabla que se compara con un **snapshot de caracterización del comportamiento actual**. Las diferencias aceptadas figuran como `legacyOverride` con id de hallazgo (H-xx).
3. **Test de deriva del catálogo:** cada capacidad lista sus puntos de enforcement; el test comprueba que el archivo y la función citados existen. Impide que el catálogo se desactualice.
4. **Test de copias sincronizadas** del evaluador entre `shared`, `functions`, `drive`, `backend-protect`.
5. **Pruebas de no escalada:** un usuario no puede obtener `grant` ni cambiar `role`/departamentos sin pasar por callable de admin (§2.2, H-11).

### 9.7 Secuencia propuesta (para cuando Codex pida implementación)
0. **Caracterización:** matriz de §9.6 sobre el estado actual. Sin cambios de comportamiento.
1. **Contrato + evaluador + catálogo** y adaptador **Active Classroom** (cliente y Functions). Cambia solo la normalización de rol si se aprueba (H-08).
2. **Firmas:** consolidar `printshop.signatures.*` y resolver H-01…H-04 (decisión de producto en H-01/H-04).
3. **Familia Imprenta/Soporte** (H-05…H-07): unificar predicados con política `legacy` por capa.
4. **Resto de módulos** (admin, signage, protect, drive, editorial, correcciones).
5. **Reglas generadas** o verificadas desde el catálogo.
6. **UI del Centro de Accesos** para administrar concesiones (sustituye la UI de Ajustes de Active Classroom como punto de entrada, sin eliminar sus callables).

## 10. Decisiones abiertas para producto/Codex

1. ¿`position` cuenta como departamento? Hoy sí en cliente y no en reglas.
2. ¿Quién puede editar firmas de **otros** (H-01) y con qué validación de `signatureUrl`/`storagePath`?
3. ¿Los usuarios con solicitudes asignadas pero ajenos a Imprenta deben leer firmantes (H-04)?
4. ¿Se acepta el campo derivado `departmentKeys[]` y su backfill (§9.2)?
5. ¿Se unifica «Soporte Técnico / Imprenta» como Soporte Técnico en el cliente (H-07)?
6. ¿«Impresión» debe ver Imprenta en el Dashboard (H-06)? Reglas y Functions ya lo permiten.
7. Regla canónica de rol/activo (§4.1) y si se normaliza también en `drive/` y `backend-protect/`.
8. Alcance de la primera entrega: ¿solo Active Classroom + Firmas?
9. ¿El Centro absorberá `printSettings.permissions` o convivirá? Propongo convivir en la primera fase.

## 11. Pendientes de auditoría (no cubiertos)

- Reglas y Functions de **Proyectos**, **Compras**, **Ideas**, **Reporte de errores**, **Agenda**, **Mensajes** y **Anuncios**: solo nivel navegación y listado de `match` **[P]**.
- Flujo completo de **Nube AES** (`drive/index.js` supera 2500 líneas): revisé el modelo de acceso por carpetas, no cada callable.
- `active-classroom-desktop/` (Tauri y `admin-web`), `active-classroom-processor/`, `as-print-agent/`.
- Ejecutar `npm run test:rules` y los tests de Active Classroom para confirmar que el estado base está verde antes de implementar. No lo hice por ser fase de solo lectura.
- Verificar con el emulador la combinación OR de los bloques genéricos de `firestore.rules:2672-2730` frente a los `match` específicos.
