/**
 * v2 应用的构建配置（SPEC §7）—— 它就是这个站的构建配置。
 *
 * 五件事：`root` 定在 `v2/`、挂在 `/TavernGame/`（线上与本地都是这个路径）、产物进仓库根的
 * `dist/`、Vue 单文件组件交给 `@vitejs/plugin-vue`、本地开发服务器固定在
 * `http://localhost:3000/TavernGame/`。线上地址因此是 `https://me-aqua.github.io/TavernGame/`。
 *
 * 🔴 `root` 必须显式写成 `v2/`：不写的话 vite 用**命令行的 cwd** 当 root，
 *    在仓库根跑 `npm run v2:build` 会认错入口（v2 之前与旧站并存时实测：它吐出了旧站的 dist）。
 *    同理，`build.outDir` 是**相对 root** 解析的，所以 `'../dist'` 正好落在仓库根的 `dist`。
 *
 * 第 3 关可以往里加东西（别名、代理、构建选项），但 `root` / `base` / `build.outDir` 与
 * vue 插件不许去掉 —— e2e 的 webServer 与线上路径都认它们。
 */
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: import.meta.dirname,
  base: '/TavernGame/',
  plugins: [vue()],
  build: {
    outDir: '../dist',
    // 产物目录在 root 之外，必须显式允许清空（否则 vite 会拒绝写）
    emptyOutDir: true,
  },
  server: {
    // 本地开发地址与迁移前一致（`http://localhost:3000/TavernGame/`）：README 与 start.bat 都认它。
    // ⚠️ host 写成 'localhost'：Vite 8 默认只绑 IPv6 的 [::1]，写 IP 反而连不上。
    host: 'localhost',
    port: 3000,
    strictPort: true,
  },
})
