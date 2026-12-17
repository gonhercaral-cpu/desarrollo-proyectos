// Predicados de Imprenta copiados 1:1 de firestore.rules (profileDataIsPrintshop, canAccessPrintshop,
// canCreatePrintProduct) y de functions/getPrintProductionActor. Cambiar quién cuenta como Imprenta
// NO es parte del Centro de Accesos: tests/access-center.test.cjs falla si los datos divergen.
const PRINTSHOP_EXACT = Object.freeze(["Imprenta", "Impresión", "Impresion", "Soporte Técnico", "Soporte tecnico", "Soporte técnico"]);
const PRINTSHOP_LOWER = Object.freeze(["imprenta", "impresión", "impresion", "soporte técnico", "soporte tecnico"]);
const PRODUCTION_EXACT = Object.freeze(["Imprenta", "Impresión", "Impresion"]);
const PRODUCTION_LOWER = Object.freeze(["imprenta", "impresión", "impresion"]);

function hasDepartmentName(profile, exactNames, lowerNames) {
  const strings = ["area", "department", "departmentName", "team"];
  return strings.some(field => typeof profile[field] === "string" && lowerNames.includes(profile[field].toLowerCase()))
    || ["departmentNames", "departments"].some(field => Array.isArray(profile[field]) && exactNames.some(name => profile[field].includes(name)));
}

function rulesAdminRole(profile) {
  return typeof profile.role === "string" && /^ *admin *$/.test(profile.role.toLowerCase());
}

// firestore.rules canAccessPrintshop()
function canAccessPrintshopByRules(profile = {}) {
  return profile.active === true && (rulesAdminRole(profile) || hasDepartmentName(profile, PRINTSHOP_EXACT, PRINTSHOP_LOWER));
}

// firestore.rules canCreatePrintProduct()
function canCreatePrintProductByRules(profile = {}) {
  return profile.active === true && (rulesAdminRole(profile)
    || (typeof profile.role === "string" && profile.role.toLowerCase() === "collaborator"
      && hasDepartmentName(profile, PRODUCTION_EXACT, PRODUCTION_LOWER)));
}

const clean = value => (typeof value === "string" ? value.trim() : "");

// functions/index.js getPrintProductionActor (sin el perfil de administrador).
function qualifiesAsProductionActor(profile = {}) {
  if (profile.active !== true || profile.deleted || profile.archived) return false;
  if (clean(profile.role).toLowerCase() === "admin") return true;
  if (clean(profile.role).toLowerCase() !== "collaborator") return false;
  const values = [profile.area, profile.department, profile.departmentName, profile.team,
    ...(Array.isArray(profile.departments) ? profile.departments : []),
    ...(Array.isArray(profile.departmentNames) ? profile.departmentNames : [])];
  return values.some(value => PRODUCTION_LOWER.includes(clean(value).toLowerCase()));
}

const TECHNICAL_EXACT = ["Soporte Técnico", "Soporte tecnico", "Soporte técnico", "Soporte Técnico / Imprenta", "Soporte Tecnico / Imprenta"];
function canAccessTechnicalSupportByRules(profile) {
  return hasDepartmentName(profile, TECHNICAL_EXACT, TECHNICAL_EXACT.map(name => name.toLowerCase()));
}

module.exports = { PRINTSHOP_EXACT, PRINTSHOP_LOWER, PRODUCTION_EXACT, PRODUCTION_LOWER, canAccessPrintshopByRules, canCreatePrintProductByRules, qualifiesAsProductionActor, canAccessTechnicalSupportByRules };
