import concurrent.futures
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "ai.py"
CAMPOS = (
    "solicitud",
    "objetivo",
    "requisitos",
    "restricciones",
    "plan",
    "avances",
    "pendientes",
    "decisiones",
    "errores",
    "pruebas",
    "faltan",
    "despliegue",
    "riesgos",
    "siguiente",
)


def pares_campos(excluir=(), extra=None):
    datos = {c: f"valor {c}" for c in CAMPOS if c not in excluir}
    if extra:
        datos.update(extra)
    return [f"{k}={v}" for k, v in datos.items()]


class TestAiCli(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        raiz = Path(self.tmp.name)
        self.wt1 = raiz / "principal"
        self.wt2 = raiz / "otro"
        self.wt1.mkdir()
        self.git(self.wt1, "init")
        self.git(self.wt1, "config", "user.name", "Test")
        self.git(self.wt1, "config", "user.email", "test@example.com")
        self.git(self.wt1, "commit", "--allow-empty", "-m", "init")
        self.git(self.wt1, "worktree", "add", "-b", "otro", str(self.wt2))

    def git(self, cwd, *args):
        return subprocess.run(
            ["git", *args],
            cwd=cwd,
            text=True,
            capture_output=True,
            check=True,
        )

    def ai(self, cwd, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *args],
            cwd=cwd,
            text=True,
            capture_output=True,
        )

    def carrera(self, llamadas):
        barrera = threading.Barrier(len(llamadas))

        def lanzar(item):
            cwd, args = item
            barrera.wait()
            return self.ai(cwd, *args)

        with concurrent.futures.ThreadPoolExecutor(max_workers=len(llamadas)) as pool:
            return list(pool.map(lanzar, llamadas))

    def test_relevo_ambos_sentidos_ficha_completa_y_propietario_anterior(self):
        self.assertEqual(self.ai(self.wt1, "nueva", "tarea-relevo", "codex", "rec-relevo").returncode, 0)
        self.assertEqual(
            self.ai(self.wt1, "guardar", "tarea-relevo", "codex", *pares_campos(excluir=("siguiente",))).returncode,
            0,
        )
        self.assertNotEqual(self.ai(self.wt1, "pasar", "tarea-relevo", "codex", "claude").returncode, 0)

        self.assertEqual(
            self.ai(self.wt1, "guardar", "tarea-relevo", "codex", "siguiente=revisar claude").returncode,
            0,
        )
        self.assertNotEqual(self.ai(self.wt1, "pasar", "tarea-relevo", "codex", "agente-invalido").returncode, 0)
        self.assertEqual(self.ai(self.wt1, "pasar", "tarea-relevo", "codex", "claude").returncode, 0)

        self.assertNotEqual(
            self.ai(self.wt1, "guardar", "tarea-relevo", "codex", "avances=intruso").returncode,
            0,
        )
        self.assertNotEqual(self.ai(self.wt1, "pasar", "tarea-relevo", "codex", "agy").returncode, 0)
        self.assertNotEqual(self.ai(self.wt1, "cerrar", "tarea-relevo", "codex").returncode, 0)
        self.assertNotEqual(
            self.ai(self.wt1, "guardar", "tarea-relevo", "agy", "avances=tercero").returncode,
            0,
        )

        self.assertEqual(
            self.ai(
                self.wt1,
                "guardar",
                "tarea-relevo",
                "claude",
                "avances=hecho claude",
                "siguiente=volver codex",
            ).returncode,
            0,
        )
        self.assertEqual(self.ai(self.wt1, "pasar", "tarea-relevo", "claude", "codex").returncode, 0)
        self.assertNotEqual(
            self.ai(self.wt1, "guardar", "tarea-relevo", "claude", "avances=tarde").returncode,
            0,
        )
        self.assertNotEqual(self.ai(self.wt1, "cerrar", "tarea-relevo", "claude").returncode, 0)

        self.assertEqual(self.ai(self.wt1, "pasar", "tarea-relevo", "codex", "agy").returncode, 0)
        self.assertEqual(
            self.ai(self.wt1, "guardar", "tarea-relevo", "agy", "avances=hecho agy").returncode,
            0,
        )
        ficha = self.ai(self.wt1, "ver", "tarea-relevo")
        self.assertEqual(ficha.returncode, 0)
        for esperado in ("tarea-relevo", "agy", "valor solicitud", "hecho agy", "volver codex"):
            self.assertIn(esperado, ficha.stdout)

        self.assertEqual(self.ai(self.wt1, "pasar", "tarea-relevo", "agy", "claude").returncode, 0)
        self.assertEqual(self.ai(self.wt1, "cerrar", "tarea-relevo", "claude").returncode, 0)
        self.assertNotEqual(
            self.ai(self.wt1, "guardar", "tarea-relevo", "claude", "avances=cerrada").returncode,
            0,
        )
        estado = self.ai(self.wt1, "estado")
        self.assertEqual(estado.returncode, 0)
        self.assertNotIn("tarea-relevo", estado.stdout)

    def test_verificar_falla_si_cambia_contenido_sin_commit_y_preserva_cambios(self):
        self.assertEqual(self.ai(self.wt1, "nueva", "tarea-ver", "codex", "rec-ver").returncode, 0)
        archivo = self.wt1 / "borrador.txt"
        archivo.write_text("contenido-v1\n", encoding="utf-8")

        self.assertEqual(
            self.ai(self.wt1, "guardar", "tarea-ver", "codex", *pares_campos()).returncode,
            0,
        )
        self.assertEqual(self.ai(self.wt1, "verificar", "tarea-ver").returncode, 0)
        self.assertEqual(archivo.read_text(encoding="utf-8"), "contenido-v1\n")

        self.assertEqual(self.ai(self.wt1, "pasar", "tarea-ver", "codex", "claude").returncode, 0)
        self.assertEqual(archivo.read_text(encoding="utf-8"), "contenido-v1\n")
        self.assertEqual(self.ai(self.wt1, "verificar", "tarea-ver").returncode, 0)

        archivo.write_text("contenido-v2\n", encoding="utf-8")
        self.assertNotEqual(self.ai(self.wt1, "verificar", "tarea-ver").returncode, 0)

        self.assertEqual(
            self.ai(self.wt1, "guardar", "tarea-ver", "claude", "avances=version-v2").returncode,
            0,
        )
        self.assertEqual(self.ai(self.wt1, "verificar", "tarea-ver").returncode, 0)
        self.assertEqual(archivo.read_text(encoding="utf-8"), "contenido-v2\n")

    def test_recuperacion_tras_interrupcion_y_pendientes(self):
        self.assertEqual(self.ai(self.wt1, "nueva", "tarea-recup", "claude", "rec-recup").returncode, 0)
        trabajo = self.wt1 / "nota.txt"
        trabajo.write_text("avance-parcial\n", encoding="utf-8")

        self.assertEqual(
            self.ai(
                self.wt1,
                "guardar",
                "tarea-recup",
                "claude",
                "solicitud=migrar modulo",
                "avances=paso uno",
                "pendientes=completar pruebas",
                "siguiente=correr suite",
            ).returncode,
            0,
        )

        estado = self.ai(self.wt1, "estado")
        self.assertEqual(estado.returncode, 0)
        self.assertIn("tarea-recup", estado.stdout)

        ficha = self.ai(self.wt1, "ver", "tarea-recup")
        self.assertEqual(ficha.returncode, 0)
        for texto in ("claude", "migrar modulo", "paso uno", "completar pruebas", "correr suite"):
            self.assertIn(texto, ficha.stdout)
        self.assertEqual(self.ai(self.wt1, "verificar", "tarea-recup").returncode, 0)

        self.assertEqual(
            self.ai(self.wt1, "guardar", "tarea-recup", "claude", "avances=paso dos").returncode,
            0,
        )
        ficha2 = self.ai(self.wt1, "ver", "tarea-recup")
        self.assertEqual(ficha2.returncode, 0)
        for texto in ("migrar modulo", "completar pruebas", "paso dos"):
            self.assertIn(texto, ficha2.stdout)

        self.assertEqual(
            self.ai(
                self.wt1,
                "guardar",
                "tarea-recup",
                "claude",
                *pares_campos(extra={"pendientes": "ninguno pendiente"}),
            ).returncode,
            0,
        )
        self.assertIn("ninguno pendiente", self.ai(self.wt1, "ver", "tarea-recup").stdout)
        self.assertEqual(self.ai(self.wt1, "pasar", "tarea-recup", "claude", "agy").returncode, 0)
        self.assertEqual(trabajo.read_text(encoding="utf-8"), "avance-parcial\n")

    def test_bloqueo_worktree_recurso_y_liberacion(self):
        self.assertEqual(self.ai(self.wt1, "nueva", "tarea-alfa", "codex", "rec-compartido").returncode, 0)
        self.assertNotEqual(self.ai(self.wt1, "nueva", "tarea-otra", "claude", "rec-libre").returncode, 0)
        self.assertNotEqual(self.ai(self.wt2, "nueva", "tarea-beta", "claude", "rec-compartido").returncode, 0)
        self.assertEqual(self.ai(self.wt2, "nueva", "tarea-beta", "claude", "rec-beta").returncode, 0)

        for cwd in (self.wt1, self.wt2):
            estado = self.ai(cwd, "estado")
            self.assertEqual(estado.returncode, 0)
            self.assertIn("tarea-alfa", estado.stdout)
            self.assertIn("tarea-beta", estado.stdout)

        self.assertEqual(self.ai(self.wt1, "cerrar", "tarea-alfa", "codex").returncode, 0)
        estado_tras_cierre = self.ai(self.wt1, "estado")
        self.assertEqual(estado_tras_cierre.returncode, 0)
        self.assertNotIn("tarea-alfa", estado_tras_cierre.stdout)
        self.assertIn("tarea-beta", estado_tras_cierre.stdout)

        self.assertEqual(self.ai(self.wt2, "cerrar", "tarea-beta", "claude").returncode, 0)
        self.assertEqual(self.ai(self.wt2, "nueva", "tarea-gamma", "agy", "rec-compartido").returncode, 0)

    def test_concurrencia_recurso_exclusivo(self):
        resultados = self.carrera(
            [
                (self.wt1, ("nueva", "tarea-c1", "codex", "rec-carrera")),
                (self.wt2, ("nueva", "tarea-c2", "claude", "rec-carrera")),
            ]
        )
        exitosos = [r for r in resultados if r.returncode == 0]
        fallidos = [r for r in resultados if r.returncode != 0]
        self.assertEqual(len(exitosos), 1)
        self.assertEqual(len(fallidos), 1)

    def test_concurrencia_una_tarea_por_worktree(self):
        resultados = self.carrera(
            [
                (self.wt1, ("nueva", "tarea-w1", "codex", "rec-w1")),
                (self.wt1, ("nueva", "tarea-w2", "agy", "rec-w2")),
            ]
        )
        exitosos = [r for r in resultados if r.returncode == 0]
        fallidos = [r for r in resultados if r.returncode != 0]
        self.assertEqual(len(exitosos), 1)
        self.assertEqual(len(fallidos), 1)

    def test_paralelo_independiente_y_pase_obsoleto(self):
        resultados = self.carrera([
            (self.wt1, ("nueva", "uno", "codex", "web")),
            (self.wt2, ("nueva", "dos", "claude", "desktop")),
        ])
        self.assertEqual([r.returncode for r in resultados], [0, 0])
        self.assertEqual(self.ai(self.wt1, "guardar", "uno", "codex", *pares_campos()).returncode, 0)
        self.assertNotEqual(self.ai(self.wt1, "guardar", "uno", "codex", "plan=token=ejemplo123").returncode, 0)
        (self.wt1 / "nuevo").write_text("cambio")
        self.assertNotEqual(self.ai(self.wt1, "pasar", "uno", "codex", "claude").returncode, 0)
        self.assertEqual(self.ai(self.wt2, "verificar", "dos").returncode, 0)

    def test_id_inseguro_y_agente_invalido(self):
        self.assertNotEqual(self.ai(self.wt1, "nueva", "tarea-ag", "desconocido", "rec-x").returncode, 0)
        ids_malos = ("../escape", "a/b", "a\\b", "..", ".", "", "id espacio", "/absoluto", "-flag")
        for malo in ids_malos:
            with self.subTest(id_malo=malo):
                self.assertNotEqual(self.ai(self.wt1, "nueva", malo, "codex", "rec-seg").returncode, 0)
                self.assertNotEqual(self.ai(self.wt1, "ver", malo).returncode, 0)
                self.assertNotEqual(self.ai(self.wt1, "verificar", malo).returncode, 0)
        self.assertFalse((Path(self.tmp.name) / "escape").exists())


if __name__ == "__main__":
    unittest.main()
