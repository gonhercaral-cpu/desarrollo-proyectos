import contextlib
import fcntl
import io
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import test_ai

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai
import ai_auto
import interactivo


class Interactivo(unittest.TestCase):
    git = test_ai.TestAiCli.git

    def setUp(self):
        test_ai.TestAiCli.setUp(self)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(self.wt2)
        self.root, self.top = ai.contexto()
        output = contextlib.redirect_stdout(io.StringIO())
        output.__enter__()
        self.addCleanup(output.__exit__, None, None, None)

    def prepare(self, agent):
        ai.cmd_nueva(self.root, self.top, "demo", agent, "local")
        event = dict(hook_event_name="UserPromptSubmit", session_id="session", prompt="demo")
        if agent == "agy":
            event = dict(hookEventName="PreInvocation", conversationId="session", lastUserInput="demo")
        ai_auto.hook(agent, event)
        ai.cmd_guardar(self.root, self.top, "demo", agent, "solicitud=demo", "siguiente=leer",
                       "interactiva=turno")
        return event

    def test_stop_codex_una_vez(self):
        event = self.prepare("codex")
        event.update(hook_event_name="Stop")
        with patch("interactivo.despachar", wraps=interactivo.despachar) as dispatch, \
             patch("interactivo.iniciar") as launch:
            ai_auto.hook("codex", event)
            ai_auto.hook("codex", event)
            dispatch.assert_called_once()
            launch.assert_called_once()
            self.assertNotIn("--omitir-titular", launch.call_args.args[0])

    def test_claude_agotado(self):
        event = self.prepare("claude")
        event.update(hook_event_name="StopFailure", error="rate_limit")
        with patch("interactivo.iniciar") as launch:
            ai_auto.hook("claude", event)
            self.assertIn("--omitir-titular", launch.call_args.args[0])

    def test_agy_cancelado_no_reanuda(self):
        event = self.prepare("agy")
        event.update(hookEventName="Stop", terminationReason="USER_CANCELED", fullyIdle=True)
        with patch("interactivo.iniciar") as launch:
            ai_auto.hook("agy", event)
            event.update(terminationReason="NO_TOOL_CALL")
            ai_auto.hook("agy", event)
            launch.assert_not_called()

    def test_agy_trabajo_activo(self):
        event = self.prepare("agy")
        event.update(hookEventName="Stop", terminationReason="ERROR", error="quota exceeded", fullyIdle=False)
        self.assertFalse(interactivo.agotado("agy", event))
        event.update(fullyIdle=True)
        self.assertTrue(interactivo.agotado("agy", event))

    def test_ficha_ocupada(self):
        self.prepare("claude")
        with open(os.path.join(self.root, "demo.lock"), "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with self.assertRaises(ai.Error):
                ai.cmd_cerrar(self.root, self.top, "demo", "claude")

    def test_otra_sesion_y_recursion(self):
        event = self.prepare("codex")
        with patch("interactivo.iniciar") as launch:
            ai_auto.hook("codex", dict(event, session_id="otra", hook_event_name="Stop"))
            with patch.dict(os.environ, AI_SUPERVISADO="1"):
                ai_auto.hook("codex", dict(event, hook_event_name="Stop"))
            launch.assert_not_called()

    def test_arbol_modificado(self):
        event = self.prepare("claude")
        (self.wt2 / "nuevo").write_text("local")
        with self.assertRaises(ai.Error):
            ai_auto.hook("claude", dict(event, hook_event_name="Stop"))

    def test_guardado_inmediato(self):
        ai.cmd_nueva(self.root, self.top, "demo", "agy", "local")
        with patch("interactivo.iniciar") as launch:
            launch.return_value.wait.return_value = 0
            result = ai.cmd_guardar(self.root, self.top, "demo", "agy", "solicitud=demo",
                                    "siguiente=leer", "interactiva=si")
            self.assertEqual(result, 0)
            launch.assert_called_once()


if __name__ == "__main__":
    unittest.main()
