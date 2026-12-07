// ttl: 2027-01-07
// report-c5a1a834 (2026-12-07): browser.mjs text --out named two long addresses with the same start alike, and a later
// run wrote over the page of an earlier one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageFileName } from '../scripts/browser.mjs';

test('text --out: two long addresses with the same start get two file names; a short address keeps its name', () => {
  const base = `https://shop.example/${'kategoria-'.repeat(9)}`;
  const a = pageFileName(`${base}produkt-a`, 0, 'txt');
  const b = pageFileName(`${base}produkt-b`, 0, 'txt');
  assert.notEqual(a, b);
  assert.ok(a.length <= 4 + 80 + 4, a);
  assert.equal(pageFileName(`${base}produkt-a`, 0, 'txt'), a, 'the same page keeps its file');
  assert.equal(pageFileName('https://shop.example/a?b=1', 1, 'html'), '002-shop.example_a_b_1.html');
});
