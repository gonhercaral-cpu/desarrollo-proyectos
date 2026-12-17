# Centro de Accesos: backend, límites y adaptadores

Backend en `drive/` (codebase `drive`). Callables nuevos: `listAccessCenter` y `saveAccessCenter` (`drive/accessCenter.js`). Solo administrador activo con `role` exactamente `"admin"`; los administradores y los `ac-device-*` nunca se editan. Pruebas: `npm run test:access-center` (+ `npm run test:rules` para las reglas).

## Módulos y qué hace cada clave

| Módulo (`id`) | Modo | Fuente | Notas |
|---|---|---|---|
| `active-classroom` | editable | `activeClassroomPermissions/{uid}` | Mismas 10 claves; todas requieren `access`. `null` borra la clave; heredado = `false`. La edición local (`setActiveClassroomPermissions`) sigue en el módulo y ahora es transaccional, devuelve/acepta `revision` y audita con `origin: "local"`. Sin `revision` (clientes anteriores) conserva el comportamiento previo. |
| `printshop-signatures` | editable | `printshopSignaturePermissions/{uid}` → `permissions.{view,manage}` | **Solo restringe**: quien no cumple los requisitos históricos no gana nada (reglas Firestore/Storage comprueban primero `canCreatePrintProduct`/`canManagePrintshopSignatures`). Sin documento rigen los permisos históricos exactos. |
| `print-production` | editable | `printSettings/production.permissions[clave].{allowUids,denyUids}` | Misma precedencia que `canDo` (`deny` > `allow` > `operator`/`OPERATOR_DEFAULTS`) y mismo actor que `getPrintProductionActor`. `true` = lista permitidos, `false` = bloqueados, `null` = quita al uid de ambas. Se fusiona solo el uid objetivo dentro de una transacción; el resto del documento (operador, otras listas, rutas) no se toca y se añade un evento `settings_updated`. Máximo 100 uids por lista, como el Gestor. |
| `access-management`, `user-administration`, `subscription-manager` | protegido | rol admin activo | El estado se calcula solo si `role` está en forma canónica (minúsculas sin espacios), porque cliente, reglas y Functions comparan distinto; si no, no se informa nada. |
| `technical-support`, `material-development`, `drive-manager`, `messages`, `print-shop` | editable | concesiones individuales | Registrar revisiones técnicas, comentar correcciones, crear carpetas, enviar mensajes y registrar productos, respectivamente. Se conservan los límites de pertenencia y asignación de cada operación. |
| `digital-signage` | editable | `signageStatusPermissions/{uid}` | Consulta delegable de estado. Las credenciales, campañas y comandos siguen protegidos. |
| `protect-cameras` | no disponible | activación del módulo y rol global | La función está deshabilitada. |

### Firmas: qué protege cada clave

- `view` gobierna la consulta del catálogo en Firestore, la lectura de las imágenes por SDK y la pestaña. Revocarlo también bloquea `manage` y afecta al selector de firmantes del colaborador. Los documentos históricos y las URLs con token conservan sus referencias.
- `manage` agrupa explícitamente **crear, editar y cargar** (Firestore `certificateSigners` create/update para colaboradores, y `create/update` en `printshop/signatures/**` de Storage). Activar/desactivar, borrar y borrar imágenes siguen siendo solo admin; no hay interruptor para ellos.
- Efectivo: `view` = acceso histórico a Imprenta ∧ `view ≠ false`; `manage` = `canCreatePrintProduct` histórico ∧ `manage ≠ false` ∧ `view` efectivo. La generación documental (Admin SDK) no se ve afectada. No se cambió qué perfiles cuentan como Imprenta (se copian los predicados de las reglas; `H-01…H-07` de la auditoría siguen abiertos).
- Para el cliente: la concesión propia se observa con `onSnapshot` en `printshopSignaturePermissions/{uid}` (permitido a su dueño). Ausente = sin restricción.

## Autorización editorial por proyecto

El Editor Editorial guarda las excepciones por usuario en `editorialProjects/{id}.editorialPermissions.users`. Otorgar un nivel no sustituye la membresía del proyecto. El propietario también puede modificar la política localmente. Un adaptador central necesita identificar el proyecto en la solicitud, proteger propietario y administradores, y comprobar la concurrencia sobre la ACL compartida. Para auditar todas las ediciones, ambas interfaces deben pasar por la misma operación protegida.

Las reglas distinguen lectura, comentarios, escritura y publicación. Algunos niveles que distingue la interfaz tienen privilegios equivalentes en Firestore y Storage. Antes de exponerlos por separado, las pruebas deben verificar el permiso efectivo en cada capa. Solo se editan lector, comentarista y editor de contenido, mediante los callables `editorialAccessCenterList` y `editorialAccessCenterSave` (contrato en [editorial.md](editorial.md)); `designer`, `reviewer`, `publisher` y `manager` no se exponen.

## Pertenencia a proyectos de Desarrollo de Proyectos

El módulo `projects` sigue en consulta en `listAccessCenter`; la pertenencia como colaborador de un proyecto se edita con los callables `projectAccessCenterList` y `projectAccessCenterSave` (contrato en [proyectos.md](proyectos.md)). Escriben solo las listas de colaboradores que ya leen las reglas, sin cambiar responsable, creador, sede, departamento ni estado, y no añaden ni quitan administradores. No cambia ninguna regla: sin edición se conserva el acceso histórico. Las listas heredadas (`collaboratorsIds`, `collaborators`) las lee Firestore pero no Storage; el Centro lo informa y las normaliza al guardar.

## Registro de Ideas, Reportes, Compras y Agenda

Estos adaptadores gestionan el alta de registros, no su revisión ni los datos históricos. Una excepción negativa impide crear ideas, reportes de errores, solicitudes de compra o cambios de horario, según el módulo. La regla de Storage de Reportes bloquea también la carga previa de evidencias. Las solicitudes de Agenda ya admitidas mantienen su flujo de aprobación y las reglas de sus registros derivados. Cada concesión se almacena por usuario y módulo, y al quitarla se recupera la autorización histórica.

## Consulta del historial

`listAccessCenterHistory` consulta páginas de hasta 100 registros en orden descendente. Valida el rol global activo para cada página. Los filtros de fecha acotan la consulta y los de colaborador, administrador y módulo se aplican en el backend. Una página vacía puede traer un cursor válido si hay más registros en ese periodo.

## Garantías de `saveAccessCenter`

Un solo `runTransaction`: revalida al admin, lee cada usuario (rechaza admins / inexistentes), compara `revision`, escribe concesiones y una fila de `accessCenterAudit` por cambio. Si algo falla no se escribe nada (`aborted` si la revisión cambió). Lote 1–25, claves desconocidas rechazadas, sin filas repetidas. Se registran (`firebase-functions/logger`) intentos denegados, rechazados y fallidos con uids y códigos, sin correos ni valores sensibles. `updated` cuenta las filas con cambios reales.

`revision` = hash SHA-256 truncado del estado configurado del usuario en ese módulo (Producción incluye también el `operator` de cada acción, porque cambia el efecto).

## Añadir un adaptador

1. Si el módulo guarda una concesión por uid, usa `createPerUserAdapter` en `drive/accessCenterAdapters.js` con: `id`, `label`, `description`, `permissions` (`{key,label,group,requires?,sensitive?}`), `collection` y `describeUser(user, stored)`. Debe devolver, por clave, `{configured, effective, inherited, editable, reason?}` y `revision`.
2. `effective` debe reproducir el enforcement real **en todas las capas**; si no puedes demostrarlo, no es un adaptador editable: usa `createConsultAdapter` (sin estado) o devuelve `null` para ese usuario.
3. `editable` solo para quien cumple los requisitos del módulo. Nunca concedas lo que el módulo no concedería ya.
4. Aplica las mismas claves en reglas (Firestore **y** Storage), Functions y cliente, con la concesión en `write: false` desde cliente.
5. Si la fuente es compartida (como `printSettings/production`), escribe con `stage` fusionando solo lo tuyo dentro de la transacción y respeta los límites del módulo dueño. Añade una prueba de deriva contra su código (ver `Gestor de Impresiones` en `tests/access-center.test.cjs`).
6. Regístralo en `createAdapters()`; añade pruebas de conservación (sin documento = permisos históricos), de restricción y de revisión.

## Despliegue (no ejecutado)

Cambian `firestore.rules`, `storage.rules`, el codebase `drive` y el callable `addMaterialCorrectionComment` del codebase `default`. No hay índices nuevos (el historial ordena por un solo campo). Primero reglas y funciones, luego la UI. No requiere backfill para los tres adaptadores. Antes de habilitar el centro en producción, exportar las concesiones de Active Classroom, las excepciones de Firmas y `printSettings/production` a un respaldo con acceso restringido. Verificar los permisos efectivos con una muestra representativa de cuentas, incluidas las excepciones por departamento, asignación y proyecto. Para revertir una edición, restaurar los valores anteriores del registro de auditoría en un lote validado con la revisión vigente. En una reversión de código, retirar primero el centro de Hosting y desactivar sus callables antes de retirar las reglas que aplican sus concesiones.

Los otros módulos del catálogo se mantienen en consulta. Para ofrecer su edición, falta auditar cada operación y cubrir su autorización directa (incluidos endpoints, reglas y alcance organizacional) con un adaptador verificable.
