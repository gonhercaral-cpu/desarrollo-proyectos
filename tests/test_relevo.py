import contextlib
import io
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import test_ai

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import relevo


class Relevo(unittest.TestCase):
    setUp = test_ai.TestAiCli.setUp
    git = test_ai.TestAiCli.git
    ai = test_ai.TestAiCli.ai

    def run_task(self, quota, replies, owner="codex", dirty=False):
        self.assertEqual(self.ai(self.wt2, "nueva", "caso", owner, "demo").returncode, 0)
        self.assertEqual(self.ai(self.wt2, "guardar", "caso", owner,
                                 "solicitud=demo", "siguiente=leer").returncode, 0)
        if dirty:
            (self.wt2 / "nuevo").write_text("local")
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(self.wt2)
        root, top = relevo.ai.contexto()
        self.calls = []

        def execute(agent, prompt):
            self.calls.append(agent)
            return replies.pop(0)

        with patch.object(relevo, "available", side_effect=quota), \
             patch.object(relevo, "execute", side_effect=execute), contextlib.redirect_stdout(io.StringIO()):
            return relevo.supervise(root, top, "caso", 15, 6)

    def test_agotamiento_y_reserva(self):
        self.assertEqual(self.run_task([70, 15, 48], [("CUOTA", "corte"), ("HECHO", "ok")]), 0)
        self.assertEqual(self.calls, ["codex", "agy"])

    def test_consumo_observado(self):
        self.assertEqual(self.run_task([60, 35, 50], [("SIGUE", "paso"), ("HECHO", "ok")]), 0)
        self.assertEqual(self.calls, ["codex", "claude"])

    def test_regreso(self):
        self.assertEqual(self.run_task([5, 60], [("HECHO", "ok")], "claude"), 0)
        self.assertEqual(self.calls, ["codex"])

    def test_sin_cupo(self):
        with self.assertRaises(relevo.ai.Error):
            self.run_task([None, 0, 5], [])
        self.assertFalse(self.calls)

    def test_permiso(self):
        self.assertEqual(self.run_task([90], [("PAUSA", "permiso")], "agy"), 2)
        self.assertEqual(self.calls, ["agy"])

    def test_cambio_concurrente(self):
        with self.assertRaises(relevo.ai.Error):
            self.run_task([70], [], dirty=True)
        self.assertFalse(self.calls)


if __name__ == "__main__":
    unittest.main()
