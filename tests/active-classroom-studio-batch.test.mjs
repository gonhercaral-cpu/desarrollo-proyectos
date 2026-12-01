import assert from "node:assert/strict";
import { test } from "node:test";
import { planCanvasFit } from "../src/active-classroom/utils/studioBatch.js";
import { dragStudioBox, studioSlideEdits } from "../src/active-classroom/utils/studioCanvas.js";

test("Studio propone ajustes en varias diapositivas conservando el texto y las correcciones previas", () => {
  const layouts = [
    { slideIndex: 0, width: 100, height: 100, elements: [{ id: "1", x: 0, y: 92, width: 120, height: 20 }] },
    { slideIndex: 5, width: 80, height: 100, elements: [{ id: "1", x: -10, y: 0, width: 10, height: 10 }, { id: "2", x: 3, y: 3, width: 6, height: 7 }] },
  ];
  const edits = [{ slideIndex: 0, id: "1", text: "Respuesta" }, { slideIndex: 9, id: "4", x: 8 }];
  const proposal = planCanvasFit(layouts, edits);
  assert.deepEqual(proposal.changes.map(({ slideIndex, before, after }) => ({ slideIndex, before, after })), [
    { slideIndex: 0, before: [0, 92, 120, 20], after: [0, 80, 100, 20] },
    { slideIndex: 5, before: [-10, 0, 10, 10], after: [0, 0, 10, 10] },
  ]);
  assert.equal(proposal.edits[0].text, "Respuesta");
  assert.deepEqual(proposal.edits[1], edits[1]);
  assert.equal(edits[0].x, undefined);
});

test("los tiradores mantienen fijo el borde opuesto al mover o redimensionar", () => {
  const box = { x: 100000, y: 150000, width: 500000, height: 400000 };
  assert.deepEqual(dragStudioBox(box, "move", 20000, -30000), { x: 120000, y: 120000 });
  assert.deepEqual(dragStudioBox(box, "nw", -20000, 30000), { x: 80000, y: 180000, width: 520000, height: 370000 });
  assert.deepEqual(dragStudioBox(box, "se", 30000, -20000), { width: 530000, height: 380000 });
  assert.deepEqual(dragStudioBox(box, "e", -500001, 123), { width: 9525 });
  assert.deepEqual(dragStudioBox(box, "w", 501000, 0), { x: 590475, width: 9525 });
});

test("la vista previa compara cambios de una sola diapositiva sin depender del orden de Firestore", () => {
  const edits = [{ slideIndex: 1, id: "2", x: 6 }, { slideIndex: 0, id: "8", text: "Otro" }, { x: 7, id: "1", slideIndex: 1 }];
  const same = [{ id: "1", x: 7, slideIndex: 1 }, { x: 6, id: "2", slideIndex: 1 }];
  assert.equal(JSON.stringify(studioSlideEdits(edits, 1)), JSON.stringify(studioSlideEdits(same, 1)));
  assert.deepEqual(studioSlideEdits(edits, 2), []);
});
