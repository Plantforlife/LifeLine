export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 用编出来的示例数据：地址里带 ?demo，或者打包时用 demo 模式（npm run build:web:demo） */
export const isDemo = import.meta.env.MODE === 'demo' || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo'));

/** 示例数据存在 localStorage 的哪里：和正式的分开 */
export const DEMO_KEY = 'lifeline.demo.nodes';
