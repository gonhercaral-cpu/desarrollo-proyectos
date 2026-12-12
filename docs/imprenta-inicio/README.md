# Inicio de Imprenta y componentes de dashboard

El Inicio concentra los cuatro indicadores operativos, el trabajo en curso, las alertas, la bitácora y el análisis del módulo. El encabezado global y la navegación lateral siguen perteneciendo a la aplicación. El mockup aprobado ilustra el ancho de contenido y la jerarquía visual. Consulta la [referencia aprobada](./mockup-inicio-imprenta.png).

## Estilos compartidos

Importa `src/components/module-dashboard/ModuleDashboard.css` una vez y renderiza los componentes dentro de `.module-dashboard`. La raíz establece el tema, la tipografía heredada del sistema (Segoe UI, Arial y sans serif) y el contenedor para las consultas responsivas. Para otro módulo usa su propia clase de integración además de la clase compartida.

| Familia | Tokens y criterio |
| --- | --- |
| Superficies | `--md-bg`, `--md-surface`, `--md-stripe` y `--md-border`. El claro parte de `#f0f5fd` y usa texto `#0c1b3f`. |
| Acción | `--md-accent` para enlaces y foco. `--md-accent-fill` y `--md-accent-on` para acciones principales. |
| Estados | `data-tone` admite azul, verde, naranja, rojo, morado, verde azulado y neutro mediante los nombres de código `blue`, `green`, `orange`, `red`, `purple`, `teal` y `neutral`. Combina color con texto o icono. |
| Tipografía | Etiquetas de 11–13 px equivalentes en rem, títulos de panel de 18 px y cifras de 22–25 px. Conserva la jerarquía y verifica zoom y textos largos. |
| Espaciado, bordes y sombras | Separación base de 12 px e interior de 14 px. Radios de 8, 11 y 15 px. Controles de 36 px e iconos base de 16 px. Usa `--md-shadow` en paneles y `--md-shadow-raised` en desplegables. |
| Gráficas | Usa la serie semántica `--md-chart-*`, etiquetas por serie, unidades explícitas y valores en tooltips. |
| Oscuro | `html[data-theme="dark"]` cambia superficies, texto, estados, controles y series. El tema global activa los tokens, y cada dashboard hereda el conjunto completo. |

Usa el componente de iconos del módulo mediante la prop `Icon`, con la firma `({ name })`, y añade SVG solo cuando el catálogo vigente no ofrezca un equivalente. A ancho amplio, los tres paneles operativos guardan proporciones cercanas a 2:1:1. Los puntos de ajuste del contenedor están en la hoja compartida y reorganizan paneles y gráficas a medida que el ancho útil disminuye. La navegación mide el ancho de cada opción y habilita «Más pestañas» cuando hace falta. Las tablas permiten desplazamiento dentro de su región.

## Componentes y contrato

Las pestañas de Imprenta colocan las acciones principales en el encabezado compartido. La navegación identifica la pestaña activa y, cuando hay indicadores, estos aparecen inmediatamente después. Evita repetir el nombre de la pestaña o la acción principal en un segundo encabezado.

| Componente | Responsabilidad |
| --- | --- |
| `ModuleHeader`, `QuickActions`, `ModuleNavigation` | Identidad, búsqueda contextual, acciones y navegación con desbordamiento. |
| `KpiStrip`, `CompactKpiCard`, `StatusBadge` | Indicadores, valores y estados semánticos. |
| `DashboardPanel`, `PanelHeader`, `PanelFooter`, `SegmentedTabs` | Paneles con pestañas y accesos a vistas completas. |
| `CompactDataTable`, `DashboardItems`, `ActivityTimeline` | Tablas operativas, alertas y eventos. |
| `AnalyticsDashboard`, `AnalyticsFilterBar`, `AnalyticsChartCard`, `RankingChart`, `DonutChart` | Contenedor estadístico, periodo, filtros, gráfica temporal, ranking y distribución. |
| `EmptyState`, `LoadingSkeleton`, `DashboardError` | Resultados vacíos, datos en carga y fallos recuperables. |

```jsx
<div className="module-dashboard">
  <KpiStrip Icon={ModuleIcon} label="Indicadores operativos" metrics={metrics} />
  <DashboardPanel Icon={ModuleIcon} icon="list" title="Trabajo actual" footer={footer}>
    <CompactDataTable label="Registros recientes" columns={columns} rows={rows} />
  </DashboardPanel>
</div>
```

El módulo aporta los datos, los permisos y las acciones. Usa `{ key, label }` para las columnas y `{ id, label, cells, onClick }` para las filas. Una acción de navegación debe usar el flujo de destino y respetar su control de acceso. Limita los resúmenes a pocos registros y señala el total en el acceso a la sección completa. Reutiliza las reglas de negocio en los indicadores y en sus destinos.

Para añadir una categoría al análisis, registra su `key`, etiqueta e icono y devuelve `metrics`, `filters`, `chart`, `rankings` y `distributions` desde un proveedor. La categoría se calcula cuando se selecciona. Usa `{ label, value }` para los puntos de cada serie, `{ label, count }` para los grupos y `{ value, label }` en las opciones. Los filtros pueden cambiar según la categoría.

## Lectura de las estadísticas de Imprenta

- **Certificados.** La línea y los indicadores de solicitados y entregados cuentan documentos. Los estados del trabajo cuentan solicitudes. La serie de entregas exige una fecha de entrega registrada. El estado de la solicitud corresponde al estado actual. Un nivel puede contar una solicitud compartida con otros niveles.
- **Libros.** El catálogo identifica libros. Las entradas procedentes de producción y las salidas registradas describen el movimiento histórico. El saldo y los mínimos corresponden al inventario actual. El plantel se identifica cuando figura en el movimiento o en su solicitud asociada.
- **Producción.** Los indicadores por alta describen la cohorte de lotes del periodo y su avance registrado. La serie de cierres usa las fechas disponibles y el cumplimiento utiliza lotes terminados con cantidades planeadas. El tiempo de fabricación requiere fechas válidas de inicio y finalización.
- **Insumos.** El saldo y la reposición usan los umbrales configurados. Las entradas y salidas se cuentan como movimientos cuando la selección reúne unidades diferentes. Al filtrar a una unidad compatible, la serie indica cantidades de esa unidad.
- **Periodos y actividad.** Los rangos se calculan en `America/Tijuana`. El corte máximo es el momento de consulta. La comparación usa periodos equivalentes y se omite el porcentaje cuando la base es cero. El Inicio consulta las últimas acciones de la bitácora y muestra hasta cuatro. Los vencimientos consideran compromisos reales, con una ventana de siete días además de los atrasados.

Para comprobar el diseño, prueba ambos temas en escritorio, tablet y móvil. Recorre la navegación, la búsqueda, las pestañas y los filtros con teclado. Usa Firebase emulado para capturas con datos de muestra y prueba con perfiles que tengan permisos distintos.

## Capturas de verificación

Las capturas se generaron con datos ficticios en Firebase emulado. [Escritorio claro](./capturas/light-1920.webp) · [Escritorio oscuro](./capturas/dark-1440.webp) · [Móvil](./capturas/light-390.webp).

## Gestión de registros

La pestaña Solicitudes usa los mismos tokens y componentes de Imprenta. El patrón de gestión incorpora encabezado operativo, filtros combinables, tabla y tarjetas, paginación, paneles plegables, progreso y actividad por registro. Consulta el [contrato y la referencia aprobada](../imprenta-solicitudes/README.md).

La [Bitácora de Imprenta](../imprenta-bitacora/README.md) reutiliza el encabezado, la navegación y los componentes compactos del módulo. Su documentación incluye las reglas de agrupación, el tratamiento del historial y los estados de carga parcial.
