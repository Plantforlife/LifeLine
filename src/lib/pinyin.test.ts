import { describe, expect, it } from 'vitest';
import { findPinyin, pinyinWord } from './pinyin';

/** 严的、松的各找一次，返回找到的那几个字 */
const hit = (text: string, q: string, loose = false) => {
  const w = pinyinWord(q);
  const r = w && findPinyin(text, w, loose);
  return r ? text.slice(r[0], r[1]) : null;
};

describe('拼音：全拼、首字母', () => {
  it('全拼，从中间开始也行', () => {
    expect(hit('买菜', 'maicai')).toBe('买菜');
    expect(hit('下班去超市买菜', 'maicai')).toBe('买菜');
    expect(hit('给妈妈打电话', 'dianhua')).toBe('电话');
    expect(hit('买菜', 'maidan')).toBeNull();
  });

  it('首字母；zh ch sh 打一个或两个字母都行', () => {
    expect(hit('买菜', 'mc')).toBe('买菜');
    expect(hit('整理照片', 'zlzp')).toBe('整理照片');
    expect(hit('整理照片', 'zhlzhp')).toBe('整理照片');
    expect(hit('手电筒', 'sd')).toBe('手电');
    expect(hit('手电筒', 'shd')).toBe('手电');
  });

  it('字母正好是完整的拼音时，不当首字母看', () => {
    expect(hit('爱你', 'an')).toBeNull();
    expect(hit('安静', 'an')).toBe('安');
    expect(hit('每周爱车', 'mai')).toBeNull();
  });

  it('多音字每个读音都算', () => {
    expect(hit('银行', 'yinhang')).toBe('银行');
    expect(hit('行李', 'xingli')).toBe('行李');
    expect(hit('音乐会', 'yinyuehui')).toBe('音乐会');
    expect(hit('快乐', 'kuaile')).toBe('快乐');
    expect(hit('会计', 'kuaiji')).toBe('会计');
    expect(hit('还书', 'huanshu')).toBe('还书');
    expect(hit('长城', 'changcheng')).toBe('长城');
    expect(hit('重庆', 'chongqing')).toBe('重庆');
  });

  it('ü 打 v 或 ü 都行；略、虐打 lve、lue 都行', () => {
    expect(hit('女儿', 'nver')).toBe('女儿');
    expect(hit('绿茶', 'lücha')).toBe('绿茶');
    expect(hit('攻略', 'gonglve')).toBe('攻略');
    expect(hit('攻略', 'gonglue')).toBe('攻略');
  });

  it('夹着英文、数字、汉字；英文和汉字之间的空格跳过，换行和标点不跳', () => {
    expect(hit('备用 sd 卡', 'sdka')).toBe('sd 卡');
    expect(hit('备用 sd 卡', 'sdk')).toBe('sd 卡');
    expect(hit('5号电池', '5hao')).toBe('5号');
    expect(hit('买菜', '买cai')).toBe('买菜');
    expect(hit('买菜', 'mai菜')).toBe('买菜');
    expect(hit('买\n菜', 'maicai')).toBeNull();
    expect(hit('买，菜', 'maicai')).toBeNull();
  });

  it('输入法加的隔音符号不管', () => {
    expect(hit('买菜', "mai'cai")).toBe('买菜');
    expect(hit('西安', 'xi’an')).toBe('西安');
  });

  it('没有字母的不当拼音', () => {
    expect(pinyinWord('买菜')).toBeNull();
    expect(pinyinWord('12/15')).toBeNull();
    expect(pinyinWord("''")).toBeNull();
  });
});

describe('拼音：模糊音', () => {
  it('开头的 n 和 l 一样，首字母也一样', () => {
    expect(hit('牛奶', 'niunai')).toBe('牛奶');
    expect(hit('牛奶', 'liulai')).toBe('牛奶');
    expect(hit('牛奶', 'liunai')).toBe('牛奶');
    expect(hit('榴莲', 'niunian')).toBe('榴莲');
    expect(hit('男朋友', 'lanpengyou')).toBe('男朋友');
    expect(hit('旅行', 'nvxing')).toBe('旅行');
    expect(hit('理发', 'nf')).toBe('理发');
    expect(hit('牛奶', 'll')).toBe('牛奶');
  });

  it('结尾的 n 和 ng 一样：an ang、en eng、in ing、ian iang、uan uang', () => {
    expect(hit('上班', 'shanban')).toBe('上班');
    expect(hit('上班', 'shangbang')).toBe('上班');
    expect(hit('朋友', 'penyou')).toBe('朋友');
    expect(hit('门票', 'mengpiao')).toBe('门票');
    expect(hit('行程', 'xincen')).toBeNull();
    expect(hit('行程', 'xinchen')).toBe('行程');
    expect(hit('明信片', 'minxingpiang')).toBe('明信片');
    expect(hit('想想', 'xianxian')).toBe('想想');
    expect(hit('换床单', 'huanchuandang')).toBe('换床单');
    expect(hit('东西', 'donxi')).toBe('东西');
  });

  it('两种一起用', () => {
    expect(hit('领快递', 'ninkuaidi')).toBe('领快递');
    expect(hit('零食', 'ninshi')).toBe('零食');
    expect(hit('宁波', 'linbo')).toBe('宁波');
  });

  it('后一个字本来就是 g、n 开头的，不会拆错', () => {
    expect(hit('蛋糕', 'dangao')).toBe('蛋糕');
    expect(hit('蛋糕', 'danggao')).toBe('蛋糕');
    expect(hit('方案', 'fangan')).toBe('方案');
    expect(hit('反感', 'fangan')).toBe('反感');
    expect(hit('喜欢你', 'xihuanni')).toBe('喜欢你');
    expect(hit('面包', 'mianbao')).toBe('面包');
  });

  it('只有这两种：z 和 zh、l 在别的位置不混', () => {
    expect(hit('找人', 'zaoren')).toBeNull();
    expect(hit('安静', 'al')).toBeNull();
    expect(hit('飞机', 'huiji')).toBeNull();
  });
});

describe('拼音：没打完的、混着打的（严的一条都没有时才用）', () => {
  it('最后一个字没打完', () => {
    expect(hit('买菜', 'maic')).toBeNull();
    expect(hit('买菜', 'maic', true)).toBe('买菜');
    expect(hit('买菜', 'maica', true)).toBe('买菜');
    expect(hit('快递', 'kuaid', true)).toBe('快递');
    expect(hit('上海', 'shangh', true)).toBe('上海');
  });

  it('首字母和全拼混着', () => {
    expect(hit('买菜', 'mcai', true)).toBe('买菜');
    expect(hit('取快递', 'qkuaid', true)).toBe('取快递');
    expect(hit('整理照片', 'zhenglizp', true)).toBe('整理照片');
  });

  it('中间的字没打完不算', () => {
    expect(hit('快递', 'kudi', true)).toBeNull();
    expect(hit('买菜', 'maicaix', true)).toBeNull();
  });

  it('一长串重复的字母也很快', () => {
    const t0 = performance.now();
    expect(hit('啊'.repeat(60) + '那'.repeat(60), 'nana'.repeat(12) + 'x', true)).toBeNull();
    expect(hit('哈'.repeat(200), 'ha'.repeat(30) + 'hb', true)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
