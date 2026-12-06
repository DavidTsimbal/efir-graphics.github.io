"""Генерация данных для постера:
- js/poster-metrics.js — метрики шрифтов (ширины глифов, асценты), чтобы вёрстка в редакторе и PDF совпадала
- assets/icc/srgb_fogra39.bin — 3D-таблица sRGB → CMYK (FOGRA39L, относительный колориметрический + BPC), 33³×4 байт
Запуск: python3 tools/gen_poster_data.py (нужны fontTools и Pillow)
"""
import json, os
from fontTools.ttLib import TTFont
from PIL import Image, ImageCms

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONTS = {
    'UB-R': 'Unbounded-Regular.ttf', 'UB-M': 'Unbounded-Medium.ttf', 'UB-K': 'Unbounded-Black.ttf',
    'UM-R': 'UbuntuMono-Regular.ttf', 'UM-B': 'UbuntuMono-Bold.ttf', 'UM-I': 'UbuntuMono-Italic.ttf', 'UM-BI': 'UbuntuMono-BoldItalic.ttf',
}

out = {}
for key, fn in FONTS.items():
    f = TTFont(os.path.join(ROOT, 'assets/fonts', fn))
    upm = f['head'].unitsPerEm
    cmap = f.getBestCmap()
    hmtx = f['hmtx']
    os2 = f['OS/2']
    widths = {cp: hmtx[g][0] for cp, g in cmap.items()}
    vals = list(widths.values())
    dflt = max(set(vals), key=vals.count)
    # диапазоны: [[старт, [ширины подряд]]], ширина по умолчанию пишется как 0
    cps = sorted(widths)
    ranges, cur = [], None
    for cp in cps:
        w = widths[cp]
        if cur and cp == cur[0] + len(cur[1]):
            cur[1].append(0 if w == dflt else w)
        else:
            cur = [cp, [0 if w == dflt else w]]
            ranges.append(cur)
    out[key] = {
        'file': fn, 'upm': upm, 'asc': os2.sTypoAscender, 'desc': os2.sTypoDescender,
        'cap': getattr(os2, 'sCapHeight', int(upm * 0.7)) or int(upm * 0.7), 'x': getattr(os2, 'sxHeight', int(upm * 0.5)) or int(upm * 0.5),
        'dflt': dflt, 'r': ranges,
    }

with open(os.path.join(ROOT, 'js/poster-metrics.js'), 'w', encoding='utf-8') as fh:
    fh.write('// Сгенерировано tools/gen_poster_data.py — метрики шрифтов постера (единицы шрифта)\n')
    fh.write('export const METRICS = ' + json.dumps(out, separators=(',', ':'), ensure_ascii=False) + ';\n')

# LUT sRGB → FOGRA39L
N = 33
srgb = ImageCms.createProfile('sRGB')
cmyk = ImageCms.getOpenProfile(os.path.join(ROOT, 'assets/icc/FOGRA39L_coated.icc'))
tr = ImageCms.buildTransform(srgb, cmyk, 'RGB', 'CMYK', renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
                             flags=ImageCms.Flags.BLACKPOINTCOMPENSATION)
img = Image.new('RGB', (N * N, N))
px = img.load()
step = 255 / (N - 1)
for r in range(N):
    for g in range(N):
        for b in range(N):
            px[r * N + g, b] = (round(r * step), round(g * step), round(b * step))
res = ImageCms.applyTransform(img, tr)
rp = res.load()
buf = bytearray()
for r in range(N):
    for g in range(N):
        for b in range(N):
            buf += bytes(rp[r * N + g, b])
with open(os.path.join(ROOT, 'assets/icc/srgb_fogra39.bin'), 'wb') as fh:
    fh.write(buf)
print('metrics:', {k: len(v['r']) for k, v in out.items()}, 'lut bytes', len(buf))
print('white ->', bytes(rp[(N-1)*N+N-1, N-1]), 'black ->', bytes(rp[0, 0]), 'red ->', bytes(rp[(N-1)*N, 0]))
