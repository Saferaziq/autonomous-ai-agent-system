import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Integration Center loads the Social Operations workspace", async () => {
  const [html, ui] = await Promise.all([
    readFile(new URL("../ujang.html", import.meta.url), "utf8"),
    readFile(new URL("../public/social-ops-ui.js", import.meta.url), "utf8")
  ]);
  assert.ok(html.includes('<script src="/social-ops-ui.js"></script>'));
  assert.ok(html.includes("window.initUjangSocialOpsWorkspace"));
  for (const provider of ["FACEBOOK","INSTAGRAM","WHATSAPP","TIKTOK","LINKEDIN","YOUTUBE","TELEGRAM","X","GOOGLE_BUSINESS_PROFILE","PINTEREST"]) {
    assert.ok(ui.includes('id:"' + provider + '"'), "missing provider " + provider);
  }
  assert.ok(ui.includes("Social Inbox"));
  assert.ok(ui.includes("Agent Trace"));
  assert.ok(ui.includes("Workflow Builder"));
  assert.ok(ui.includes("request_approval"));
  assert.ok(ui.includes("send_approved"));
});

test("Social Operations workspace does not enable unapproved outbound replies", async () => {
  const ui = await readFile(new URL("../public/social-ops-ui.js", import.meta.url), "utf8");
  assert.ok(ui.includes("Minta approval Owner"));
  assert.ok(ui.includes("Kirim setelah disetujui"));
  assert.ok(ui.includes("WhatsApp dibatasi jendela layanan 24 jam"));
});
