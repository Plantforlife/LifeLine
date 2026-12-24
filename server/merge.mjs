// 两台设备改了同一条怎么办：每个字段各记各的「什么时候改的」，后改的算数。
// 一条在服务器上的样子（doc）：n 是内容，t 是每个字段最后一次改的时间，del 是什么时候删的（0：没删过）。

/** 只管摆在哪的字段。删掉以后，别处只是挪过它，还算删掉；改过内容的，就留着 */
export const LAYOUT = new Set(['date', 'parentId', 'col', 'side', 'order', 'collapsed', 'createdAt', 'updatedAt', 'v']);

export const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** 删掉了吗：删了以后，没有哪里又改过它的内容 */
export const isGone = (doc) => doc.del > 0 && !Object.entries(doc.t).some(([k, at]) => at > doc.del && !LAYOUT.has(k));

export const blank = () => ({ n: {}, t: {}, del: 0 });

/**
 * 把一份改动（n、t、del）并进 doc，直接改它。先并谁后并谁，结果都一样。
 * latest：再晚就不可信了（那台设备的钟走快了），按 latest 算，免得它从此压住所有人。
 * 返回看得见的样子变了没有。
 */
export function merge(doc, change, latest = Infinity) {
  const was = isGone(doc);
  let seen = false;
  for (const [k, when] of Object.entries(change.t)) {
    const at = Math.min(when, latest);
    if (at < (doc.t[k] ?? 0)) continue;
    doc.t[k] = at;
    if (same(doc.n[k], change.n[k])) continue;
    doc.n[k] = change.n[k];
    seen = true;
  }
  // 删了又拿回来的，两个时间都超了：删的要早一点点，不然分不出先后
  if (change.del) doc.del = Math.max(doc.del, Math.min(change.del, latest - 1));
  const gone = isGone(doc);
  return was !== gone || (seen && !gone);
}
