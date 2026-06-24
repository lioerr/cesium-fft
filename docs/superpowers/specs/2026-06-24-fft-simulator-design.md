# 设计文档：子项目 2 — FFT 海洋模拟器（Cesium 原生）

- 日期：2026-06-24
- 范围：子项目 2 / 共 4 个子项目
- 状态：已批准设计，待写实现计划
- 依赖：子项目 1（脚手架基线，已完成 — 提供 `useCesiumViewer`、Pinia `ocean` store、`src/cesium/` 目录）

## 背景

最终目标是结合全球 Natural Earth geojson 与 `waves-master` 的 GPU FFT Ocean，在
Cesium 中渲染真实地理上的局部海域 FFT 波浪。整体已拆为 4 个子项目：

1. 脚手架基线（已完成）
2. **FFT 模拟器移植（本文档）** — 在 Cesium 共享 GL 上下文产出位移图/法线图纹理
3. Cesium 海洋图元 — 用上述纹理 + geojson 海陆裁剪渲染局部海域波浪
4. 相机聚焦 + 远景退化

本文档只覆盖**子项目 2**。

### 参考实现

`waves-master/simulation.js`（WebGL1）的 GPU FFT 管线，逐帧：

1. 初始频谱 `INITIAL_SPECTRUM`（基于风速/尺寸的 JONSWAP/Phillips 类海谱）
2. 相位更新 `PHASE`（按 Δt 递增，乒乓纹理保证参数变更时波形连续）
3. 当前频谱 `SPECTRUM`（组合初始频谱 + 相位 + 陡峭度，打包复数 hX/h/hZ）
4. FFT `SUBTRANSFORM`（Stockham，log2(512)*2 = 18 趟，先水平 9 趟后垂直 9 趟，乒乓）→ 位移图
5. 法线图 `NORMAL_MAP`（由位移图差分叉乘求法线）

原版随后渲染海洋网格——**那是子项目 3 的职责，本子项目不做**。原版相位着色器内部
硬编码 `Δt = 1/60`（覆盖传入 uniform）；本移植保留该行为以确保可复现。

## 目标与非目标

### 目标

- 用 Cesium 原生资源（`Texture` / `Framebuffer` / `ShaderProgram` / `ComputeCommand`）
  在 Cesium 共享 GL 上下文中重建 FFT 管线，GLSL 逻辑照搬，编排改用 Cesium API
- 每帧产出**位移图**和**法线图**两张浮点 `Cesium.Texture`，通过 getter 暴露给子项目 3
- 模拟器参数来自 Pinia `ocean` store；提供调试视图实时预览两张纹理并带滑块控制
- 浮点能力不足时给出明确降级提示，不黑屏/不崩溃

### 非目标（本次不做）

- 海洋网格/图元渲染、geojson 海陆裁剪（子项目 3）
- LOD / 远景退化（子项目 4）
- 单元测试框架（沿用脚手架决定）

## 关键决策

| 项 | 选择 | 理由 |
|---|---|---|
| 验收/调试 | 调试纹理预览（实时 blit 位移/法线到角落 + 滑块） | 直观、独立于海洋渲染，可肉眼回归 |
| 上下文集成 | Cesium 原生资源 + `ComputeCommand` | 不污染 Cesium 状态缓存；子项目 3 直接拿 `Cesium.Texture` |
| 参数控制 | 接入 Pinia `ocean` store + debug 滑块 | 把 store 用起来，单向数据流，滑块直观验证参数响应 |
| WebGL 版本 | 由 Cesium 抽象；检测 `floatingPointTexture` / `colorBufferFloat` | 兼容 WebGL1/2，统一走 Cesium 能力标志 |
| FFT 分辨率 | `RESOLUTION = 512`（可配置常量） | 沿用原版 |

## 架构

整个 FFT 管线封装为一个 Cesium 自定义 **Primitive**（`OceanSimulator`），挂到
`viewer.scene.primitives`。其 `update(frameState)` 每帧把一串 `ComputeCommand` 推入
`frameState.commandList`；Cesium 的 ComputeEngine 在主渲染前自动执行它们，渲染到我们
创建的浮点纹理。每个 ComputeCommand 是一次全屏 quad pass，恰好对应原版每个着色器
pass；`gl_FragCoord.xy`（viewport = 纹理尺寸）等价于原版像素坐标。

### 每帧 pass 链

```
[仅参数变化时] initialSpectrum(wind, size)              ─► initialSpectrumTex
              phase(prevPhase)        [Δt=1/60 内部]    ─► 乒乓 phaseTex (A↔B 交替)
              spectrum(initialSpectrum, phase, chop)    ─► spectrumTex
              subtransform ×18 (水平9→垂直9, 乒乓)       ─► displacementTex
              normalMap(displacement)                   ─► normalTex
```

ComputeCommand 编排要点（细节留给实现计划）：

- 浮点纹理：`Cesium.PixelFormat.RGBA` + `Cesium.PixelDatatype.FLOAT`，尺寸 512×512
- 命令尽量创建一次、`persists: true`、每帧重推；`uniformMap` 用回调读取动态值
  （当前是哪张乒乓纹理作输入、wind/size/choppiness 等），保证每次 execute 取到最新值
- 相位乒乓：输出在两张纹理间交替，需两个相位 command（A→B、B→A），每帧推正确的一个
- FFT 18 趟乒乓：在两张 transform 纹理间交替，首趟输入 spectrumTex、末趟输出
  displacementTex，中段在 9 趟后从水平切换到垂直子变换（`u_subtransformSize` 每趟翻倍）

### 输出

`OceanSimulator` 暴露 `displacementTexture` / `normalTexture`（`Cesium.Texture`）getter，
供子项目 3 在海洋图元着色器中采样。

### 内部 Cesium API 与 TypeScript 类型（已核实，安装版 1.142）

本设计依赖 Cesium 的渲染层资源，部分是导出但**未在公共 `.d.ts` 中声明类型**的内部
API。已对 `node_modules/cesium` 核实：

| 符号 | JS 导出 | `.d.ts` 类型 | 本子项目用途 |
|---|---|---|---|
| `ComputeCommand` | 是 | **否** | 每个 FFT pass 一个；构造项 `fragmentShaderSource` / `uniformMap` / `outputTexture` / `preExecute` / `persists` / `owner`（内置全屏 quad 顶点着色器，无需自带 VS）|
| `Texture` | 是 | 是 | 浮点输出纹理 |
| `Framebuffer` / `ShaderProgram` | 是 | 否 | **不直接使用**（ComputeCommand 内部封装）|

因此 TS 类型缺口很小且可控：

- 新增 `src/cesium/cesium-internal.d.ts`，对 `'cesium'` 做模块增强，**最小化**声明
  `ComputeCommand`（构造签名 + 我们用到的字段）以及 `scene.context` 上的能力标志
  （`floatingPointTexture: boolean`、`colorBufferFloat: boolean`）。
- `Texture` 直接用官方类型。
- 不使用 `as any` 兜底；用显式的最小声明保持类型安全与可读性。
- 风险：内部 API 在未来 Cesium 版本可能变动——把版本下限钉在 `cesium ^1.142`，并在
  `cesium-internal.d.ts` 顶部注释标明"内部 API、升级 Cesium 时需复核"。

## 文件结构

```
src/cesium/
├─ ocean/
│  ├─ shaders/
│  │  ├─ initialSpectrum.frag.ts  # 海谱：风/尺寸 → 初始频谱
│  │  ├─ phase.frag.ts            # 相位递增（乒乓）
│  │  ├─ spectrum.frag.ts         # 组合频谱（打包 hX/h/hZ）
│  │  ├─ subtransform.frag.ts     # Stockham FFT 子变换（含 HORIZONTAL 宏）
│  │  └─ normalMap.frag.ts        # 位移图 → 法线图
│  ├─ OceanSimulator.ts           # Primitive：建纹理/ComputeCommand，每帧编排
│  ├─ fftPasses.ts                # 构建 18 趟 FFT 乒乓 command 序列（编排独立）
│  ├─ constants.ts                # RESOLUTION、物理常量(G/KM/CM)、纹理格式
│  └─ cesium-internal.d.ts        # 内部 Cesium API 最小类型声明（ComputeCommand、context 能力标志）
└─ README.md                      # 更新：标注本子项目落点 + 子项目 3 衔接

src/components/
└─ OceanDebugView.vue             # 角落调试面板：位移/法线纹理预览 + 滑块

src/composables/
└─ useOceanSimulator.ts           # 挂载 simulator 到 scene、桥接 ocean store、生命周期
```

**边界**：着色器源（纯字符串）／管线编排（`OceanSimulator` + `fftPasses`）／Vue 接入
（composable + debug 组件）三层分离，各自可独立理解与测试。着色器按 pass 单文件、
单一职责，便于后续子项目 3 复用频谱/法线着色器。

## 数据流与 store 接线

```
ocean store (Pinia)          useOceanSimulator              OceanSimulator (Primitive)
 windX/windY ──watch──► simulator.setWind(x,y) ──► changed=true → 下一帧重算 initialSpectrum
 choppiness ──watch──►  simulator.setChoppiness() ─►
 size ────────watch──►  simulator.setSize() ───────► 标记 size uniform 更新

CesiumViewer 挂载 → useOceanSimulator(viewer)
   → new OceanSimulator(scene) → scene.primitives.add()
   每帧 update(frameState) → push ComputeCommand 链 → displacementTex / normalTex
   getter 暴露 → OceanDebugView 每帧 blit 两张纹理到角落预览
```

- **单向数据流**：滑块改 `ocean` store，`useOceanSimulator` 的 `watch` 把变化转发给
  simulator；store 是唯一真相源。
- **debug 预览**：浮点纹理需映射到可见范围——位移按尺度缩放、法线 `*0.5+0.5`；用一个
  轻量采样着色器把浮点纹理画到小 viewport。
- **生命周期**：`useOceanSimulator` 在 `onBeforeUnmount` 时 `scene.primitives.remove()`
  并销毁所有纹理/着色器资源，避免 WebGL 泄漏（延续子项目 1 纪律）。

## 错误处理

- **浮点能力检测**：`OceanSimulator` 构造时检查 `scene.context.floatingPointTexture`
  与 `scene.context.colorBufferFloat`，任一为假即抛明确错误（含原因与"需要
  EXT_color_buffer_float / OES_texture_float"提示）。`useOceanSimulator` 捕获后让
  `OceanDebugView` 显示降级文案，不构造 simulator、不黑屏。
- **资源创建失败**：纹理/着色器创建抛错时清理已分配资源后再抛出。
- **就绪保护**：viewer/scene 未就绪不构造 simulator；组件卸载必清理。

## 测试与验证

沿用脚手架的 build + 手动两道门，不引入单元测试框架。

1. `npm run build` 通过（`vue-tsc` 类型检查，含 Cesium 类型）。
2. `npm run dev` 手动确认：
   - 调试视图中位移图/法线图**随时间流动**
   - 拖动三个滑块纹理**实时响应**（风向→波纹方向；陡峭度→波峰锐度；尺寸→波长）
   - 控制台无红错、无 Cesium 状态告警
   - 卸载组件无 WebGL 上下文泄漏报错
3. 浮点不支持环境：确认显示降级提示而非崩溃。
4. ComputeCommand 编排为 GPU 行为，靠调试视图肉眼回归。

## 后续衔接

子项目 3（Cesium 海洋图元）将：

- 通过 `OceanSimulator` 的 `displacementTexture` / `normalTexture` getter 采样波浪数据
- 复用本子项目的 `spectrum` / `normalMap` 等着色器逻辑（如需要）
- 接入 geojson 海陆掩膜，仅在海洋区域偏移/着色网格顶点
- 届时 `OceanDebugView` 可保留为开发期工具或移除
