"""Recovery for the installed NXA v2 worker. No test replay, push, or reset."""
import hashlib
import json
import re
import subprocess
import urllib.error
import uuid
from pathlib import Path

SHA = re.compile(r"[0-9a-f]{40}")
ROOT = Path("/opt/nexaflow-workspace")

def evidence(job):
    result = job.get("result") or {}
    ident = str(uuid.UUID(job["id"]))
    claim = str(uuid.UUID(job["claim"]))
    base, commit = result.get("base_commit"), result.get("commit")
    diff = result.get("diff", "")
    logs = result.get("test_logs") or []
    if (result.get("merge_pending") is not True or not all(
            isinstance(s, str) and SHA.fullmatch(s) for s in (base, commit))
            or not isinstance(diff, str) or not diff or len(diff.encode()) > 120000
            or hashlib.sha256(diff.encode()).hexdigest() != result.get("diff_sha256")
            or not logs or any(type(x.get("exit")) is not int or x["exit"] != 0 for x in logs)
            or not set(job.get("checks") or ()) <= {x.get("profile") for x in logs}):
        raise ValueError("INVALID_MERGE_EVIDENCE")
    return ident, claim, result

def recover(job, git, root=ROOT, apply=False):
    ident, claim, result = evidence(job)
    commit, base = result["commit"], result["base_commit"]
    args = ("diff","--no-ext-diff","--no-textconv","--full-index",base,commit,"--")
    if git(root,"symbolic-ref","--short","HEAD").strip() != b"main":
        raise ValueError("MAIN_NOT_CHECKED_OUT")
    head = git(root,"rev-parse","HEAD").decode().strip()
    try:
        git(root,"cat-file","-e",commit+"^{commit}")
        repo = root
    except subprocess.CalledProcessError:
        raw = root / ".nxa-runs" / ident / claim / "repo"
        repo = raw.resolve(strict=True)
        if repo != raw or not repo.is_relative_to(root):
            raise ValueError("INVALID_CANDIDATE_PATH")
    if git(repo,"rev-list","--parents","-n","1",commit).decode().split() != [commit,base]:
        raise ValueError("WRONG_PARENT")
    if ("NXA-Goal: "+ident) not in git(repo,"show","-s","--format=%B",commit).decode().splitlines():
        raise ValueError("WRONG_GOAL_TRAILER")
    if hashlib.sha256(git(repo,*args)).hexdigest() != result["diff_sha256"]:
        raise ValueError("CANDIDATE_DIFF_MISMATCH")
    relation = "NEEDS_FAST_FORWARD"
    if repo == root:
        try:
            git(root,"merge-base","--is-ancestor",commit,head)
            relation = "ALREADY_MERGED"
        except subprocess.CalledProcessError as e:
            if e.returncode != 1:
                raise
    if relation == "NEEDS_FAST_FORWARD":
        if head != base:
            raise ValueError("MAIN_MOVED")
        if git(root,"status","--porcelain=v1","--untracked-files=no"):
            raise ValueError("MAIN_DIRTY")
        if apply:
            if repo != root:
                git(root,"fetch","--no-tags","--no-recurse-submodules","--",str(repo),commit)
            git(root,"merge","--ff-only","--no-edit",commit)
            git(root,"merge-base","--is-ancestor",commit,"HEAD")
    return relation, {k:v for k,v in result.items() if k!="merge_pending"}

def main():
    import argparse
    import os
    import pwd
    from autonomous_worker import Queue, git
    p=argparse.ArgumentParser()
    p.add_argument("goal",type=uuid.UUID,nargs="?")
    p.add_argument("--apply",action="store_true")
    a=p.parse_args()
    if os.geteuid()!=pwd.getpwnam("nxa-dev").pw_uid or ROOT.stat().st_uid!=os.geteuid():
        p.exit(2,"NXA requires the nxa-dev service UID and workspace ownership\n")
    return reconcile(Queue(),git,a.goal,a.apply)

def reconcile(q,git,goal=None,apply=False):
    filters={"status":"eq.RUNNING","result->>merge_pending":"eq.true",
             "select":"id,claim,checks,result","limit":"10","order":"started_at.asc"}
    if goal:
        filters["id"]="eq."+str(goal)
    rows=q.call(filters)
    for job in rows:
        try:
            relation,result=recover(job,git,apply=apply)
            if apply:
                q.finish(job,"COMPLETED",result)
            print(json.dumps({"goal":job["id"],"git":relation,"updated":apply}))
        except urllib.error.HTTPError as e:
            try: code=json.loads(e.read(4096)).get("code")
            except Exception: code=None
            print(json.dumps({"goal":job["id"],"error":"RESULT_WRITE_FAILED","http":e.code,
                              "code":code if isinstance(code,str) and re.fullmatch(r"[A-Z0-9]{5,12}",code) else None}))
            return 1
        except (subprocess.CalledProcessError, RuntimeError, OSError, ValueError, TypeError, KeyError) as e:
            print(json.dumps({"goal":job["id"],"error":type(e).__name__}))
            return 1
    if goal and not rows:
        rc=q.call({"id":"eq."+str(goal),"select":"id,status"})
        print(json.dumps({"goal":str(goal),"status":rc[0]["status"] if rc else "NOT_FOUND"}))
    return 0

if __name__=="__main__":
    raise SystemExit(main())
