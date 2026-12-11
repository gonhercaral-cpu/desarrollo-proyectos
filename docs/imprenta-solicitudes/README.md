# Solicitudes de Imprenta y gestión de registros

Esta vista amplía el [sistema visual de Inicio](../imprenta-inicio/README.md). El [mockup aprobado](./mockup-solicitudes.png) muestra la distribución de escritorio. El encabezado global conserva la navegación lateral de la aplicación.

## Patrones compartidos

- `ModuleHeader` y `ModuleNavigation` aportan el encabezado compacto, las acciones de contexto y el desbordamiento de pestañas. La vista pasa sus propias acciones a estos componentes.
- `ManagementPageHeader` presenta el título, el total de resultados y los indicadores operativos. El resumen cuenta todas las solicitudes disponibles para el usuario. Cada indicador aplica el filtro que representa.
- `ManagementFilter`, `QuickFilterChips` y `QuickFilterMenu` reciben valores y acciones controlados. La etiqueta identifica el campo antes de seleccionar un valor.
- `ManagementTable` recibe columnas con `key`, `label` y `render`. La selección puede cambiar con ratón o con el botón del título. Los encabezados ordenables anuncian la dirección mediante `aria-sort`. El folio puede copiarse sin abrir el registro.
- `RecordViewSelector`, `RecordPageSize` y `RecordPagination` coordinan la consulta. Las tarjetas y la tabla reciben la misma página de resultados. La preferencia de vista se guarda localmente por usuario.
- `CollapsibleRecordPanel`, `RecordDetailFields` y `RecordProgress` presentan el detalle lateral. Reutiliza `ActivityTimeline`, `StatusBadge`, `EmptyState` y `LoadingSkeleton` para los estados comunes.

```jsx
<div className="module-dashboard">
  <ManagementTable
    label="Registros"
    columns={columns}
    rows={pageRows}
    selectedId={selectedId}
    sort={sort}
    onSort={setSortField}
    onSelect={selectRecord}
  />
  <RecordPagination Icon={ModuleIcon} pagination={pagination} recordLabel="registros" />
</div>
```

`RecordManagement.css` aplica los tokens de `.module-dashboard`. En escritorio la lista y el detalle ocupan aproximadamente 70 % y 30 %. En pantallas estrechas se apilan y el desplazamiento de la tabla queda dentro de su región. El tema oscuro conserva los colores semánticos de selección y prioridad. Para extender el estándar, aporta descriptores y callbacks por módulo y comprueba textos largos antes de reducir la densidad.

## Reglas de la consulta

- El campo de búsqueda y los filtros usan la colección de solicitudes ya autorizada y cargada por Imprenta. Los cambios de filtro, orden o página se resuelven localmente.
- «Asignadas a mí» usa la asignación real como responsable o apoyo. «Con novedades» usa las notificaciones no leídas. «Urgentes» busca solicitudes urgentes que siguen abiertas. En el selector de prioridad, «Urgente» puede combinarse con cualquier estado. «Sin compromiso» usa el compromiso vigente y sus campos históricos.
- El detalle lateral conserva la selección al cambiar de vista. Si el registro deja de pertenecer a la página visible, se selecciona el primer resultado de la página o se presenta el estado vacío. Abrir la información completa conserva el flujo existente.
- «Generar reporte» y «Exportar» reutilizan la plantilla de reportes de Imprenta con el conjunto completo filtrado y ordenado. El permiso sigue siendo el de reportes de Imprenta.
- La actividad usa una consulta del registro seleccionado por ID, referencia histórica o folio. La respuesta se ordena por fecha registrada y se muestran hasta cinco eventos. Firestore conserva las reglas vigentes de bitácora. El historial de otras solicitudes queda fuera del panel.
- La acción de eliminar solicita la confirmación existente y aplica una baja lógica. Si Firestore rechaza esa actualización, se informa del rechazo.

## Capturas de verificación

Chrome con Firebase emulado y datos ficticios. [Escritorio claro](./capturas/light-1920.webp) · [Escritorio oscuro](./capturas/dark-1440.webp) · [Móvil](./capturas/light-390.webp).

## Detalle y herramientas de certificados

Las solicitudes abren su detalle dentro de la pestaña Solicitudes. La emisión individual y el historial también están disponibles desde Inicio. Consulta el [patrón de detalle y la compatibilidad de rutas](../imprenta-detalle/README.md).

## Aplicación en Credenciales

Credenciales comparte el contenedor, el encabezado compacto y la navegación de Solicitudes.
La gestión usa `PanelHeader`, `KpiStrip`, `DashboardPanel`, `ManagementFilter`,
`ManagementTable`, `RecordPagination`, `CollapsibleRecordPanel` y `RecordDetailFields`.
La sección emplea una cuadrícula 71/29 que pasa a una columna bajo 920 px de ancho útil.
El encabezado de Imprenta reúne las acciones de historial y alta. La ilustración del estado vacío usa los tokens del tema y el mismo acceso de alta.
El historial muestra fecha y autor en la misma colección de emisiones.

La consulta de credenciales se abre al entrar en la pestaña. El listado filtra y pagina sus
metadatos en el cliente. El detalle consulta únicamente el documento de plantilla de la
credencial seleccionada y reutiliza `CredentialStaticStage` para mostrar el anverso y el
reverso disponibles. La vista previa usa la plantilla disponible y el QR registrado.
La generación y la reimpresión abren el generador existente.

La franja usa **Vencidas** porque el modelo almacena una fecha de vigencia y carece de un
umbral de aviso previo. La fecha indicada se incluye en la vigencia, según la hora de Tijuana.
Las canceladas visibles cuentan como **Inactivas**. Para filtrar se usa **Plantilla**, el
campo almacenado en la emisión. La clasificación se aplica a la gestión interna de registros.
