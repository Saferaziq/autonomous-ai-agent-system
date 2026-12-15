"""Repo-defined project checks, in rootless Docker, without a fixed command catalog."""
import argparse
import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
from pathlib import Path

ROOTS = (Path("/opt/nexaflow-workspace/projects"), Path("/opt/nxa-business/projects"))
CMD = re.compile(r"[A-Za-z0-9_./+-]{1,100}")
IMAGE = re.compile(r"[A-Za-z0-9._/:+-]+@sha256:[a-f0-9]{64}")
SKIP = {".git",".ssh",".aws",".npmrc",".netrc","node_modules","__pycache__","credentials.json"}
COPY = 'set -eu; cp -R /src/. /work/; cd /work; exec "$@"'

def commands(raw):
    if not isinstance(raw,dict) or set(raw)!={"checks"} or not isinstance(raw["checks"],list) or not 1<=len(raw["checks"])<=6:
        raise ValueError("INVALID_PROJECT_MANIFEST")
    for argv in raw["checks"]:
        if (not isinstance(argv,list) or not 1<=len(argv)<=20 or not all(
                isinstance(x,str) and 0<len(x)<=300 and not any(ord(c)<32 for c in x) for x in argv)
                or not CMD.fullmatch(argv[0]) or argv[0].startswith(("/", "-"))
                or ".." in argv[0].split("/")):
            raise ValueError("INVALID_ARGV")
    return raw["checks"]

def project_goal(value):
    if isinstance(value,str):
        if not value.lstrip().startswith("{"):
            return None
        value=json.loads(value)
    if not isinstance(value,dict) or "project_pipeline" not in value:
        return None
    item=value["project_pipeline"]
    if (set(value)!={"summary","project_pipeline"} or not isinstance(value["summary"],str)
            or not 1<=len(value["summary"])<=160 or not isinstance(item,dict)
            or set(item)!={"root","project"} or item["root"] not in ("workspace","business")
            or not isinstance(item["project"],str)
            or not re.fullmatch("[a-z0-9][a-z0-9-]{0,62}",item["project"])):
        raise ValueError("INVALID_PROJECT_GOAL")
    return item["root"],item["project"]

def rootless():
    uid=os.geteuid()
    if not uid:
        raise RuntimeError("NONROOT_REQUIRED")
    sock=Path(f"/run/user/{uid}/docker.sock")
    if sock.is_symlink() or sock.stat().st_uid!=uid or not stat.S_ISSOCK(sock.stat().st_mode):
        raise RuntimeError("ROOTLESS_SOCKET_REQUIRED")
    env={"PATH":"/usr/bin:/bin","DOCKER_HOST":"unix://"+str(sock),
         "XDG_RUNTIME_DIR":str(sock.parent),"HOME":"/nonexistent"}
    flags=subprocess.check_output(["/usr/bin/docker","info","--format","{{json .SecurityOptions}}"],
                                  env=env,timeout=10)
    if "name=rootless" not in json.loads(flags):
        raise RuntimeError("ROOTLESS_DOCKER_REQUIRED")
    return env

def excluded(name):
    s=name.casefold()
    return s in SKIP or s.startswith(".env") or s.endswith((".key",".pem",".pfx",".p12"))

def stage(project, snap):
    total=0
    count=0
    for folder, dirs, files in os.walk(project,followlinks=False):
        src=Path(folder)
        dirs[:]=[x for x in dirs if not excluded(x) and not (src/x).is_symlink()]
        for name in files:
            p=src/name
            if excluded(name) or p.is_symlink() or not p.is_file() or p.stat().st_nlink!=1:
                continue
            total+=p.stat().st_size
            count+=1
            if total>64*1024*1024 or count>3000:
                raise ValueError("PROJECT_TOO_LARGE")
            dest=snap/p.relative_to(project)
            dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(p,dest)
            dest.chmod(0o755 if p.stat().st_mode & 0o111 else 0o644)

def main():
    p=argparse.ArgumentParser()
    p.add_argument("root",choices=("workspace","business"))
    p.add_argument("project")
    a=p.parse_args()
    if not re.fullmatch("[a-z0-9][a-z0-9-]{0,62}",a.project):
        raise ValueError("INVALID_PROJECT")
    base=ROOTS[a.root=="business"]
    project=base/a.project
    if project.resolve(strict=True)!=project or not project.is_dir() or project.stat().st_uid!=os.geteuid():
        raise ValueError("PROJECT_NOT_OWNED")
    image=os.environ.get("NXA_PROJECT_IMAGE","")
    if not IMAGE.fullmatch(image):
        raise ValueError("PINNED_IMAGE_REQUIRED")
    env=rootless()
    with tempfile.TemporaryDirectory(prefix="nxa-project-") as run:
        snap=Path(run)/"input"
        snap.mkdir(mode=0o755)
        stage(project,snap)
        manifest=snap/"nxa-project.json"
        if manifest.stat().st_size>16384:
            raise ValueError("MANIFEST_TOO_LARGE")
        for argv in commands(json.loads(manifest.read_text(encoding="utf-8"))):
            args=["/usr/bin/docker","run","--rm","--pull=never","--network=none","--read-only",
                  "--cap-drop=ALL","--security-opt=no-new-privileges","--pids-limit=96","--memory=384m",
                  "--user=65534:65534","--tmpfs","/work:rw,size=128m,mode=1777",
                  "--tmpfs","/tmp:rw,size=32m,mode=1777","--env","HOME=/tmp",
                  "--mount",f"type=bind,source={snap},target=/src,readonly","--entrypoint","/usr/bin/timeout",
                  image,"90s","/bin/sh","-ec",COPY,"nxa-check",*argv]
            subprocess.run(args,env=env,check=True,timeout=120)
    return 0

if __name__=="__main__":
    raise SystemExit(main())
