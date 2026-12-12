"""把舊版合併題庫（系統/部署資料/自然科闖關系統_題庫.xlsx）轉成新版資料表的 JSON。

用法（在 新版 資料夾執行）：
  python scripts/export_bank.py [合併題庫.xlsx] [輸出資料夾]
預設輸出到 ../系統/部署資料/新版匯入/（題目有版權，不放進 GitHub）。
輸出 units.json、unit_stages.json、concepts.json、misconceptions.json、questions.json、question_templates.json。
"""
import json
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
        units.setdefault(code, {"code": code, "name": name, "display_name": "", "grade": grade_of(name), "ord": len(units)})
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
        })

    # 闖關設定：只有特別設定（例如舊綱題不開放）的單元會有列；其餘依題庫自動產生
    stage_rows = {(s(d["單元"]), STAGE[s(d["關卡"])]): d for d in rows(wb["闖關設定"])}
    name2code = {u["name"]: c for c, u in units.items()}
    unit_stages = []
    for code, u in units.items():
        have = sorted({q["stage"] for q in questions if q["unit"] == code})
        for i, st in enumerate(have):
            d = stage_rows.get((u["name"], st), {})
            unit_stages.append({"org_id": None, "unit": code, "stage": st, "ord": i + 1,
                                "pass_score": int(d["及格分數"]) if d and s(d.get("及格分數", "")) else None,
                                "per_paper": int(d["每卷題數"]) if d and s(d.get("每卷題數", "")) else None,
                                "open": not (d and s(d.get("開放", "")) == "否")})
    for (name, _), _d in stage_rows.items():
        if name not in name2code:
            print("闖關設定有題庫沒有的單元：", name)

    concepts = [{"code": s(d["觀念代碼"]), "unit": unit_code(s(d["觀念代碼"])) if re.match(r"^((?:\d-)?\d{4}|04OL)", s(d["觀念代碼"])) else "",
                 "name": s(d["觀念"]), "figures": lst(d["圖解"])} for d in rows(wb["觀念"])]
    mis = [{"code": s(d["迷思代碼"]), "name": s(d["迷思名稱"]), "student_idea": s(d["學生常見想法"]),
            "correct_idea": s(d["正確觀念"])} for d in rows(wb["迷思概念"])]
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

    out = {"units": list(units.values()), "unit_stages": unit_stages, "concepts": concepts,
           "misconceptions": mis, "questions": questions, "question_templates": tpls, "roster": roster}
    for k, v in out.items():
        (OUT / f"{k}.json").write_text(json.dumps(v, ensure_ascii=False, indent=0), encoding="utf-8")
        print(f"{k}: {len(v)}")
    print("輸出到", OUT)


if __name__ == "__main__":
    main()
