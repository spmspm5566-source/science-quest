"""把舊版合併題庫（系統/部署資料/自然科闖關系統_題庫.xlsx）轉成新版資料表的 JSON。

用法（在 新版 資料夾執行）：
  python scripts/export_bank.py [合併題庫.xlsx] [輸出資料夾]
預設輸出到 ../系統/部署資料/新版匯入/（題目有版權，不放進 GitHub）。
輸出 units.json、unit_stages.json、concepts.json、misconceptions.json、questions.json、question_templates.json。
"""
import json
import random
import re
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[2]
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "系統/部署資料/自然科闖關系統_題庫.xlsx"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "系統/部署資料/新版匯入"

STAGE = {"記憶": "L1", "了解": "L2", "應用": "L3", "實驗": "L4", "高層次": "L5"}
FORM = {"單選": "single", "數字": "numeric", "簡答": "short", "詞庫": "word_bank"}


def rows(ws):
    it = ws.iter_rows(values_only=True)
    head = next(it)
    for r in it:
        if any(c not in (None, "") for c in r):
            yield {h: ("" if v is None else v) for h, v in zip(head, r)}


def s(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def lst(v):
    return [x.strip() for x in re.split(r"[,，、]", s(v)) if x.strip()]


# 大單元複習（2026-12-13 老師決定，照 735 輕鬆讀理化、康軒麻辣地科的大單元切法）
# 名稱編號（2026-12-17 老師定）：理化照 735 單元號（第三冊起累加：熱5、物質構造6、電15）；地科照麻辣地科單元號並加「地科」（1 水與陸地、2 板塊運動與地球歷史、3 運動中的天體、4 千變萬化的天氣，三上→三下）
# points＝子單元（書上的「重點」，名稱照書）：(名稱, 成員節[, 只算這些觀念])；同一節分到多個重點時，有列觀念的優先。
# R1、R2 由系統執行時引用成員單元的題目；預設不開放，老師在複習期從後台開放。
REVIEW_UNITS = [
    {"code": "R8-HEAT", "name": "單元五總複習：溫度與熱量", "subject": "理化", "members": ["8-0501", "8-0502", "8-0503", "8-0504", "8-0505"],
     "points": [("溫度、溫度計與溫標", ["8-0501"]), ("熱量與比熱", ["8-0502", "8-0503"]), ("熱對物質的影響與熱傳播", ["8-0504", "8-0505"])]},
    {"code": "R8-MATTER", "name": "單元六總複習：物質的構造", "subject": "理化", "members": ["8-0601", "8-0602", "8-0603", "8-0604", "8-0605"],
     "points": [("元素", ["8-0601", "8-0602", "8-0604"]), ("原子、分子與化學式", ["8-0603", "8-0605"])]},
    {"code": "R9-ELEC", "name": "單元十五總複習：電", "subject": "理化", "members": ["0401", "0402", "0403", "0404"],
     "points": [("靜電與靜電感應", ["0401"]), ("電路、電流與電壓", ["0402", "0403"]), ("電阻", ["0404"])]},
    {"code": "R9-SKY", "name": "地科單元三總複習：運動中的天體", "subject": "地科", "members": ["0701", "0702", "0703"],
     "points": [("宇宙的結構", ["0701"]), ("地球的自轉與公轉", ["0702"]), ("日地月相對運動", ["0703"]), ("潮汐", ["0703"], ["0703-C05"])]},
]
REVIEW_STAGES_FROM = {"R1": ("L1", "L2"), "R2": ("L3", "L4")}


def concepts_list(wb):
    return [{"code": s(d["觀念代碼"])} for d in rows(wb["觀念"])]


def add_r3(code, questions, unit_stages, concept_codes):
    """R3 整合題組：工具/R3整合題_*.py（REVIEW＝大單元代碼）。PICKS 引用原題（ID＝大單元~原題，出處照原題），
    GROUPS 是 Claude 原創題組（出處類別 AI出題）。"""
    import importlib.util
    for f in sorted((ROOT / "工具").glob("R3整合題_*.py")):
        spec = importlib.util.spec_from_file_location("r3_" + f.stem, f)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        if mod.REVIEW != code:
            continue
        reviewed = getattr(mod, "REVIEWED", False)
        byid = {q["id"]: q for q in questions}
        new = []
        for qid, cs in mod.PICKS.items():
            q = byid.get(qid)
            if not q:
                raise ValueError(f"{f.name} PICKS 找不到題目：{qid}")
            if not q["auto_paper"]:
                raise ValueError(f"{f.name} PICKS 不能用不自動組卷的題目：{qid}")
            if "舊課綱" in q["types"]:
                raise ValueError(f"{f.name} PICKS 不能用舊課綱題：{qid}")
            new.append({**q, "id": code + "~" + qid, "unit": code, "stage": "R3", "concept": cs[0], "concepts": cs,
                        "dup_group": code + ":" + q["dup_group"] if q["dup_group"] else ""})
        for gid, gtext, items in mod.GROUPS:
            for k, (stem, opts, ans, mis, cs, diff, expl) in enumerate(items, 1):
                if len(opts) != 4 or len(mis) != 4 or ans not in "ABCD":
                    raise ValueError(f"{f.name} {gid}-{k} 選項／迷思／答案格式不對")
                new.append({
                    "id": f"{code}-{gid}-{k}", "unit": code, "stage": "R3", "form": "single", "types": ["素養"],
                    "concept": cs[0], "concepts": cs, "stem": stem, "stem_images": [],
                    "group_id": f"{code}-{gid}", "group_text": gtext, "group_images": [],
                    "options": [{"text": t, "images": [], "misconception": m} for t, m in zip(opts, mis)],
                    "answer": ans, "tolerance": 0.0, "explanation": expl, "explanation_images": [],
                    "explanation_source": "AI出題（老師已審）" if reviewed else "AI出題（待審）",
                    "dup_group": "", "auto_paper": True, "difficulty": diff,
                    "source_type": "AI出題", "source_name": "Claude", "year": "", "adapted": False,
                    "note": "R3 整合題組（Claude 原創）", "status": "PUBLISHED"})
        pat = ul.compile_(getattr(mod, "UNDERLINE", []))
        for q in new:
            underline_q(q, pat)
        span = {}  # 跨節判定：引用題看單題，題組看整組（小題可只考一節，整組要跨 2 節以上）
        for q in new:
            bad = [c for c in q["concepts"] if c not in concept_codes]
            if bad:
                raise ValueError(f"{q['id']} 觀念代碼不存在：{bad}")
            span.setdefault(q["group_id"] if q["source_type"] == "AI出題" else q["id"], set()).update(
                c.rsplit("-C", 1)[0] for c in q["concepts"])
        for k, secs in span.items():
            if len(secs) < 2:
                raise ValueError(f"{k} 觀念只在一節，不算整合題")
        questions += new
        unit_stages.append({"org_id": None, "unit": code, "stage": "R3", "ord": 3,
                            "pass_score": None, "per_paper": None, "open": False})
        print(f"{code} R3：引用 {len(mod.PICKS)} 題、AI出題 {len(new) - len(mod.PICKS)} 題（{f.name}）")


def ord_key(t):
    """「甲」「甲和丙」這類選項的排序鍵（同 core/options.ts ordinalKey）；不是就回傳 None"""
    core = re.sub(r"[、，,\s和與及跟或]", "", t)
    core = re.sub(r"^只有", "", core)
    return [ "甲乙丙丁戊己庚辛壬癸".index(c) for c in core ] if core and all(c in "甲乙丙丁戊己庚辛壬癸" for c in core) else None


def add_ai(questions):
    """單元的 AI 原創選擇題（2026-12-16 起）：工具/AI題_*.py 的 ITEMS，
    每題 (ID 後綴, 同題群組, 題幹, [A,B,C,D], 答案, [迷思A~D], 觀念, 難易度, 詳解)；放 L3 知識應用。"""
    import importlib.util
    for f in sorted((ROOT / "工具").glob("AI題_*.py")):
        spec = importlib.util.spec_from_file_location("ai_" + f.stem, f)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        reviewed = getattr(mod, "REVIEWED", False)
        for sfx, dup, stem, opts, ans, mis, concept, diff, expl in mod.ITEMS:
            if len(opts) != 4 or len(mis) != 4 or ans not in "ABCD" or len(set(opts)) != 4:
                raise ValueError(f"{f.name} {sfx} 選項／迷思／答案格式不對")
            # 存的順序（審題頁、老師後台看到的）：選項只有甲乙丙丁就照甲→丁排；其他打亂，答案不要都是 A（老師 2026-12-17）。
            # 學生畫面另外每次照 optionPerm 排（甲乙丙丁依序、其他每次重新打亂）。
            right = opts["ABCD".index(ans)]
            pairs = list(zip(opts, mis))
            ordk = [ord_key(t) for t in opts]
            if all(ordk):
                pairs.sort(key=lambda x: ord_key(x[0]))
            else:
                random.Random(f"{mod.UNIT}-AI-{sfx}").shuffle(pairs)
            opts, mis = [x[0] for x in pairs], [x[1] for x in pairs]
            ans = "ABCD"[opts.index(right)]
            questions.append({
                "id": f"{mod.UNIT}-AI-{sfx}", "unit": mod.UNIT, "stage": getattr(mod, "STAGE", "L3"), "form": "single", "types": ["素養"],
                "concept": concept, "stem": stem, "stem_images": [], "group_id": "", "group_text": "", "group_images": [],
                "options": [{"text": t, "images": [], "misconception": m} for t, m in zip(opts, mis)],
                "answer": ans, "tolerance": 0.0, "explanation": expl, "explanation_images": [],
                "explanation_source": "AI出題（老師已審）" if reviewed else "AI出題（待審）",
                "dup_group": dup, "auto_paper": True, "difficulty": diff,
                "source_type": "AI出題", "source_name": "Claude", "year": "", "adapted": False,
                "note": "AI 原創圖形題（" + f.stem + "）", "status": "PUBLISHED", "concepts": []})
        print(f"{mod.UNIT} AI 選擇題：{len(mod.ITEMS)} 題（{f.name}）")


def add_local(questions, concept_codes):
    """府城科學趣的在地情境題（2026-12-24 老師同意）：工具/府城情境題.py 的 ITEMS，可自動組卷；密室關卡王也用同一個 ID。"""
    import importlib.util
    f = ROOT / "工具/府城情境題.py"
    spec = importlib.util.spec_from_file_location("tn_local", f)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    have, units = {q["id"] for q in questions}, {q["unit"] for q in questions}
    for qid, unit, stage, types, concept, diff, stem, opts, ans, expl in mod.ITEMS:
        if len(set(opts)) != 4 or ans not in "ABCD" or qid in have or unit not in units or concept not in concept_codes:
            raise ValueError(f"{f.name} {qid} 選項／答案／ID／單元／觀念不對")
        questions.append({
            "id": qid, "unit": unit, "stage": stage, "form": "single", "types": types,
            "concept": concept, "stem": stem, "stem_images": [], "group_id": "", "group_text": "", "group_images": [],
            "options": [{"text": t, "images": [], "misconception": ""} for t in opts],
            "answer": ans, "tolerance": 0.0, "explanation": expl, "explanation_images": [],
            "explanation_source": "自編（老師已審）", "dup_group": "", "auto_paper": True, "difficulty": diff,
            "source_type": "府城情境", "source_name": "府城科學趣", "year": "", "adapted": False,
            "note": "密室關卡王（工具/府城情境題.py）", "status": "PUBLISHED", "concepts": []})
    print(f"府城情境題：{len(mod.ITEMS)} 題")


def add_extra(questions, concept_codes):
    """題目少的關補的自編題（2026-12-28 老師已審）：工具/補題_*.py 的 ITEMS，正解寫第一個，選項順序用題號當種子打亂（和審題頁相同）。"""
    import runpy
    have, units, n = {q["id"] for q in questions}, {q["unit"] for q in questions}, 0
    for f in sorted((ROOT / "工具").glob("補題_*.py")):
        for qid, unit, stage, c, typ, diff, _kind, stem, opts, mis, expl in runpy.run_path(str(f))["ITEMS"]:
            if len(set(opts)) != 4 or len(mis) != 3 or qid in have or unit not in units or f"{unit}-{c}" not in concept_codes:
                raise ValueError(f"{f.name} {qid} 選項／迷思／ID／單元／觀念不對")
            have.add(qid)
            order = list(range(4))
            random.Random(qid).shuffle(order)
            q = {"id": qid, "unit": unit, "stage": stage, "form": "single", "types": [typ],
                 "concept": f"{unit}-{c}", "stem": stem, "stem_images": [], "group_id": "", "group_text": "", "group_images": [],
                 "options": [{"text": opts[i], "images": [], "misconception": mis[i - 1] if i else ""} for i in order],
                 "answer": "ABCD"[order.index(0)], "tolerance": 0.0, "explanation": expl, "explanation_images": [],
                 "explanation_source": "AI出題（老師已審）", "dup_group": "", "auto_paper": True, "difficulty": diff,
                 "source_type": "AI出題", "source_name": "Claude", "year": "", "adapted": False,
                 "note": "自編補題（老師已審）", "status": "PUBLISHED", "concepts": []}
            underline_q(q)
            questions.append(q)
            n += 1
    print(f"自編補題：{n} 題")


def add_recite(questions):
    """L0 背誦（2026-12-16 老師決定）：工具/背誦_*.py 的學習單，每一格一題（form＝cloze）。
    題幹＝整句（{{答案}} 標出所有格子），答案＝這一格（| 分開可接受的寫法），同題群組＝同一句。"""
    import importlib.util
    blank = re.compile(r"\{\{(.+?)\}\}")
    counts = {}
    for f in sorted((ROOT / "工具").glob("背誦_*.py")):
        spec = importlib.util.spec_from_file_location("recite_" + f.stem, f)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        if not any(q["unit"] == mod.UNIT for q in questions):  # 這個單元的題庫還沒合併進來，背誦也先不放
            print(f"{f.name}：題庫沒有單元 {mod.UNIT}，先略過")
            continue
        n = 0
        for si, (head, sents) in enumerate(mod.SECTIONS, 1):
            for ti, sent in enumerate(sents, 1):
                sid = f"{mod.UNIT}-B{si}{ti:02d}"
                # 句子可以是 (完整句子, [問法1, 問法2, …])：相依的格子分開問，每次考試只考一種問法（老師 2026-12-16）
                full, variants = (sent[0], list(sent[1])) if isinstance(sent, tuple) else (sent, [sent])
                if not blank.findall(full):
                    raise ValueError(f"{f.name} 這句沒有格子：{full}")
                n += len(blank.findall(full))
                for vi, vs in enumerate(variants, 1):
                  answers = blank.findall(vs)
                  if not answers:
                      raise ValueError(f"{f.name} 這個問法沒有格子：{vs}")
                  multi = len(variants) > 1
                  for k, ans in enumerate(answers, 1):
                    questions.append({
                        "id": f"{sid}-v{vi}-{k}" if multi else f"{sid}-{k}", "unit": mod.UNIT, "stage": "L0", "form": "cloze", "types": ["背誦"],
                        "concept": "", "stem": vs, "stem_images": [], "group_id": "", "group_text": head, "group_images": [],
                        "options": [], "answer": ans, "tolerance": 0.0, "explanation": full if multi else "", "explanation_images": [],
                        "explanation_source": "", "dup_group": f"{sid}~{vi}" if multi else sid, "auto_paper": True, "difficulty": "",
                        "source_type": getattr(mod, "SOURCE_TYPE", "自編"), "source_name": getattr(mod, "SOURCE", "學習單"), "year": "", "adapted": False,
                        "note": "L0 背誦", "status": "PUBLISHED", "concepts": []})
        counts[mod.UNIT] = n
        print(f"{mod.UNIT} L0 背誦：背誦頁 {n} 格、題庫 {sum(1 for q in questions if q['unit'] == mod.UNIT and q['stage'] == 'L0')} 格（{f.name}）")
    return counts


def _load_kg():
    import importlib.util
    spec = importlib.util.spec_from_file_location("kg", ROOT / "工具/課綱標記.py")
    kg = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(kg)
    return kg


KG = _load_kg()


def apply_curriculum(questions):
    """108 課綱（工具/課綱標記.py）：PATCH 改舊名詞、EXPL 換詳解、OLD 舊綱題改 L5 並加題型「舊課綱」"""
    kg = KG
    byid = {q["id"]: q for q in questions}
    for qid in list(kg.OLD) + list(kg.PATCH) + list(kg.EXPL):
        if qid not in byid:
            raise ValueError(f"課綱標記.py 找不到題目：{qid}")
    for qid, pairs in kg.PATCH.items():
        q = byid[qid]
        for old, new in pairs:
            n = 0
            for k in ("group_text", "stem", "explanation"):
                n += q[k].count(old)
                q[k] = q[k].replace(old, new)
            for o in q["options"]:
                n += o["text"].count(old)
                o["text"] = o["text"].replace(old, new)
            if not n:
                raise ValueError(f"課綱標記.py PATCH {qid} 找不到「{old}」")
    for qid, e in kg.EXPL.items():
        byid[qid]["explanation"] = e
    for qid, why in kg.OLD.items():
        q = byid[qid]
        q["stage"] = "L5"
        if "舊課綱" not in q["types"]:
            q["types"] = q["types"] + ["舊課綱"]
        q["note"] = (q["note"] + "；" if q["note"] else "") + "舊課綱：" + why
    print(f"課綱標記：舊課綱 {len(kg.OLD)} 題改 L5、改名詞 {len(kg.PATCH)} 題、換詳解 {len(kg.EXPL)} 題")


def apply_similar(questions):
    """工具/同類題分組.txt：在題目備註加「同類題：組名」，組卷時同一份卷只出一題（老師 2026-12-28）"""
    f = Path(__file__).resolve().parents[2] / "工具" / "同類題分組.txt"
    if not f.exists():
        return
    by, unit, n = {q["id"]: q for q in questions}, "", 0
    for line in f.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        if ":" not in line:
            unit = line.split()[0]
            continue
        name, ids = line.split(":", 1)
        for i in ids.split():
            q = by.get(i)
            if not q or q["unit"] != unit or "同類題：" in q["note"]:
                print("同類題分組略過", unit, name, i)
                continue
            q["note"] = "；".join(x for x in (q["note"], "同類題：" + name) if x)
            n += 1
    print("同類題標記", n)


def load_g9a(name="三上畫面修正"):
    """三上、二下學生畫面修正（工具/三上畫面修正.py、二下畫面修正.py）：詞卡干擾詞、圖片代號、個別排版"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("g9a", ROOT / f"工具/{name}.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def _load_ul():
    import importlib.util
    spec = importlib.util.spec_from_file_location("ul", ROOT / "工具/底線詞表.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


ul = _load_ul()


def underline_q(q, pat=None):
    """人名、地名畫底線（工具/底線詞表.py）：題幹、題組文字、選項、詳解"""
    u = lambda t: ul.underline(t, pat or ul.PAT)
    q.update(stem=u(q["stem"]), group_text=u(q["group_text"]), explanation=u(q["explanation"]),
             options=[{**o, "text": u(o["text"])} for o in q["options"]])


def unit_code(qid):
    m = re.match(r"^((?:\d-)?\d{4}|04OL)", qid)
    if not m:
        raise ValueError("認不出單元代碼：" + qid)
    return m.group(1)


def grade_of(name):
    m = re.match(r"^([一二三])[上下]", name)
    return {"一": 1, "二": 2, "三": 3}[m.group(1)] if m else 3


def main():
    wb = openpyxl.load_workbook(SRC, read_only=True)
    OUT.mkdir(parents=True, exist_ok=True)

    # 單元代碼＝該單元多數題目 ID 的前綴（少數題目搬過單元但保留原 ID，例如 0402-065 在 4-4）
    from collections import Counter
    bank_rows = list(rows(wb["題庫"]))
    cnt = {}
    for d in bank_rows:
        cnt.setdefault(s(d["單元"]), Counter())[unit_code(s(d["題目ID"]))] += 1
    code_of = {name: c.most_common(1)[0][0] for name, c in cnt.items()}
    if len(set(code_of.values())) != len(code_of):
        raise ValueError("兩個單元用到同一個代碼：" + str(code_of))
    units, questions = {}, []
    for d in bank_rows:
        qid = s(d["題目ID"])
        name = s(d["單元"])
        code = code_of[name]
        units.setdefault(code, {"code": code, "name": name, "display_name": "", "grade": grade_of(name), "ord": len(units), "points": []})
        opts = []
        for L in "ABCD":
            t, img, mis = s(d["選項" + L]), lst(d["選項" + L + "圖"]), s(d["迷思" + L])
            if t or img:
                opts.append({"text": t, "images": img, "misconception": mis})
        questions.append({
            "id": qid, "unit": code, "stage": STAGE[s(d["關卡"])], "form": FORM[s(d["作答形式"])],
            "types": lst(d["題型"]), "concept": s(d["觀念代碼"]), "stem": s(d["題幹"]), "stem_images": lst(d["題幹圖片"]),
            "group_id": s(d["題組ID"]), "group_text": s(d["題組文字"]), "group_images": lst(d["題組圖片"]),
            "options": opts, "answer": s(d["答案"]), "tolerance": float(d["容許誤差"] or 0),
            "explanation": s(d["詳解"]), "explanation_images": lst(d["詳解圖片"]), "explanation_source": s(d["詳解來源"]),
            "dup_group": s(d["同題群組"]), "auto_paper": s(d["自動組卷"]) != "否", "difficulty": s(d["難易度"]),
            "source_type": s(d["出處類別"]), "source_name": s(d["出處名稱"]), "year": s(d["年度"]),
            "adapted": s(d["改編"]) == "改編", "note": s(d["備註"]), "status": "PUBLISHED",
            "concepts": [],
        })

    apply_curriculum(questions)
    g9a = load_g9a()
    g9a.apply(questions, SRC.parent / "images")
    load_g9a("二下畫面修正").apply(questions, SRC.parent / "images")
    for q in questions:
        underline_q(q)
    g9a.finish(questions)
    add_ai(questions)
    add_local(questions, {c["code"] for c in concepts_list(wb)})
    add_extra(questions, {c["code"] for c in concepts_list(wb)})
    recite = add_recite(questions)
    apply_similar(questions)

    # 闖關設定：只有特別設定（例如舊綱題不開放）的單元會有列；其餘依題庫自動產生
    stage_rows = {(s(d["單元"]), STAGE[s(d["關卡"])]): d for d in rows(wb["闖關設定"])}
    name2code = {u["name"]: c for c, u in units.items()}
    unit_stages = []
    for code, u in units.items():
        have = sorted({q["stage"] for q in questions if q["unit"] == code})
        for i, st in enumerate(have):
            d = stage_rows.get((u["name"], st), {})
            if st == "L0" and not d:  # 整個單元都不開放時，背誦關也跟著不開放
                rs = [r for (n, _), r in stage_rows.items() if n == u["name"]]
                if rs and all(s(r.get("開放", "")) == "否" for r in rs):
                    d = {"開放": "否"}
            unit_stages.append({"org_id": None, "unit": code, "stage": st, "ord": i + 1,
                                "pass_score": int(d["及格分數"]) if d and s(d.get("及格分數", "")) else None,
                                "per_paper": int(d["每卷題數"]) if d and s(d.get("每卷題數", "")) else None,
                                "open": not (d and s(d.get("開放", "")) == "否")})
    # L0 背誦：90 分及格（老師 2026-12-30 由 70 改 90）；每卷考空格數的一半，一半超過 20 就考 25 格（每格 4 分），否則 20 格（每格 5 分）（老師 2026-12-16）
    for r in unit_stages:
        if r["stage"] == "L0":
            r["pass_score"] = r["pass_score"] or 90
            r["per_paper"] = r["per_paper"] or (25 if recite.get(r["unit"], 0) / 2 > 20 else 20)
    # 大單元複習：排在最後一個成員單元後面
    for u in units.values():
        u.update(kind="lesson", subject="地科" if u["code"].startswith(("05", "06", "07", "10", "11")) else "理化")
    review_members = []
    order = list(units)
    for r in REVIEW_UNITS:
        miss = [m for m in r["members"] if m not in units]
        if miss:
            raise ValueError(r["name"] + " 的成員單元不在題庫：" + str(miss))
        pts = [{"name": p[0], "members": p[1], "concepts": p[2] if len(p) > 2 else []} for p in r["points"]]
        bad = [m for p in pts for m in p["members"] if m not in r["members"]] + [m for m in r["members"] if not any(m in p["members"] for p in pts)]
        if bad:
            raise ValueError(r["name"] + " 的重點和成員對不上：" + str(bad))
        units[r["code"]] = {"code": r["code"], "name": r["name"], "display_name": r["name"], "kind": "review", "points": pts,
                            "subject": r["subject"], "grade": max(units[m]["grade"] for m in r["members"]), "ord": 0}
        order.insert(max(order.index(m) for m in r["members"]) + 1, r["code"])
        review_members += [{"review": r["code"], "member": m, "ord": i} for i, m in enumerate(r["members"])]
        for i, (st, frm) in enumerate(REVIEW_STAGES_FROM.items()):
            if any(q["unit"] in r["members"] and q["stage"] in frm and q["auto_paper"] for q in questions):
                unit_stages.append({"org_id": None, "unit": r["code"], "stage": st, "ord": i + 1,
                                    "pass_score": None, "per_paper": None, "open": False})
        add_r3(r["code"], questions, unit_stages, {c["code"] for c in concepts_list(wb)})
    # 照冊次累加排序（二上→三上…，同年級維持原順序；大單元已插在成員之後）
    order.sort(key=lambda c: units[c]["grade"])
    for i, c in enumerate(order):
        units[c]["ord"] = i
    units = {c: units[c] for c in order}
    for (name, _), _d in stage_rows.items():
        if name not in name2code:
            print("闖關設定有題庫沒有的單元：", name)

    concepts = [{"code": s(d["觀念代碼"]), "unit": unit_code(s(d["觀念代碼"])) if re.match(r"^((?:\d-)?\d{4}|04OL)", s(d["觀念代碼"])) else "",
                 "name": s(d["觀念"]), "figures": lst(d["圖解"])} for d in rows(wb["觀念"])]
    mis = [{"code": s(d["迷思代碼"]), "name": s(d["迷思名稱"]), "student_idea": s(d["學生常見想法"]),
            "correct_idea": s(d["正確觀念"])} for d in rows(wb["迷思概念"])]
    for m in mis:  # 108 課綱：迷思說明改成新綱（工具/課綱標記.py MIS）
        if m["code"] in KG.MIS:
            m["name"], m["student_idea"], m["correct_idea"] = KG.MIS[m["code"]]
    tpls = []
    for d in rows(wb["類題範本"]):
        uname = s(d["單元"])
        tpls.append({
            "id": s(d["範本ID"]), "unit": name2code.get(uname, uname), "concept": s(d["觀念代碼"]), "type": s(d["類型"]) or "乘積",
            "context": s(d["情境"]), "constant": float(d["常數"] or 1), "formula_note": s(d["公式說明"]),
            "vars": [{"name": s(d[f"量{i}名稱"]), "unit": s(d[f"量{i}單位"]),
                      "vals": [float(x) for x in re.split(r"[,，、\s]+", s(d[f"量{i}取值"])) if x and float(x) != 0]}
                     for i in (1, 2, 3) if s(d[f"量{i}名稱"])],
            "open": s(d["開放"]) != "否",
        })

    # 名單：學校版更新檔的「名單」（學生個資，同樣不進 GitHub）；email 綁定之後由學生登入申請、老師確認
    roster = []
    upd = ROOT / "系統/部署資料/學校版更新.xlsx"
    if upd.exists():
        for d in rows(openpyxl.load_workbook(upd, read_only=True)["名單"]):
            if not s(d.get("姓名", "")):
                continue
            roster.append({"cls": s(d["班級"]), "seat": s(d["座號"]), "name": s(d["姓名"]),
                           "elite_class": s(d.get("菁英班", "")), "elite_seat": s(d.get("菁英座號", "")),
                           "eighth": s(d.get("第八節", "")) not in ("", "否", "no", "n", "0", "false", "×", "x"),
                           "note": s(d.get("備註", ""))})

    out = {"units": list(units.values()), "unit_stages": unit_stages, "review_members": review_members, "concepts": concepts,
           "misconceptions": mis, "questions": questions, "question_templates": tpls, "roster": roster}
    for k, v in out.items():
        (OUT / f"{k}.json").write_text(json.dumps(v, ensure_ascii=False, indent=0), encoding="utf-8")
        print(f"{k}: {len(v)}")
    print("輸出到", OUT)


if __name__ == "__main__":
    main()
