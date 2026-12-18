# Repository Guidelines

## Base actualizada al iniciar una tarea

Antes de auditar o modificar código, ejecutar `bash scripts/actualizar-checkout.sh`. Actualiza las referencias remotas, adelanta el checkout por fast-forward cuando es seguro y comprueba que contiene la última versión estable publicada. Resolver una base atrasada dentro de la tarea, sin pedir autorización de nuevo para la sincronización rutinaria. Si una rama activa diverge de `origin/main`, integrar la base vigente preservando su trabajo antes de implementar; no continuar silenciosamente desde una versión antigua.

El checkout principal debe permanecer en `main`, siguiendo `origin/main`; usar ramas de trabajo para implementar y devolver el principal a `main` actualizado al finalizar. Conservar los cambios locales y las ramas con trabajo pendiente. No usar `reset --hard`, limpieza de archivos ni actualización automática en segundo plano sobre tareas activas. Si falla la consulta remota, no afirmar que la base está actualizada.

## Project Structure & Module Organization

This is a Vite + React application backed by Firebase. Main code lives in `src/`: pages in `src/pages`, shared components in `src/components`, auth context in `src/context`, Firebase modules in `src/services`, utilities in `src/utils`, and global styles in `src/styles/app.css` plus `src/index.css`. Static assets belong in `public/` when served directly and `src/assets/` when imported. Firebase security files are at the root: `firestore.rules`, `storage.rules`, and `firestore.indexes.json`. Cloud Functions are a separate package in `functions/`. Rules tests live in `tests/`.

## Build, Test, and Development Commands

- `npm install`: install app dependencies.
- `npm run dev`: start Vite with HMR.
- `npm run build`: create the production `dist/` build.
- `npm run preview`: serve the built app locally.
- `npm run lint`: run ESLint for JS and JSX.
- `npm run test:rules`: run Firestore and Storage rules tests through Firebase emulators.
- `cd functions && npm install`: install Cloud Functions dependencies.
- `cd functions && npm run serve`: start the Functions emulator.

## Coding Style & Naming Conventions

Use modern ES modules and React function components. Follow the existing JSX style: 2-space indentation, double quotes, semicolons, and named helpers for non-trivial logic. Use PascalCase for components and pages such as `Dashboard.jsx`; use camelCase for utilities, services, state variables, and handlers. Keep Firebase access concentrated in `src/services` when possible. User-facing product text is mostly Spanish, so new UI copy should match that tone.

## Testing Guidelines

Automated coverage currently focuses on Firebase security rules with Node's built-in test runner and `@firebase/rules-unit-testing`. Add or update `tests/firebase-rules.test.mjs` when changing rules, auth roles, or collection access. Prefer descriptive Spanish test names that state the allowed or blocked behavior. Run `npm run test:rules` before rule/config changes and `npm run lint` before submitting code.

## Commit & Pull Request Guidelines

Recent history uses short Spanish summaries, for example `Correcciones Imprenta` and `Arreglo etiquetas`. Keep commits concise and scoped to one logical change. Pull requests should include a clear description, testing performed, linked issue or task when available, and screenshots or short recordings for visible UI changes. Note Firebase rule, index, storage, or Functions changes explicitly because they may require emulator checks or deployment coordination.

## Security & Configuration Tips

Do not commit Firebase credentials, service account files, local emulator data, or generated `dist/` artifacts. Treat `firestore.rules` and `storage.rules` as production-sensitive code and keep tests aligned with the role model.

## Centro de Accesos y Permisos

Al añadir un módulo o una operación protegida, registrar su catálogo y su fuente de autorización siguiendo [la guía de adaptadores](docs/centro-accesos/adaptadores.md). Probar que cambios de permiso y dependencias se aplican a llamadas directas y que introducir el adaptador conserva los accesos efectivos de perfiles existentes.

## Continuidad obligatoria al iniciar y durante el desarrollo

Antes de editar, ejecuta `python3 scripts/ai.py estado` y lee [el protocolo](docs/continuidad.md).
Para continuar, selecciona la tarea por solicitud y responsable, consulta su ficha y verifica
el worktree incluso si hay cambios sin confirmar. Si hay ambigüedad pregunta por el ID.
Al recibir «continúa», ejecuta también `python3 scripts/ai_auto.py ver`. Esa petición
autoriza el relevo de la tarea interrumpida. En su worktree, tras verificar que no
hay otro escritor activo, ejecuta tú mismo `python3 scripts/ai_auto.py recuperar ID codex`
(o claude para Claude Code y agy para Antigravity). No pidas al usuario un pase ni esperes al emisor.
Sin ficha, reconstruye desde el diario y Git y crea la ficha antes de editar.
Guarda avances semánticos tras cada hito, error, prueba o commit incluso sin hooks.

## Relevo automático por cuota

Si AI_SUPERVISADO=1 o recibes un contrato de etapa supervisada, ejecuta únicamente
esa etapa. El supervisor gestiona la ficha, el preflight y las demás sesiones.
No reasignes la tarea ni invoques otro agente o supervisor.

Para desarrollo local autorizado a los tres proveedores, crea la tarea en su
worktree y añade `interactiva=si` al primer `python3 scripts/ai.py guardar`
con solicitud depurada, alcance, restricciones y siguiente paso. Hazlo tú antes
de implementar, sin pedir al usuario comandos ni un pase. El guardado arranca
el supervisor y espera el resultado. No vuelvas a lanzarlo en paralelo.
Si ya estás en el worktree y debes ceder al final de tu turno, usa en su lugar
`interactiva=turno` en el último guardado y termina el turno sin más acciones.
Si no hay hook o no se identifica la sesión, usa el modo inmediato.
Consulta docs/continuidad.md. Respeta restricciones de proveedor, privacidad,
permisos y tareas de solo lectura. No actives en consultas, pausas ni cancelaciones.
Revisa la ficha, pruebas y Git antes de confirmar el resultado.
