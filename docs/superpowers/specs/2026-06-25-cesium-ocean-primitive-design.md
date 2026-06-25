# 设计文档：子项目 3 — Cesium 海洋图元（FFT 波浪 + 海陆掩膜）

- 日期：2026-06-25
- 范围：子项目 3 / 共 4 个子项目
- 状态：已批准设计，待写实现计划
- 依赖：
  - 子项目 1（脚手架基线，已完成）— `useCesiumViewer`、Pinia `ocean` store、`src/cesium/` 目录
  - 子项目 2（FFT 模拟器，已完成）— `OceanSimulator` 暴露 `displacementTexture` / `normalTexture`（`Cesium.Texture`）getter，由 `ocean` store 驱动

## 背景

整体目标是把 `waves-master` 的 GPU FFT Ocean 渲染到 Cesium 真实地理上的局部海域。整体拆为 4 个子项目：

1. 脚手架基线（已完成）
2. FFT 模拟器移植（已完成）— 在 Cesium 共享 GL 上下文产出位移图/法线图浮点纹理
3. **Cesium 海洋图元（本文档）** — 用上述纹理 + geojson 海陆掩膜，在选定海岸渲染局部海域波浪
4. 相机聚焦 + 远景退化

本文档只覆盖**子项目 3**。

### 参考实现

`waves-master/simulation.js` 的海洋渲染部分：

- `OCEAN_VERTEX_SOURCE`：一张 `GEOMETRY_RESOLUTION`(256)² 的平面网格，顶点按 `a_position + texture2D(u_displacementMap, a_coordinates).rgb * (u_geometrySize / u_size)` 做位移。
- `OCEAN_FRAGMENT_SOURCE`：采样法线图，算 fresnel（`0.02 + 0.98 * pow(1 - dot(normal, view), 5)`）、`sky = fresnel * skyColor`、`water = (1 - fresnel) * oceanColor * skyColor * diffuse`、HDR 曝光 `1 - exp(-color * exposure)`。
- 常量（`shared.js`）：`OCEAN_COLOR=[0.004,0.016,0.047]`、`SKY_COLOR=[3.2,9.6,12.8]`、`SUN_DIRECTION=[-1,1,1]`、`EXPOSURE=0.35`、`GEOMETRY_SIZE=2000`、`GEOMETRY_RESOLUTION=256`、`INITIAL_SIZE=250`。

原版海洋是它自己局部坐标系里的一张平面，背景纯黑。**本子项目把它落到 Cesium 3D 地球真实地理坐标上，并加入原版没有的海陆掩膜。**

## 目标与非目标

### 目标

- 用 Cesium 自定义 **Primitive**（`OceanSurface`）在选定海岸渲染一块切平面海洋网格，顶点采样子项目 2 的**位移图**、片元采样**法线图**，移植 `waves-master` 的海洋着色器。
- 用 `ocean.geojson` 预栅格化出的**海陆掩膜纹理**，让波浪只在海洋区域出现，陆地区域透明露出地球影像。
- 海洋着色器颜色/曝光参数在原版基础上**调参**，使波浪 patch 与 Cesium 彩色地球背景观感协调。
- 参数复用 Pinia `ocean` store（wind/choppiness 经子项目 2 反映到位移图；size 实时影响平铺密度）。
- 浮点能力不足或资产加载失败时给出降级表现，不黑屏/不崩溃。
- 生命周期清理所有 GL 资源（VertexArray / ShaderProgram / 掩膜纹理），不泄漏 WebGL 上下文。

### 非目标（本次不做）

- 相机聚焦交互、远景 LOD 退化、patch 随相机移动（子项目 4）。
- 全球海洋外壳 / 动态 patch 重定位（本子项目 patch 位置固定）。
- 海岸碎浪、泡沫、焦散等额外特效。
- 单元测试框架（沿用脚手架决定）。

## 关键决策

| 项 | 选择 | 理由 |
|---|---|---|
| 海面范围 | 固定的局部海域 patch | 最简，完整验证"FFT 纹理 + 海陆掩膜"整链；相机/LOD 留给子项目 4 |
| 图元构建 | 自定义 Primitive + `DrawCommand`（方案 A） | 与子项目 2 用 Cesium 内部渲染资源（`ComputeCommand`）同构；对顶点位移/着色/混合完全可控；复用 `cesium-internal.d.ts` |
| 坐标系 | ENU 切平面 + `eastNorthUpToFixedFrame` modelMatrix | 把原版平面网格摆到地球真实位置，渲染交给 Cesium 自动 uniform |
| 波浪尺度 | FFT 瓦片 REPEAT 无缝平铺到 patch | FFT 输出本就周期，REPEAT 平铺得到真实尺度海浪；优于单瓦片拉伸 |
| 海陆掩膜 | `ocean.geojson` 离线预栅格化为掩膜 PNG | patch 固定，只需烤一次；运行时零 geojson 解析、资产极小、海岸线清晰 |
| 视觉风格 | 移植 `waves-master` 海洋着色器 + 调参 | 保留 FFT 波浪几何与反光质感，调参融入 Cesium 地球背景 |
| 演示位置 | 旧金山湾区海岸（lon -122.5, lat 37.8） | 海岸线曲折、陆海交错，能直观展示掩膜裁剪 |

## 架构

### 总览

```
ocean.geojson ──[离线脚本 bake-ocean-mask.mjs]──► src/assets/sf-ocean-mask.png  (海=白/陆=黑, 2048²)
                                                          │ 运行时加载
OceanSimulator (SP2)                                      ▼
  displacementTexture ─┐                          OceanSurface (自定义 Primitive)
  normalTexture ───────┼──► 着色器采样 ──►  modelMatrix = ENU→ECEF(SF 原点)
                       │                          VAO(256² 网格) + ShaderProgram + DrawCommand
ocean store (Pinia)    │                          每帧 update(frameState): commandList.push(drawCommand)
  size ────每帧 uniform 回调──────────────────────► 平铺密度 = PATCH_SIZE / size
```

`OceanSurface` 是挂到 `viewer.scene.primitives` 的自定义图元。它的 `update(frameState)` 每帧把一个 `DrawCommand` 推入 `frameState.commandList`；Cesium 在主渲染阶段执行它，用顶点缓冲里的网格、移植的着色器、子项目 2 的位移/法线纹理和掩膜纹理画出海面。

### 几何与坐标

- **原点 / modelMatrix**：以 `(ORIGIN_LON=-122.5, ORIGIN_LAT=37.8, height=0)` 的 ECEF 笛卡尔坐标为原点，`Transforms.eastNorthUpToFixedFrame(origin)` 得到 ENU→ECEF 的 4×4 `modelMatrix`，作为图元的模型矩阵。
- **网格**：在本地 ENU 坐标（x=东, y=北, z=上）构建 `GEOMETRY_RESOLUTION`(256)² 顶点的平面网格，覆盖 `PATCH_SIZE`(6000m) 见方、以原点为中心（local x,y ∈ [-3000, 3000]，z=0）。每个顶点属性：`a_position`(vec3, ENU 米)、`a_uv`(vec2, 0..1)。索引为三角形列表（沿用原版 topLeft/bottomLeft/bottomRight + bottomRight/topRight/topLeft）。
- **位移轴映射**：位移图 `.rgb = (hX, h, hZ)`。映射到 ENU：东 `+x ← .r`、北 `+y ← .b`、上 `+z ← .g`。即 `displacementENU = vec3(disp.r, disp.b, disp.g)`。
- **平铺**：FFT 瓦片物理域为 store 的 `size`（默认 250m，周期）。顶点/片元用 `a_uv * (PATCH_SIZE / u_size)` 采样位移/法线纹理，配合 REPEAT wrap 无缝平铺约 `6000/250 = 24` 个瓦片，得到真实尺度海浪。`u_size` 每帧从 store 读取，size 滑块实时改平铺密度。
- **位移幅度**：平铺下位移值即真实米制，幅度 uniform `u_displacementScale` 默认 `1.0`（可调），不再用原版 `geometrySize/size` 的拉伸系数。

### 海陆掩膜数据管线

- **共享真相源** `src/cesium/ocean/oceanPatch.ts`：导出 `ORIGIN_LON`、`ORIGIN_LAT`、`PATCH_SIZE`、`GEOMETRY_RESOLUTION`、`MASK_RESOLUTION`(2048)。离线脚本和运行时都引用它，保证掩膜与网格像素级对齐。
- **离线预处理** `scripts/bake-ocean-mask.mjs`（Node，开发期一次性运行，非构建步骤）：
  1. 读取 `../ocean.geojson`（相对仓库的父目录 `d:/script/waves/`）。
  2. 对每个海洋多边形/环，用**平地近似**把顶点 (lon,lat) 转 patch 本地 UV：
     `east ≈ (lon - ORIGIN_LON) * cos(ORIGIN_LAT) * R * π/180`，
     `north ≈ (lat - ORIGIN_LAT) * R * π/180`（`R=6378137`），
     `uv = (east/PATCH_SIZE + 0.5, north/PATCH_SIZE + 0.5)`。6km 范围内平地近似误差可忽略。
  3. 把落在 [0,1]² 附近的多边形扫描线填充进 `MASK_RESOLUTION`² 位图（海洋=255，陆地=0），写出 `src/assets/sf-ocean-mask.png`，提交进仓库。
  4. 体积小（单通道 2048² PNG）。脚本只依赖 Node 内置 + 一个轻量 PNG 写出（如 `pngjs`，仅 devDependency）。
- **运行时**：`OceanSurface` 加载 `sf-ocean-mask.png` 解码为像素 → 上传为 `Cesium.Texture`（LINEAR 采样，海岸线获得约 1 像素柔边；CLAMP_TO_EDGE wrap）。运行时不解析 geojson。
- **备选（不采用）**：发布裁剪后的小 GeoJSON + 浏览器内 Canvas2D 现栅格化——逻辑更"活"，但要在脚本里做真多边形 bbox 裁剪保持资产小，运行时更重。本设计选烤 PNG。

### 着色器（移植 + 适配）

着色器源为纯字符串 `.ts` 文件，用 Cesium-modern GLSL（`in`/`out`、`texture()`、`out_FragColor`，无 `precision` 限定符，`czm_` 自动 uniform），与子项目 2 的着色器风格一致。

**`oceanSurface.vert.ts`**（移植 `OCEAN_VERTEX_SOURCE`）：
- 输入 `in vec3 a_position; in vec2 a_uv;`
- uniform：`u_displacementMap`、`u_size`、`u_displacementScale`、`u_patchSize`(常量也可内联)。
- `vec2 tileUv = a_uv * (u_patchSize / u_size);`
- `vec4 disp = texture(u_displacementMap, tileUv);`
- `vec3 posENU = a_position + vec3(disp.r, disp.b, disp.g) * u_displacementScale;`
- 输出 `gl_Position = czm_modelViewProjection * vec4(posENU, 1.0);`
- varying 传出：`v_uv`(= tileUv, 给法线平铺)、`v_maskUv`(= a_uv, 掩膜整张铺一次不平铺)、`v_posENU`(本地 ENU 位置, 给本地系光照)。

**`oceanSurface.frag.ts`**（移植 `OCEAN_FRAGMENT_SOURCE`）：
- uniform：`u_normalMap`、`u_maskMap`、`u_oceanColor`、`u_skyColor`、`u_sunDirection`(ENU 系固定向量)、`u_exposure`、`u_cameraPositionENU`。
- `vec3 normal = normalize(texture(u_normalMap, v_uv).rgb);`（法线在本地 ENU 系）
- **本地 ENU 系光照**（忠实原版数学）：`view = normalize(u_cameraPositionENU - v_posENU)`；`fresnel = 0.02 + 0.98 * pow(1 - dot(normal, view), 5)`；`sky = fresnel * u_skyColor`；`diffuse = clamp(dot(normal, normalize(u_sunDirection)), 0, 1)`；`water = (1 - fresnel) * u_oceanColor * u_skyColor * diffuse`；`color = hdr(sky + water, u_exposure)`。
  - `u_cameraPositionENU`：每帧用 `modelMatrix` 的逆把 `czm_viewerPositionWC`（ECEF）变换进本地 ENU，作为 uniform 传入。
- **掩膜**：`float m = texture(u_maskMap, v_maskUv).r;` → `out_FragColor = vec4(color, m);`（陆地 m≈0 全透明露出地球；海岸柔边由 m 渐变）。可选 `if (m < 0.01) discard;` 省混合。
- **调参**：`u_oceanColor` / `u_skyColor` / `u_exposure` 默认值在原版基础上调亮调暖以融入 Cesium 地球背景，具体值在实现/可视调试时定（实现计划中给初值并允许微调）。

**渲染状态 / pass**：`DrawCommand` 设 `pass = Pass.TRANSLUCENT`，开启 alpha 混合（陆地透明），深度测试开启（被地球地平线/地形正确遮挡），patch 贴在椭球面 height=0。

### 数据流与 store 接线

```
useOceanSurface(viewer, simulator)
  → new OceanSurface(viewer.scene, simulator)   // simulator 提供 displacement/normal getter
  → viewer.scene.primitives.add(surface)
  → 初始相机取景：camera.lookAt / flyTo 到 SF patch（一次性，便于看到效果）
  每帧 update(frameState) → commandList.push(drawCommand)
       drawCommand.uniformMap 回调：
         u_displacementMap = () => simulator.displacementTexture
         u_normalMap       = () => simulator.normalTexture
         u_size            = () => store.size           // size 滑块实时改平铺
         u_cameraPositionENU = () => 逆 modelMatrix * czm_viewerPositionWC
  onBeforeUnmount → primitives.remove(surface) + 销毁 VAO/ShaderProgram/maskTexture
```

- **单向数据流**：滑块改 `ocean` store；wind/choppiness 经子项目 2 的 `useOceanSimulator` watch 反映到位移/法线图；size 由本图元每帧读取影响平铺。store 是唯一真相源。
- **App.vue**：挂 `OceanSurface`（经 `useOceanSurface`）；`OceanDebugView` 降为可切换的开发期面板（沿用子项目 2 设计中"调试视图保留为开发工具"）。

### 子项目 2 的微改（服务于平铺）

`OceanSimulator` 中 `displacementTexture` / `normalTexture` 两张纹理的 sampler wrap 从 `CLAMP_TO_EDGE` 改为 `REPEAT`。FFT 输出本就周期，REPEAT 既无缝又更正确，是启用瓦片平铺的前提。这是本子项目唯一触碰子项目 2 的改动，仅 wrap 参数，改后 `npm run build` 须仍为 0、调试预览不退化。

## 文件结构

```
scripts/
└─ bake-ocean-mask.mjs                       # 离线：ocean.geojson → sf-ocean-mask.png

src/cesium/ocean/
├─ oceanPatch.ts                             # patch 配置常量（脚本+运行时共享真相源）
├─ OceanSurface.ts                           # 自定义 Primitive：VAO + ShaderProgram + DrawCommand
├─ shaders/
│  ├─ oceanSurface.vert.ts                   # 移植顶点着色器（位移 + ENU 平铺）
│  └─ oceanSurface.frag.ts                   # 移植片元着色器（法线光照 + 掩膜透明）
├─ cesium-internal.d.ts                      # 增补 ShaderProgram/DrawCommand/VertexArray 最小类型
└─ OceanSimulator.ts                         # 微改：displacement/normal 纹理 wrap → REPEAT

src/assets/
└─ sf-ocean-mask.png                         # 烤好的海陆掩膜（提交）

src/composables/
└─ useOceanSurface.ts                        # 挂载图元 + 相机取景 + 接 store + 生命周期

src/
├─ App.vue                                   # 接线：挂 OceanSurface；OceanDebugView 切换为开发面板
└─ cesium/README.md                          # 标注子项目 3 完成、子项目 4 衔接
```

**边界**：着色器源（纯字符串）／图元编排（`OceanSurface`）／几何与掩膜数据（`oceanPatch` + 烤 PNG 脚本）／Vue 接入（composable + App）四层分离，各自可独立理解。

## 错误处理

- **浮点能力不足**：子项目 2 的 `OceanSimulator` 构造即抛错，`simulator` 为 null；`useOceanSurface` 在 simulator 为 null 时不构造 `OceanSurface`，沿用现有降级文案，不黑屏。
- **掩膜资产加载失败**：`sf-ocean-mask.png` 加载/解码失败时，控制台警告并按"全海"降级（掩膜恒为 1，整片显示波浪），不崩溃。
- **资源创建失败**：VAO/ShaderProgram/纹理创建抛错时清理已分配资源后再抛出。
- **生命周期**：组件卸载必 `primitives.remove` 并销毁所有 GL 资源（延续子项目 1/2 纪律）。

## 测试与验证

沿用脚手架 + 子项目 2 的 build + 手动两道门，不引入单元测试框架。

1. `npm run build`（`vue-tsc -b` + `vite build`）exit 0，无类型错误（含新增 `cesium-internal.d.ts` 增强与图元/着色器接线）。
2. `npm run dev` 手动确认：
   - 旧金山湾区海岸只有**海洋区域出现流动的 FFT 波浪**，**陆地区域露出地球影像**（掩膜生效、海岸线对齐）。
   - 海面颜色/反光与 Cesium 地球背景协调（调参生效）。
   - 拖动 wind/choppiness/size 滑块，波浪**实时响应**（风向/陡峭度经位移图、size 改平铺密度）。
   - 相机拖拽/缩放正常，patch 被地平线正确遮挡。
   - 卸载组件无 `Too many active WebGL contexts` / 销毁报错。
3. 浮点不支持环境：确认显示降级提示而非崩溃。
4. 海面渲染为 GPU 行为，靠肉眼回归；可临时把片元输出改为可视化掩膜以核对海岸线对齐。

## 后续衔接（子项目 4）

子项目 4（相机聚焦 + 远景退化）将：

- 提供相机飞向/聚焦 SF patch 的交互（本子项目只做一次性初始取景）。
- 远景时退化波浪/网格细节或淡出 patch，控制开销。
- 可能让 patch 随相机移动并重新生成掩膜（本子项目 patch 固定，掩膜烤死）。
