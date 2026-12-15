import test from 'node:test';
import assert from 'node:assert/strict';
import { estimate, auditDraft } from '../public/klinik-bogor/calculator.mjs';
const sample = { appointments:20, days:26, rate:15, fee:250000 };
test('sample estimates 78 missed appointments and Rp19.5m', () =>
  assert.deepEqual(estimate(sample), { missed:78, revenue:19500000 }));
test('days are configurable, not a fixed calendar month', () =>
  assert.deepEqual(estimate({...sample, days:'20'}), { missed:60,revenue:15000000 }));
test('zero rate and 100-percent rate are valid', () => {
  assert.equal(estimate({...sample, rate:0}).revenue,0);
  assert.equal(estimate({...sample, rate:100}).missed,520);
});
test('fee zero is valid and decimal rates preserve fractional appointments', () => {
  assert.equal(estimate({...sample,fee:0}).revenue,0);
  assert.deepEqual(estimate({appointments:1,days:1,rate:12.34,fee:105}),{missed:0.1234,revenue:13});
});
test('rejects missing, non-finite, non-decimal, fractional counts, and out-of-range inputs', () => {
  for (const [field,bad] of [['rate',''],['rate',null],['rate',true],['rate',NaN],['rate',-1],['rate',100.01],['rate',1.234],['rate','1e1'],['days',0],['days',32],['appointments',1.5],['appointments',10001],['fee',Infinity],['fee',-1],['fee',1.5],['fee','0x10']]) {
    assert.throws(() => estimate({...sample,[field]:bad}), {name:'RangeError',message:field});
  }
});
test('draft trims fields and normalizes local and international numbers', () => {
  for (const phone of ['081234567890','+62 812-3456-7890','6281234567890'])
    assert.match(auditDraft({clinic:' Klinik Contoh ',city:'Bogor',phone}),/Nama klinik: Klinik Contoh\nKota: Bogor\nWhatsApp bisnis: \+6281234567890$/);
});
test('draft rejects invalid contact and empty or multiline fields', () => {
  for (const overrides of [{phone:'123'},{phone:'abc08123456789'},{clinic:' '},{clinic:'A\nB'},{city:' '},{city:'a'.repeat(81)}])
    assert.throws(() => auditDraft({clinic:'Klinik Contoh',city:'Bogor',phone:'081234567890',...overrides}), RangeError);
});
