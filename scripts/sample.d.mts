import type { LNode } from '../src/model/types';

/** 随机生成一份示例数据：today 前 past 天到后 next 天；busy 是每天多忙几倍。同一个种子每次都一样 */
export function sample(opts: { seed?: number; today: string; past?: number; next?: number; busy?: number }): LNode[];
