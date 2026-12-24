export interface ServerDoc {
  n: Record<string, unknown>;
  t: Record<string, number>;
  del: number;
}
export declare const LAYOUT: Set<string>;
export declare function same(a: unknown, b: unknown): boolean;
export declare function isGone(doc: ServerDoc): boolean;
export declare function blank(): ServerDoc;
export declare function merge(doc: ServerDoc, change: { n: Record<string, unknown>; t: Record<string, number>; del?: number }, latest?: number): boolean;
