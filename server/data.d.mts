export interface Data {
  sync(request: object): unknown;
  /** 今天还没备份过就备份一份，返回文件路径 */
  backup(): string | null;
  at(): { epoch: string; rev: number };
  onChange(f: (rev: number) => void): () => void;
  close(): void;
}
/** file：数据库文件，平时是 dir 里的 lifeline.db */
export declare function openData(dir: string, opt?: { now?: () => number; file?: string }): Data;
