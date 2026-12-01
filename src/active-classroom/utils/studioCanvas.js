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

export function studioBounds(box, canvas) {
  return {
    left: `${box.x / canvas.width * 100}%`, top: `${box.y / canvas.height * 100}%`,
    width: `${box.width / canvas.width * 100}%`, height: `${box.height / canvas.height * 100}%`,
  };
}

export function studioCroppedSlide(box, canvas) {
  return {
    left: `${-box.x / box.width * 100}%`, top: `${-box.y / box.height * 100}%`,
    width: `${canvas.width / box.width * 100}%`, height: `${canvas.height / box.height * 100}%`,
  };
}

export function studioDragVisual(frame, original, edit, canvas) {
  if (!frame) return null;
  const box = { ...original, ...edit };
  if (!box.width || !box.height || box.removeImage) return null;
  const animated = frame.animation?.images?.find(image => {
    const fractions = [box.x / canvas.width, box.y / canvas.height, box.width / canvas.width, box.height / canvas.height];
    return [image.x, image.y, image.width, image.height].every((value, index) => Math.abs(value - fractions[index]) < 0.001);
  });
  return animated ? { url: animated.url } : { url: frame.url, crop: studioCroppedSlide(box, canvas) };
}
