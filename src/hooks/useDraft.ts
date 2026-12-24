import { useEffect, useRef, useState } from 'react';

/**
 * 输入框里的草稿：值变了就跟着换。正在打字、已经写过的不换，免得别的设备上的改动把写了一半的冲掉。
 * key：换了一条，不管写没写都从头来
 */
export function useDraft(value: string, ref: React.RefObject<HTMLElement | null>, key?: string | null) {
  const [draft, setDraft] = useState(value);
  const last = useRef({ value, key });
  useEffect(() => {
    const was = last.current;
    last.current = { value, key };
    const typing = was.key === key && !!ref.current && ref.current === document.activeElement;
    setDraft((d) => (typing && d !== was.value ? d : value));
  }, [value, key, ref]);
  return [draft, setDraft] as const;
}
