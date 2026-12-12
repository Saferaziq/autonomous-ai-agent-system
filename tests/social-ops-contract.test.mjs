import test from "node:test";
import assert from "node:assert/strict";
import { validateDefinition } from "../api/social-ops.js";

test("accepts a simple typed workflow graph", () => {
  assert.equal(validateDefinition({
    nodes: [
      { id: "trigger", type: "TRIGGER", config: { event: "manual" } },
      { id: "agent", type: "AGENT", config: { agent_id: "AG-001" } },
      { id: "output", type: "OUTPUT", config: {} }
    ],
    edges: [{ from: "trigger", to: "agent" }, { from: "agent", to: "output" }]
  }), null);
});

test("rejects credential values in workflow definitions", () => {
  assert.match(validateDefinition({
    nodes: [{ id: "http", type: "HTTP", config: { access_token: "do-not-store" } }],
    edges: []
  }), /referensi kredensial/);
});

test("rejects unknown node types and duplicate node identifiers", () => {
  assert.match(validateDefinition({ nodes: [{ id: "x", type: "MAGIC" }], edges: [] }), /tidak didukung/);
  assert.match(validateDefinition({ nodes: [{ id: "x", type: "AGENT" }, { id: "x", type: "OUTPUT" }], edges: [] }), /duplikat/);
});

test("rejects edges with missing endpoints and graph cycles", () => {
  assert.match(validateDefinition({ nodes: [{ id: "a", type: "TRIGGER" }], edges: [{ from: "a", to: "b" }] }), /node yang tidak ada/);
  assert.match(validateDefinition({
    nodes: [{ id: "a", type: "TRIGGER" }, { id: "b", type: "AGENT" }],
    edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }]
  }), /siklus edge/);
});

test("rejects excessive node counts and malformed definitions", () => {
  assert.match(validateDefinition(null), /objek/);
  assert.match(validateDefinition({ nodes: Array.from({ length: 81 }, (_, i) => ({ id: String(i), type: "AGENT" })), edges: [] }), /melewati batas/);
});
