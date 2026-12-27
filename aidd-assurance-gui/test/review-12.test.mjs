// 12回目の確認で見つかった誤りの再発防止。要求文の読み方は、拒否を定める文を候補にとどめず、定めない文を断定しない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { patch } from './golden-util.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(n, import.meta.url)));
const { base } = load('../data/golden-add.json');
const cat = load('../data/catalog.json');
const [OK, WAIT, NG] = ['出荷可の勧告', '出荷保留の勧告（確認待ち）', '出荷保留の勧告'];
const read = (text) => {
  const r = E.analyze(
    patch(base, [
      ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false }],
      ['add', 'designs.0.reqIds', 'R3'],
      ['add', 'changes.0.reqIds', 'R3'],
      ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
      ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }],
    ]),
    cat,
  );
  const said = r.findings.filter((f) => f.ruleId === 'TA-30').map((f) => `${f.severity} ${f.status}`);
  return [said.join(), r.release.recommendation];
};

// 文と区分は、判定処理を作った担当とは別の担当が、文の意味だけで決めた
const { deny, other, known } = load('./fixtures/deny_12.json');
test(`拒否の条件: 別の担当が作った、拒否を定める${deny.length}文で出荷可の勧告を出さない`, () => {
  assert.deepEqual(deny.filter((x) => read(x)[1] === OK || !['High 確定', 'Medium 不明'].includes(read(x)[0])), []);
});
test(`拒否の条件: 別の担当が作った、拒否を定めない${other.length}文を拒否の条件と断定しない`, () => {
  assert.deepEqual(other.filter((x) => read(x)[0] === 'High 確定'), []);
  // 既知の誤り。良い側へは倒れない
  assert.deepEqual(known.map((x) => read(x)[0]), known.map(() => 'High 確定'));
});

const TEXTS = {
  sure: [
    "面会時間外は病棟に入室できず、終了する。",
    "締切後の申請はお受けできかねます。",
    "退会者のログインは拒否しなければならない。",
    "期限後の取消しはエラーを表示する。",
    "閉館後は入館できない時間です。",
    "個人の連絡先は、外部から閲覧できない方式で保存する。",
  ],
  doubt: [
    "他人の照会を拒否しなければ不合格とする。",
    "無権限の照会は拒否しないわけにはいかない。",
    "退会者は、保証人になれない。",
    "出席できないと連絡した会員を一覧に出す。",
    "着信拒否の設定を変更できる。",
    "来館できない会員へ変更する。",
    "経費を申請できない人は、休職中の職員、育休中の職員に限る。",
    "エラーの記録を月ごとに集計する。",
    "復旧できないおそれがある操作は、確認を求める。",
    "回答しかねる場合は、担当者から理由を知らせる。",
    "経費を申請できない者は、休職中の職員とする。",
    "前提科目を修得していない学生の登録は却下する。",
    "口座の新規開設は謝絶とする。",
    "実施時刻より前の登録を禁ずる。",
    "住民票の写しは、本人以外には交付しない。",
    "対象年齢でない人の申込みをはじく。",
  ],
  maybe: [
    "来店できない方は、電話で予約を変更できる。",
    "予約できなくても、来館は受け付ける。",
    "断りなく住所を変更しない。",
    "取消済みの伝票は合計に含めない。",
  ],
};
test('拒否の条件: 文か句の終わりで拒否を述べる文だけを断定し、決められない文は確認待ちにする', () => {
  const want = { sure: ['High 確定', NG], doubt: ['Medium 不明', WAIT], maybe: ['Medium 候補', OK] };
  for (const [k, texts] of Object.entries(TEXTS)) for (const x of texts) assert.deepEqual(read(x), want[k], x);
});
