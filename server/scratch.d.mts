import type { Data } from './data.mjs';
export interface Scratch {
  data: Data;
  restore(): void;
  end(): void;
}
export declare function scratch(): Scratch;
