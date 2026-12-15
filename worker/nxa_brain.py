"""Periodic, no-LLM research drafts from Owner-configured public RSS/Atom feeds."""
import hashlib
import html
import json
import os
import re
import sqlite3
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from contextlib import closing
from pathlib import Path

STATE = Path("/opt/nxa-business/private")
BRANDS = ("NexaFlow Digital Solution", "Ayohost Digital Solution")
MAX_BYTES = 512 * 1024
FIELDS = {
    "automation": ("automation", "workflow", "helpdesk", "customer support", "otomasi", "ticket", "agentic"),
    "cloud": ("hosting", "cloud", "backup", "recovery", "server", "observability", "deploy"),
    "saas": ("saas", "business software", "subscription", "inventory", "invoice", "pemesanan"),
}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

def https(value):
    parts = urllib.parse.urlsplit(value)
    if (parts.scheme != "https" or not parts.hostname or parts.username or parts.password
            or parts.fragment or parts.port not in (None,443)):
        raise ValueError("HTTPS_ENDPOINT_REQUIRED")
    return parts

def clean(value, max_chars):
    return " ".join(re.sub(r"<[^>]{0,300}>"," ",html.unescape(value or "")).split())[:max_chars]

def get_text(item, keys):
    for child in item:
        if child.tag.rsplit("}",1)[-1] in keys:
            return "".join(child.itertext())
    return ""

BUILD_BRIEFS = {
    "automation": ("Buat demo satu alur triase tiket", ["Fixture tiket anonim", "Demo triase", "Checklist handoff manual"]),
    "cloud": ("Buat demo laporan verifikasi restore", ["Backup contoh", "Restore ke sandbox", "Laporan umur backup dan durasi"]),
    "saas": ("Buat landing page dan prototipe satu alur SaaS", ["Landing page", "Data sintetis", "Demo satu alur"]),
}

def development_draft(topic, ident):
    title, deliverables = BUILD_BRIEFS[topic]
    return {"kind":"development_draft","id":"nxa-development-"+ident,"title":title,
            "deliverables":deliverables,"qa":"Uji lokal dengan data sintetis; sertakan hasil tes dan diff.",
            "approval_required":True,"auto_merge":False,
            "scope":"NexaFlow/Ayohost non-production workspace only"}

def parse_feed(raw, source):
    if re.search(br"<!\s*(?:doctype|entity)\b",raw,re.I):
        raise ValueError("XML_ENTITIES_NOT_ALLOWED")
    doc=ET.fromstring(raw)
    out=[]
    for item in doc.iter():
        if item.tag.rsplit("}",1)[-1] not in ("item","entry"):
            continue
        title=clean(get_text(item,{"title"}),220)
        link=next(((c.get("href") or c.text or "").strip() for c in item
                   if c.tag.rsplit("}",1)[-1]=="link" and c.get("rel","alternate")=="alternate"),"")
        if not title or not link:
            continue
        try:
            url=https(urllib.parse.urljoin(source,link))
        except ValueError:
            continue
        # Feed item links are data only and are never fetched by this worker.
        link=urllib.parse.urlunsplit(("https",url.netloc,url.path,url.query,""))
        snippet=clean(get_text(item,{"description","summary"}),400)
        combined=title.casefold()+" "+snippet.casefold()
        scores={k:sum(term in combined for term in terms) for k,terms in FIELDS.items()}
        topic=max(scores,key=scores.get)
        if not scores[topic]:
            continue
        brand=BRANDS[int(topic=="cloud")]
        offer={"automation":"Pilot automasi satu alur manual dengan operator tetap menyetujui hasil.",
               "cloud":"Pilot pemeriksaan uptime dan restorasi cadangan ke lingkungan uji.",
               "saas":"Prototipe satu alur SaaS vertikal dengan uji coba berharga."}[topic]
        ident=hashlib.sha256(link.encode()).hexdigest()
        out.append({"id":ident,"brand":brand,"topic":topic,"title":title,"source":link,
                    "status":"HIPOTESIS","draft":offer,"development_task":development_draft(topic,ident),
                    "next_step":"Validasi masalah dengan 3 calon pembeli dan tawarkan pilot berbayar sebelum membangun."})
        if len(out)==35:
            break
    return out

def fetch(url):
    https(url)
    if urllib.parse.urlsplit(url).query:
        raise ValueError("PUBLIC_FEED_WITHOUT_QUERY_REQUIRED")
    with HTTP.open(urllib.request.Request(url, headers={"User-Agent":"NXA Research/1.0",
         "Accept":"application/rss+xml, application/atom+xml, application/xml, text/xml"}),timeout=12) as res:
        raw=res.read(MAX_BYTES+1)
    if len(raw)>MAX_BYTES:
        raise ValueError("FEED_TOO_LARGE")
    return raw

SCHEMA="""CREATE TABLE IF NOT EXISTS finding
(id TEXT PRIMARY KEY, payload TEXT NOT NULL, created INT NOT NULL, dispatched INT);
CREATE INDEX IF NOT EXISTS finding_outbox ON finding(dispatched,created);"""

def scan(db, feeds, get=fetch):
    count=errors=0
    for source in feeds[:6]:
        try:
            docs=parse_feed(get(source), source)
        except (ValueError,OSError,ET.ParseError):
            errors+=1
            continue
        with db:
            for obj in docs:
                count+=db.execute("INSERT OR IGNORE INTO finding VALUES (?,?,?,NULL)",
                    (obj["id"],json.dumps(obj,ensure_ascii=False),int(time.time()))).rowcount
    return count,errors

def pending(db):
    return [json.loads(row[0]) for row in db.execute(
        "SELECT payload FROM finding WHERE dispatched IS NULL ORDER BY created,id LIMIT 20")]

def send_webhook(url, drafts):
    https(url)
    payload=json.dumps({"event":"nxa.research.drafts","drafts":drafts},ensure_ascii=False).encode()
    digest=hashlib.sha256(payload).hexdigest()
    headers={"Content-Type":"application/json","Idempotency-Key":digest}
    if token:=os.getenv("N8N_WEBHOOK_TOKEN"):
        headers["Authorization"]="Bearer "+token
    with HTTP.open(urllib.request.Request(url,data=payload,headers=headers,method="POST"),timeout=12) as res:
        if res.status//100!=2:
            raise OSError("WEBHOOK_NOT_ACCEPTED")

def flush(db, url, send=send_webhook):
    drafts=pending(db)
    if not (url and drafts):
        return 0
    send(url,drafts)
    with db:
        db.executemany("UPDATE finding SET dispatched=? WHERE id=?",
                       [(int(time.time()),d["id"]) for d in drafts])
    return len(drafts)

def main():
    os.umask(0o077)
    feeds=json.loads(os.getenv("NXA_PUBLIC_FEEDS","[]"))
    if not isinstance(feeds,list) or len(feeds)>6 or not all(isinstance(x,str) for x in feeds):
        raise SystemExit("CONFIG_INVALID_PUBLIC_FEEDS")
    if not feeds:
        print("NXA_BRAIN_NO_FEEDS_CONFIGURED")
        return
    with closing(sqlite3.connect(STATE/"research.sqlite3")) as db:
        db.executescript(SCHEMA)
        count,errors=scan(db,feeds)
        snapshot=pending(db)
        target=STATE/"latest-drafts.json"
        temp=target.with_suffix(".tmp")
        temp.write_text(json.dumps(snapshot,ensure_ascii=False,indent=2),encoding="utf-8")
        temp.replace(target)
        try:
            sent=flush(db,os.getenv("N8N_WEBHOOK_URL"))
        except (OSError,ValueError):
            print("NXA_BRAIN_DELIVERY_DEFERRED")
            sent=0
        with db:
            db.execute("DELETE FROM finding WHERE created<?",(int(time.time())-90*86400,))
        print(json.dumps({"new_drafts":count,"feed_errors":errors,"webhook_accepted":sent}))
if __name__=="__main__":
    main()
