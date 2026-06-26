# 子项目 5b-1 设计 — 全球海洋四叉树 LOD

> 状态:设计已批准,待写实现计划。
> 前置:SP1–4、SP5a 已完成。SP5 拆为 SP5a(全球海洋壳,已完成)+ SP5b;SP5b 再拆为 **SP5b-1(本文:四叉树 LOD 平铺,平色)** + SP5b-2(近表面 FFT 细浪 + 统一 SF patch)。

## 目标

把 SP5a 的**单一固定 cube-sphere 网格**换成**每立方体面一棵四叉树**的 LOD tile 系统:相机从轨道连续拉到表面时,海面自适应细分——远处粗、近处密,**始终平滑、无大面片、无裂缝**,帧率顺(正常 GPU 60fps)。本里程碑仍是**平色**(复用 SP5a 的世界系着色 + 全球掩膜),**不含波浪**(留给 SP5b-2)。

非目标(留给 SP5b-2):近表面 FFT 顶点位移细浪;far(平)↔near(浪)过渡;统一/移除独立 SF `OceanSurface`;geomorphing(平色下 LOD 切换几乎不可见,延后到位移波浪真正会"跳"时再做)。

## 背景

- SP5a 的 `GlobalOcean`:单个 cube-sphere VertexArray(6 面 ×128² 顶点,ECEF),`modelMatrix=单位阵`,世界系着色(`globalOcean.vert/frag`),全球等距圆柱掩膜(`u_maskMap`,测地经纬采样 discard 陆地),太阳 `czm_lightDirectionWC`。常量在 `globalOceanConfig.ts`(`CUBE_FACE_RESOLUTION/MASK_WIDTH/MASK_HEIGHT/SEA_LEVEL_OFFSET/A_OVER_B_SQ`)。
- `cesium-internal.d.ts` 已声明 `DrawCommand/ShaderProgram/VertexArray/Buffer/RenderState/Pass/BufferUsage`(verified cesium@1.142)。
- 公开可用且本设计依赖的 Cesium API(已核对):`BoundingSphere`(`fromVertices(positions,center?,stride?,result?)`)、`Occluder(occluderBS, cameraPosition)` 含 `isBoundingSphereVisible`、`PerspectiveFrustum.computeCullingVolume(pos,dir,up)` 与 `.fovy`、`CullingVolume.computeVisibility(bs):Intersect`、`Intersect.OUTSIDE`、`Camera.positionWC/directionWC/upWC`、`Scene.drawingBufferHeight`、`Cartesian3.fromRadians`。

## 方案决策(已定)

- **LOD = 每立方体面一棵四叉树(方案 A)**:6 个根 tile = SP5a 的 6 个面(SP5a 即"全是 0 层"的退化情形)。接续 SP5a、复用着色/掩膜/世界系光照,行星 LOD 标准做法。否决 clipmap(相机居中、绕球与地平线别扭、不复用 cube-sphere)与复用 Cesium QuadtreePrimitive(内部 API、不为自定义表面设计)。
- **裂缝 = 裙边(skirt)**:相邻 LOD 不同的 T 型缝用裙边填,简单稳健;否决精确边缝缝合(复杂)。
- **替换** SP5a 单 mesh `GlobalOcean` 为四叉树管理器,复用 shader/mask(`GlobalOcean` 类名与 `useGlobalOcean` 保留)。
- **力度 = 平滑优先 / 60fps**:`SSE_PIXEL_THRESHOLD=3`、`TILE_RESOLUTION=32`、`MAX_LOD_LEVEL=18`。

## 架构 / 组件

### `oceanTile.ts`(新)—— 纯 tile 几何

立方体面定义(从 SP5a 移来共享):6 个 `{forward,right,up}`。导出:

- `tileKey(face, level, i, j): string` → ``${face}-${level}-${i}-${j}``。
- `buildTileGeometry(face, level, i, j): { positions: Float32Array; indices: Uint32Array; boundingSphere: BoundingSphere; geometricError: number }`:
  - 子范围:`tiles=2**level`;`cell=2/tiles`;`s0=-1+i*cell, s1=s0+cell`;`t0=-1+j*cell, t1=t0+cell`。
  - 主网格 `N=TILE_RESOLUTION` 顶点/边:对 (a,b),`s=s0+(a/(N-1))*(s1-s0)`、`t=t0+(b/(N-1))*(t1-t0)`;`dir=normalize(forward+s*right+t*up)`;`lon=atan2(dir.y,dir.x)`、`lat=atan2(A_OVER_B_SQ*dir.z, hypot(dir.x,dir.y))`;`Cartesian3.fromRadians(lon,lat,SEA_LEVEL_OFFSET)`→ECEF。
  - **裙边**:在主网格之外加一圈(四边)顶点 = 对应边缘顶点沿 **地心方向**(`-normalize(pos)`)下沉 `skirtHeight`,并加桥接三角形把边缘环与裙边环连起来。`skirtHeight = SKIRT_FRACTION * tileWorldEdgeLength`(`tileWorldEdgeLength` ≈ 两个对角主网格角点距离 / √2;`SKIRT_FRACTION≈0.05`,可调)。海面不透明,裙边只为填缝。
  - `boundingSphere = BoundingSphere.fromVertices(positions, undefined, 3)`(含裙边顶点,半径略大,保守)。
  - `geometricError = (tileArc/(N-1))**2 / (8 * EARTH_RADIUS)`,其中 `tileArc ≈ tileWorldEdgeLength`(单格弦弧垂,驱动"平滑曲率")。
  - `EARTH_RADIUS` 从 `globalOceanConfig.ts` 取(SP5a 已有近似;若无则新增 `EARTH_RADIUS=6378137`)。
- 索引 32 位(`Uint32Array`,`IndexDatatype.UNSIGNED_INT`):tile 顶点含裙边远小于 65536,但与 SP5a/管理器统一用 32 位省心。

### `GlobalOcean.ts`(重构)—— 四叉树管理器

- 持有:`scene`、`shaderProgram`、`maskTexture`(+占位/异步加载,同 SP5a)、`renderState`、颜色 uniform 字段(同 SP5a)、`debugMode:boolean`、`frameNumber`、`tiles: Map<string, TileResource>`、`visibleTileCount`。
  - `TileResource = { vertexArray: VertexArray; indexCount: number; boundingSphere: BoundingSphere; geometricError: number; command: DrawCommand; tileColor: Cartesian3; lastUsedFrame: number }`。
- `update(frameState)`:
  1. `frameNumber++`;`visibleTileCount=0`;清空本帧命令收集。
  2. 取相机量:`cam=scene.camera`;`cullingVolume = cam.frustum.computeCullingVolume(cam.positionWC, cam.directionWC, cam.upWC)`;`fovy = cam.frustum.fovy ?? 1.0`;`vh = scene.drawingBufferHeight`;`occluder = new Occluder(EARTH_OCCLUDER_BS, cam.positionWC)`(`EARTH_OCCLUDER_BS = BoundingSphere(原点, OCCLUDER_RADIUS=6356752.3142)`,复用一个实例、每帧更新 `cameraPosition`)。
  3. 对 6 个根 `selectTile(face,0,0,0)` 递归(见下),把出叶 tile 的命令 push 进 `frameState.commandList`。
  4. LRU 淘汰:若 `tiles.size > TILE_CACHE_BUDGET`,按 `lastUsedFrame` 升序销毁多余 tile 的 GL 资源并从 Map 删除。
- `selectTile(face, level, i, j)`:
  - 取/建 `TileResource`(缓存命中则复用)。**避免给被剔除的 tile 也建 VAO**:把 `boundingSphere`+`geometricError` 做成**轻量**路径 `buildTileBounds(face,level,i,j)`(不建 VAO),剔除/SSE 用它;只有"出叶要渲染"时才 `ensureTileGeometry(...)` 建 VAO/DrawCommand 存入 Map。`buildTileBounds` 必须给**保守**包围球:用 9 个采样点(4 角 + 4 边中点 + 中心,均落到椭球面)`BoundingSphere.fromPoints(...)`,再把半径**加上 `skirtHeight`**(裙边向内)与一点裕量,确保包住曲率凸起与裙边。`geometricError` 在轻量与完整路径用同一公式(只依赖 level/tileArc,不依赖已建顶点),两路一致。
  - 剔除:`cullingVolume.computeVisibility(bs)===Intersect.OUTSIDE` 或 `occluder.isBoundingSphereVisible(bs)===false` → return(不渲染、不递归)。
  - `dist = max(0, Cartesian3.distance(cam.positionWC, bs.center) - bs.radius)`;`errorPx = dist>0 ? geometricError * vh / (2*dist*tan(fovy/2)) : Infinity`。
  - 若 `errorPx <= SSE_PIXEL_THRESHOLD || level >= MAX_LOD_LEVEL` → `emit`(ensureTileGeometry、`lastUsedFrame=frameNumber`、`visibleTileCount++`、push command);否则递归 4 子 `(level+1, 2i+{0,1}, 2j+{0,1})`。
- `setDebugMode(b)`、`get visibleTileCount`。
- `destroy()`:销毁所有 `tiles` 的 VAO、shaderProgram、maskTexture;幂等。

每个 tile 的 DrawCommand:`modelMatrix=单位阵`、`pass=Pass.OPAQUE`、`renderState`(depthTest 开、depthMask 开、cull 关——同 SP5a)、`uniformMap` 含 SP5a 的 `u_oceanColor/u_skyColor/u_exposure/u_maskMap` + 调试用 `u_debugMode:()=>this.debugMode?1:0`、`u_tileColor:()=>res.tileColor`。`tileColor` 按 level 取(如 HSV/查表,相邻层差异明显)。

### 着色器

- `globalOcean.vert`:不变。
- `globalOcean.frag`:开头加
  ```
  uniform float u_debugMode;
  uniform vec3 u_tileColor;
  ...
  // 在 mask discard 之后:
  if (u_debugMode > 0.5) { out_FragColor = vec4(u_tileColor, 1.0); return; }
  ```
  其余 SP5a 着色不变。

### 调试可视化接线

- `OceanDebugView.vue`:加 **LOD debug** 勾选框(本地 ref)+ 显示**可见 tile 数**;props 增 `globalOcean: GlobalOcean | null`;勾选 `watch` → `globalOcean.setDebugMode(...)`;`postRender` 里读 `globalOcean.visibleTileCount` 更新显示。
- `OceanScene.vue`:`const { globalOcean } = useGlobalOcean(props.viewer)`,把 `globalOcean` 作为 prop 传给 `OceanDebugView`。

## 常量(`globalOceanConfig.ts` 增补)

`TILE_RESOLUTION = 32`、`SSE_PIXEL_THRESHOLD = 3.0`、`MAX_LOD_LEVEL = 18`、`TILE_CACHE_BUDGET = 600`、`SKIRT_FRACTION = 0.05`、`OCCLUDER_RADIUS = 6356752.3142`、`EARTH_RADIUS = 6378137`(若尚无)。cube-sphere 常量保留(`CUBE_FACE_RESOLUTION` 可保留供参考但管理器改用 `TILE_RESOLUTION`)。

## 数据流

```
相机移动 → GlobalOcean.update(frameState):
  每帧 6 根四叉树遍历 → 剔除(视锥+地平线) → SSE 决定细分/出叶
    → 出叶: 懒建 tile 几何(缓存) → push DrawCommand
  → LRU 淘汰超预算 tile
掩膜(全球等距圆柱)+ 太阳(czm_lightDirectionWC)同 SP5a,不变
LOD debug 勾选 → setDebugMode → 各 tile frag 输出层级色
```

## 错误处理

- 掩膜加载失败 → 占位全白 + warn(同 SP5a)。
- `MAX_LOD_LEVEL` 防无限递归;`fovy` 取 `?? 1.0` 防 undefined;`dist===0`(相机贴面)→ errorPx=Infinity 强制细分到 maxLevel。
- LRU 淘汰、`destroy` 安全释放所有 GL 资源(VAO 级联缓冲、shader、mask)。
- tile 几何为纯计算,不会失败。

## 测试 / 验证

本项目无单测框架(脚手架决定),两道门:
1. `npm run build` 退出 0(`vue-tsc -b && vite build`)。
2. `npm run dev` 人工肉眼:
   - 轨道视角与 SP5a 一致(蓝色、光照、掩膜到海岸线),无回归。
   - 从轨道连续拉到海面:海面**始终平滑、无大面片/faceting、无裂缝或空洞**,帧率顺。
   - 开 **LOD debug**:近处 tile 明显细分、远处粗;**可见 tile 数**随拉近增多、拉远减少;tile 边界随相机移动而更新。
   - 与 SF 细节 patch 共存(SF 仍有浪)。
   - console 无报错;HMR 反复重载无 "Too many active WebGL contexts"(缓存被 destroy 释放)。

无单元测试(沿用脚手架决定)。

## 文件结构

```
src/cesium/ocean/globalOceanConfig.ts          # 改:+ LOD/裙边/遮挡/地球半径常量
src/cesium/ocean/oceanTile.ts                  # 新:tile 几何+裙边+包围球+geometricError(+cube 数学)
src/cesium/ocean/GlobalOcean.ts                # 重构:单 mesh → 四叉树管理器(缓存/遍历/剔除/SSE/LRU/调试)
src/cesium/ocean/shaders/globalOcean.frag.ts   # 改:+ 调试层级着色分支
src/composables/useGlobalOcean.ts              # (基本不变;返回 globalOcean 已有)
src/components/OceanScene.vue                   # 改:把 globalOcean 传给 OceanDebugView
src/components/OceanDebugView.vue               # 改:LOD debug 勾选 + 可见 tile 数
src/cesium/README.md                            # 改:标 SP5b-1 完成
```

## 与 SP5b-2 的衔接

四叉树/tile/剔除/缓存原样复用;SP5b-2 在"出叶且 tile 足够近/小"(按 level 或 boundingSphere 距离阈值)的 tile 上:① 顶点着色器引入 SP2 simulator 的位移纹理(按 tile 的经纬→FFT 域 uv 平铺),② 法线用 FFT normal,③ 处理 far(平)↔near(浪)过渡与 geomorphing 防跳,④ 移除独立 SF `OceanSurface`。掩膜在近表面若 5km/texel 偏粗,SP5b-2 可换更高分辨率或矢量/SDF。debug 层级色与 tile 数显示继续用于验证。
