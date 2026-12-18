const MODULE_ICONS = {
  "active-classroom": "book",
  "print-shop": "printer",
  "printshop-signatures": "pen",
  "print-production": "layers",
  "digital-signage": "monitor",
  projects: "folder",
  editorial: "pen",
  "drive-manager": "folder",
  messages: "messages",
  "access-management": "shield",
  "user-administration": "users",
};

export function getAccessModuleIcon(id) {
  return MODULE_ICONS[id] || "grid";
}
