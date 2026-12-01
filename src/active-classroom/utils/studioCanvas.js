const coordinateLimit = 60000000;
const minimumSize = 9525;
const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));

export function dragStudioBox(box, handle, dx, dy) {
  if (handle === "move") return {
    x: clamp(box.x + dx, -coordinateLimit, coordinateLimit),
    y: clamp(box.y + dy, -coordinateLimit, coordinateLimit),
  };
  const changes = {};
  if (handle.includes("w")) {
    changes.x = clamp(box.x + dx, Math.max(-coordinateLimit, box.x + box.width - coordinateLimit), Math.min(coordinateLimit, box.x + box.width - minimumSize));
    changes.width = box.width + box.x - changes.x;
  } else if (handle.includes("e")) {
    changes.width = clamp(box.width + dx, minimumSize, coordinateLimit);
  }
  if (handle.includes("n")) {
    changes.y = clamp(box.y + dy, Math.max(-coordinateLimit, box.y + box.height - coordinateLimit), Math.min(coordinateLimit, box.y + box.height - minimumSize));
    changes.height = box.height + box.y - changes.y;
  } else if (handle.includes("s")) {
    changes.height = clamp(box.height + dy, minimumSize, coordinateLimit);
  }
  return changes;
}

export function studioSlideEdits(edits, index) {
  return (edits || []).filter(edit => edit.slideIndex === index).map(edit =>
    Object.fromEntries(Object.entries(edit).sort(([a], [b]) => a.localeCompare(b))),
  ).sort((a, b) => a.id.localeCompare(b.id));
}
