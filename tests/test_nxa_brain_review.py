import hashlib
import os
import sqlite3
import subprocess
import tempfile
import unittest
import uuid
from pathlib import Path
from worker import nxa_brain, nxa_merge_recovery as merge, nxa_project

RSS=b"""<rss><channel><item><title>Cloud backup recovery</title>
<link>https://example.org/restore</link><description>hosting tests</description></item>
<item><title>Workflow automation</title><link>https://example.org/flow</link></item>
</channel></rss>"""
ATOM=b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>SaaS inventory</title>
<link href="https://example.org/inventory"/></entry></feed>"""

def git(root,*args):
    return subprocess.run(["git","-c","core.hooksPath=/dev/null","-c","user.name=NXA Test",
                           "-c","user.email=nxa@localhost",*args],cwd=root,check=True,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10).stdout

class BrainTests(unittest.TestCase):
    def test_rss_atom_and_brands(self):
        self.assertEqual({x["brand"] for x in nxa_brain.parse_feed(RSS,"https://example.org/feed")},
                         set(nxa_brain.BRANDS))
        self.assertEqual(nxa_brain.parse_feed(ATOM,"https://example.org/feed")[0]["status"],"HIPOTESIS")
    def test_development_draft_is_not_an_automerge_job(self):
        item=nxa_brain.parse_feed(RSS,"https://example.org/feed")[0]
        dev=item["development_task"]
        self.assertTrue(dev["approval_required"])
        self.assertFalse(dev["auto_merge"])
        self.assertNotIn("files", dev)
        self.assertNotIn("commands",dev)
        self.assertEqual(dev["id"],"nxa-development-"+item["id"])
    def test_retry_and_dedup(self):
        with sqlite3.connect(":memory:") as db:
            db.executescript(nxa_brain.SCHEMA)
            feeds=["https://example.org/feed"]
            self.assertEqual(nxa_brain.scan(db,feeds,lambda _:RSS),(2,0))
            self.assertEqual(nxa_brain.scan(db,feeds,lambda _:RSS),(0,0))
            def fail(*_): raise OSError("mock timeout")
            with self.assertRaises(OSError):
                nxa_brain.flush(db,feeds[0],send=fail)
            self.assertEqual(len(nxa_brain.pending(db)),2)
            self.assertEqual(nxa_brain.flush(db,feeds[0],send=lambda *_:None),2)
            self.assertEqual(len(nxa_brain.pending(db)),0)
    def test_unsafe_xml(self):
        with self.assertRaises(ValueError):
            nxa_brain.parse_feed(b"<!DOCTYPE html><rss/>","https://example.org")

class ProjectTests(unittest.TestCase):
    def test_project_specific_checks(self):
        argv=[["node","--test","spec.mjs"],["python3","-m","unittest"]]
        self.assertEqual(nxa_project.commands({"checks":argv}),argv)
        with self.assertRaises(ValueError):
            nxa_project.commands({"checks":[["../host-command"]]})
    def test_pipeline_goal(self):
        result=nxa_project.project_goal({"summary":"Build","project_pipeline":{"root":"business","project":"test-one"}})
        self.assertEqual(result,("business","test-one"))
        self.assertIsNone(nxa_project.project_goal({"summary":"old","files":{"x.py":"print(1)"}}))
        with self.assertRaises(ValueError):
            nxa_project.project_goal({"summary":"Bad","project_pipeline":{"root":"business","project":"../other"}})
    def test_stage_keeps_config_but_not_secret(self):
        with tempfile.TemporaryDirectory() as t:
            parent=Path(t)
            a,b=parent/"src",parent/"dest"
            a.mkdir();b.mkdir()
            (a/".env").write_text("SECRET=never-copied")
            (a/"package.json").write_text("{}")
            nxa_project.stage(a,b)
            self.assertFalse((b/".env").exists())
            self.assertTrue((b/"package.json").exists())

class MergeTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name).resolve()
        git(self.root,"init","-qb","main")
        git(self.root,"commit","--allow-empty","-qm","base")
        base=git(self.root,"rev-parse","HEAD").decode().strip()
        ident,claim=(str(uuid.uuid4()) for _ in range(2))
        clone=self.root/".nxa-runs"/ident/claim/"repo"
        clone.parent.mkdir(parents=True)
        git(self.root,"clone","--no-local","--",str(self.root),str(clone))
        (clone/"app.py").write_text("x = 2\n")
        git(clone,"add","--","app.py")
        git(clone,"commit","-qm","tested","-m","NXA-Goal: "+ident)
        commit=git(clone,"rev-parse","HEAD").decode().strip()
        diff=git(clone,"diff","--no-ext-diff","--no-textconv","--full-index",base,commit,"--").decode()
        self.job={"id":ident,"claim":claim,"checks":["python-test"],"result":{
            "merge_pending":True,"diff":diff,"diff_sha256":hashlib.sha256(diff.encode()).hexdigest(),
            "base_commit":base,"commit":commit,"test_logs":[{"profile":"python-test","exit":0}]}}
    def test_resume_then_idempotent_already_merged(self):
        self.assertEqual(merge.recover(self.job,git,self.root)[0],"NEEDS_FAST_FORWARD")
        r, payload = merge.recover(self.job,git,self.root,apply=True)
        self.assertEqual(r,"NEEDS_FAST_FORWARD")
        self.assertNotIn("merge_pending",payload)
        self.assertEqual(merge.recover(self.job,git,self.root,apply=True)[0],"ALREADY_MERGED")
        sha=git(self.root,"rev-parse","HEAD").decode().strip()
        self.assertEqual(sha,self.job["result"]["commit"])
    def test_refuses_moved_main(self):
        git(self.root,"commit","--allow-empty","-qm","moved")
        with self.assertRaisesRegex(ValueError,"MAIN_MOVED"):
            merge.recover(self.job,git,self.root,apply=True)
    def test_refuses_failed_test_or_bad_hash(self):
        self.job["result"]["test_logs"][0]["exit"]=1
        with self.assertRaisesRegex(ValueError,"INVALID_MERGE_EVIDENCE"):
            merge.recover(self.job,git,self.root,apply=True)
        self.job["result"]["test_logs"][0]["exit"]=0
        self.job["result"]["diff_sha256"]="0"*64
        with self.assertRaisesRegex(ValueError,"INVALID_MERGE_EVIDENCE"):
            merge.recover(self.job,git,self.root,apply=True)

if __name__=="__main__":
    unittest.main()
