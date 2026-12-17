#!/usr/bin/env python3
"""Извлечение иллюстраций из PDF учебника.
Использование: python3 extract.py <pdf> <book_id> <out_dir> [data_dir]
Если data_dir не задан, запись идёт в <корень-сайта>/data (out_dir должен быть <корень-сайта>/images/<book_id>).
"""
import pymupdf, re, json, sys, os
from pathlib import Path
from PIL import Image
import io

PDF = sys.argv[1] if len(sys.argv)>1 else "/home/user/workspace/source/textbook.pdf"
BOOK_ID = sys.argv[2] if len(sys.argv)>2 else "history-bel-9"
OUT = Path(sys.argv[3] if len(sys.argv)>3 else f"/home/user/workspace/site/images/{BOOK_ID}")
DATA_DIR = Path(sys.argv[4]) if len(sys.argv)>4 else OUT.parent.parent/"data"
OUT.mkdir(parents=True, exist_ok=True)
THUMB = OUT/"thumbs"; THUMB.mkdir(exist_ok=True)

def clean(t):
    t = t.replace("­","").replace("​","").replace("\xa0"," ")
    t = re.sub(r"-\s+","",t)  # переносы по слогам внутри блока-подписи (осторожно: только после чистки ниже вернём? подписи короткие)
    # Восстановить обычные дефисы, повреждённые правилом выше, нельзя — поэтому вместо этого:
    return re.sub(r"\s+"," ",t).strip()

def clean_caption(t):
    # мягкие переносы убираем, обычный дефис с пробелами вокруг переноса склеиваем
    t = re.sub(r"[\x00-\x1f\x7f]", "", t)  # служебные символы-маркеры (напр. \x07 в 7 классе)
    t = t.replace("­","").replace("​","").replace("\xa0"," ")
    t = re.sub(r"([а-яА-ЯёЁa-zA-Z])-\s+([а-яА-ЯёЁ])", r"\1\2", t)
    t = re.sub(r"\s+"," ",t).strip()
    return t

doc = pymupdf.open(PDF)
toc = doc.get_toc()  # [level, title, page(1-based pdf)]
toc_clean = [(lvl, clean_caption(ti), pg) for lvl,ti,pg in toc]

def context_for(pdf_page):
    section=""; para=""
    for lvl,ti,pg in toc_clean:
        if pg <= pdf_page:
            if lvl==1: section=ti; para=""
            elif lvl==2: para=ti
        else:
            break
    return section, para

def printed_page(page, pdf_page):
    # номер страницы учебника напечатан внизу (NewtonC ~12pt, y>580)
    for b in page.get_text("dict")["blocks"]:
        if b["type"]!=0: continue
        for l in b["lines"]:
            for s in l["spans"]:
                txt=s["text"].strip()
                # номер страницы — крупная (11-14 pt) одинокая цифра внизу; мелкие цифры на картах не берём
                if txt.isdigit() and s["bbox"][1]>page.rect.height-110 and 10.5<=s["size"]<=14.5:
                    return txt
    if pdf_page<=5: return "форзац"
    if pdf_page==1: return "обложка"
    return str(max(pdf_page-5,1))

# Шрифт и размер подписей зависят от оформления конкретного учебника
CAPTION_FONTS_BY_BOOK={
    "history-bel-9": [("Helios-Regular",9.0),("Helios-Italic",9.0)],
    "history-bel-8": [("Helios-Regular",9.0),("Helios-Italic",9.0)],
    "history-bel-7": [("Helios-Regular",10.0),("Helios-Regular",14.0)],
    "history-bel-6": [("PTSans",10.0),("PTSans-Bold",10.0)],
}
CAPTION_FONTS=CAPTION_FONTS_BY_BOOK.get(BOOK_ID, [("Helios-Regular",9.0),("Helios-Italic",9.0)])
# страницы, где растровые картинки — лишь фрагменты большой карты (сама карта добавляется рендером)
EXCLUDE_RASTER_PAGES={"history-bel-8": {3}, "history-bel-6": {2,3,4,5}, "history-bel-7": {2}}
# открывающие страницы разделов, собранные из кусочков (фон, буква, цветные плашки):
# берём страницу целиком одним изображением
FULLPAGE_BY_BOOK={
 "history-bel-8": {
    10:"Раздел I. Белорусские земли в конце XVIII — середине XIX в. (открывающая страница раздела)",
    58:"Раздел II. Белорусские земли во второй половине XIX — начале XX в. (открывающая страница раздела)",
 },
 "history-bel-7": {
    9:"Раздел I. Белорусские земли в первой половине XVI в. (открывающая страница раздела)",
    51:"Раздел II. Белорусские земли в середине XVI — первой половине XVII в. (открывающая страница раздела)",
    119:"Раздел III. Белорусские земли во второй половине XVII — первой половине XVIII в. (открывающая страница раздела)",
    171:"Раздел IV. Белорусские земли во второй половине XVIII в. (открывающая страница раздела)",
 },
}
_TASK_STARTS=("Определите","Выскажите","Каким","Пользуясь","Сравните","Охарактеризуйте","Поработайте","Проведите","Используя","С помощью","Докажите","Назовите","Перечислите","Найдите","Прочитайте","Прослушайте","Составьте","Объясните","Рассмотрите","Проанализируйте","Вспомните","Учебная задача","Новые понятия")

def _eligible_blocks(page):
    """Блоки, похожие на подписи: Helios ~9pt, короткие, не вопросы-задания.
    Возвращает (rect, spans) — спаны нужны, чтобы разрезать групповые подписи по колонкам."""
    out=[]
    for b in page.get_text("dict")["blocks"]:
        if b["type"]!=0: continue
        spans=[s for l in b["lines"] for s in l["spans"]]
        if not spans: continue
        txt=clean_caption(" ".join(s["text"] for s in spans))
        if not txt: continue
        main=spans[0]
        if not any(main["font"]==f and abs(main["size"]-sz)<=0.75 for f,sz in CAPTION_FONTS): continue
        if txt.startswith(_TASK_STARTS): continue
        if len(txt)>140 or "?" in txt or "？" in txt: continue
        out.append((pymupdf.Rect(b["bbox"]), spans, False))
    # отдельные строки подписей, попавшие внутрь больших текстовых блоков
    # (напр. первая строка подписи вплотную к основному тексту)
    for b in page.get_text("dict")["blocks"]:
        if b["type"]!=0: continue
        spans=[s for l in b["lines"] for s in l["spans"]]
        if not spans: continue
        txt=clean_caption(" ".join(s["text"] for s in spans))
        main=spans[0]
        if any(main["font"]==f and abs(main["size"]-sz)<=0.75 for f,sz in CAPTION_FONTS) and len(txt)<=140:
            continue  # блок уже взят целиком выше
        for s in spans:
            if not any(s["font"]==f and abs(s["size"]-sz)<=0.75 for f,sz in CAPTION_FONTS): continue
            st=clean_caption(s["text"])
            if 3<=len(st)<=85 and not st.startswith(_TASK_STARTS) and "?" not in st:
                out.append((pymupdf.Rect(s["bbox"]), [s], True))
    return out

def _expand_span(s):
    """Один спан вида 'А. Медведь          О. Корбут' режем на части по широким пробелам."""
    txt=s["text"]
    if not re.search(r"\s{3,}", txt):
        return [(pymupdf.Rect(s["bbox"]), txt)]
    r=pymupdf.Rect(s["bbox"]); out=[]; pos=0
    for part in re.split(r"(\s{3,})", txt):
        if part.strip():
            x0=r.x0 + (pos/max(len(txt),1))*r.width
            x1=r.x0 + ((pos+len(part))/max(len(txt),1))*r.width
            out.append((pymupdf.Rect(x0, r.y0, x1, r.y1), part))
        pos+=len(part)
    return out

def _split_block(spans):
    """Разрезает блок подписи на отдельные подписи-единицы по строкам и колонкам."""
    flat=[]
    for s in spans:
        if not s["text"].strip(): continue
        for rect, txt in _expand_span(s):
            flat.append((rect, txt))
    flat.sort(key=lambda x:(round(x[0].y0/5), x[0].x0))
    # строки -> отрезки по разрывам по x
    segments=[]
    line=[]
    def flush(line):
        line.sort(key=lambda x:x[0].x0)
        cur=None
        for rect,txt in line:
            if cur is not None and rect.x0-cur[0].x1>16:
                segments.append(cur); cur=None
            if cur is None: cur=[rect,[txt]]
            else:
                cur[0]=pymupdf.Rect(min(cur[0].x0,rect.x0),min(cur[0].y0,rect.y0),max(cur[0].x1,rect.x1),max(cur[0].y1,rect.y1)); cur[1].append(txt)
        if cur: segments.append(cur)
    for rect,txt in flat:
        if line and abs(rect.y0-line[0][0].y0)>5:
            flush(line); line=[]
        line.append((rect,txt))
    if line: flush(line)
    # отрезки одной колонки, идущие подряд по вертикали, склеиваем в одну подпись
    units=[]
    for rect,txts in sorted(segments, key=lambda x:(x[0].y0, x[0].x0)):
        txt=clean_caption(" ".join(txts))
        if not txt: continue
        best=None
        for u in units:
            gap=rect.y0-u[0].y1
            overlap=min(rect.x1,u[0].x1)-max(rect.x0,u[0].x0)
            if -4 <= gap <= 13 and overlap>8:
                if best is None or overlap>best[1]: best=(u,overlap)
        if best:
            u=best[0]
            u[0]=pymupdf.Rect(min(u[0].x0,rect.x0),min(u[0].y0,rect.y0),max(u[0].x1,rect.x1),max(u[0].y1,rect.y1)); u[1].append(txt)
        else:
            units.append([rect,[txt]])
    return [(u[0], clean_caption(" ".join(u[1]))) for u in units]

def caption_units(page):
    """Все отдельные подписи на странице: (rect, текст)."""
    blocks=_eligible_blocks(page)
    units=[]
    for _rect, spans, _hunted in blocks:
        if not _hunted:
            units.extend(_split_block(spans))
    # склейка через границы блоков (подпись из двух блоков: название + дата; колонки как на с.151 учебника)
    merged=[]
    for rect,txt in sorted(units, key=lambda x:(x[0].y0, x[0].x0)):
        best=None
        for u in merged:
            gap=rect.y0-u[0].y1
            overlap=min(rect.x1,u[0].x1)-max(rect.x0,u[0].x0)
            if -4 <= gap <= 12 and overlap>8:
                if best is None or overlap>best[1]: best=(u,overlap)
        if best:
            u=best[0]
            u[0]=pymupdf.Rect(min(u[0].x0,rect.x0),min(u[0].y0,rect.y0),max(u[0].x1,rect.x1),max(u[0].y1,rect.y1)); u[1].append(txt)
        else:
            merged.append([rect,[txt]])
    out=[]
    for rect,txts in merged:
        txt=clean_caption(" ".join(txts))
        if re.match(r"^№\s*\d+\.?$", txt): continue  # метка «№ 11» у источника — не подпись
        if rect.height<=75 and len(txt)<=170:
            out.append([rect,txt])
    # строки-«охотники» (первая строка подписи внутри текстового блока) принимаем
    # только как продолжение готовой подписи; сами по себе подписями не становятся
    for _rect, spans, _hunted in blocks:
        if not _hunted: continue
        for ur, txt in _split_block(spans):
            for u in out:
                above = -4 <= u[0].y0-ur.y1 <= 12
                below = -4 <= ur.y0-u[0].y1 <= 12
                overlap=min(ur.x1,u[0].x1)-max(ur.x0,u[0].x0)
                # та же колонка, а не широкий текстовый абзац по соседству
                dcx=abs((ur.x0+ur.x1)/2-(u[0].x0+u[0].x1)/2)
                if len(u[1])+1+len(txt)>170: continue  # не даём подписи разрастись в абзац текста
                if overlap>8 and dcx<=45 and ur.width<=u[0].width*2+30 and (above or below):
                    u[1] = (txt+" "+u[1]) if above else (u[1]+" "+txt)
                    u[0]=pymupdf.Rect(min(u[0].x0,ur.x0),min(u[0].y0,ur.y0),max(u[0].x1,ur.x1),max(u[0].y1,ur.y1))
                    break
    return [(r, clean_caption(txt)) for r,txt in out]

def _dist(a,b):
    dx=max(b.x0-a.x1, a.x0-b.x1, 0)
    dy=max(b.y0-a.y1, a.y0-b.y1, 0)
    return dx+dy

def _score(rect, unit, txtlen=0):
    raw=_dist(rect, unit)
    # выравнивание центров: подпись обычно стоит по центру своей картинки, а не соседней
    dcx=abs((rect.x0+rect.x1)/2-(unit.x0+unit.x1)/2)
    dcy=abs((rect.y0+rect.y1)/2-(unit.y0+unit.y1)/2)
    # длинные абзацы текста штрафуем: настоящие подписи заметно короче
    lpen=max(0, txtlen-70)*0.25
    if unit.y0>=rect.y1-4:   # подпись под картинкой — обычный случай
        return raw+dcx*0.2+lpen, raw
    if unit.y1<=rect.y0+4:   # подпись над картинкой — редко; не даём ей уводить подпись у картинки сверху
        return raw+25+dcx*0.2+lpen, raw
    return raw+8+dcy*0.08+lpen, raw        # подпись сбоку

def find_caption(page, rect, all_rects=None):
    """Подпись картинки: каждая подпись страницы отдаётся той картинке, к которой она
    относится (подпись под картинкой важнее подписи над ней). Общая подпись двух
    соседних картинок (напр. две стороны червонца) может достаться обеим."""
    if not all_rects: all_rects=[rect]
    mine=[]
    for ur,txt in caption_units(page):
        _inter=(ur & rect)
        if _inter.width>12 and _inter.height>12:
            continue  # текст, обтекающий картинку, а не подпись под ней
        scored=[(_score(r, ur, len(txt)), r) for r in all_rects]
        best=min(s[0][0] for s in scored)
        for (score,raw), r in scored:
            if r==rect and raw<38 and score<=best+3:
                mine.append((score, txt))
    if not mine: return ""
    mine.sort(key=lambda x:x[0])
    cap=mine[0][1]
    # иногда в тот же блок подписи попадает начало задания — отрезаем его
    m=re.search(r"\s+(Внимательно рассмотрите|Сравните|Определите|Рассмотрите|Подумайте|Найдите|Ответьте|Обратите внимание|Оцените|Выясните|Объясните)\b", cap)
    if m and m.start()>10: cap=cap[:m.start()].rstrip()
    return cap[:300]

def category(caption, is_map=False):
    c=caption.lower()
    if is_map or "карт" in c and ("схем" in c or "карта" in c): return "Карты"
    if "картосхем" in c or c.startswith("карта"): return "Карты"
    if "плакат" in c: return "Плакаты"
    if "фотограф" in c: return "Фотографии"
    if "художник" in c or "картина" in c: return "Живопись"
    if any(k in c for k in ["герб","флаг","орден","медал","монет","банкнот","купюр","знак ","значок","эмблем"]): return "Символика и предметы"
    if "портрет" in c: return "Портреты"
    # подписи вида «В. М. Игнатовский», «А. Кулешов. Фотография 1927 г.» — портреты
    import re as _re
    if _re.match(r"^([А-ЯЁ]\.\s*){1,3}[А-ЯЁ][а-яё-]+(\s+и\s+([А-ЯЁ]\.\s*){1,3}[А-ЯЁ][а-яё-]+)?(\.|\s|,|\(|$)", caption) and len(caption)<70:
        _rest=_re.sub(r"^([А-ЯЁ]\.\s*){1,3}[А-ЯЁ][а-яё-]+(\s+и\s+([А-ЯЁ]\.\s*){1,3}[А-ЯЁ][а-яё-]+)?", "", caption)
        _r=_rest.strip(" .").lower()
        if not _r or _r.startswith(("фотограф","с семь","автопортрет")):
            return "Портреты"
    return "Иллюстрации и документы"

# --- сбор вхождений ---
occ={}  # xref -> list of (pdf_page, rect)
order=[]
for pno,page in enumerate(doc):
    pdf_page=pno+1
    pw, ph = page.rect.width, page.rect.height
    if pdf_page in EXCLUDE_RASTER_PAGES.get(BOOK_ID,set()):
        continue
    if pdf_page in FULLPAGE_BY_BOOK.get(BOOK_ID,{}):
        continue
    for img in page.get_images(full=True):
        xref=img[0]
        for r in page.get_image_rects(xref):
            # отбрасываем обрезки, уходящие за край страницы (продолжение на соседней стр.)
            if r.x1 < 10 or r.x0 > pw-10 or r.y1 < 10 or r.y0 > ph-10: 
                continue
            if xref not in occ:
                occ[xref]=[]; order.append(xref)
            occ[xref].append((pdf_page, r))

# все не-мелкие прямоугольники картинок по страницам (для раздачи подписей между соседями)
page_rects={}
for _x, _occs in occ.items():
    for _pg, _r in _occs:
        if _r.width>=35 or _r.height>=35:
            if not any(abs(_r.x0-e.x0)<2 and abs(_r.y0-e.y0)<2 and abs(_r.x1-e.x1)<2 for e in page_rects.get(_pg,[])):
                page_rects.setdefault(_pg, []).append(_r)

items=[]
skipped_small=0
for xref in order:
    occs=occ[xref]
    pdf_page, rect = occs[0]
    maxw=max(r.width for _,r in occs); maxh=max(r.height for _,r in occs)
    try:
        pix=pymupdf.Pixmap(doc, xref)
    except Exception:
        continue
    if (maxw < 35 and maxh < 35) or (pix.w < 55 and pix.h < 55):
        skipped_small+=1; continue
    # подпись ищем по всем страницам вхождения
    cap=""
    for pg, r in occs:
        cap=find_caption(doc[pg-1], r, page_rects.get(pg))
        if cap: 
            pdf_page, rect = pg, r
            break
    fn=f"img-{len(items)+1:03d}.jpg"
    try:
        if pix.n>3:  # CMYK и проч.: иначе JPEG получается «негативом»
            pix=pymupdf.Pixmap(pymupdf.csRGB, pix)
        img_bytes=pix.tobytes("jpeg", jpg_quality=88)
    except Exception:
        # маски / изображения с альфой: через PNG на белый фон
        try:
            png=pix.tobytes("png")
            _im=Image.open(io.BytesIO(png)).convert("RGBA")
            _bg=Image.new("RGBA", _im.size, (255,255,255,255)); _bg.alpha_composite(_im)
            _buf=io.BytesIO(); _bg.convert("RGB").save(_buf,"JPEG",quality=88); img_bytes=_buf.getvalue()
        except Exception:
            continue
    (OUT/fn).write_bytes(img_bytes)
    # превью
    try:
        im=Image.open(io.BytesIO(img_bytes)); im.thumbnail((520,520))
        im.save(THUMB/fn, "JPEG", quality=80)
        w,h=im.size; ow,oh=pix.w,pix.h
    except Exception:
        w,h,ow,oh=0,0,pix.w,pix.h
    section, para = context_for(pdf_page)
    items.append({
        "file": fn, "thumb": f"thumbs/{fn}",
        "caption": cap, "page_pdf": pdf_page, "page": printed_page(doc[pdf_page-1], pdf_page),
        "section": section, "paragraph": para,
        "category": category(cap), "w": ow, "h": oh, "kind":"image"
    })

print(f"raster images kept: {len(items)}, skipped small/icons: {skipped_small}")

# --- векторные карты, форзацы и отдельные векторные иллюстрации: состав у каждой книги свой ---
MAP_PAGES_BY_BOOK={
 "history-bel-9": {
    13:"Установление советской власти на территории Беларуси",
    20:"Беларусь в условиях германской оккупации и Брестского мира",
    32:"Беларусь в марте 1919—1920 г.",
    40:"Индустриализация в БССР в годы первых пятилеток",
    78:"Крупнейшие концентрационные лагеря и места массового уничтожения советских граждан на оккупированной территории Беларуси",
    90:"Белорусская наступательная операция «Багратион» (23 июня — 29 августа 1944 г.)",
    122:"Загрязнение территории Беларуси после чернобыльской катастрофы",
 },
 "history-bel-6": {
    76:"Поход против Полоцка в 1127 г.",
    127:{"caption":"Литовские земли в первой трети XIII в.","clip":(105,50,438,372)},
    138:"Противостояние Ордена и ВКЛ в XIV в.",
    164:{"caption":"Распространение католичества и православия в ВКЛ (картосхема к § 22)","clip":(50,52,442,338)},
 },
 "history-bel-7": {
    19:"Войны ВКЛ с Великим Княжеством Московским в первой половине XVI в.",
    55:"Ливонская война. I этап",
    122:"Казацко-крестьянская война 1648—1651 гг. на белорусских землях",
    130:"Война России с Речью Посполитой 1654—1667 гг. I этап (1654—1656)",
    144:"Северная война",
 },
 "history-bel-8": {
    13:"Черта еврейской оседлости",
    16:"Начало войны 1812 г. на территории Беларуси",
    39:"Пути сообщения в первой половине XIX в.",
    43:"Образовательные учреждения в первой половине XIX в.",
    77:"Промышленность в 1913 г.",
    82:"Развитие сети железных дорог в Беларуси",
    94:"Революция 1905—1907 гг. в Беларуси",
    113:"Границы расселения белорусов. Среднебелорусские наречия",
    129:"Беларусь в годы Первой мировой войны",
 },
}
FORZ_BY_BOOK={
 "history-bel-9": {
    2:"Образование ССРБ и ССР Литвы и Беларуси (30 декабря 1918 г. — февраль 1919 г.). Форзац",
    3:"Беларусь по условиям Рижского мирного договора. Укрупнение БССР в 1924 и 1926 гг. Форзац",
    4:"Воссоединение Западной Беларуси с БССР (17 сентября — 14 ноября 1939 г.). Форзац",
    5:"Республика Беларусь (2019). Форзац",
 },
 "history-bel-6": {
    2:"Белорусские земли в XI в. Форзац",
    3:"Белорусские земли в XII в. Форзац",
    4:"Образование Великого Княжества Литовского. Форзац",
    5:"Расширение границ ВКЛ в XIV в. Форзац",
 },
 "history-bel-7": {
    2:{"caption":"Династии правителей ВКЛ и Речи Посполитой: Ягайловичи, Ваза, Веттины (генеалогическая схема). Форзац","clip":(8,8,468,602),"category":"Схемы и диаграммы"},
    3:"Административно-территориальное деление Великого Княжества Литовского в конце XVI в. Форзац",
    4:"Разделы Речи Посполитой. Форзац",
 },
 "history-bel-8": {
    2:"Административно-территориальное деление Беларуси в начале XIX в. Форзац",
    3:"Административно-территориальное деление Беларуси в начале XX в. Форзац",
 },
}
EXTRA_VECTOR_BY_BOOK={
 "history-bel-9": [
    (51, (58,50,455,170), "Национальный состав населения БССР по данным переписи 1926 г., % (круговая диаграмма)", "Схемы и диаграммы"),
    (103, (63,203,256,305), "Государственный флаг БССР в 1951—1991 гг.", "Символика и предметы"),
 ],
 "history-bel-8": [
    (33, (40,228,258,388), "Состав крестьянства в Беларуси в 1845 г., % (диаграмма)", "Схемы и диаграммы"),
 ],
}

def _add_rendered(pdf_page, cap, cat, clip_spec=None, forz=False):
    page=doc[pdf_page-1]
    if clip_spec=="FULL":
        clip=page.rect
    elif clip_spec:
        clip=pymupdf.Rect(*clip_spec)
    else:
        ds=page.get_drawings()
        if not ds: return
        rect=max((d["rect"] for d in ds), key=lambda r: (r & page.rect).width*(r & page.rect).height)
        clip=(rect & page.rect)
        clip=pymupdf.Rect(clip.x0+1, clip.y0+1, clip.x1-1, clip.y1-1)
    pix=page.get_pixmap(dpi=200, clip=clip)
    fn=f"img-{len(items)+1:03d}.jpg"
    pix.pil_save(OUT/fn, format="JPEG", quality=88)
    im=Image.open(OUT/fn); ow,oh=im.size; im.thumbnail((520,520)); im.save(THUMB/fn,"JPEG",quality=80)
    if forz:
        items.append({"file":fn,"thumb":f"thumbs/{fn}","caption":cap,"page_pdf":pdf_page,
            "page":"форзац","section":"Форзацы","paragraph":"","category":cat,"w":ow,"h":oh,"kind":"map"})
    else:
        section, para = context_for(pdf_page)
        items.append({"file":fn,"thumb":f"thumbs/{fn}","caption":cap,"page_pdf":pdf_page,
            "page":printed_page(page,pdf_page),"section":section,"paragraph":para,
            "category":cat,"w":ow,"h":oh,"kind":"map" if cat=="Карты" else "vector"})

for _pp, _v in MAP_PAGES_BY_BOOK.get(BOOK_ID, {}).items():
    if isinstance(_v, dict): _add_rendered(_pp, _v["caption"], "Карты", _v.get("clip"))
    else: _add_rendered(_pp, _v, "Карты")
for _pp, _clip, _cap, _cat in EXTRA_VECTOR_BY_BOOK.get(BOOK_ID, []):
    _add_rendered(_pp, _cap, _cat, _clip)
for _pp, _v in FORZ_BY_BOOK.get(BOOK_ID, {}).items():
    if isinstance(_v, dict): _add_rendered(_pp, _v["caption"], _v.get("category","Карты"), _v.get("clip"), forz=True)
    else: _add_rendered(_pp, _v, "Карты", forz=True)

for _pp, _cap in FULLPAGE_BY_BOOK.get(BOOK_ID, {}).items():
    _add_rendered(_pp, _cap, "Иллюстрации и документы", "FULL")

# Служебные подписи для картинок, у которых в учебнике подписи нет:
# страница и параграф берутся из места картинки в книге (ничего не выдумываем).
for it in items:
    it["caption_auto"]=not bool(it["caption"])
    if not it["caption"]:
        if it["page_pdf"]==1:
            it["caption"]="Обложка учебного пособия"
            it["caption_auto"]=False
        else:
            _ctx=it["paragraph"] or it["section"]
            it["caption"]=f"Иллюстрация без подписи в учебнике (с. {it['page']})" + (f" — {_ctx}" if _ctx else "")

# сортировка по порядку в книге
items.sort(key=lambda x: x["page_pdf"])
for i,it in enumerate(items,1): it["n"]=i

DATA_DIR.mkdir(parents=True, exist_ok=True)
meta={"book_id":BOOK_ID,"count":len(items),"items":items}
_data_dir=DATA_DIR
(_data_dir/f"{BOOK_ID}.json").write_text(json.dumps(meta,ensure_ascii=False,indent=1),encoding="utf-8")
# Тот же файл в JS-обёртке: сайт подключает его через <script> и потому работает без сервера (file://)
_js=json.dumps(meta,ensure_ascii=False,indent=1).replace("</","<\\/")
(_data_dir/f"{BOOK_ID}.js").write_text(
    f"window.BOOK_DATA = window.BOOK_DATA || {{}};\nwindow.BOOK_DATA[{json.dumps(BOOK_ID)}] = {_js};\n",
    encoding="utf-8")
no_cap=[it for it in items if not it["caption"]]
print(f"total items: {len(items)}, without caption: {len(no_cap)}")
for it in no_cap[:40]:
    print("  NO-CAP pdf", it["page_pdf"], "printed", it["page"], it["file"], it["paragraph"][:60])
