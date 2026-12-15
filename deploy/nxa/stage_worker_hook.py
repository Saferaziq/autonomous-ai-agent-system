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
def patch(text):
    if text.count(ANCHOR)!=1 or text.count(LOOP)!=1 or "from nxa_merge_recovery import reconcile" in text:
        raise ValueError("Unexpected worker baseline; no changes written")
    output=text.replace(ANCHOR,START,1).replace(LOOP,TICK+LOOP,1)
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
