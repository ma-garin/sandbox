// ブラウザごとの文字幅の差があっても、画面と用紙の横に収まることを確かめる。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);

for (const width of [701, 720, 1024])
  test(`N48: 幅${width}pxの案件一覧と報告書の表は、文字が1割広いブラウザでもカードと用紙の内側に収まる`, async () => {
    const { page, go, errors, close } = await open({ width, height: 800 });
    for (const id of ['PJ-LIB', 'PJ-LIB2', 'PJ-INV']) {
      await go('dash');
      await page.locator('#project').selectOption(id);
      for (const v of ['dash', 'report']) {
        await go(v);
        // CI の Firefox と WebKit は同じ文字を広く描く。どのブラウザでも同じ余裕を求める
        await page.addStyleTag({ content: 'main table{letter-spacing:.1em}' });
        const over = await page.evaluate(() =>
          [...document.querySelectorAll('main .card>table, main .paper table')]
            .map((t) => t.getBoundingClientRect().right - t.parentElement.getBoundingClientRect().right)
            .filter((x) => x > 0),
        );
        assert.deepEqual(over, [], `${id}/${v}`);
      }
    }
    assert.deepEqual(errors, []);
    await close();
  });

test('N48: 幅360pxで、欄より長い項目名を選んでも、欄の親が切り、操作位置の枠は切られない', async () => {
  const { page, go, close } = await open({ width: 360, height: 800 });
  await page.locator('#project').selectOption('PJ-LIB');
  for (const v of ['dash', 'skill']) {
    await go(v);
    await page.evaluate(() => document.querySelectorAll('main details').forEach((d) => (d.open = true)));
    const r = await page.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d');
      const long = [...document.querySelectorAll('select')].filter((s) => {
        const st = getComputedStyle(s);
        c.font = `${st.fontSize} ${st.fontFamily}`;
        return s.checkVisibility() && c.measureText(s.selectedOptions[0].text).width > s.clientWidth - parseFloat(st.paddingLeft) * 2;
      });
      return { long: long.length, open: long.filter((s) => getComputedStyle(s.parentElement).overflowX !== 'clip').map((s) => s.id) };
    });
    assert.ok(r.long > 0, `${v}: 長い項目名がある`);
    assert.deepEqual(r.open, [], v);
  }
  await page.locator('#project').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const ring = await page.locator('#project').evaluate((e) => [getComputedStyle(e).outlineWidth, getComputedStyle(e).outlineOffset]);
  assert.deepEqual(ring, ['3px', '-3px']);
  await close();
});
