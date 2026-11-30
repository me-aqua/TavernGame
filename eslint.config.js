// ESLint 扁平配置（flat config）。
//
// 定位：**抓真 bug**，不做风格争论（风格交给 Prettier）。
// 所以这里只开「错了就是错了」的规则，不写「我更喜欢哪种写法」的规则。
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import commentStyle from './tools/eslint-plugin-comment-style.js'

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
      'storybook-static/**',
      'artifacts/**',
      // v2（独立应用）的生成物：与旧站那几个同类目录一样，是产物不是源码。
      // ⚠️ 只加这两条 v2 路径 —— 旧站的忽略清单与判定一个字节都没变。
      'v2/storybook-static/**',
      'v2/test-results/**',
      // 本机脚手架目录（.gitignore 里已忽略它）。ESLint 不读 .gitignore，
      // flat config 也不再默认跳过点目录 —— 少了这一行，那堆临时脚本会淹掉
      // 整个 lint 输出（本机实测 3.6 万条，且全是误报）。
      '.tools/**',
      // 队伍的工作区（.gitignore 里已忽略它）。当前里面只有 md，本来就扫不到；
      // 但组长的草稿脚本按工序要求也放这儿，一放 .mjs 就会被扫到。
      '.team/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],

  {
    // 开启类型感知 linting：no-floating-promises / no-misused-promises 这类
    // 「真 bug」规则需要类型信息才工作。用 projectService 让 TS 自己找项目配置。
    files: ['**/*.{ts,vue}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.vue'],
      },
      globals: { ...globals.browser },
    },
  },

  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },

  {
    files: ['**/*.{ts,vue}'],
    plugins: { tavern: commentStyle },
    rules: {
      // 注释规范：函数要有简短中文说明，且不写历史对比（详见插件里的说明）
      'tavern/comment-style': 'error',

      // 真 bug 类
      '@typescript-eslint/no-floating-promises': 'error', // 忘了 await 的 Promise
      '@typescript-eslint/no-explicit-any': 'error', // 真正的 any 要出声（测试文件已放宽）
      'preserve-caught-error': 'error', // 重抛时要带上 cause，否则丢上下文
      // ⚠️ 关掉 no-irregular-whitespace：中文排版里全角空格 U+3000 是**故意的**缩进
      //    （例如叙事文本的段落首行缩进），不是脏字符。
      'no-irregular-whitespace': 'off',
      '@typescript-eslint/no-misused-promises': 'error', // 把 Promise 当同步用
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',

      // Vue：这些会变成运行时 bug
      'vue/multi-word-component-names': 'off', // 组件名是中文/单词，没必要强制多词
      'vue/no-mutating-props': 'error',
      'vue/require-default-prop': 'off',
      'vue/attributes-order': 'off', // 风格问题，交给 Prettier
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
    },
  },

  {
    // 测试与脚本允许更松：要打印、要 any
    files: ['tests/**/*.ts', 'e2e/**/*.{ts,mjs}', '*.config.ts', '*.config.js'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },

  {
    // `v2/e2e/**` 的 Playwright 规格从舞台 5 起有 `.ts` 了，而它们**不在 `v2/tsconfig.json` 的
    // include 里**：测试侧 `.ts` 的类型收口归测试岗（把 e2e 塞进 v2 的类型工程会把构建期的
    // `v2:typecheck` 绑到测试代码上 —— 实测一塞进去就有 1 条只有测试侧能修的类型错）。
    // 所以这一档给它们**单独关掉项目服务**：e2e 仍过全部不依赖类型的规则（未用变量 / 相等 /
    // 注释规范 / 格式），只有两条类型感知规则不跑 —— 它们的 Promise 语义由 Playwright 自己的
    // `await` 纪律兜。
    files: ['v2/e2e/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: false,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
    },
  },

  {
    // Node 侧脚本需要 node 全局变量
    files: ['e2e/**/*.mjs', '.githooks/**/*', 'scripts/**/*.mjs', 'tools/**/*.{js,mjs}', '*.config.js'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        WebSocket: 'readonly',
        setTimeout: 'readonly',
      },
    },
    rules: {
      // 自定义检查脚本里的正则本来就常有转义，不必苛求
      'no-useless-escape': 'off',
    },
  },
)
