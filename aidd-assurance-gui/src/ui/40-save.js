// ---- 保存 ----
const dialog = document.getElementById('dialog');
const showText = (title, text) => {
  dialog.innerHTML =
    html`<h2>${title}</h2><p>この環境では保存できない。下の内容をコピーする。</p><textarea rows="14" readonly>${text}</textarea><form method="dialog"><button class="filled">閉じる</button></form>`.s;
  dialog.showModal();
  dialog.querySelector('textarea').select();
};
async function download(name, data, type) {
  const blob = new Blob([data], { type });
  const file = name.replace(/[\\/:*?"<>|\s]+/g, '_');
  if (window.claude?.use) {
    const d = await Promise.race([
      window.claude.use('downloads'),
      new Promise((r) => {
        setTimeout(() => r(null), 4000);
      }),
    ]).catch(() => null);
    if (d) {
      try {
        await d.save({ filename: file, data: blob });
        say(`${file} を保存した。`);
      } catch (e) {
        const why = [e?.code, e?.name, e?.message].filter(Boolean).join(' ');
        if (/declin|cancel|dismiss|abort|denied|reject/i.test(why)) say('保存を取り消した。', 'warn');
        else if (typeof data === 'string') showText(file, data);
        else say(`${file} を保存できなかった。時間を置いてもう一度押すか、HTMLファイルを端末で開いて使う。`, 'warn');
      }
      return;
    }
    if (FRAMED) {
      if (typeof data === 'string') showText(file, data);
      else say('この環境では保存できない。HTMLファイルを端末で開いて使う。', 'warn');
      return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  say(`${file} を保存した。`);
}
const confirmBox = (title, text, yes) =>
  new Promise((ok) => {
    const at = era;
    dialog.innerHTML =
      html`<h2>${title}</h2><p>${text}</p><form method="dialog" class="row"><button value="no" class="text">やめる</button><button value="yes" class="filled danger">${yes}</button></form>`.s;
    dialog.onclose = () => {
      dialog.onclose = null;
      const yes = dialog.returnValue === 'yes';
      // 確かめている間に別のタブで変わっていたら、新しい内容に替えてから進む
      Promise.resolve(look()).then(() => ok(yes && at === era));
    };
    dialog.returnValue = 'no';
    dialog.showModal();
  });
const FHEAD = ['Summary', 'Issue Type', 'Priority', 'Status', 'Assignee', 'Due Date', 'Labels', 'Description'];
const PRI = { Critical: 'Highest', High: 'High', Medium: 'Medium', Low: 'Low' };
const uid = (base) => {
  let i = 1;
  while (state.projects.some((p) => p.project.id === `${base}-${i}`)) i += 1;
  return `${base}-${i}`;
};
