"""
AI疾病予防報告書 V2 の日本語書体を作る (発注者指示 2026-12-06: 完成見本と同じ Noto Sans CJK JP / Noto Serif CJK JP)。
外部 CDN に頼らず、アプリ自身が /fonts/report-v2/ から配る。
文字集合 = Windows-31J (cp932) の全文字 + ラテン・記号 (JIS 第 1・第 2 水準、①〜⑳、Ⅰ〜Ⅹ を含む)。
入力 = Debian/Ubuntu の fonts-noto-cjk (OFL 1.1)。実行: python3 scripts/report-v2/build-fonts.py
"""
import os, sys
from fontTools.ttLib import TTCollection, newTable
from fontTools import subset
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

SRC = '/usr/share/fonts/opentype/noto'
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'fonts', 'report-v2')
JOBS = [('NotoSansCJK-Regular.ttc', 'NotoSansCJKjp-Regular'), ('NotoSansCJK-Bold.ttc', 'NotoSansCJKjp-Bold'),
        ('NotoSerifCJK-Bold.ttc', 'NotoSerifCJKjp-Bold')]

def charset():
    cs = set(range(0x20, 0x7f)) | set(range(0xa0, 0x180)) | set(range(0x2000, 0x2070)) | set(range(0x2100, 0x2200)) \
        | set(range(0x2190, 0x2200)) | set(range(0x2460, 0x2500)) | set(range(0x25a0, 0x2700)) | set(range(0x2700, 0x27c0)) \
        | set(range(0x3000, 0x3100)) | set(range(0xff00, 0xfff0))
    for hi in range(0x81, 0xff):
        for lo in range(0x40, 0xfd):
            try: cs.add(ord(bytes([hi, lo]).decode('cp932')))
            except Exception: pass
    for b in range(0xa1, 0xe0):
        cs.add(ord(bytes([b]).decode('cp932')))
    return sorted(cs)

def to_truetype(font):
    """CFF の輪郭を TrueType (二次曲線・誤差 1/1000em) へ。Chromium の PDF は CFF の Web 書体を Type 3 で埋めるため、
    完成見本と同じく「埋め込みの CID フォント」として PDF に入るよう glyf 形式にする (字形は変えない)。"""
    order = font.getGlyphOrder(); gs = font.getGlyphSet(); quad = {}
    for g in order:
        pen = TTGlyphPen(gs); gs[g].draw(Cu2QuPen(pen, 1.0, reverse_direction=True)); quad[g] = pen.glyph()
    font['loca'] = newTable('loca'); glyf = font['glyf'] = newTable('glyf'); glyf.glyphOrder = order; glyf.glyphs = quad
    del font['CFF ']
    if 'VORG' in font: del font['VORG']
    glyf.compile(font)
    hmtx = font['hmtx']
    for g in order:
        gl = glyf[g]; aw, _ = hmtx[g]; hmtx[g] = (aw, gl.xMin if hasattr(gl, 'xMin') else 0)
    maxp = font['maxp'] = newTable('maxp'); maxp.tableVersion = 0x00010000
    for k in ('maxZones', 'maxTwilightPoints', 'maxStorage', 'maxFunctionDefs', 'maxInstructionDefs', 'maxStackElements', 'maxSizeOfInstructions', 'maxComponentElements'):
        setattr(maxp, k, 1 if k == 'maxZones' else 0)
    maxp.recalc(font)
    post = font['post']; post.formatType = 3.0
    font['head'].glyphDataFormat = 0
    font.sfntVersion = '\x00\x01\x00\x00'

def main():
    os.makedirs(OUT, exist_ok=True)
    cps = charset()
    for src, ps in JOBS:
        col = TTCollection(os.path.join(SRC, src))
        font = next(f for f in col.fonts if f['name'].getDebugName(6) == ps)
        opt = subset.Options(); opt.flavor = 'woff2'; opt.layout_features = ['*']; opt.name_IDs = ['*']; opt.name_languages = ['*']
        opt.notdef_outline = True; opt.hinting = False; opt.desubroutinize = False
        sub = subset.Subsetter(opt); sub.populate(unicodes=cps); sub.subset(font)
        to_truetype(font)
        path = os.path.join(OUT, ps + '.woff2'); font.flavor = 'woff2'; font.save(path)
        print(ps, len(cps), os.path.getsize(path))

if __name__ == '__main__':
    main()
