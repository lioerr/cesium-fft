# 子项目 5a 设计 — 全球海洋壳

> 状态:设计已批准,待写实现计划。
> 前置:子项目 1–4 均已完成。SP5(全球 LOD 海洋)已拆为 **SP5a(本文:全球海洋壳)** + SP5b(LOD 金字塔 + 近表面 FFT 细浪)。
> 目标视角:轨道→表面连续缩放(SP5 整体);本里程碑只交付**轨道/远景**那一层。

## 目标

用一层覆盖整个 WGS84 椭球的 **cube-sphere 海洋壳**,从轨道看到有光照、被海岸线掩膜的蓝色全球海洋:

- 覆盖:cube-sphere 网格铺满椭球海平面。
- 掩膜:一张离线烤的**全球等距圆柱(equirectangular)海陆掩膜**,陆地 `discard`(露出地球影像)。
- 着色:**世界系**光照(Fresnel + 深海蓝 + 太阳高光),太阳复用 SP4 的 `czm_lightDirectionWC`,随时间滑块变化。
- 与现有 SF 细节 patch **共存**(壳是全球底,patch 提供 SF 近景细浪)。

非目标(留给 SP5b):屏幕空间误差 LOD / 四叉树细分;近表面 FFT 顶点位移细浪;近表面网格 faceting 的解决;统一/替换 SF patch。

非目标(YAGNI):海水深浅分色(无测深数据);海浪动画(轨道下亚像素);持久化设置。

## 背景

- SP3 的 `OceanSurface` 是一块固定 6km ENU 平面 patch:自定义 DrawCommand(VertexArray + ShaderProgram + DrawCommand + 掩膜纹理 + 异步加载),ENU 本地光照。`cesium-internal.d.ts` 已声明 `DrawCommand`/`ShaderProgram`/`VertexArray`/`Buffer`/`RenderState`/`Pass`/`BufferUsage`(verified against cesium@1.142)。
- SP4 已把海洋光照的太阳改为 `czm_lightDirectionWC`,并开了 `scene.globe.enableLighting`。
- 资产:`ocean.geojson`(18MB,单个大 Ocean MultiPolygon,内陆湖是其外的空洞,故"海"= 在 ocean 多边形内 —— 正确排除里海/五大湖)。
- 组件树:`App.vue` → `<OceanScene v-if="viewer">`;`OceanScene` setup 调 `useOceanSimulator`/`useOceanSurface`/`useSunClock`,渲染 `OceanDebugView`。生命周期钩子在 OceanScene setup 注册,正常触发。

## 方案决策(已定)

- **几何 = cube-sphere(方案 A)**:无极点奇异、三角形较均匀,且每个面在 SP5b 直接细分为四叉树(SP5a 即"每面 1 个根 tile"的退化情形,增量、不作废)。否决经纬球(极点 pinch)、屏幕空间解析壳(到 SP5b 作废,不连续)。
- **掩膜源 = `ocean.geojson`**(海在多边形内),与 SP3 一致,正确排除内陆湖。
- **z 共存 = 海平面 +2m 微偏移**:从轨道亚像素、近表面被米级波浪淹没;深度测试开,地形/地平线正确遮挡。否决禁用地球面(仍需陆地影像)。
- **着色 = 世界系**:多 tile 跨全球,不能用单 patch 的 ENU 系(这是 SP3/SP4 里推迟的"方案 C"),现在落地。

## 架构 / 组件

### `GlobalOcean`(新自定义图元)—— `src/cesium/ocean/GlobalOcean.ts`

结构对照 `OceanSurface`,但:几何是 cube-sphere 壳;顶点为 ECEF 世界坐标;`modelMatrix = Matrix4.IDENTITY`;无 simulator;掩膜为全球等距圆柱纹理。复用 `cesium-internal.d.ts` 现有渲染器声明(无需新增类型)。

- 构造:建 cube-sphere VertexArray(仅 position),建 ShaderProgram,建掩膜 1×1 白占位 + 异步加载全球掩膜,建 DrawCommand(OPAQUE pass)。
- `update(frameState)`:推 DrawCommand。
- `destroy()`:销毁 VertexArray(级联缓冲)、ShaderProgram、掩膜纹理;幂等 `destroyed` 守卫。
- `isDestroyed()`。

### 几何生成(cube-sphere)

常量(`src/cesium/ocean/globalOcean.ts`):`CUBE_FACE_RESOLUTION = 128`(每面顶点数/边)、`MASK_WIDTH = 8192`、`MASK_HEIGHT = 4096`、`SEA_LEVEL_OFFSET = 2.0`(米)、`A_OVER_B_SQ`(WGS84,≈ `(6378137 / 6356752.314245)² = 1.006739497`)。脚本与运行时共享此文件(单一真相源)。

- 6 个面方向(±X/±Y/±Z),每面 N=`CUBE_FACE_RESOLUTION` 顶点/边:对 (i,j),`s = i/(N-1)*2-1`、`t = j/(N-1)*2-1`,构造该面的立方体点(把 (s,t,±1) 按面排到三维),`dir = normalize(cubePoint)`。
- `dir` → 经纬:`lon = atan2(dir.y, dir.x)`,`lat = atan2(A_OVER_B_SQ * dir.z, sqrt(dir.x²+dir.y²))`(测地纬度,与掩膜采样口径一致)。
- 顶点位置 `Cartesian3.fromRadians(lon, lat, SEA_LEVEL_OFFSET)`(落到椭球面 +2m)。存为 Float32Array(ECEF)。
- 索引:每面 (N-1)² 网格两三角;6 面拼接,顶点偏移 `face * N²`。顶点数 6·N² = 6·128² = 98304 < 65536? 否,超 16 位 → **索引用 UNSIGNED_INT(Uint32Array)**(SP3 同款,`IndexDatatype.UNSIGNED_INT`)。
- 顶点属性仅 `a_position`(vec3,location 0)。

> 注:相邻立方体面在共享棱上的顶点不重合(各自独立),会有极细缝;OPAQUE + 深度下基本不可见,且 SP5b 重做细分。SP5a 接受。

### 掩膜:全球等距圆柱

**离线脚本** `scripts/bake-global-ocean-mask.mjs`(Node + pngjs + tsx,沿用 SP3 工具链):
- 读 `../../ocean.geojson`,导入 `globalOcean.ts` 的 `MASK_WIDTH/MASK_HEIGHT`(单一真相源)。
- 经纬 → 像素:`px = (lon + 180)/360 * W`;`py = (90 - lat)/180 * H`(north-up,row 0 = 北)。lon/lat 直接取 geojson 的地理经纬(度)。
- **行桶扫描线填充**(性能):遍历每个 polygon 的每条边,只把交点写入其 y 跨度覆盖的行桶;再对每行按偶奇规则在交点对之间填海=255。避免 `H × 全部边` 的暴力(8192×4096 + 全球海岸线边数,暴力会几分钟级)。
- 输出 `src/assets/global-ocean-mask.png`(RGBA,海白陆黑,提交)。
- 烘焙后**程序化 sanity**:统计白/黑像素比 ≈ 海 71% / 陆 29%(等距圆柱按面积会偏,允许范围宽);若近 100% 单色则映射错,报错。

**运行时**(GlobalOcean):
- `import maskUrl from '../../assets/global-ocean-mask.png'`;`Image` 加载 → Canvas2D 解码 ImageData(row 0 = 北)→ **竖翻**成 GL 底朝上(GL v=0 在南)→ 上传 Texture(RGBA UNSIGNED_BYTE;sampler:LINEAR,`wrapS = REPEAT`(经度环绕)、`wrapT = CLAMP_TO_EDGE`(纬度))。`destroyed` 守卫 + onerror 警告(降级:保留 1×1 白占位 = 全海)。
- 片元采样:由世界坐标反算
  - `lon = atan(pos.y, pos.x)`;`p = sqrt(pos.x*pos.x + pos.y*pos.y)`;`lat = atan(A_OVER_B_SQ * pos.z, p)`;
  - `u = (lon + PI) / (2.0*PI)`;`v = (lat + PI*0.5) / PI`(与竖翻后 GL 底=南一致);
  - `if (texture(u_maskMap, vec2(u,v)).r < 0.5) discard;`。

> 对齐验证点:海岸线应与地球影像海岸线吻合;若整体东西镜像或南北翻转,检查 u 的经度方向 / v 的翻转一处。等距圆柱 + 测地纬度下应吻合(留人工验证)。

### 着色(世界系)—— `globalOcean.frag.ts`

- 输入 `in vec3 v_worldPos;`(ECEF)。uniform:`u_maskMap`、`u_oceanColor`、`u_skyColor`、`u_exposure`(常量字段,非每帧分配);自动 uniform `czm_viewerPositionWC`、`czm_lightDirectionWC`。
- `vec3 normal = normalize(v_worldPos);`(球面法线,扁率对光照可忽略)。
- `vec3 view = normalize(czm_viewerPositionWC - v_worldPos);`
- `float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);`
- `vec3 sun = normalize(czm_lightDirectionWC);`
- 漫反射 `float ndl = clamp(dot(normal, sun), 0.0, 1.0);`
- 高光(粗糙度展宽)`vec3 h = normalize(view + sun); float spec = pow(max(dot(normal, h), 0.0), 200.0) * ndl;`
- 颜色 `vec3 color = mix(u_oceanColor * (0.3 + 0.7*ndl), u_skyColor, fresnel) + vec3(spec);`,`color = 1.0 - exp(-color * u_exposure);`(HDR)。
- 掩膜 discard 见上;`out_FragColor = vec4(color, 1.0);`(不透明)。
- 参数(`u_oceanColor` 深海蓝、`u_skyColor`、`u_exposure`、高光指数)为起始值,人工微调。GLSL 风格同前(无 `#version`、`in/out`、`texture()`、`out_FragColor`、`czm_` 自动 uniform)。

### 顶点着色器 —— `globalOcean.vert.ts`

```
in vec3 a_position;          // ECEF 世界坐标(已在海平面 +2m)
out vec3 v_worldPos;
void main() {
  v_worldPos = a_position;
  gl_Position = czm_modelViewProjection * vec4(a_position, 1.0);  // model = 单位阵
}
```

### 渲染状态 / pass

`RenderState.fromCache({ depthTest:{enabled:true}, depthMask:true, cull:{enabled:true, face: BACK} })`;`pass = Pass.OPAQUE`;`primitiveType = TRIANGLES`;`count = 索引数`;`modelMatrix = Matrix4.IDENTITY`。(cull BACK:球外侧观察剔除内向面;`CullFace.BACK` 来自 Cesium。)

### 生命周期 / 数据流

- `useGlobalOcean(viewer)`(`src/composables/useGlobalOcean.ts`):`new GlobalOcean(viewer.scene)` → `scene.primitives.add` → `onBeforeUnmount` 移除 + destroy。无 store 接线(太阳经 SP4 `useSunClock` → `czm_lightDirectionWC` 自动)。
- `OceanScene.vue`:setup 中 `useGlobalOcean(props.viewer)`(与其它 composable 独立,顺序无关)。
- 模型矩阵单位阵 + 世界坐标顶点 → `czm_modelViewProjection` 直接用世界系。simulator 的 compute commands 与本图元无关(本图元不读位移纹理)。

## 错误处理

- 掩膜加载失败 → `console.error` + 保留 1×1 白占位(全海降级,不黑屏),同 SP3。
- 无浮点纹理依赖(掩膜 UNSIGNED_BYTE),稳健。
- GL 资源在 destroy 释放(VertexArray 级联缓冲、ShaderProgram、掩膜纹理)。

## 测试 / 验证

本项目无单测框架(脚手架决定),两道门:
1. `npm run build` 退出 0(`vue-tsc -b && vite build`)。
2. 烤掩膜:`npx tsx scripts/bake-global-ocean-mask.mjs` 成功,程序化 sanity 海/陆比例合理(各 > 10%,非单色)。
3. `npm run dev` 人工肉眼:
   - 轨道视角:全球海洋为有光照的蓝色,掩膜到海岸线(陆地露出地球影像);海岸线与影像吻合、不镜像/翻转。
   - 太阳高光位置随 SP4 的 Time 滑块移动;开 Animate sun 时高光扫过。
   - 与 SF 细节 patch 共存:拉近到 SF 仍见细浪(两层在 SF 重叠,SP5a 已知、SP5b 解决)。
   - 海面无 z-fight 闪烁;地平线/地形正确遮挡;console 无报错;HMR 无 WebGL 泄漏。

无单元测试(沿用脚手架决定)。

## 文件结构

```
scripts/bake-global-ocean-mask.mjs              # 新:ocean.geojson -> 等距圆柱全球掩膜 png(行桶扫描线)
src/assets/global-ocean-mask.png                # 新:烤好的全球掩膜(提交)
src/cesium/ocean/globalOcean.ts                 # 新:常量(脚本+运行时共享):CUBE_FACE_RESOLUTION/MASK_WIDTH/MASK_HEIGHT/SEA_LEVEL_OFFSET/A_OVER_B_SQ
src/cesium/ocean/GlobalOcean.ts                 # 新:cube-sphere 壳自定义图元
src/cesium/ocean/shaders/globalOcean.vert.ts    # 新
src/cesium/ocean/shaders/globalOcean.frag.ts    # 新
src/composables/useGlobalOcean.ts               # 新:挂载/生命周期
src/components/OceanScene.vue                    # 改:挂 useGlobalOcean
src/cesium/README.md                            # 改:标 SP5a 完成
```

## 与 SP5b 的衔接

cube-sphere 的每个面在 SP5b 细分为四叉树 tile(SP5a 即每面单根 tile);世界系着色与掩膜采样原样复用;SP5b 在近相机 tile 引入 SP2 的 FFT 顶点位移(把"SF patch"泛化到全球近表面),并以屏幕空间误差驱动 tile 细分/裁剪,届时统一/替换独立的 SF `OceanSurface`。等距圆柱掩膜在近表面若分辨率不足,SP5b 可换更高分辨率或矢量/SDF 海岸线。
