import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const STD = JSON.parse(readFileSync(new URL('../data/standards.json', import.meta.url), 'utf8'));
const [jp, eu] = STD.frameworks;

test('N21: 対応表の各枠組みは版・公表日・確かめた日・参照先を持ち、原典未確認の項目はその旨を持つ', () => {
  for (const f of STD.frameworks) {
    const s = f.source;
    assert.ok(s.version && /^\d{4}-\d{2}-\d{2}$/.test(s.published), f.id);
    assert.equal(s.checked, '2026-12-29');
    assert.ok(s.urls.length > 0 && s.urls.every((u) => u.startsWith('https://')), f.id);
    for (const i of f.items) assert.ok(i.unverified, `${i.id} 原典未確認の記載`);
  }
  assert.equal(jp.source.version, '第1.2版');
  assert.equal(jp.source.published, '2026-03-31');
  assert.match(STD.asOf, /2026年12月時点/);
  assert.match(STD.asOf, /原典の本文は開けず/);
});

test('N21: 高リスクの義務の適用時期は2026年の改正後の日付を示す', () => {
  const by = Object.fromEntries(eu.items.map((i) => [i.id, i]));
  for (const n of [9, 10, 11, 12, 13, 14, 15, 17, 26]) assert.match(by[`eu-${n}`].applies, /2027-12-02.*2028-08-02/, `第${n}条`);
  assert.match(by['eu-50'].applies, /2026-08-02.*2026-12-02/);
  for (const n of [72, 73]) assert.match(by[`eu-${n}`].applies, /2026-08-02.*未確認/);
  assert.equal(by['eu-13'].title, '第13条 透明性と導入者への情報提供');
});
