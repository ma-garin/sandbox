// ---- 端末に残す設定 ----
// 変更者名・問合せ先・列の対応など。値を変数に写さず毎回ここから読むので、全消去・控えからの復元・別のタブの変更が、再読込みなしで効く。
// 端末に保存できない環境では、開いている間だけ覚える
const prefMemory = new Map();
const readPref = (k) => {
  if (prefMemory.has(k)) return prefMemory.get(k);
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writePref = (k, v) => {
  prefMemory.delete(k);
  try {
    localStorage.setItem(k, v);
    return true;
  } catch {
    prefMemory.set(k, v);
    return false;
  }
};
// 別のタブで変わった設定を、入力の途中でなければ画面に出す
window.addEventListener('storage', (e) => {
  if (!state || !e.key?.startsWith('aiddAssurance:') || SELF.includes(e.key)) return;
  prefMemory.delete(e.key);
  const a = document.activeElement;
  if (!(a && 'defaultValue' in a && a.value !== a.defaultValue)) render();
});
