"""Build an additive patch from the exact installed v2 worker; do not modify it."""
import argparse
from pathlib import Path

ANCHOR='    queue = Queue()\n    serve_dispatch()\n    next_cleanup = 0\n'
START=ANCHOR+'    next_reconcile = 0\n    from nxa_merge_recovery import reconcile\n'
LOOP='        if time.monotonic() >= next_cleanup:\n'
TICK='''        if time.monotonic() >= next_reconcile:
            try:
                reconcile(queue, git, apply=True)
            except Exception:
                print("NXA_MERGE_RECONCILE_DEFERRED", file=sys.stderr, flush=True)
            next_reconcile = time.monotonic() + 300
'''
PROJECT = '''    from nxa_project import project_goal
    pipeline = project_goal(job["goal"])
    if pipeline is not None:
        image = os.environ.get("NXA_PROJECT_IMAGE", "")
        if not image:
            raise ValueError("NXA_PROJECT_IMAGE_REQUIRED")
        args = [sys.executable, "-B", str(Path(__file__).with_name("nxa_project.py")), *pipeline]
        rc, output = capped_process(args, ROOT, SAFE_ENV | {"NXA_PROJECT_IMAGE": image}, 650, MAX_LOG)
        return ("COMPLETED" if rc == 0 else "FAILED"), {
            "summary": "Project pipeline", "project": pipeline[1], "root": pipeline[0],
            "test_logs": [{"profile": "project-pipeline", "exit": rc, "log": output}],
        }
'''
MERGE_AFTER_RECEIPT = '''        git(ROOT,"fetch","--no-tags","--no-recurse-submodules","--",str(repo),candidate)
        same_base(base)
        git(ROOT,"merge","--ff-only","--no-edit",candidate)
        return "COMPLETED",result
'''
GUARDED = '''        try:
            from nxa_merge_recovery import recover
            _, completed = recover(job | {"result": result | {"merge_pending": True}},git,apply=True)
            return "COMPLETED",completed
        except Exception as error:
            # The receipt is already persisted. Do not overwrite it with FAILED.
            raise MergeDeferred from error
'''
HANDLER = '''                status, result = process(job)
            except Exception as e:
'''
DEFER = '''                status, result = process(job)
            except MergeDeferred:
                print("NXA_GOAL_MERGE_DEFERRED",job["id"], file=sys.stderr, flush=True)
                continue
            except Exception as e:
'''
DISPATCH = '                goal_spec(req["goal"])\n'
PROCESS = '''def process(job):
    goal_id=str(uuid.UUID(job["id"]))
    summary,files,auto,script=goal_spec(job["goal"])
'''
PROCESS_START = 'def process(job):\n'
def patch(text):
    if text.count(ANCHOR)!=1 or text.count(LOOP)!=1 or "from nxa_merge_recovery import reconcile" in text:
        raise ValueError("Unexpected worker baseline; no changes written")
    if text.count(DISPATCH)!=1 or text.count(PROCESS)!=1:
        raise ValueError("Expected v2 goal parser not found; no changes written")
    if text.count(MERGE_AFTER_RECEIPT)!=1 or text.count(HANDLER)!=1:
        raise ValueError("Expected v2 merge sequence not found; no changes written")
    output=(text.replace("class NoRedirect(", "class MergeDeferred(Exception):\n    pass\n\nclass NoRedirect(", 1)
                .replace(ANCHOR,START,1).replace(LOOP,TICK+LOOP,1)
                .replace(MERGE_AFTER_RECEIPT,GUARDED,1).replace(HANDLER,DEFER,1)
                .replace(DISPATCH,'                from nxa_project import project_goal\n'
                         '                if project_goal(req["goal"]) is None:\n'+
                         '    '+DISPATCH,1)
                .replace(PROCESS,PROCESS_START+PROJECT+PROCESS[len(PROCESS_START):],1))
    compile(output,"autonomous_worker.py","exec")
    return output

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("installed",type=Path)
    p.add_argument("staged",type=Path)
    a=p.parse_args()
    result=patch(a.installed.read_text(encoding="utf-8"))
    with a.staged.open("x",encoding="utf-8") as f:
        f.write(result)
