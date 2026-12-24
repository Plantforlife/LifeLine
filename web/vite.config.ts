// 网页版单独打一个包：npm run build:web → dist-web/，手机打开是手机布局，电脑打开是电脑布局。由 server/ 发出去。
// npm run build:web:demo 打出来的一打开就是编的示例数据，不用服务器，放到任何能放网页的地方都行。
// 开发时不用它：npm run dev 以后打开 http://localhost:1420/web/?demo
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react()],
  build: { outDir: '../dist-web', emptyOutDir: true },
});
