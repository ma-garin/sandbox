// 配布物（index.html）の作成と一致確認の試験。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('配布物の一致確認: 空白や日本語を含む場所と、改行が CRLF のソースでも、一致と不一致を正しく返す', () => {
  const dir = mkdtempSync(join(tmpdir(), '配布 物-')); const root = fileURLToPath(new URL('..', import.meta.url));
  try {
    // cpSync は使わない。Windows の Node.js では、日本語を含む複写先へ正しく写らない
    const copy = (d) => { mkdirSync(join(dir, d)); for (const e of readdirSync(join(root, d), { withFileTypes: true })) { if (e.isDirectory()) copy(join(d, e.name)); else copyFileSync(join(root, d, e.name), join(dir, d, e.name)); } };
    for (const d of ['src', 'data']) copy(d);
    for (const f of ['build.mjs', 'index.html', 'package.json']) copyFileSync(join(root, f), join(dir, f));
    for (const f of [...readdirSync(join(dir, 'src'), { recursive: true }).filter((x) => /\.\w+$/.test(x)).map((x) => join('src', x)), 'index.html', 'data/catalog.json']) writeFileSync(join(dir, f), readFileSync(join(dir, f), 'utf8').replace(/\r?\n/g, '\r\n'));
    const go = (...a) => spawnSync(process.execPath, [join(dir, 'build.mjs'), ...a], { encoding: 'utf8' });
    const same = go('--check'); assert.equal(same.status, 0, same.stdout + same.stderr); assert.match(same.stdout, /一致/);
    appendFileSync(join(dir, 'index.html'), '余計な行'); const off = go('--check'); assert.equal(off.status, 1); assert.match(off.stdout, /一致しない/);
    assert.equal(go().status, 0); assert.equal(go('--check').status, 0);
    // 途中にリンクのあるパスから起動しても、何もせずに終わらない
    const link = `${dir}-リンク`; symlinkSync(dir, link, 'junction');
    try { const via = spawnSync(process.execPath, [join(link, 'build.mjs'), '--check'], { encoding: 'utf8' }); assert.equal(via.status, 0, via.stderr); assert.match(via.stdout, /一致/); } finally { rmSync(link, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
