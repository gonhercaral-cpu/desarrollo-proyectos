"""Supervisor local de etapas. Solo sobre tareas registradas y autorizadas."""
import argparse
import fcntl
import json
import os
import re
import subprocess
import sys
import tempfile
import threading

import ai

MODEL = "gemini-4-neon-medium"
ORDER = {"codex": ("codex", "claude", "agy"), "claude": ("claude", "codex", "agy"),
         "agy": ("agy", "codex", "claude")}


def cli(args, prompt="", timeout=45, cwd=None):
    return subprocess.run(args, input=prompt, cwd=cwd, capture_output=True, text=True, timeout=timeout,
                          env=dict(os.environ, AI_SUPERVISADO="1"))


def codex_quota():

    with subprocess.Popen(["codex", "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, text=True) as p:
        timer = threading.Timer(30, p.terminate)
        timer.start()
        try:
            for i, method, params in [(1, "initialize", {"clientInfo": {"name": "relevo", "version": "1"}}),
                                      (2, "account/rateLimits/read", {})]:
                print(json.dumps(dict(id=i, method=method, params=params)), file=p.stdin, flush=True)
                for line in p.stdout:
                    data = json.loads(line)
                    if data.get("id") == i:
                        break
                else:
                    raise ValueError("Servidor sin respuesta")
            result = data["result"]
            limits = result["rateLimits"]
            if result.get("ordinaryUsageAllowed") is False or limits.get("spendControlReached"):
                return 0
            return min(100 - limits[k]["usedPercent"] for k in ("primary", "secondary") if limits.get(k))
        finally:
            timer.cancel()
            p.terminate()


def claude_args():
    return ["claude", "-p", "--no-session-persistence", "--verbose", "--output-format", "stream-json"]


def quota(agent):
    if agent == "codex":
        return codex_quota()
    if agent == "agy":
        result = json.loads(cli(["agy", "usage", "--json"]).stdout)
        return min(int(v) for v in re.findall(r"^Gemini Models\t[^\t]+\t(\d+)%", result["response"], re.M))
    with tempfile.TemporaryDirectory() as cwd:
        p = cli(claude_args() + ["--tools", "", "--", "Responde OK"], timeout=35, cwd=cwd)
    for line in p.stdout.splitlines():
        event = json.loads(line)
        if event.get("type") == "rate_limit_event":
            info = event["rate_limit_info"]
            if info["status"] == "rejected" or info.get("isUsingOverage"):
                return 0
            return round(min(100 * (1 - w["utilization"]) for w in info["unifiedWindows"].values()), 2)
    raise ValueError("Claude sin señal de cuota")


def available(agent):
    try:
        value = quota(agent)
        if 0 <= value <= 100:
            return value
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired):
        pass
    return None


def execute(agent, prompt):
    args = {
        "codex": ["codex", "exec", "--ephemeral", "-s", "workspace-write", "--json", "-"],
        "claude": claude_args() + ["--permission-mode", "acceptEdits"],
        "agy": ["agy", "--sandbox", "--mode", "accept-edits", "--model", MODEL,
                "--output-format", "json", "-p", prompt],
    }
    proc = cli(args[agent], "" if agent == "agy" else prompt, timeout=None)
    answer = ""
    errors = []
    for line in proc.stdout.splitlines() if agent != "agy" else [proc.stdout]:
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if agent == "agy":
            if e.get("denied_actions"):
                return "PAUSA", "Antigravity requiere permisos. Revisa su sesión."
            if e.get("status") == "SUCCESS":
                answer = e["response"]
            else:
                errors.append(str(e.get("error", "")))
        elif e.get("type") == "result":
            if e.get("is_error"):
                errors.append(e.get("result", ""))
            else:
                answer = e["result"]
        elif e.get("type") == "item.completed" and e["item"]["type"] == "agent_message":
            answer = e["item"]["text"]
        elif e.get("type") in ("error", "turn.failed"):
            errors.append(str(e.get("error", e.get("message", ""))))
    if proc.returncode or not answer:
        if re.search(r"usage limit|quota exceeded|quota_exceeded|hit your .*limit|usage_limit_reached",
                     " ".join(errors), re.I):
            return "CUOTA", "Límite comunicado por la CLI"
        return "PAUSA", "Ejecución fallida o sin respuesta. Revisar permisos y estado."
    match = re.fullmatch(r"(HECHO|SIGUE|PAUSA)\s*[: ]\s*(.+)", answer.strip(), re.S)
    if not match:
        return "PAUSA", "Respuesta sin estado verificable. Revisa el árbol."
    return match[1], match[2][:1500]


def update(root, top, tid, owner, new, note, snapshot, expected):
    with ai.bloqueo(root):
        task = ai.propia(root, top, tid, owner, supervisor=True)
        if ai.captura() != snapshot:
            raise ai.Error("Cambios concurrentes. Revisa antes de continuar.")
        if task.get("version") != expected:
            raise ai.Error("Ficha modificada durante la supervisión.")
        task["propietario"] = new
        task["base"] = snapshot
        if note:
            ai.sin_secretos(note, "avance")
            task["ficha"]["avances"] = (task["ficha"]["avances"] + "\n" + note)[-3900:]
            task["ficha"]["siguiente"] = note
        ai.escribir(root, task, "supervisión %s a %s" % (owner, new))
        return task


def supervise(root, top, tid, reserve, stages, skip=False):
    task = ai.cargar(root, tid)
    owner = task["propietario"]
    ai.propia(root, top, tid, owner, supervisor=True)
    if task["rama"] == "main" or not task["ficha"]["solicitud"] or not task["ficha"]["siguiente"]:
        raise ai.Error("Usa rama de trabajo y guarda solicitud y siguiente.")
    snapshot = task["base"]
    blocked = {owner} if skip else set()
    last_start = {}
    cost = {}
    for _ in range(stages):
        for candidate in ORDER[owner]:
            if candidate in blocked:
                continue
            remaining = available(candidate)
            if remaining is not None and candidate in last_start:
                cost[candidate] = max(cost.get(candidate, 0), last_start[candidate] - remaining)
            required = reserve + cost.get(candidate, 0)
            print(candidate, "disponible", remaining, "reserva y estimación", required, flush=True)
            if remaining is not None and remaining > required:
                last_start[candidate] = remaining
                break
            blocked.add(candidate)
        else:
            raise ai.Error("Sin proveedor con cuota confirmada suficiente.")
        task = update(root, top, tid, owner, candidate, "", snapshot, task["version"])
        owner = candidate
        prompt = ("Etapa local supervisada. Lee AGENTS.md. No invoques otros agentes ni relevo.py. "
                  "No cambies de rama, no hagas commits, push, publicación ni operaciones externas. "
                  "No modifiques fichas. Revisa Git y avances, ejecuta solo el siguiente paso local "
                  "autorizado por la solicitud, preserva cambios. Ante dudas o permisos, pausa. "
                  "Responde solo HECHO: resultado y pruebas si terminaste todo, SIGUE: avances y "
                  "siguiente paso si queda trabajo, o PAUSA: motivo. Sin secretos. Ficha depurada: "
                  + json.dumps(task["ficha"], ensure_ascii=False))
        ai.sin_secretos(prompt, "contrato")
        status, note = execute(owner, prompt)
        snapshot = ai.captura()
        if status == "PAUSA" and note.startswith("Ejecución fallida") and available(owner) == 0:
            status = "CUOTA"
        if status == "CUOTA":
            blocked.add(owner)
            note += ". Revisa cambios parciales y retoma: " + task["ficha"]["siguiente"][:600]
        task = update(root, top, tid, owner, owner, status + ": " + note, snapshot, task["version"])
        print(status, note, flush=True)
        if status in ("HECHO", "PAUSA"):
            return 0 if status == "HECHO" else 2
    raise ai.Error("Tope de etapas alcanzado. Revisa la ficha.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("id")
    parser.add_argument("--reserva", type=int, choices=range(101), metavar="0-100", default=15)
    parser.add_argument("--etapas", type=int, choices=range(1, 13), default=6)
    parser.add_argument("--descriptor", type=int, help=argparse.SUPPRESS)
    parser.add_argument("--version-ficha", type=int, help=argparse.SUPPRESS)
    parser.add_argument("--omitir-titular", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if os.getenv("AI_SUPERVISADO"):
        raise ai.Error("No se admite supervisión recursiva.")
    root, top = ai.contexto()
    ai.valida_id(args.id)
    ai.privado(root)
    path = os.path.join(root, args.id + ".lock")
    if args.descriptor is not None:
        if not os.path.samestat(os.fstat(args.descriptor), os.stat(path)):
            raise ai.Error("Bloqueo inválido.")
        fcntl.flock(args.descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if ai.cargar(root, args.id)["version"] != args.version_ficha:
            raise ai.Error("Ficha desactualizada.")
        return supervise(root, top, args.id, args.reserva, args.etapas, args.omitir_titular)
    with open(path, "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return supervise(root, top, args.id, args.reserva, args.etapas)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ai.Error, OSError, ValueError) as exc:
        sys.exit(str(exc))
