// 配布物（index.html）の作成と一致確認の試験。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('配布物の一致確認: 空白や日本語を含む場所と、改行が CRLF のソースでも、一致と不一致を正しく返す', () => {
  const dir = mkdtempSync(join(tmpdir(), '配布 物-')); const root = fileURLToPath(new URL('..', import.meta.url));
  try {
    // cpSync は使わない。Windows の Node.js では、日本語を含む複写先へ正しく写らない
    for (const d of ['src', 'data']) { mkdirSync(join(dir, d)); for (const f of readdirSync(join(root, d))) copyFileSync(join(root, d, f), join(dir, d, f)); }
    for (const f of ['build.mjs', 'index.html', 'package.json']) copyFileSync(join(root, f), join(dir, f));
    for (const f of [...readdirSync(join(dir, 'src')).map((x) => join('src', x)), 'index.html', 'data/catalog.json']) writeFileSync(join(dir, f), readFileSync(join(dir, f), 'utf8').replace(/\r?\n/g, '\r\n'));
    const go = (...a) => spawnSync(process.execPath, [join(dir, 'build.mjs'), ...a], { encoding: 'utf8' });
    const same = go('--check'); assert.equal(same.status, 0, same.stdout + same.stderr); assert.match(same.stdout, /一致/);
    appendFileSync(join(dir, 'index.html'), '余計な行'); const off = go('--check'); assert.equal(off.status, 1); assert.match(off.stdout, /一致しない/);
    assert.equal(go().status, 0); assert.equal(go('--check').status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
