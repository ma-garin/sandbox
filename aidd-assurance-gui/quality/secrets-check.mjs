// 秘密情報の走査。git で管理しているファイル（未追加の新しいファイルを含む）を、判定処理のソース走査で調べる。
// 使い方: node quality/secrets-check.mjs。結果は secrets.json に書く。該当した文字は書かない。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { digest } from '../build.mjs';
import { scanSource } from '../src/engine.js';

const root = new URL('../', import.meta.url);
const RULES = ['SC-01', 'SC-02'];
const secretsIn = (files) => scanSource(files).findings.filter((f) => RULES.includes(f.ruleId));
// 走査が、認証情報の形の文字を実際に見つけるか。鍵の形の文字をこのファイルに残さないよう、組み立てて渡す
const planted = [[`${'AK'}IA${'A'.repeat(16)}`, 'SC-01'], [`pass${'word'} = "${'k9'.repeat(6)}"`, 'SC-02']];
const works = planted.every(([text, rule]) => secretsIn([{ path: 'x', text }]).map((f) => f.ruleId).join() === rule);

const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '.'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0');
// この走査の記録は、走査のたびに変わるので除く
const names = [...new Set(listed)].filter((n) => n && n !== 'quality/secrets.json' && existsSync(new URL(encodeURI(n), root))).sort();
const files = names.map((path) => ({ path, text: readFileSync(new URL(encodeURI(path), root), 'utf8') }));
const findings = secretsIn(files);
const state = files.length && works && !findings.length ? 'pass' : 'fail';
const version = digest(readFileSync(new URL('index.html', root), 'utf8'));
writeFileSync(new URL('quality/secrets.json', root), `${JSON.stringify({ version, at: new Date().toISOString().slice(0, 10), rules: RULES, files: files.length, state, findings }, null, 1)}\n`);
console.log(`対象版 ${version}、${files.length}ファイル: ${state === 'pass' ? '該当なし' : '不合格'}`);
for (const f of findings) console.log(`  ${f.ruleId} ${f.target}`);
process.exit(state === 'pass' ? 0 : 1);
