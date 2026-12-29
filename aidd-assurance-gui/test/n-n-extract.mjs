// 報告書に出しうる固定の文を、ソースの文字列とテンプレートから機械的に取り出す。
const KEYWORD = /(?:^|[^\w.$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await)$/;

/** 文字列とテンプレートを取り出す。template は { texts: [固定部分], exprs: [差込み部分のソース] }。 */
export function literals(src) {
  const out = [];
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const quoted = (i) => {
    let s = '';
    let j = i + 1;
    for (; src[j] !== src[i]; j++) s += src[j] === '\\' ? (src[++j] === 'n' ? '\n' : src[j]) : src[j];
    return [s, j + 1];
  };
  const template = (i) => {
    const texts = [''];
    const exprs = [];
    let j = i + 1;
    while (src[j] !== '`') {
      if (src[j] === '\\') {
        texts[texts.length - 1] += src[++j] === 'n' ? '\n' : src[j];
        j++;
      } else if (src[j] === '$' && src[j + 1] === '{') {
        const end = code(j + 2, true);
        exprs.push(src.slice(j + 2, end));
        texts.push('');
        j = end + 1;
      } else texts[texts.length - 1] += src[j++];
    }
    return [{ texts, exprs }, j + 1];
  };
  const regex = (i) => {
    let j = i + 1;
    for (let inClass = false; inClass || src[j] !== '/'; j++) {
      if (src[j] === '\\') j++;
      else if (src[j] === '[') inClass = true;
      else if (src[j] === ']') inClass = false;
    }
    return j + 1;
  };
  // inner は ${ の中。対応する } の位置を返す。中の文字列は差込みを展開するときに読むので、一覧には足さない
  function code(i, inner) {
    let depth = 0;
    let prev = '';
    while (i < src.length) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') i = (src.indexOf('\n', i) + 1 || src.length + 1) - 1;
      else if (c === '/' && src[i + 1] === '*') i = src.indexOf('*/', i) + 2;
      else if (c === "'" || c === '"' || c === '`') {
        const [value, end] = c === '`' ? template(i) : quoted(i);
        if (!inner) out.push({ line: lineOf(i), ...(c === '`' ? value : { texts: [value], exprs: [] }) });
        i = end;
        prev = 'x';
      } else if (c === '/' && (!prev || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || KEYWORD.test(prev))) {
        i = regex(i);
        prev = 'x';
      } else {
        if (c === '{') depth++;
        if (c === '}' && !depth-- && inner) return i;
        if (!/\s/.test(c)) prev = (/\s/.test(src[i - 1]) ? `${prev} ` : prev).slice(-12) + c;
        i++;
      }
    }
    return i;
  }
  code(0, false);
  return out;
}

const SAMPLE = '3';
/** 差込みに見本の値を入れた文の一覧。差込みの中に文があるときは、その文も1つずつ入れる。 */
export function expand({ texts, exprs }) {
  const options = exprs.map((e) => {
    // 比較の相手の文は、差込みの値にならない
    const inner = literals(e.replace(/[!=]==\s*'[^']*'/g, ''))
      .flatMap(expand)
      // join の区切りと、比較に使う値は差込みの値ではない
      .filter((x) => !/^[、／→\s]+$/.test(x));
    // 「条件 ? '文' : ''」の形は、空か文のどちらかになる。それ以外は値が入る
    return [...new Set(inner.includes('') ? ['', ...inner] : [SAMPLE, ...inner])];
  });
  const build = (at, value) => texts.reduce((s, t, i) => s + t + (i < exprs.length ? (i === at ? value : options[i][0]) : ''), '');
  return [...new Set([build(-1), ...options.flatMap((list, i) => list.map((v) => build(i, v)))])];
}
