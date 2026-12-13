// 類題範本（公式變換題，舊版 genFromTemplate_）
//   乘積：量1＝常數×量2×量3　加總：量1＝量2＋量3　庫侖：量1＝原靜電力、量2＝電量倍數、量3＝距離倍數
import type { Question, Stage, Template } from './types.ts';
import { pick, random } from './util.ts';

const fmt = (x: number) => String(Number(Number(x).toPrecision(6)));
const nice = (x: number) => isFinite(x) && Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;

export function genFromTemplate(t: Template, unit: string, stage: Stage): Question {
  const vars = t.vars.filter(v => v.name);
  let stem: string, ans: number, detail: string;
  if (t.type === '庫侖') {
    const Fs = vars[0]?.vals.length ? vars[0].vals : [36, 72, 144];
    const qs = vars[1]?.vals.length ? vars[1].vals : [1, 2, 3, 4];
    const ds = vars[2]?.vals.length ? vars[2].vals : [1, 2, 3];
    let F0 = 0, a = 1, b = 1, c = 1, F1 = 0, tries = 0;
    do { F0 = pick(Fs); a = pick(qs); b = pick(qs); c = pick(ds); F1 = F0 * a * b / (c * c); }
    while ((!nice(F1) || (a === 1 && b === 1 && c === 1)) && ++tries < 60);
    const chg = (who: string, x: number) => who + (x === 1 ? '的電量不變' : '的電量變為原來的 ' + fmt(x) + ' 倍');
    const qTxt = chg('甲', a) + '、' + chg('乙', b);
    const dTxt = c === 1 ? '距離不變' : '距離變為原來的 ' + fmt(c) + ' 倍';
    const law = '靜電力與兩電量的乘積成正比、與距離的平方成反比：新靜電力＝原靜電力×(' + fmt(a) + '×' + fmt(b) + ')÷' + fmt(c) + '²';
    const mode = pick(['new', 'new', 'orig', 'dist']);
    if (mode === 'new') {
      stem = '甲、乙兩個點電荷相距 r 時，靜電力大小為 ' + fmt(F0) + ' 牛頓。若' + qTxt + '，' + dTxt + '，則靜電力變為多少牛頓？';
      ans = F1; detail = law + '＝' + fmt(F0) + '×' + fmt(a * b) + '÷' + fmt(c * c) + '＝' + fmt(F1) + ' 牛頓。';
    } else if (mode === 'orig') {
      stem = '甲、乙兩個點電荷原本相距 r。若' + qTxt + '，' + dTxt + '，結果靜電力大小為 ' + fmt(F1) + ' 牛頓，則原來的靜電力為多少牛頓？';
      ans = F0; detail = law + '，所以原靜電力＝新靜電力×' + fmt(c) + '²÷(' + fmt(a) + '×' + fmt(b) + ')＝' + fmt(F1) + '×' + fmt(c * c) + '÷' + fmt(a * b) + '＝' + fmt(F0) + ' 牛頓。';
    } else {
      stem = '甲、乙兩個點電荷相距 r 時，靜電力大小為 ' + fmt(F0) + ' 牛頓。若' + qTxt + '，要使靜電力變為 ' + fmt(F1) + ' 牛頓，兩者的距離應變為原來的幾倍？';
      ans = c; detail = law + '，所以(距離倍數)²＝原靜電力×' + fmt(a * b) + '÷新靜電力＝' + fmt(F0) + '×' + fmt(a * b) + '÷' + fmt(F1) + '＝' + fmt(c * c) + '，所以距離倍數＝' + fmt(c) + ' 倍。';
    }
  } else {
    const sum = t.type === '加總';
    const k = sum ? 1 : (t.constant || 1);
    const kPart = k !== 1 ? [fmt(k)] : [];
    let vals: number[] = [], tries = 0;
    do {
      vals = vars.map(v => pick(v.vals.length ? v.vals : [1]));
      vals[0] = sum ? vals.slice(1).reduce((x, y) => x + y, 0) : k * vals.slice(1).reduce((x, y) => x * y, 1);
    } while (!nice(vals[0]) && ++tries < 30);
    vals = vals.map(x => Number(Number(x).toPrecision(10)));
    const ask = pick(vars.map((_, i) => i));
    ans = vals[ask];
    const given = vars.map((_, i) => i).filter(i => i !== ask);
    const say = (i: number) => vars[i].name + '為 ' + fmt(vals[i]) + ' ' + vars[i].unit;
    stem = t.context + '已知' + given.map(say).join('、') + '，則' + vars[ask].name + '為多少' + vars[ask].unit + '？';
    const op = sum ? '＋' : '×';
    const wrap = (p: string[]) => (p.length > 1 ? '（' + p.join('×') + '）' : p.join(''));
    const formula = vars[0].name + '＝' + kPart.concat(vars.slice(1).map(v => v.name)).join(op);
    let calc: string;
    if (ask === 0) calc = '＝' + kPart.concat(vals.slice(1).map(fmt)).join(op);
    else {
      const others = given.filter(i => i !== 0);
      if (sum) calc = '，所以' + vars[ask].name + '＝' + [vars[0].name].concat(others.map(i => vars[i].name)).join('－') + '＝' + [vals[0]].concat(others.map(i => vals[i])).map(fmt).join('－');
      else calc = '，所以' + vars[ask].name + '＝' + vars[0].name + '÷' + wrap(kPart.concat(others.map(i => vars[i].name))) + '＝' + fmt(vals[0]) + '÷' + wrap(kPart.concat(others.map(i => fmt(vals[i]))));
    }
    detail = (t.formulaNote ? t.formulaNote + '。' : '') + formula + calc + '＝' + fmt(ans) + ' ' + vars[ask].unit + '。';
  }
  ans = Number(Number(ans).toPrecision(10));
  return {
    id: 'T-' + t.id + '-' + Math.floor(random() * 0xffffff).toString(16).padStart(6, '0'),
    unit, stage, form: 'numeric', types: ['計算'], concept: t.concept, stem: '【類題】' + stem,
    stemImages: [], groupText: '', groupImages: [], options: [], answer: String(ans), tolerance: Math.abs(ans) * 0.01,
    explanation: detail, explanationImages: [], dupGroup: '', autoPaper: true,
    sourceType: 'AI出題', sourceName: 'Claude 類題範本 ' + t.id, year: '', adapted: false, note: '',
  };
}
