// 卡片的影子、日期框的虚线：先各画成一张小图，再由样式里的 border-image 拼出来。
// 直接写 box-shadow 的模糊、圆角虚线边框，样子一样，但每张卡片、每个框都要显卡现算。
// 4K 屏上满屏卡片重画一遍：现算十几毫秒，贴图三四毫秒。缩放换档、停下来重新画清楚时就不会顿。

/** 影子贴图（和 app.css 里 .node 的 border-image 对应）：两倍大小，中间是一张 64×44 的空卡片，四周留 24 */
const SHADOW = { scale: 2, pad: 24, w: 64, h: 44, r: 10 };
/** 日期框的圆角（和 app.css 里 .frame 的 border-radius 对应） */
const FRAME_R = 14;

const cache = new Map<string, string>();

function draw(key: string, w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): string {
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return 'none';
  paint(g);
  const url = `url(${c.toDataURL()})`;
  cache.set(key, url);
  return url;
}

/** value 是 --shadow-card 的值：好几层「横移 竖移 模糊 扩张 颜色」，逗号隔开 */
function shadowImage(value: string): string {
  const { scale: s, pad, w, h, r } = SHADOW;
  return draw('shadow|' + value, (pad * 2 + w) * s, (pad * 2 + h) * s, (g) => {
    // 只要影子，不要投影子的那个盒子：盒子画到画布外面，影子移回来
    const far = 4000;
    const box = (grow: number, dx: number) => {
      g.beginPath();
      g.roundRect((pad - grow) * s + dx, (pad - grow) * s, (w + grow * 2) * s, (h + grow * 2) * s, Math.max(0, r + grow) * s);
      g.fill();
    };
    for (const layer of value.split(/,(?![^(]*\))/).reverse()) {
      const m = /^\s*(-?[\d.]+)(?:px)?\s+(-?[\d.]+)(?:px)?\s+([\d.]+)(?:px)?(?:\s+(-?[\d.]+)(?:px)?)?\s+(.+?)\s*$/.exec(layer);
      if (!m) continue;
      g.shadowOffsetX = Number(m[1]) * s + far;
      g.shadowOffsetY = Number(m[2]) * s;
      g.shadowBlur = Number(m[3]) * s;
      g.shadowColor = m[5];
      box(Number(m[4] ?? 0), -far);
    }
    // 卡片底下那块挖掉：和 box-shadow 一样只画在外面
    g.shadowColor = 'transparent';
    g.globalCompositeOperation = 'destination-out';
    box(0, 0);
  });
}

/** 一圈一个像素粗的虚线（画 3 空 2）：四个角是虚线圆弧，中间那段由样式重复。和屏幕像素一比一，线才细、才清楚 */
function frameImage(color: string, corner: number): string {
  const mid = 40;
  const n = corner * 2 + mid;
  return draw(`frame|${color}|${corner}`, n, n, (g) => {
    g.strokeStyle = color;
    g.setLineDash([3, 2]);
    const line = (x0: number, y0: number, x1: number, y1: number) => {
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    };
    const far = n - 0.5;
    line(corner, 0.5, n - corner, 0.5);
    line(corner, far, n - corner, far);
    line(0.5, corner, 0.5, n - corner);
    line(far, corner, far, n - corner);
    const arc = (x: number, y: number, quarter: number) => {
      g.beginPath();
      g.arc(x, y, corner - 0.5, (quarter * Math.PI) / 2, ((quarter + 1) * Math.PI) / 2);
      g.stroke();
    };
    arc(n - corner, n - corner, 0);
    arc(corner, n - corner, 1);
    arc(corner, corner, 2);
    arc(n - corner, corner, 3);
  });
}

let sheet: HTMLStyleElement | null = null;

/**
 * 按现在的主题和屏幕缩放画好贴图，写成几条样式规则。
 * 不放进 CSS 变量：图片的文字很长，每张卡片每次算样式都要把它搬一遍，几十张卡片要多花好几毫秒
 */
export function paintSkin(): void {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const dpr = window.devicePixelRatio || 1;
  const corner = Math.round(FRAME_R * dpr);
  const rules = [
    `.node { border-image-source: ${shadowImage(v('--shadow-card'))}; }`,
    `.frame { border-image: ${frameImage(v('--frame'), corner)} ${corner} / ${corner / dpr}px / 0 repeat; }`,
    `.frame.today { border-image-source: ${frameImage(v('--accent-frame'), corner)}; }`,
  ].join('\n');
  if (!sheet) {
    sheet = document.createElement('style');
    sheet.id = 'skin';
    document.head.append(sheet);
  }
  if (sheet.textContent !== rules) sheet.textContent = rules;
  // 网页在电脑上装成应用时，标题栏和顶栏一个颜色
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', v('--deep'));
}

/** 系统换深浅色、窗口挪到另一块缩放不同的屏幕：重画 */
export function watchSkin(): () => void {
  const scheme = matchMedia('(prefers-color-scheme: light)');
  let screen: MediaQueryList;
  const rescreen = () => {
    screen?.removeEventListener('change', rescreen);
    screen = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    screen.addEventListener('change', rescreen);
    paintSkin();
  };
  rescreen();
  scheme.addEventListener('change', paintSkin);
  return () => {
    screen.removeEventListener('change', rescreen);
    scheme.removeEventListener('change', paintSkin);
  };
}
