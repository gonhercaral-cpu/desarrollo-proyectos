import { createContext, useCallback, useContext, useState } from "react";

// Guarda solo filtros y selecciones ligeras de cada subpestaña mientras el Gestor sigue abierto.
// Los datos, las escuchas y los componentes pesados se descartan al salir de la subpestaña.
export const ViewStateContext = createContext(null);

export function scopedKey(scope, name) {
  return `${scope}:${name}`;
}

export function useViewState(scope, name, initial) {
  const store = useContext(ViewStateContext);
  const key = scopedKey(scope, name);
  const [value, setValue] = useState(() => (store?.has(key) ? store.get(key) : initial));
  const update = useCallback((next) => {
    setValue((current) => {
      const resolved = typeof next === "function" ? next(current) : next;
      store?.set(key, resolved);
      return resolved;
    });
  }, [store, key]);
  return [value, update];
}
