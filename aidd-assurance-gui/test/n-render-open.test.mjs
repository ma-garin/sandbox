// 開閉の通知（toggle）は遅れて届く。届く前に描き直しても、開いた欄は開いたままにする。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { open, closeBrowser } from './browser.mjs';

after(closeBrowser);

test('N26: 折りたたみを開いた直後に絞り込んでも、欄は閉じない。閉じた直後も開き直さない', async () => {
  const { page, go, close } = await open();
  await page.locator('#project').selectOption('PJ-LIB');
  await go('data');
  // 開く操作と入力を同じ処理の中で続けて行い、通知が必ず後になるようにする
  const flip = () =>
    page.evaluate(() => {
      const d = document.getElementById('d-requirements');
      d.open = !d.open;
      const i = d.querySelector('input[data-ui]');
      i.value = '';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      return document.getElementById('d-requirements').open;
    });
  const before = await page.evaluate(() => document.getElementById('d-requirements').open);
  assert.equal(await flip(), !before);
  assert.equal(await flip(), before);
  await close();
});
