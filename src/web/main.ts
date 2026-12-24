// 网页版的入口。手机、平板打开是手机布局，电脑打开是电脑布局；数据、登录、同步是同一套。
// 两套界面的样式都直接写在整页上，放在一起会打架：只装用得着的那一套。

import '../styles/tokens.css';
import './page.css';
import { useStore } from '../store/store';

// 界面还没装好的那一会儿，底色先是对的
document.documentElement.dataset.theme = useStore.getState().themePref;

/** 主要靠手指点的是手机、平板。带触摸屏的笔记本有触控板，算电脑 */
const touch = matchMedia('(pointer: coarse)').matches;

(touch ? import('../mobile/main') : import('./desk')).catch(() => {
  (document.getElementById('root') as HTMLElement).textContent = '没打开，刷新一下再试。';
});
