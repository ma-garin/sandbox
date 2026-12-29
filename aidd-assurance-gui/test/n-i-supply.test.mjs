// 依存部品の固定と、判定の道具（tools/supply.py）の確認。通信はしない。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const PY = process.env.PYTHON || 'python3';

test('N45: 画面試験の道具は版とハッシュを固定し、High 以上の脆弱性と許可外のライセンスを失敗にする', () => {
  const code = `
import json, sys
sys.path.insert(0, sys.argv[1])
from tools import supply
lock = supply.parse_lock(open(sys.argv[1] + "/requirements-test.lock", encoding="utf-8").read())
npm = supply.parse_npm_lock(open(sys.argv[1] + "/package-lock.json", encoding="utf-8").read())
print(json.dumps({"py": {c.name: c.version for c in lock}, "npm": {c.name: c.version for c in npm},
  "high": supply.blocks([{"database_specific": {"severity": "HIGH"}}]), "unknown": supply.blocks([{}]),
  "low": supply.blocks([{"database_specific": {"severity": "LOW"}}]), "gpl": supply.license_ok("GPL-3.0-only")}))
`;
  const r = JSON.parse(execFileSync(PY, ['-I', '-X', 'utf8', '-c', code, ROOT], { encoding: 'utf8' }));
  assert.equal(r.py.openpyxl, '3.1.5'); assert.equal(r.py['python-docx'], '1.2.0'); assert.equal(r.npm.playwright, '1.63.0');
  assert.equal(JSON.parse(read('package.json')).devDependencies.playwright, '1.63.0');
  assert.deepEqual([r.high, r.unknown, r.low, r.gpl], [true, true, false, false]);
});
