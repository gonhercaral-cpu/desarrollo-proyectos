#!/usr/bin/env python3
"""Continuidad entre agentes: fichas de tarea compartidas por todos los worktrees."""
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
from contextlib import contextmanager
from datetime import datetime, timezone

AGENTES = ("codex", "claude", "agy")
CAMPOS = ("solicitud", "objetivo", "requisitos", "restricciones", "plan", "avances", "pendientes",
          "decisiones", "errores", "pruebas", "faltan", "despliegue", "riesgos", "siguiente")
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{2,47}$")
RECURSO_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_./:-]{0,79}$")
SECRETOS = [re.compile(p) for p in (
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----", r"\bAKIA[0-9A-Z]{16}\b", r"\bgh[pousr]_[A-Za-z0-9]{30,}",
    r"\bsk-[A-Za-z0-9_-]{20,}", r"\bAIza[0-9A-Za-z_-]{35}", r"\bxox[abprs]-[A-Za-z0-9-]{10,}",
    r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}",
    r"(?i)\b(password|passwd|contraseña|secret|token|api[_-]?key)\b\s*[:=]\s*\S{6,}",
    r"(?i)\b[a-z][a-z0-9+.-]*://[^/\s:@]+:[^/\s@]+@")]
ENV = dict(os.environ, GIT_OPTIONAL_LOCKS="0")
CMDS = {"estado": (0, 0), "ver": (1, 1), "verificar": (1, 1), "nueva": (3, 3),
        "guardar": (3, None), "pasar": (3, 3), "cerrar": (2, 2)}
USO = """uso: python3 scripts/ai.py <comando>
  estado                         tareas abiertas
  ver ID                         ficha de la tarea
  verificar ID                   compara rama, HEAD, status y huella con lo guardado
  nueva ID agente recurso[,...]  crea tarea (agentes: codex claude agy)
  guardar ID agente campo=valor  actualiza ficha (interactiva=si o interactiva=turno para delegar)
  pasar ID agente destino        relevo (exige ficha completa)
  cerrar ID agente               cierra la tarea"""


if __name__ == "__main__":
    sys.modules["ai"] = sys.modules[__name__]


class Error(Exception):
    pass


def git(*args, tolerante=False):
    p = subprocess.run(("git",) + args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=ENV)
    if p.returncode and not tolerante:
        raise Error("git falló: " + p.stderr.decode(errors="replace").strip())
    return p.stdout


def contexto():
    top, comun = git("rev-parse", "--show-toplevel", "--git-common-dir").decode().split("\n")[:2]
    raiz = os.path.realpath(os.path.join(os.getcwd(), comun, "continuidad"))
    top = os.path.realpath(top)
    os.chdir(top)
    return raiz, top


def privado(ruta):
    os.makedirs(ruta, exist_ok=True)
    if os.stat(ruta).st_uid != os.getuid():
        raise Error("%s pertenece a otro usuario" % ruta)
    os.chmod(ruta, 0o700)


@contextmanager
def bloqueo(raiz):
    privado(raiz)
    fd = os.open(os.path.join(raiz, ".lock"), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def valida_id(tid):
    if not ID_RE.match(tid):
        raise Error("ID inválido %r: usa 3-48 caracteres [A-Za-z0-9_-]" % tid)


def valida_agente(a):
    if a not in AGENTES:
        raise Error("agente inválido %r: usa %s" % (a, ", ".join(AGENTES)))


def sin_secretos(texto, donde):
    if any(r.search(texto) for r in SECRETOS):
        raise Error("%s parece contener un secreto; quítalo antes de guardar" % donde)


def snapshots(d):
    return sorted(f for f in os.listdir(d) if re.fullmatch(r"\d{6}\.json", f)) if os.path.isdir(d) else []


def cargar(raiz, tid):
    valida_id(tid)
    d = os.path.join(raiz, "tareas", tid)
    s = snapshots(d)
    if not s:
        raise Error("no existe la tarea %s" % tid)
    with open(os.path.join(d, s[-1]), encoding="utf-8") as f:
        return json.load(f)


def abiertas(raiz):
    base = os.path.join(raiz, "tareas")
    todas = [cargar(raiz, t) for t in sorted(os.listdir(base)) if snapshots(os.path.join(base, t))] if os.path.isdir(base) else []
    return [t for t in todas if t["estado"] == "abierta"]


def escribir(raiz, tarea, evento):
    sin_secretos(json.dumps(tarea, ensure_ascii=False), "la ficha")
    privado(os.path.join(raiz, "tareas"))
    d = os.path.join(raiz, "tareas", tarea["id"])
    privado(d)
    s = snapshots(d)
    tarea.update(version=int(s[-1][:6]) + 1 if s else 1, evento=evento,
                 actualizada=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    tmp = os.path.join(d, ".tmp-%d" % os.getpid())
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(tarea, f, ensure_ascii=False, indent=1)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, os.path.join(d, "%06d.json" % tarea["version"]))



def rama():
    return git("rev-parse", "--abbrev-ref", "HEAD", tolerante=True).decode().strip()


def huella():
    h = hashlib.sha256()
    h.update(git("ls-files", "--stage", "-z"))
    h.update(git("diff", "--binary", "--no-ext-diff", "--no-textconv"))
    for n in sorted(x for x in git("ls-files", "-z", "-o", "--exclude-standard").split(b"\0") if x):
        ruta = os.fsdecode(n)
        h.update(b"U" + n + b"\0")
        try:
            if os.path.islink(ruta):
                h.update(os.fsencode(os.readlink(ruta)))
            elif os.path.isfile(ruta):
                with open(ruta, "rb") as f:
                    for b in iter(lambda: f.read(1 << 20), b""):
                        h.update(b)
        except OSError:
            h.update(b"?")
    return h.hexdigest()


def captura():
    por = git("status", "--porcelain=v1", "-z", "-uall")
    return {"rama": rama(), "head": git("rev-parse", "HEAD", tolerante=True).decode().strip(),
            "archivos": git("status", "--short", "-uall").decode(errors="replace"), "porcelain": hashlib.sha256(por).hexdigest(),
            "cambios": len([x for x in por.split(b"\0") if x]), "huella": huella()}


def ocupado(raiz, tid):
    valida_id(tid)
    with open(os.path.join(raiz, tid + ".lock"), "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
    return False


def propia(raiz, top, tid, agente, supervisor=False):
    if not supervisor and ocupado(raiz, tid):
        raise Error("Supervisor activo. Espera antes de cambiar la ficha.")
    valida_agente(agente)
    t = cargar(raiz, tid)
    if t["estado"] != "abierta":
        raise Error("la tarea %s está cerrada" % tid)
    if t["propietario"] != agente:
        raise Error("la tarea %s pertenece a %s, no a %s" % (tid, t["propietario"], agente))
    if top != t["worktree"] or rama() != t["rama"]:
        raise Error("solo se puede mutar desde el worktree %s en la rama %s" % (t["worktree"], t["rama"]))
    return t


def cmd_estado(raiz, top):
    ab = abiertas(raiz)
    for t in ab:
        if ocupado(raiz, t["id"]):
            print("Supervisor activo:", t["id"])
        print("%s%-20s %-6s %s [%s] %s | %s" % ("*" if t["worktree"] == top else " ", t["id"], t["propietario"],
              t["rama"], ",".join(t["recursos"]), t["actualizada"][:16], t["ficha"]["siguiente"][:60] or "-"))
    if not ab:
        print("Sin tareas abiertas.")


def cmd_ver(raiz, top, tid):
    t = cargar(raiz, tid)
    print("%s [%s] propietario=%s versión=%d" % (t["id"], t["estado"], t["propietario"], t["version"]))
    print("worktree: %s\nrama: %s\nrecursos: %s\nactualizada: %s" % (
        t["worktree"], t["rama"], ",".join(t["recursos"]), t["actualizada"]))
    print("HEAD:", t["base"]["head"], "evento:", t["evento"])
    print(t["base"]["archivos"])
    for c in CAMPOS:
        print("%s: %s" % (c, t["ficha"][c] or "-"))


def cmd_verificar(raiz, top, tid):
    t = cargar(raiz, tid)
    ahora = captura()
    ok = top == t["worktree"]
    print("worktree   %s" % ("igual" if ok else "CAMBIÓ (guardado en %s)" % t["worktree"]))
    for k in ("rama", "head", "porcelain", "huella"):
        igual = ahora[k] == t["base"][k]
        ok = ok and igual
        print("%-10s %s" % (k, "igual" if igual else "CAMBIÓ"))
    print("cambios: %d (guardados %d)" % (ahora["cambios"], t["base"]["cambios"]))
    return 0 if ok else 1


def cmd_nueva(raiz, top, tid, agente, recursos):
    valida_id(tid)
    valida_agente(agente)
    recs = sorted({r.strip() for r in recursos.split(",") if r.strip()})
    if not recs or not all(RECURSO_RE.match(r) for r in recs):
        raise Error("recursos inválidos: indica nombres separados por coma")
    if rama() in ("", "HEAD"):
        raise Error("HEAD desacoplado: cambia a una rama antes de crear la tarea")
    with bloqueo(raiz):
        if snapshots(os.path.join(raiz, "tareas", tid)):
            raise Error("el ID %s ya existe" % tid)
        for t in abiertas(raiz):
            if t["worktree"] == top:
                raise Error("este worktree ya tiene la tarea activa %s" % t["id"])
            if set(recs) & set(t["recursos"]):
                raise Error("recurso exclusivo en uso por %s: %s" % (t["id"], ",".join(sorted(set(recs) & set(t["recursos"])))))
        escribir(raiz, {"id": tid, "estado": "abierta", "propietario": agente, "worktree": top, "rama": rama(),
                        "recursos": recs, "ficha": {c: "" for c in CAMPOS}, "base": captura()}, "nueva")
    print("Tarea %s creada para %s." % (tid, agente))


def cmd_guardar(raiz, top, tid, agente, *pares):
    cambios = {}
    turno = "interactiva=turno" in pares
    activar = turno or "interactiva=si" in pares
    for p in pares:
        if p in ("interactiva=si", "interactiva=turno"):
            continue
        campo, sep, valor = p.partition("=")
        if not sep or campo not in CAMPOS:
            raise Error("par inválido %r: usa campo=valor con campo en %s" % (p[:30], ", ".join(CAMPOS)))
        if len(valor) > 4000:
            raise Error("el campo %s supera 4000 caracteres" % campo)
        sin_secretos(valor, "el campo " + campo)
        cambios[campo] = valor
    with bloqueo(raiz):
        t = propia(raiz, top, tid, agente)
        t["ficha"].update(cambios)
        t["interactiva"] = activar
        if activar:
            from interactivo import pendiente
            if os.getenv("AI_SUPERVISADO") or not pendiente(t):
                raise Error("Se requiere tarea local autorizada en rama con solicitud y siguiente.")
        if turno:
            from ai_auto import read
            rows = [r for r in read(os.path.join(raiz, "automatico"))
                    if r["worktree"] == top and r["agente"] == agente
                    and r["evento"] in ("UserPromptSubmit", "PostToolUse")]
            if len(rows) != 1:
                raise Error("Sesión no identificable. Usar despacho inmediato.")
            t["sesion"] = rows[0]["id"]
        else:
            t.pop("sesion", None)
        t["base"] = captura()
        escribir(raiz, t, "guardar")
    print("Guardado: %s." % ", ".join(cambios), flush=True)
    if activar and not turno:
        from interactivo import despachar
        return despachar(raiz, top, t, esperar=True)


def cmd_pasar(raiz, top, tid, agente, destino):
    valida_agente(destino)
    if destino == agente:
        raise Error("el destino debe ser otro agente")
    with bloqueo(raiz):
        t = propia(raiz, top, tid, agente)
        faltan = [c for c in CAMPOS if not t["ficha"].get(c, "").strip()]
        if faltan:
            raise Error("ficha incompleta, faltan: " + ", ".join(faltan))
        if captura() != t["base"]:
            raise Error("Cambios posteriores al guardado. Revisa y guarda antes del pase.")
        t.update(propietario=destino, interactiva=False)
        escribir(raiz, t, "pasar")
    print("Tarea %s pasada a %s." % (tid, destino))


def cmd_cerrar(raiz, top, tid, agente):
    with bloqueo(raiz):
        t = propia(raiz, top, tid, agente)
        t.update(estado="cerrada", base=captura())
        escribir(raiz, t, "cerrar")
    print("Tarea %s cerrada." % tid)


def main(argv):
    if not argv or argv[0] not in CMDS:
        print(USO, file=sys.stderr)
        return 2
    minimo, maximo = CMDS[argv[0]]
    if len(argv) - 1 < minimo or (maximo is not None and len(argv) - 1 > maximo):
        print(USO, file=sys.stderr)
        return 2
    try:
        raiz, top = contexto()
        return globals()["cmd_" + argv[0]](raiz, top, *argv[1:]) or 0
    except (Error, OSError, ValueError, KeyError) as e:
        print("error: %s" % e, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
