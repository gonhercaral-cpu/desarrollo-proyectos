"""Despacho de una ficha local autorizada. No interpreta el texto del chat como contrato."""
import fcntl
import os
import re
from subprocess import Popen as iniciar, DEVNULL
import sys

import ai


def agotado(agent, event):
    if agent == "claude":
        return event.get("hook_event_name") == "StopFailure" and event.get("error") == "rate_limit"
    if agent == "agy":
        return (event.get("hookEventName") == "Stop" and event.get("fullyIdle") is True
                and event.get("terminationReason") == "ERROR"
                and bool(re.search(r"quota exceeded|resource_exhausted|rate.limit|usage limit",
                                   event.get("error", ""), re.I)))
    return False


def pendiente(task):
    return (task.get("interactiva") is True and task["estado"] == "abierta"
            and task["rama"] not in ("main", "HEAD")
            and task["ficha"]["solicitud"].strip() and task["ficha"]["siguiente"].strip()
            and not task["ficha"]["siguiente"].startswith(("PAUSA:", "HECHO:")))


def despachar(root, top, task, excluir=False, esperar=False):
    if os.getenv("AI_SUPERVISADO") or not pendiente(task):
        return
    tid = task["id"]
    ai.valida_id(tid)
    with open(os.path.join(root, tid + ".lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with ai.bloqueo(root):
            actual = ai.propia(root, top, tid, task["propietario"], supervisor=True)
            if actual["version"] != task["version"] or actual["base"] != ai.captura():
                raise ai.Error("Ficha o árbol modificados. Reconciliar antes de delegar.")
            actual["interactiva"] = False
            ai.escribir(root, actual, "despacho interactivo")
        cmd = [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "relevo.py"),
               tid, "--descriptor", str(lock.fileno()), "--version-ficha", str(actual["version"])]
        if excluir:
            cmd.append("--omitir-titular")
        path = os.path.join(root, tid + ".log")
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600), "a") as log:
            proc = iniciar(cmd, cwd=top, stdin=DEVNULL, stdout=log,
                           stderr=log, pass_fds=(lock.fileno(),), start_new_session=True)
    if esperar:
        result = proc.wait()
        ai.cmd_ver(root, top, tid)
        return result
    return proc.pid
