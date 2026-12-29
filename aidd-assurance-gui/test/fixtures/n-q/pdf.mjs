// 試験で使うPDFを組み立てる。字の幅はすべて0.6字、文字の大きさは10
const FONT = `<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${Array(95).fill(600).join(' ')}] >>`;
export const pdf = (pages) => {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, FONT, ...pages.flatMap((c, i) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F 3 0 R >> >> >>`, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`])];
  let out = '%PDF-1.7\n'; const pos = [];
  objects.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  return Buffer.from(`${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`, 'latin1');
};
export const say = (s, x, y) => `BT /F 10 Tf ${x} ${y} Td (${s}) Tj ET\n`;
/** 罫線つきの表。セルは文字か、[文字, 書き始めのx]。 */
export const grid = (rows, { xs = [50, 130, 250, 330], top = 740, h = 20 } = {}) => {
  const bottom = top - h * rows.length;
  const lines = [...rows.map((_, r) => top - h * r), bottom].map((y) => `${xs[0]} ${y} m ${xs.at(-1)} ${y} l S\n`).join('') + xs.map((x) => `${x} ${top} m ${x} ${bottom} l S\n`).join('');
  return lines + rows.flatMap((r, i) => r.map((v, c) => (Array.isArray(v) ? say(v[0], v[1], top - h * i - 14) : v ? say(v, xs[c] + 3, top - h * i - 14) : ''))).join('');
};
