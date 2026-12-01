// Visual tone for status badges (`ac-console-status is-<tone>`).
export function statusTone(state) {
  return ["Publicado", "En línea", "Activo", "Disponible"].includes(state) ? "positive" : ["Error", "Revocado"].includes(state) ? "error" : "pending";
}
