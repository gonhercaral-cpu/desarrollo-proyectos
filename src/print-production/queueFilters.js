// Filtros de la cola de Trabajos; módulo puro para que Queue.jsx solo exporte su componente.
export const DEFAULT_QUEUE_FILTERS = { search: '', status: 'all', type: 'all', printer: 'all' };

// Tarjetas de estado que funcionan como filtros: [estado real del trabajo, etiqueta].
export const QUICK_STATES = [
  ['printing', 'En proceso'],
  ['queued', 'En cola'],
  ['paused', 'Pausado'],
  ['completed', 'Terminado'],
];
