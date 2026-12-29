// 依存部品の検査を対象版に対して動かし、結果を supply.json に書く。
// 使い方: node quality/supply-check.mjs（Python は環境変数 PYTHON で指定できる）。検査そのものは tools/supply.py が行う。
// tools/supply.py か固定の一覧がなければ、記録を作らず「未確認」のままにする。
// 外部の照会先（OSV・PyPI）につながらないときも、不合格ではなく「確認できない」と書く。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../build.mjs';
import { supplyChecks } from './collect-lib.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const RECORD = join(root, 'quality/supply.json');
const locks = [['--npm-lock', 'package-lock.json'], ['--lock', 'requirements-test.lock']].filter(([, f]) => existsSync(join(root, f)));
if (!existsSync(join(root, 'tools/supply.py')) || !locks.length) {
  rmSync(RECORD, { force: true });
  console.log('tools/supply.py か固定の一覧がないため、検査しない（未確認）');
  process.exit(1);
}
const out = mkdtempSync(join(tmpdir(), 'supply-'));
const r = spawnSync(process.env.PYTHON || 'python3', ['tools/supply.py', ...locks.flat(), '--out', out], { cwd: root, encoding: 'utf8' });
const sbom = join(out, 'sbom.cdx.json');
const components = existsSync(sbom) ? JSON.parse(readFileSync(sbom, 'utf8')).components.length : 0;
rmSync(out, { recursive: true, force: true });
const checks = supplyChecks(r.status, r.stdout || '', r.stderr || String(r.error || ''), components);
const version = digest(readFileSync(join(root, 'index.html'), 'utf8'));
const hashes = Object.fromEntries(locks.map(([, f]) => [f, createHash('sha256').update(readFileSync(join(root, f))).digest('hex')]));
writeFileSync(RECORD, `${JSON.stringify({ version, at: new Date().toISOString().slice(0, 10), tool: 'tools/supply.py', exitCode: r.status, locks: hashes, components, checks }, null, 1)}\n`);
console.log(`対象版 ${version}、部品 ${components}件`);
for (const [k, c] of Object.entries(checks)) console.log(`  ${k}: ${c.state} ${c.note}`);
process.exit(Object.values(checks).every((c) => c.state === 'pass') ? 0 : 1);
