# 生成 src/lib/pinyin-data.ts：每个汉字有哪些读音（不带声调），给搜索用。
# 读音来自 Python 的 pypinyin（MIT 许可，开源时要带上它的许可声明）。一般不用重跑，要改下面的 EXTRA / DROP 时才跑。
#
# 多音字只收现在还用的读音：默认的那个，加上在词组里真的出现过的；古音、人名地名里才有的不收，不然会搜出一堆不相干的。
#
# 用法：pip install pypinyin，然后在 源码/ 下运行 python scripts/gen-pinyin.py
import collections
import io
import os
import re
import sys
import unicodedata

import pypinyin
from pypinyin.constants import PINYIN_DICT
from pypinyin.phrases_dict import phrases_dict

FIRST, LAST = 0x4E00, 0x9FFF
# 词组里查不到、但口语里常用的读音
EXTRA = {
    '谁': ['shei'], '这': ['zhei'], '那': ['nei'], '哪': ['nei'], '熟': ['shou'], '血': ['xie'], '露': ['lou'], '色': ['shai'], '剥': ['bao'],
    '削': ['xiao', 'xue'], '得': ['dei'], '还': ['huan'], '薄': ['bao', 'bo'], '壳': ['ke', 'qiao'], '嚼': ['jiao', 'jue'], '落': ['la', 'lao'],
    '嗯': ['en'], '哦': ['o'], '噢': ['o'], '喔': ['wo', 'o'], '欸': ['ei', 'ai'], '诶': ['ei'], '呃': ['e'], '唉': ['ai'], '咯': ['lo', 'ge'],
    '脯': ['fu', 'pu'], '番': ['pan'], '荨': ['xun', 'qian'], '秘': ['bi'], '和': ['hu'], '单': ['shan'], '区': ['ou'], '炮': ['bao'],
}
# 常用字里只有古文、生僻词才用的读音：留着会搜出不相干的（打 yu 出来一堆「粥」）
DROP = {
    '粥': ['yu'], '食': ['si'], '遗': ['wei'], '坏': ['pi'], '被': ['pi'], '蛇': ['yi'], '射': ['ye'], '其': ['ji'], '见': ['xian'], '汤': ['shang'],
    '冯': ['ping'], '夯': ['ben'], '姥': ['mu'], '将': ['qiang'], '景': ['ying'], '弟': ['ti'], '荤': ['xun'], '仿': ['pang'], '乘': ['sheng'],
    '傍': ['pang'], '敦': ['dui'], '揭': ['qi'], '缩': ['su'], '赚': ['zuan'], '臭': ['xiu'], '若': ['re'], '核': ['hu'], '说': ['yue'], '侥': ['yao'],
    '掺': ['can'], '朴': ['po'], '颈': ['geng'], '辗': ['nian'], '嗽': ['shu'], '卒': ['cu'], '傀': ['gui'], '攒': ['cuan'],
}

TONES = {'\u0300', '\u0301', '\u0304', '\u030c'}


def toneless(s):
    """zhāng → zhang、lǜ → lv；没有元音的（嗯的 ńg、呣的 ḿ）和 ê 不要"""
    d = unicodedata.normalize('NFD', s.strip())
    d = ''.join(c for c in d if c not in TONES)
    s = unicodedata.normalize('NFC', d).replace('ü', 'v').lower()
    return s if re.fullmatch(r'[a-z]+', s) and re.search(r'[aeiouv]', s) else None


used = collections.defaultdict(collections.Counter)
for phrase, readings in phrases_dict.items():
    if len(phrase) != len(readings):
        continue
    for ch, r in zip(phrase, readings):
        t = toneless(r[0])
        if t:
            used[ch][t] += 1

out = {}
for cp in range(FIRST, LAST + 1):
    ch = chr(cp)
    raw = PINYIN_DICT.get(cp)
    if not raw:
        continue
    all_ = [t for t in dict.fromkeys(toneless(x) for x in raw.split(',')) if t]
    if not all_ and ch not in EXTRA:
        continue
    keep = all_[:1] + [t for t in all_[1:] if used[ch][t] >= 2 or (used[ch][t] == 1 and sum(used[ch].values()) <= 12)]
    keep += EXTRA.get(ch, [])
    out[ch] = [t for t in dict.fromkeys(keep) if t not in DROP.get(ch, [])]

if __name__ == '__main__':
    groups = collections.defaultdict(list)
    for ch, rs in out.items():
        groups[' '.join(rs)].append(ch)
    lines = [f'{k}|{"".join(v)}' for k, v in sorted(groups.items())]
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'lib', 'pinyin-data.ts')
    with io.open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('// 由 scripts/gen-pinyin.py 生成，别手改。每行「读音（多音字空格隔开）|这些读音的字」，ü 写成 v。\n')
        f.write(f'// 读音数据来自 pypinyin {pypinyin.__version__}（https://github.com/mozillazg/python-pinyin，MIT License，Copyright (c) 2016 mozillazg, 闲耘）。\n')
        f.write('export const PINYIN = `\n' + '\n'.join(lines) + '\n`;\n')
    sys.stdout.reconfigure(encoding='utf-8')
    multi = sum(len(rs) > 1 for rs in out.values())
    print(f'{len(out)} 个字，{multi} 个多音字，{len(groups)} 组，{os.path.getsize(path) / 1024:.0f} KB')
