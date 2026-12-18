import json
import subprocess
from test_ai import TestAiCli as Base, SCRIPT

# Reutilizar el entorno de dos worktrees sin duplicar los casos de la suite base.
class Auto(Base):
    def event(self, agent, kind, **data):
        config = ".codex/hooks.json" if agent == "codex" else ".claude/settings.json"
        command = json.loads((SCRIPT.parents[1] / config).read_text())["hooks"][kind][0]["hooks"][0]["command"]
        return subprocess.run(command, shell=True, cwd=self.wt1, check=True, text=True,
                              capture_output=True, input=json.dumps(dict(session_id=agent,
                              hook_event_name=kind, **data))).stdout

    def test_corte(self):
        import shutil
        (self.wt1 / "scripts").mkdir()
        for path in (SCRIPT, SCRIPT.with_name("ai_auto.py")):
            shutil.copy(path, self.wt1 / "scripts")
        self.assertEqual(self.ai(self.wt1, "nueva", "demo", "codex", "web").returncode, 0)
        self.event("codex", "UserPromptSubmit", prompt="arreglar vista")
        (self.wt1 / "archivo").write_text("preservar")
        self.event("codex", "PostToolUse", tool_name="shell", tool_response="privado")
        text = self.event("claude", "UserPromptSubmit", prompt="continúa")
        self.assertIn("arreglar vista", text)
        self.assertIn("archivo", text)
        self.assertNotIn("privado", text)
        subprocess.run(["python3", SCRIPT.with_name("ai_auto.py"), "recuperar", "demo", "claude"],
                       cwd=self.wt1, check=True)
        self.assertIn("propietario=claude", self.ai(self.wt1, "ver", "demo").stdout)
        self.assertNotEqual(self.ai(self.wt1, "verificar", "demo").returncode, 0)
        self.event("claude", "Stop", last_assistant_message="token=secreto123")
        text = self.event("codex", "UserPromptSubmit", prompt="continúa")
        self.assertNotIn("secreto123", text)
        self.assertIn("omitido", text)
        self.assertEqual((self.wt1 / "archivo").read_text(), "preservar")


if __name__ == "__main__":
    import unittest
    unittest.main(defaultTest="Auto", verbosity=2)
