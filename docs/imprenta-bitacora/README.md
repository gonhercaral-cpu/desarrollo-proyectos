# Imprenta · Bitácora

Pestaña **Bitácora** del módulo Imprenta. Es una vista de lectura sobre la colección `printshopLogs`: agrupa
registros relacionados para supervisar la operación sin modificar nunca el historial.

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/utils/printshopActivityLog.js` | Motor puro: normalización, búsqueda, filtros, periodos, agrupación, paginación, detalle con lista blanca, rutas de entidad. |
| `src/services/printshopActivityLog.js` | Lectura por periodo en Firestore, conteos exactos, caché y carga bajo demanda (`usePrintshopActivityLog`). |
| `src/components/printshop/PrintshopActivityLog.jsx` | Interfaz. Reutiliza `PrintshopRequestsShell`, `KpiStrip`, `DashboardPanel`, `ManagementFilter`, `RecordPageSize`, `RecordPagination`, `StatusBadge`, `EmptyState`, `LoadingSkeleton` y `DashboardError`. |
| `tests/printshop-activity-log.test.mjs` | Pruebas unitarias del motor (`npm run test:printshop-activity`). |

La hoja `PrintLogWorkspace.css` adapta los componentes compartidos al listado compacto y reutiliza sus tokens para temas claro y oscuro.

## Flujo de datos

```
Firestore (por periodo) → normalizeActivityRecord → filterRecords → groupActivities → paginateActivities → UI
```

1. **Filtro y búsqueda** operan sobre registros individuales *antes* de agrupar y paginar. La búsqueda ignora
   mayúsculas y acentos y exige que todos los términos aparezcan.
2. **Agrupación** (`grouped` activado por defecto). Con el interruptor apagado cada registro es una actividad.
3. **Paginación** sobre actividades (o registros si no se agrupa); nunca sobre una página ya agrupada.

## Reglas de agrupación

La agrupación es determinista, sin IA, y solo una proyección: cada actividad conserva todos sus registros
originales (`activity.records`).

1. **Por identificador de operación** (`operationId`, `bulkOperationId`, `correlationId`, `batchOperationId`,
   `executionId`): mismo identificador, tipo, usuario y contexto operativo. Sin límite temporal.
2. **Por proximidad** (solo si no hay identificador). Únicamente tipos por elemento y no destructivos
   (`CERTIFICATE_GENERATED`, `CERTIFICATE_DELIVERED`, `CREDENTIAL_GENERATED`, `INVENTORY_MOVEMENT_CREATED`,
   `SUPPLY_MOVEMENT_CREATED`). Los registros deben coincidir en tipo, usuario, entidad (solicitud o lote),
   producto, plantel, nivel y resultado, con huecos ≤ `GROUP_GAP_MS` (90 s) y duración total ≤
   `GROUP_MAX_SPAN_MS` (30 min).
3. **Nunca se agrupa** (visibilidad individual): bajas, eliminaciones, reinicios de folios, eventos con error,
   registros sin usuario identificable, sin entidad, sin fecha o de tipo desconocido.
4. Otra acción del mismo usuario sobre la misma entidad entre dos eventos **interrumpe** la cadena.
5. Ante la duda, los registros quedan separados.

### Cantidades

La cantidad de un grupo es el número de elementos únicos (`getItemKey`: `certificateId` → folio →
`referenceId` → id del registro). Un reintento del mismo certificado identificado suma al
`recordCount` y a `duplicateCount`, pero no a `quantity`. Si todos los registros declaran una cantidad numérica
(`quantity`, `itemCount`, `documentCount`, `certificateCount`, `count`) se suma esa cantidad. Las descripciones
nunca se interpretan para obtener cifras.

### Ventana temporal: pendiente de validar

90 s / 30 min son valores conservadores elegidos por el patrón de escritura (ráfaga por alumno) y **no se
calibraron contra datos de producción** porque esta implementación no leyó ni escribió producción. Antes de
ampliarlos, exportar una muestra de `createdAt` de generaciones masivas reales y revisar el hueco máximo entre
eventos de una misma operación. Ambos valores son exportados y se pueden pasar a `groupActivities` como opciones.

### Identificador de correlación futuro

Los registros actuales no traen `operationId`. Para operaciones masivas nuevas se puede agregar ese campo de
forma aditiva en `createPrintshopLog` y en las Cloud Functions. **Atención:** `validPrintshopLogData()` en
`firestore.rules` no restringe claves extra hoy, pero cualquier cambio de reglas debe cubrirse en
`tests/firebase-rules.test.mjs`. Esta entrega no modifica reglas ni escrituras.

## Cambios mostrados

Se leen de la descripción original cuando tiene el formato `Campo: 'antes' → 'después'` (generado por
`buildFieldChangeDescription`). No se reconstruyen valores ni se compara con el estado actual. Sin ese formato se
muestra la descripción registrada.

## Estrategia de Firestore y costo

- **Sin listener histórico.** Las lecturas son `getDocs` por rango de `createdAt` (índice de campo único; no requiere
  índices nuevos) con páginas de 500. Se cargan 2 páginas al abrir y el resto bajo demanda (“Cargar registros
  anteriores”), con tope de 5 000 registros.
- **Periodo predeterminado:** Últimos 30 días. Los periodos hasta “ahora” usan consulta abierta (`endMs = null`) para
  que la caché sea estable.
- **Caché** en memoria por usuario y periodo (5 min). “Actualizar” la invalida.
- **Conteos exactos** con `getCountFromServer`: total del periodo, hoy y total histórico (una agregación cuesta una
  lectura por cada 1 000 entradas de índice, sin descargar documentos).
- **Sin archivos de Storage.** Solo metadatos de los documentos.
- El Inicio de Imprenta conserva su listener acotado a 12 registros.
- Los filtros por usuario/acción se aplican en el navegador sobre lo cargado. Filtrarlos en servidor requeriría
  índices compuestos (`performedByUid`/`type` + `createdAt`); se dejó fuera para no requerir despliegue de índices.

### Indicadores y totales

| Indicador | Cálculo | ¿Exacto? |
| --- | --- | --- |
| Filtradas | Registros que cumplen filtros. Con solo periodo usa el `count()` del periodo | Sí si el periodo está completo o no hay filtros; si no, `N+` con insignia “Parcial” |
| Agrupadas | Actividades tras agrupar | Solo con periodo completo; si no, `N+` |
| Hoy | `count()` de hoy | Sí (independiente de filtros) |
| Usuarios | Usuarios distintos en el conjunto filtrado | Solo con periodo completo; si no, `N+` |

El total histórico aparece como contexto de “Filtradas”. Si un conteo falla se muestra “—”/“no disponible”, nunca un
valor parcial como si fuera total.

## Detalles, permisos y seguridad

- Los detalles se renderizan solo al expandir (25 registros por tanda). Los datos ya están en memoria por la
  agrupación; no hay lecturas adicionales por expandir.
- `buildRecordDetail` usa una **lista blanca**. Los campos técnicos (ID, tipo, referencia, correo y operación) solo se incluyen para administradores. Se excluyen los códigos de validación. Ningún otro campo del documento llega a la interfaz.
- Las reglas existentes no cambian: `printshopLogs` solo se lista con `canAccessPrintshop()`; un
  `permission-denied` se muestra como “Tu perfil no tiene acceso a la bitácora de Imprenta.”.
- Accesos a entidades (`resolveEntityTarget`): solicitud, lote, insumo, inventario, credencial; plantillas y firmantes
  solo para administradores. Sin ruta posible el registro se conserva y se explica que la entidad puede haberse
  eliminado o requerir otro permiso. Si el lote o insumo no está cargado, se abre la pestaña correspondiente
  (fallback explícito).
- No existe ninguna operación de escritura, edición o borrado de la bitácora en esta pestaña.

## Mantenimiento

- **Nuevo tipo de evento:** agregarlo a `ACTIONS` (etiqueta, categoría, tono, icono). Sin entrada se muestra con su
  código, nunca se agrupa por proximidad y se puede filtrar.
- **Habilitar agrupación de un tipo:** `heuristic: true` solo si el evento es por elemento, no destructivo y siempre
  referencia una solicitud o lote; añadir una prueba.
- **Nuevo módulo en el filtro:** `MODULE_LABELS`.
