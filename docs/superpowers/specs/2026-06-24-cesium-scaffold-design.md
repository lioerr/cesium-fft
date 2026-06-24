# 设计文档：cesium-demo 脚手架基线

- 日期：2026-06-24
- 范围：子项目 1 / 共 4 个子项目
- 状态：已批准设计，待写实现计划

## 背景

`d:/script/waves/cesium-demo` 目前为空目录。最终目标是结合工作区内的全球 Natural
Earth geojson 数据（`ocean.geojson` / `land.geojson` / `costline.geojson`，各约 18MB）
与同级 `waves-master` 项目的 GPU FFT Ocean 实现，在 Cesium 中渲染真实地理上的局部
海域 FFT 波浪。

整体工作量较大，已拆分为 4 个独立子项目，各自走 spec → plan → 实现：

1. **脚手架基线**（本文档）—— vite+vue3+ts+scss+cesium 跑通，显示离线地球
2. **FFT 模拟器移植** —— 将 waves-master 的 GPU FFT 用 TS 重写，在共享 GL 上下文产出
   位移图 / 法线图纹理
3. **Cesium 海洋图元** —— 用上述纹理 + geojson 海陆裁剪，渲染局部海域波浪
4. **相机聚焦 + 远景退化** —— 局部 LOD 与全球静态海洋切换

本文档只覆盖**子项目 1**。

## 目标与非目标

### 目标

- 初始化 vite + vue3 + ts + scss + cesium 项目并跑通
- 浏览器中显示可旋转 / 缩放的**离线地球**（无 Cesium Ion token 依赖）
- 建立面向后续 FFT 集成的清晰目录结构与状态管理骨架

### 非目标（本次不做）

- 不实现 FFT 波浪、不加载 geojson、不做海陆裁剪
- 不接入在线影像 / Cesium Ion
- 不加路由

## 关键决策

| 项 | 选择 | 理由 |
|---|---|---|
| 构建 | Vite + TypeScript | 需求指定 |
| 框架 | Vue 3（`<script setup>` SFC） | 需求指定 |
| 样式 | SCSS（`sass` dev 依赖） | 需求指定；Vite 原生支持，无需额外 loader |
| 3D | Cesium npm 包 + `vite-plugin-cesium` | 插件自动处理 Workers/Assets/Widgets CSS 及 `CESIUM_BASE_URL` |
| 底图 | 离线 Natural Earth II（Cesium 自带） | 无需联网、无需 token，干净基线 |
| 状态 | Pinia | 为后续波浪参数（风向/陡峭度/尺寸）控制预留 |
| 包管理 | npm | Windows 下最稳 |

## 目录结构

```
cesium-demo/
├─ index.html
├─ package.json
├─ tsconfig.json
├─ tsconfig.node.json      # vite.config.ts 的 TS 配置
├─ vite.config.ts          # vue() + cesium() 插件
├─ env.d.ts                # Vue SFC + import.meta 类型声明
└─ src/
   ├─ main.ts              # createApp + Pinia 挂载
   ├─ App.vue              # 根组件，仅放 <CesiumViewer/>
   ├─ styles/
   │  ├─ index.scss        # 全局样式入口（reset + 全屏布局）
   │  └─ variables.scss    # SCSS 变量（颜色/尺寸）
   ├─ components/
   │  └─ CesiumViewer.vue  # Cesium 容器组件（全屏 div + 生命周期）
   ├─ composables/
   │  └─ useCesiumViewer.ts# 封装 Viewer 创建/销毁，返回 viewer 实例
   ├─ stores/
   │  └─ ocean.ts          # Pinia store（占位：波浪参数）
   └─ cesium/              # 为后续 FFT 子项目预留
      └─ README.md         # 说明此处将放 FFT 模拟器与海洋图元
```

**设计意图**：Cesium 创建逻辑收敛在 `useCesiumViewer.ts`（单一职责：管理 Viewer
生命周期），组件只负责挂载 DOM 与转发 ref。`src/cesium/` 显式标记将来 FFT 集成落点，
避免后续代码散乱。各单元职责清晰、可独立理解与测试。

## 数据流

### 启动流程

```
main.ts
  → createApp(App)
  → app.use(pinia)
  → app.mount('#app')

App.vue
  → 渲染 <CesiumViewer/>

CesiumViewer.vue
  onMounted:
    → useCesiumViewer(containerRef)
        → new Cesium.Viewer(container, options)
  onBeforeUnmount:
    → viewer.destroy()  （由 composable 暴露的清理函数执行）
```

### useCesiumViewer composable

职责：给定容器 DOM ref，创建并返回 Cesium `Viewer`，并暴露销毁方法。

Viewer 关键配置（保证离线、无 Ion 依赖）：

- `baseLayer`：用 `Cesium.ImageryLayer.fromProviderAsync(
  Cesium.TileMapServiceImageryProvider.fromUrl(
  Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')))` 加载自带离线影像
- `baseLayerPicker: false`（底图选择器依赖 Ion，关闭）
- `geocoder: false`（搜索依赖 Ion，关闭）
- `timeline: false`、`animation: false`、`sceneModePicker: false`、
  `navigationHelpButton: false`、`homeButton: false`、`fullscreenButton: false`
  —— 精简控件
- 不设置 `Cesium.Ion.defaultAccessToken`

> 说明：具体 Cesium API 形态（`fromUrl` / `fromProviderAsync` 等异步工厂）以实现时
> 安装的 Cesium 版本为准；若版本差异导致 API 不同，实现阶段按当时版本的等价 API 调整，
> 目标不变：加载自带离线 Natural Earth II 影像、不依赖 Ion。

### Pinia ocean store

占位状态，沿用 waves-master 的初始值（来自 `shared.js`）：

- `windX = 10.0`、`windY = 10.0`
- `choppiness = 1.5`
- `size = 250`

本次仅建立 store 结构与默认值，不与渲染联动。

## 样式

- `styles/index.scss`：全局 reset，`html, body, #app` 撑满视口、无滚动条、无边距；
  Cesium 容器 100% 宽高
- `styles/variables.scss`：少量 SCSS 变量占位（背景色等）
- 在 `main.ts` 中引入 `styles/index.scss`
- 需引入 Cesium 的 `Widgets/widgets.css`（`vite-plugin-cesium` 通常自动处理；
  若未自动注入则在入口显式 import）

## 错误处理

- composable 在创建 Viewer 时若容器 ref 为空，抛出明确错误（开发期可见）
- 离线影像异步加载失败时，Cesium 控制台会给出错误；基线阶段不额外做降级 UI
- 组件卸载必须调用 `viewer.destroy()`，避免 WebGL 上下文泄漏（HMR 场景尤为重要）

## 测试与验证

本子项目为脚手架，验证以"能跑起来 + 类型正确"为主，不引入单元测试框架。

验收标准：

1. `npm install` 成功
2. `npm run dev` 启动无报错
3. 浏览器打开显示**可旋转 / 缩放的离线地球**，无 Cesium Ion token 报错、
   无控制台红色错误
4. `npm run build` 通过（含 `vue-tsc` 类型检查无误）
5. 目录结构如上，`src/cesium/README.md` 标注后续 FFT 落点
6. 组件卸载 / HMR 时无 WebGL 上下文泄漏报错

## 后续衔接

完成后，子项目 2（FFT 模拟器移植）将：

- 复用本项目 `useCesiumViewer` 暴露的 viewer，获取其底层 `scene` / WebGL 上下文
- 在 `src/cesium/` 下实现 TS 版 GPU FFT，产出位移 / 法线纹理
- 将 `ocean` store 的参数接入 FFT 计算
