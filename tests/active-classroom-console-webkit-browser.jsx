import React from "react";
import { createRoot } from "react-dom/client";
import ActiveClassroomModule from "../src/active-classroom/ActiveClassroomModule";
import "../src/styles/app.css";
const root = createRoot(document.querySelector("#app"));
root.render(<ActiveClassroomModule profile={{ uid: "admin", role: "admin", active: true }} />);
const wait = async predicate => { for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 30)); } throw new Error("La UI no quedó lista"); };
const observations = [];
async function run() {
  await wait(() => document.querySelector(".ac-console-unit"));
  const activeTab = document.querySelector(".ac-navigation button.is-active");
  const inactiveTab = document.querySelector(".ac-navigation button:not(.is-active)");
  document.documentElement.dataset.theme = "dark";
  if (getComputedStyle(activeTab).color === getComputedStyle(inactiveTab).color) throw new Error("La pestaña activa pierde su indicador en modo oscuro");
  document.documentElement.dataset.theme = "light";
  for (const section of ["Biblioteca", "Niveles", "Publicaciones", "Equipos", "Ajustes"]) {
    const button = [...document.querySelectorAll(".ac-navigation button")].find(item => item.textContent === section); button.click();
    await new Promise(resolve => setTimeout(resolve, 150));
    if (section === "Niveles") {
      await wait(() => document.querySelectorAll(".ac-section-levels .ac-console-unit").length === 6);
      const cards = [...document.querySelectorAll(".ac-section-levels .ac-console-unit h3")];
      if (!cards.some(item => item.textContent.includes("KIDS"))) throw new Error("Falta el nivel KIDS");
    }
    if (section === "Publicaciones") {
      const drafts = [...document.querySelectorAll(".ac-console-metrics button")].find(item => item.textContent.includes("Borradores pendientes"));
      if (!drafts) throw new Error("Falta el filtro de borradores");
      drafts.click();
      await wait(() => drafts.getAttribute("aria-pressed") === "true");
      drafts.click();
      const versions = [...document.querySelectorAll(".ac-inspector-tabs button")].find(item => item.textContent === "Versiones");
      versions.click();
      await wait(() => versions.getAttribute("aria-selected") === "true");
    }
    if (section === "Equipos") {
      await wait(() => document.querySelectorAll(".ac-section-teams tbody tr").length === 3);
      const branch = [...document.querySelectorAll(".ac-branch-choice")].find(item => item.textContent.includes("Aranjuez"));
      branch.click();
      await wait(() => document.querySelectorAll(".ac-section-teams tbody tr").length === 1);
      if (!document.querySelector(".ac-section-teams tbody").textContent.includes("Aula 1")) throw new Error("Filtro de sucursal incorrecto");
      const unassigned = [...document.querySelectorAll(".ac-branch-choice")].find(item => item.textContent.includes("Sin asignar"));
      unassigned.click();
      await wait(() => document.querySelectorAll(".ac-section-teams tbody tr").length === 2);
    }
    if (section === "Ajustes") {
      await wait(() => document.querySelectorAll(".ac-ambient-library tbody tr").length === 8);
      const library = document.querySelector(".ac-ambient-library");
      if (!library.textContent.includes("Nube AES") || !library.textContent.includes("Calma 1")) throw new Error("Catálogo global no muestra datos reales de la respuesta");
      [...library.querySelector("tbody tr").querySelectorAll("button")].find(item => item.getAttribute("aria-label") === "Bajar Calma 1").click();
      await wait(() => library.querySelector("tbody tr strong").textContent === "Calma 2");
      const scroll = library.querySelector(".ac-console-table-scroll"); scroll.scrollLeft = scroll.scrollWidth;
      const last = library.querySelector("tbody tr td:last-child"); if (last.getBoundingClientRect().right > scroll.getBoundingClientRect().right + 1) throw new Error("Acciones de música inaccesibles");
      observations.push({ globalMusic: true, tracks: 8, orderSaved: true, actionsAccessible: true });
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) throw new Error(`Overflow global: ${section}`);
    const header = document.querySelector(".printshop-topbar.digital-signage-header");
    if (!header || !header.querySelector('img[src="/active-classroom-icon.png"]')) throw new Error(`Header/icono institucional faltante: ${section}`);
    const heading = header.getBoundingClientRect();
    if (heading.right > innerWidth || heading.left < 248) throw new Error(`Header fuera de su área: ${section} ${JSON.stringify(heading.toJSON())}`);
    const inspector = document.querySelector(".ac-console-inspector");
    if (inspector) { inspector.scrollTop = inspector.scrollHeight; const last = inspector.querySelector(".ac-inspector-body")?.lastElementChild; if (last && last.getBoundingClientRect().bottom > inspector.getBoundingClientRect().bottom + 1) throw new Error(`Inspector inaccesible: ${section}`); }
    if (section === "Ajustes") { const table = document.querySelector(".ac-permissions-table"); if (!table || table.querySelectorAll("input[role=switch]").length !== 20) throw new Error("Permisos reales faltantes"); const scroll = table.parentElement; scroll.scrollLeft = scroll.scrollWidth; const last = table.querySelector("tr:last-child td:last-child"); if (last.getBoundingClientRect().right > scroll.getBoundingClientRect().right + 1) throw new Error("Último permiso inaccesible"); }
    observations.push({ section, viewport: [innerWidth, innerHeight], noGlobalOverflow: true, inspectorAccessible: true });
  }
  [...document.querySelectorAll(".ac-navigation button")].find(item => item.textContent === "Biblioteca").click();
  await wait(() => document.querySelector(".ac-console-unit"));
  const card = document.querySelector(".ac-console-unit");
  card.querySelector(".ac-card-menu summary").click();
  if (document.querySelector(".ac-unit-editor")) throw new Error("Menú abrió Unit por propagación");
  card.querySelector(".ac-card-select").click();
  await wait(() => document.querySelector(".ac-unit-editor"));
  if (!document.querySelector(".ac-unit-editor h1").textContent.includes("Unit")) throw new Error("Clic principal no abrió Unit");
  const tabs = [...document.querySelectorAll('.ac-unit-editor [role="tab"]')];
  const studio = tabs.find(tab => tab.textContent === "Studio");
  if (tabs.length !== 7 || !studio) throw new Error("Secciones del editor faltantes");
  studio.click();
  await wait(() => document.querySelector(".ac-studio h2"));
  const studioSections = [...document.querySelectorAll(".ac-studio-nav button")];
  if (studioSections.map(button => button.textContent).join(",") !== "Resumen,Revisiones,Editor,Alertas,Publicación") throw new Error("Secciones de Studio faltantes");
  for (const section of studioSections) {
    section.click();
    await wait(() => section.getAttribute("aria-current") === "page");
    if (document.documentElement.scrollWidth > innerWidth + 1) throw new Error(`Overflow global en Studio: ${section.textContent}`);
  }
  tabs.find(tab => tab.textContent === "Música").click();
  await wait(() => document.querySelector(".ac-unit-music"));
  if (!document.querySelector(".ac-unit-music").textContent.includes("Música ambiente de esta Unit")) throw new Error("Editor de música faltante");
  observations.push({ singleClickOpens: true, menuDoesNotOpen: true, musicEditor: true, studioNavigation: true });
  return { ok: true, observations };
}
void run().catch(error => ({ ok: false, message: String(error), observations })).then(result => { if (window.webkit?.messageHandlers?.result) window.webkit.messageHandlers.result.postMessage(JSON.stringify(result)); else { window.consoleAcceptance = result; const report = document.createElement("pre"); report.textContent = JSON.stringify(result); document.body.append(report); } });
