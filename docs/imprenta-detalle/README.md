# Detalle de solicitud de Imprenta

El detalle mantiene activa la pestaña **Solicitudes**. Presenta Resumen, Alumnos y certificados, y Datos de producción. Los documentos agrupados muestran destinatarios y plantillas por grupo. El [mockup aprobado](./mockup-detalle.png) documenta la composición de referencia.

## Navegación

- El detalle se puede compartir mediante `/?page=print-shop&printTab=requests&printRequest=<id>`. Los enlaces de notificación con `requestId` conservan su destino.
- Los enlaces anteriores a `printTab=certificates` muestran el detalle cuando incluyen una solicitud y abren el historial general cuando llegan sin ID.
- Inicio ofrece un menú **Certificados** con la emisión individual y el historial. Ambos están disponibles desde el detalle cuando el perfil tiene acceso. La emisión individual empieza sin vincular la solicitud. El modo **Desde solicitud** abre el detalle correspondiente.
- El historial contextual filtra inicialmente por solicitud. **Ver historial general** amplía esa consulta. Se conservan la apertura del PDF original, la reimpresión, entrega, cancelación, baja y reparación sujetas a los permisos vigentes.
- **Volver a solicitudes** recupera filtros, orden, página, selección y posición cuando se entró desde el listado. La preferencia tabla o tarjetas sigue siendo local por perfil. La URL directa consulta el registro autorizado cuando no está disponible en la lista del módulo.
- La edición comparte el formulario de producción entre pestañas. Volver o cambiar de solicitud por los controles de Imprenta pide confirmación si hay cambios; el navegador advierte antes de recargar una solicitud con cambios pendientes.

## Patrón reutilizable

El detalle amplía los [patrones de Inicio](../imprenta-inicio/README.md) y [gestión de registros](../imprenta-solicitudes/README.md). `RecordDetailHeader` aporta el breadcrumb, el estado y las acciones de contexto. `RecordDetailMetrics` muestra cantidades y avance operativo. `RecordDetailTile` y `RecordDetailCrossLink` componen la cuadrícula y las entradas a otras secciones. Comparten tokens, iconos, `ModuleHeader`, `ModuleNavigation`, `SegmentedTabs`, `StatusBadge`, `CompactKpiCard` y `ActivityTimeline`.

```jsx
<section className="printshop-request-detail">
  <RecordDetailHeader Icon={ModuleIcon} folio={folio} status={status} onBack={goToList} />
  <RecordDetailMetrics Icon={ModuleIcon} requested={requested} delivered={delivered} pending={pending} progress={progress} />
</section>
```

En escritorio el área principal y la columna documental ocupan aproximadamente 63 % y 37 %. Las secciones y formularios pasan a menos columnas cuando disminuye el ancho útil. Las tablas desplazan dentro de su región. Mantén el detalle dentro de `.module-dashboard` para heredar los tokens de claro y oscuro. La vista previa conserva el tamaño proporcional y los colores del documento.

Las acciones rápidas llaman a los mismos manejadores que los controles de destinatarios. Se mantienen sus validaciones, confirmaciones y estados de progreso. La generación masiva se prepara cuando se usa; la vista previa del resumen carga únicamente el documento seleccionado. El avance sigue representando el estado operativo y la entrega se muestra como cantidad aparte. La actividad proviene de la bitácora del registro seleccionado.

## Capturas de verificación

Las capturas se tomaron en Chrome con datos de prueba en Firebase Emulator Suite.

| Sección | Tema claro | Tema oscuro |
| --- | --- | --- |
| Resumen | [Escritorio](./capturas/resumen-light-1920.webp) · [Móvil](./capturas/resumen-light-390.webp) | [Escritorio](./capturas/resumen-dark-1440.webp) |
| Alumnos y certificados | [Escritorio](./capturas/alumnos-light-1440.webp) | [Escritorio](./capturas/alumnos-dark-1440.webp) · [Documentos agrupados](./capturas/grupos-dark-1440.webp) |
| Datos de producción | [Escritorio](./capturas/produccion-light-1440.webp) | [Escritorio](./capturas/produccion-dark-1440.webp) |
