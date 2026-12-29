import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, closeBrowser } from './browser.mjs';

test('N19 N21 N22 N31: 画面で入力して保存でき、用語を1操作で読める', async () => {
  const { page, close, errors } = await open();
  try {
    await page.goto(`${page.url().split('#')[0]}#coverage`);
    const first = page.locator('form[data-form="coverTag"]').first();
    await first.locator('select[name="quality"]').selectOption(['セキュリティ']);
    await first.locator('select[name="technique"]').selectOption(['状態遷移']);
    await first.locator('button').click();
    await page.fill('#wv-reason', '対象の機能がない');
    await page.click('form[data-form="waiver"] button');
    await page.reload();
    assert.match(await page.locator('#main').innerText(), /対象の機能がない/);
    assert.equal(await page.locator('form[data-form="coverTag"] select[name="technique"]').first().inputValue(), '状態遷移');

    await page.goto(`${page.url().split('#')[0]}#standards`);
    for (const s of ['充足', '未確認']) assert.ok((await page.locator('#main').innerText()).includes(s), s);
    await page.fill('#st-x-jp-9', '対象の取引がない');
    await page.locator('form[data-form="standard"]:has(#st-x-jp-9) button').click();
    assert.match(await page.locator('#main').innerText(), /対象外/);

    await page.goto(`${page.url().split('#')[0]}#report`);
    await page.selectOption('#rs-lang', 'en');
    await page.fill('#rs-company', '甲社');
    await page.click('form[data-form="reportSettings"] button');
    await page.reload();
    assert.equal(await page.inputValue('#rs-lang'), 'en');
    assert.match(await page.locator('#paper').innerText(), /PMO assessment report/);

    await page.goto(`${page.url().split('#')[0]}#gates`);
    const term = page.locator('#main abbr.term').first();
    await term.focus();
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#termpop').isVisible());
    await page.keyboard.press('Escape');
    await term.click();
    assert.ok(await page.locator('#termpop').isVisible());

    await page.goto(`${page.url().split('#')[0]}#help`);
    assert.match(await page.locator('[data-testid="contact"]').innerText(), /Issues/);
    await page.fill('#ct', '品質保証の窓口');
    await page.click('form[data-form="contact"] button');
    assert.match(await page.locator('[data-testid="contact"]').innerText(), /品質保証の窓口/);
    for (const h of ['保存できないと出たとき', 'データが消えたとき', '画面が開かないとき'])
      assert.ok((await page.locator('#main').innerText()).includes(h), h);
    await page.goto(`${page.url().split('#')[0]}#glossary`);
    assert.match(await page.locator('#main').innerText(), /ハーネス/);
    assert.deepEqual(errors, []);
  } finally {
    await close();
    await closeBrowser();
  }
});
