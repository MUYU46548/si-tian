import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'path';
// UI 基座（试点，2026-10-06）：Tailwind 只出 utilities 层，配置见仓库根 tailwind.config.js
import tailwindcss from 'tailwindcss';

export default defineConfig({
  plugins: [vue()],
  // 🔴 这里显式给 Tailwind 指定配置文件**绝对路径**，不依赖 postcss-load-config 的
  //    向上查找（Vite 的 root 是 src/renderer，而配置在仓库根 —— 靠隐式查找太脆）。
  //    只用 utilities 层：入口 src/renderer/src/assets/tailwind.css 里没有 @tailwind base。
  css: {
    postcss: {
      plugins: [tailwindcss({ config: path.resolve(__dirname, 'tailwind.config.js') })],
    },
  },
  base: './',
  root: path.resolve(__dirname, 'src/renderer'),
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vue-vendor': ['vue', 'pinia'],
        },
      },
    },
  },
  // 3D 观景（2026-10-27）：three 只在 System3DView 挂载后 `await import('three')`。
  // dev 模式下**必须**预打包 —— 否则首次点开 3D 时 Vite 才发现新依赖 → 触发整页 reload，
  // 3D 视图刚挂上就被刷掉（真机上表现为"点一下闪回 2D"）。构建产物不受此项影响。
  optimizeDeps: {
    // maplibre-gl 只在现代城画布挂载后 `await import('maplibre-gl')`，同 three：不预打包会首次打开时整页 reload
    include: ['three', 'three/examples/jsm/controls/OrbitControls.js', 'maplibre-gl'],
  },
  // P2-4：派生 worker（workers/deriveWorker.js，经 `?worker` 引入）。
  // 显式用 iife 而不是 'es' —— 打包后的应用是以 file:// 加载 dist/index.html 的，
  // file:// 页面构造「模块 worker」受 CORS 限制；经典 worker 无此问题。
  // 若某天要改成 'es'，必须先在真实打包（非 dev）里验一遍 worker 能否构造成功。
  worker: {
    format: 'iife',
  },
  server: {
    // 2026-12-03：端口可被 `SITIAN_DEV_PORT` 覆盖（默认仍是 5180）。
    // 起因：另一项目的 dev server 占着 5180 时，司天的截图/回归脚本会把**别人的**服务器
    // 当成自己的旧实例 taskkill 掉；有覆盖口才能两边并存（与 `scripts/tests/run_tests.py`
    // 读同一个环境变量）。
    port: Number(process.env.SITIAN_DEV_PORT) || 5180,
    strictPort: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer/src'),
    },
  },
});
