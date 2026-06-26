# 子项目 4 设计 — 环境控制(太阳/时间 + 风向)

> 状态:设计已批准,待写实现计划。
> 前置:子项目 1(脚手架)、2(FFT 模拟器)、3(海面图元)均已完成并验证。

## 目标

给现有单 patch 海面加两组**环境控制**,均为小而独立的增强,且成果会原封不动带进后续的全球 LOD 海洋(子项目 5):

1. **太阳方向随时间变化、可调节** —— 绑 Cesium 时钟,用真实太阳;同时打开 Cesium 地球自身光照,昼夜/晨昏对整个场景一致生效。
2. **风向可调节** —— 把锁死 45° 的单风滑块,换成风向角 + 风速两个控件。

非目标(YAGNI):设置持久化(仅内存 store);手动太阳方位/仰角(本期只走时钟);把海洋光照搬到世界系(留给子项目 5 多 patch 时再评估)。

## 背景(当前状态)

- `ocean` store 现有 `windX`、`windY`、`choppiness`、`size`(`src/stores/ocean.ts`)。UI 的单 wind 滑块把 `windX = windY` 一起设,等于把风向锁死在 45°,只能改大小。
- `OceanSimulator` 消费的是风**向量**:`u_wind: () => new Cartesian2(this.windX, this.windY)`,并暴露 `setWind(x, y)`。所以方向本来就被仿真支持,只是 UI 没暴露。
- 海洋片元光照在 **patch 本地 ENU 系**完成(法线、视向、太阳都在 ENU),太阳是**固定** uniform `u_sunDirectionENU = (0.2, -0.4, 0.9)`,既不随时间也不在 store。
- `OceanSurface` 已在构造时算出 `modelMatrix = eastNorthUpToFixedFrame(patch 原点)`,并保存其逆用于把相机变换进 ENU(`cameraPositionENU()`)。
- 组件树(子项目 3 收尾后):`App.vue` → `<OceanScene v-if="viewer">`;`OceanScene` 的 setup 里调 `useOceanSimulator` + `useOceanSurface`,并渲染 `OceanDebugView`(含 FFT 纹理预览 + 控制滑块)。生命周期钩子在 `OceanScene` setup 注册,正常触发。

## 方案决策

太阳世界方向进 ENU 光照,采用**方案 B**:着色器里用官方自动 uniform `czm_lightDirectionWC` ×一个常量 `u_worldToEnu` 旋转。

- 否决方案 A(CPU 每帧算太阳 ENU 传 uniform):相机能用公开的 `scene.camera.positionWC`,但太阳世界方向要伸手进 Cesium 内部 `uniformState` 或自己算天文位置,不如直接用自动 uniform。
- 否决方案 C(海洋光照整体搬世界系):长期更"正"且对多 patch 友好,但现在是更大的着色器重构,而子项目 5 本就会重新审视光照系。
- 方案 B 改动最小、最稳:patch 固定 ⇒ world→ENU 旋转是常量,构造时算一次;开了 `enableLighting` 后地球和海洋用**同一个** `czm_lightDirectionWC`,太阳一致。

## 架构 / 组件

关注点拆分:**风**是波浪仿真输入(进 simulator),**太阳/时间**是光照(驱动 Cesium 时钟)。两者各自一个 store,职责单一。

### Store

**`ocean` store(修改)** —— `src/stores/ocean.ts`
- 删除 `windX`、`windY`;新增:
  - `windSpeed: number` —— 默认 `14.142`(≈ `sqrt(10² + 10²)`,等价当前 windX=windY=10)。
  - `windDirectionDeg: number` —— 0–360,默认 `45`。
- 保留 `choppiness`、`size` 不变。

**`environment` store(新增)** —— `src/stores/environment.ts`
- `timeOfDayHours: number` —— 0–24(可含小数),默认 `14`(下午,光照角度好看)。
- `sunAnimating: boolean` —— 默认 `false`。

### 太阳 + 时钟

**`useSunClock(viewer)` 新 composable** —— `src/composables/useSunClock.ts`,在 `OceanScene` 的 setup 中调用(活动实例存在,钩子正常注册/触发)。

- 初始化一次:
  - `viewer.scene.globe.enableLighting = true`。
  - 选一个固定基准日期(常量,例 `2026-06-21`,夏至,日弧明显),取该日 00:00 UTC 的 `JulianDate` 作为 `baseDate`。
  - 经度偏移:patch 在 `-122.5°`,当地太阳时 ≈ UTC + (经度/15) 小时 = UTC − 8.167h。为使滑块≈当地太阳时(12≈正午高日),`currentTime = baseDate + (timeOfDayHours − longitudeOffsetHours)`,其中 `longitudeOffsetHours = ORIGIN_LON / 15`(= −8.167)。换言之 `utcHours = timeOfDayHours − ORIGIN_LON/15`。`ORIGIN_LON` 从 `oceanPatch.ts` 导入,保持单一真相源。
- `watch(timeOfDayHours)` → 设 `clock.currentTime = JulianDate.addHours(baseDate, utcHours)`。仅当**非动画**(或与回写值不同,见下方 guard)时写,避免与动画回写打架。
- `watch(sunAnimating)`:
  - `clock.shouldAnimate = sunAnimating`。
  - 开启时设 `clock.multiplier`(例 `600`,即 1 实时秒 = 10 模拟分钟,一天约 144s 走完)与 `clock.clockRange = ClockRange.LOOP_STOP`、`clock.startTime/stopTime` 框住基准日一整天,使其循环。
- 动画回写:注册 `clock.onTick` 监听;当 `sunAnimating` 为真时,把 `clock.currentTime` 反算回 `timeOfDayHours`(`= utcHoursOfCurrentTime + ORIGIN_LON/15`,对 24 取模)写回 store,使滑块跟随。用一个 `syncingFromClock` 标志位包裹这次写,避免触发上面的 `watch(timeOfDayHours)` 形成反馈环。
- 清理:`onBeforeUnmount` 移除 `onTick` 监听、停止动画(`shouldAnimate = false`),`enableLighting` 是否复位可不处理(整页卸载时 viewer 一并销毁)。停 watch。

**`OceanSurface.ts`(修改)**
- 构造时算 `worldToEnu: Matrix3 = transpose(getMatrix3(modelMatrix))`(`eastNorthUpToFixedFrame` 无缩放,旋转正交 ⇒ 转置即逆)。保存为字段。
- 删除 `sunDirection` 字段与 `u_sunDirectionENU` uniform。
- `uniformMap` 增 `u_worldToEnu: () => this.worldToEnu`(返回同一个 Matrix3 引用,无每帧分配)。

**片元着色器** —— `src/cesium/ocean/shaders/oceanSurface.frag.ts`
- 删 `uniform vec3 u_sunDirectionENU;`,加 `uniform mat3 u_worldToEnu;`。
- 计算 `vec3 sunENU = normalize(u_worldToEnu * czm_lightDirectionWC);`(`czm_lightDirectionWC` 为 Cesium 自动 uniform,指向光源方向,适用于 `dot(normal, sunENU)`)。
- 原 `u_sunDirectionENU` 的两处用法(`diffuse = clamp(dot(normal, normalize(u_sunDirectionENU)), 0, 1)` 等)改用 `sunENU`(已归一化,可去掉内层 normalize)。

### 风

**`useOceanSimulator.ts`(修改)** —— `src/composables/useOceanSimulator.ts`
- 初始 seed 与 watch 从 `windX/windY` 改为 `windSpeed/windDirectionDeg`,换算后调 `setWind`:
  ```ts
  const rad = (windDirectionDeg * Math.PI) / 180;
  sim.setWind(windSpeed * Math.cos(rad), windSpeed * Math.sin(rad));
  ```
- watch 依赖数组改为 `[windSpeed, windDirectionDeg, size, choppiness]`。`setSize`、`setChoppiness` 不变。

### UI

**`OceanDebugView.vue`(修改)**
- 把当前单 wind 滑块替换为两个绑定 `ocean` store 的控件:**风向**(0–360°,step 例 5)、**风速**(例 0–30)。
- 新增绑定 `environment` store 的:**time-of-day 滑块**(0–24,step 例 0.1)、**play/pause 开关**(checkbox 或按钮,绑 `sunAnimating`)。
- choppiness、size 滑块与 FFT 纹理预览保留不变。
- 通过 `storeToRefs` 取两个 store 的状态(已用 Pinia)。

**`OceanScene.vue`(修改)**
- setup 中调 `useSunClock(props.viewer)`(在 `useOceanSimulator`/`useOceanSurface` 之后即可,彼此独立)。

## 数据流

```
时间滑块/play  ──► environment store ──► useSunClock ──► viewer.clock / globe.enableLighting
                                                            │
                                              czm_lightDirectionWC(自动 uniform)
                                                            │
风向/风速滑块 ──► ocean store ──► useOceanSimulator ──► simulator.setWind(x,y) ──► 位移/法线纹理
                                                            │                          │
                                            OceanSurface 片元: sunENU = worldToEnu·光向  ◄┘
                                                            ▼
                                                      海面光照 + 高光随太阳/风变化
```

## 错误处理

极少:Cesium 时钟与 `enableLighting` 稳健;`czm_lightDirectionWC` 是标准自动 uniform。唯一需要防的是**时钟读回的反馈环**(动画 onTick 写 `timeOfDayHours` 又触发 watch 再写时钟)——用 `syncingFromClock` 标志位隔离。无降级路径需求。

## 测试 / 验证

沿用前序两道门(本项目无单测框架,系脚手架决定):
1. `npm run build` 退出 0(`vue-tsc -b && vite build`,类型检查 + 打包)。
2. `npm run dev` 人工肉眼:
   - 拖 time-of-day 滑块 → 太阳移动:海面镜面高光位置随之变,且地球昼夜/晨昏线随之移动(`enableLighting` 生效)。
   - play 开关 → 时钟动画日出→日落循环,且 time 滑块自动跟随(无反馈抖动)。
   - 风向滑块 → 波浪传播方向旋转;风速滑块 → 波浪尺度变化。
   - choppiness、size 仍正常;debug 预览仍更新;console 无报错。
   - 卸载/HMR 无 WebGL 泄漏。

无单元测试(沿用脚手架决定)。

## 文件结构

```
src/stores/ocean.ts                            # 改:windX/windY -> windSpeed + windDirectionDeg
src/stores/environment.ts                      # 新:timeOfDayHours, sunAnimating
src/composables/useSunClock.ts                 # 新:globe 光照 + 时钟<->store 双向同步
src/composables/useOceanSimulator.ts           # 改:风向/风速 -> setWind(x,y)
src/cesium/ocean/OceanSurface.ts               # 改:u_worldToEnu(常量旋转),删固定太阳
src/cesium/ocean/shaders/oceanSurface.frag.ts  # 改:sunENU = worldToEnu * czm_lightDirectionWC
src/components/OceanDebugView.vue              # 改:风向+风速、time 滑块、play 开关
src/components/OceanScene.vue                  # 改:挂 useSunClock
src/cesium/README.md                           # 改:标 SP4 完成
```

## 与子项目 5 的衔接

本期成果全部前向兼容全球 LOD 海洋:`environment` store 与 `useSunClock` 与 patch 无关,可直接复用;风速/风向是全局波浪参数,所有 patch/tile 共享;唯一 patch 相关的是 `OceanSurface` 里那个常量 `u_worldToEnu`——子项目 5 若多 patch 各有 ENU 系,会促使把海洋光照搬到世界系(届时的方案 C),`czm_lightDirectionWC` 的接入方式仍然适用。
