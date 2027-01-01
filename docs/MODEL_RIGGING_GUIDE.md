# Live2D 建模全参数参考、避坑指南与正版素材提取路线

> **合规声明**：本文档**仅提供纯数值参数、通用建模方法与开源工具链索引**，不包含任何游戏美术资源、贴图、模型二进制（`.moc3`）、工程文件（`.zipzi` / `.cmo3`）或厂商密钥。请务必支持正版游戏，仅在合法持有且许可允许的个人范围内处理自己的本地文件，切勿公开再分发受版权保护的游戏资产或密钥。

本文整理了 Amadeus Desktop 适配 39 槽常规姿态与 28 槽握领姿态模型的纯数值参数表、关键绑定细节及分层提取流程，供接入自备模型时参考。

---

## 一、如何从自己合法持有的正版游戏提取分层 PSD（开源工具链路线）

对于采用 **E-mote（PSB 容器）** 的正版游戏（如 Steam 正版《命运石之门 RE:BOOT》），原生文件不是 Cubism `.moc3`，需要经过「解包 → 分层还原为 PSD → 导入建模器绑定 → 导出 Cubism 5.0 Runtime」四步：

### 1. 准备开源工具（无内置密钥，自备正版游戏）
- **E-mote → Cubism 转换工具链**：[funlin724/emote-to-cubism](https://github.com/funlin724/emote-to-cubism)（开源格式文档与 PSD/参数装配脚本）
- **PSB 解包工具**：FreeMote（`PsbDecompile.exe`）
- **Live2D 建模与导出**：[Zipzi 2D](https://github.com/getzipzi/zipzi-2d)（支持 Python SDK 自动化绑定与导出 Cubism 5.0 Runtime）或官方 Live2D Cubism Editor

### 2. 提取与生成对齐分层 PSD 的关键步骤
1. **获取本机游戏 Base Key（严格本地使用，绝不入库/不外发）**：参照 `emote-to-cubism` 仓库中的 `docs/finding-your-base-key.md` 从自己合法安装的游戏程序获取解密密钥，仅通过环境变量或本地未入库文件传入。
2. **解包 PSB 图集与动作树**：
   ```powershell
   # 先验证解密头（有效 Zstd 头为 28 B5 2F FD）
   python tools/mzs_decrypt.py "<你的正版游戏目录>/wind3d11data/image_info.psb.m"
   # 用 FreeMote 批量解包得到 *.psb.m.json + *.psb.m.resx.json + tex#NNN-texture.png
   PsbDecompile.exe info-psb -k <YOUR_BASE_KEY> -a -o unpacked/image image_info.psb.m
   ```
3. **选择角色条目并生成统一画布的分层 PSD**：
   - 将 `EMOTE_MOTION_DIR` 指向解包目录，使用 `tools/parse_motion.py` 查看层树（`layer_tree.txt`）确认各姿态条目（例如常规双臂姿态 `39-slot` 与握领姿态 `28-slot`）。
   - 用 `tools/build_psd.py` 导出 8-bit RGB 分层 PSD（建议画布最大高度 `3072px`，四周留 `16px` padding）。
   - **PSB 还原 PSD 必查的 4 个陷阱**：
     - **隐藏与遮罩辅助层剔除**：过滤 `mask & 0x80000000` 在 `t=0` 隐藏的图层、路径含 `add_mask` 或 `全体マスク配置` 的辅助蒙版层，否则会在脸上叠加异常色块；
     - **角度越界取中性帧**：若某图层存在绝对值 `> 180°` 的旋转关键帧，必须先做 `((angle + 180) % 360) - 180` 归一后再挑最接近 `0°` 的中性帧，避免导出歪头或部件错位；
     - **阴影混合模式标记**：记下非 `face_parts` 且 `bm == 19` 的图层，导入建模器后设为 `MULTIPLICATIVE`（正片叠底）；
     - **无裁切仿射栅格化**：部件贴图还原到主画布时切勿做 UV-clamp 拉伸，防止贴图边缘出现拉丝条纹。

---

## 二、Amadeus Desktop 完整模型参数规范表

本仓库已内置两套参数表导出命令（纯数值计算，无需任何游戏文件）：
```powershell
npm.cmd run rig -- 39   # 导出 39 槽常规姿态的 parameters.csv / faces.csv / reactions.csv
npm.cmd run rig -- 28   # 导出 28 槽握领姿态的 parameters.csv / faces.csv / reactions.csv
```

### 1. 通用核心参数（39 槽与 28 槽共用，共 28 轴）

| 参数 ID | 最小值 | 默认值 | 最大值 | 用途与绑定要点 |
| --- | ---: | ---: | ---: | --- |
| `ParamAngleX` | `-30` | `0` | `30` | 头部左右转面（配合 `ParamBodyAngleX` 联动） |
| `ParamAngleY` | `-30` | `0` | `30` | 头部抬头/低头（默认俯仰补偿由舞台 `pitch: -2` 统一控制） |
| `ParamAngleZ` | `-30` | `0` | `30` | 头部左右歪头 |
| `ParamBodyAngleX` | `-10` | `0` | `10` | 躯干左右转动（须作为颈/头的父级） |
| `ParamBodyAngleY` | `-10` | `0` | `10` | 躯干前后倾/起伏 |
| `ParamBodyAngleZ` | `-10` | `0` | `10` | 躯干左右侧倾 |
| `ParamBreath` | `0` | `0` | `1` | 自然呼吸起伏 |
| `ParamEyeLOpen` / `ParamEyeROpen` | `0` | `1` | `1` | 左/右眼开合（`0` 闭眼、`0.5` 半睁、`1` 睁眼；纳入 `EyeBlink` 参数组） |
| `ParamEyeLSmile` / `ParamEyeRSmile` | `0` | `0` | `1` | 左右笑眼切换 |
| `ParamEyeHappy` | `0` | `0` | `1` | 联合笑眼（与 `ParamEyeLSmile/RSmile` 同步） |
| `ParamEyeBallX` / `ParamEyeBallY` | `-1` | `0` | `1` | 眼球视线偏移（虹膜+高光一起移动，受眼白蒙版裁切） |
| `ParamIrisSize` | `-1` | `0` | `1` | 瞳孔缩放（惊愕/强瞪时收缩） |
| `ParamBrowLY` / `ParamBrowRY` | `-1` | `0` | `1` | 左/右眉上下位置 |
| `ParamBrowLAngle` / `ParamBrowRAngle` | `-1` | `0` | `1` | 左/右眉倾斜角（生气压眉/担忧八字眉） |
| `ParamCheek` | `0` | `0` | `1` | 脸颊红晕透明度（见下文第三节腮红专项配方） |
| `ParamMouthForm` | `-1` | `0` | `1` | 嘴角弧度（`-1` 抿嘴/下压，`+1` 微笑上扬） |
| `ParamMouthOpenY` | `0` | `0` | `1` | 嘴部张口度（纳入 `LipSync` 参数组） |
| `ParamLipWidth` | `-1` | `0` | `1` | 唇宽展合（配合日语假名口型 `い/え`） |
| `ParamLipRound` | `-1` | `0` | `1` | 圆唇收拢（配合日语假名口型 `う/お`） |
| `ParamHairFront` | `-1` | `0` | `1` | 前发/刘海物理输出轴 |
| `ParamHairSide` | `-1` | `0` | `1` | 侧发物理输出轴 |
| `ParamHairBack` | `-1` | `0` | `1` | 后发物理输出轴 |
| `ParamClothSwing` | `-1` | `0` | `1` | 领带/衣摆物理输出轴 |

### 2. 姿态专用参数
- **39 槽常规姿态（`normal` / `labcoat`）**：
  - `ParamBrowStyle`（`0..3`，默认 `0`）、`ParamMouthStyle`（`0..8`，默认 `0`）
  - `ParamArmPose`（`0..1`，默认 `0`：双臂垂手 / 抱胸姿态切换）
- **28 槽握领姿态（`c_normal` / `c_labcoat`）**：
  - `ParamCStance`（`0..19`）、`ParamCIncline`（`0..1`，默认 `1`）、`ParamCHead`（`0..19`）、`ParamCLip`（`0..25`）、`ParamCLid`（`0..25`）、`ParamCGaze`（`0..21`）、`ParamCBrow`（`0..27`）
- **`Model3Settings` 必配参数组**：
  - `EyeBlink`: `["ParamEyeLOpen", "ParamEyeROpen"]`
  - `LipSync`: `["ParamMouthOpenY"]`

### 3. 舞台运行时实测推荐参数（已内置在 `config/live2d.md`）
```json
{
  "lip_sync": {
    "rate": 1,
    "gain": 1.18,
    "threshold": 0.018
  },
  "performance": {
    "pitch": -2,
    "motion": 1.65,
    "gaze": 1.45,
    "cheek": 1
  }
}
```
> 本仓库已在 `renderer/facePresets.js` 中扩展了 **54 路语义情绪标签**（100% 覆盖 39 槽与 28 槽全部表情），并在 `main/petReactions.js` 中内置了常规姿态（3/4 朝左）与握领姿态（3/4 朝右）两套像素级触摸区域校准。

---

## 三、关键绑定与调校注意事项

### 1. 网格密度与不建议重划分的部件
使用 Zipzi `psd_layer_remesh` 或 Cubism 自动生成网格时，建议按部件区分精度：

| 部件类型 | `edge_spacing` | `interior_spacing` | 预设 / 说明 |
| --- | ---: | ---: | --- |
| 眼白（`shirome`） | `8` | `12` | 保持眨眼弧度平滑 |
| 嘴 / 眉 / 眼睑 / 颈部 / 脸轮廓 | `14` | `20` | 保证表情形变与颈部接缝过渡自然 |
| 前发 / 侧发 | `18` | `26` | `preset="soft_alpha"`（保护发梢半透明边缘） |
| 后发 | `28` | `40` | `preset="soft_alpha"` |
| 下半身 / 大块躯干 | `30` | `44` | 平衡形变与渲染开销 |
| **虹膜与高光（`iris`）** | **不重划分** | **不重划分** | 保持刚性矩形网格并绑定 `masks=[shirome]`，避免眼睛形变失圆 |
| **腮红层（`CHEEK_AIRBRUSH`）** | **不重划分** | **不重划分** | 保持四边网格，避免边缘出现多边形色块 |

### 2. 腮红贴图与蒙版设置
如果原始红晕贴图边缘较硬，可改用程序生成的零边缘径向高斯渐变贴图：
- **贴图参数**：
  - 色彩：`RGB(255, 148, 140)`，最大 Alpha `220/255`，四边做 `18px` 线性羽化至 `0`；
  - 中心位于左右眼下方颧骨处（`y = eye_center_y + eye_height * 1.00~1.02`，水平半径 `0.62~0.64 * eye_width`，垂直半径 `0.54 * eye_height`）；
  - 避开眼白与鼻梁区域：左右眼球乘以 `1 - exp(-0.5 * ((dx / 0.55w)^2 + (dy / 0.46h)^2))`，鼻梁乘以 `1 - 0.85 * exp(-0.5 * ((dx / 18)^2 + (dy / 24)^2))`。
- **绘制顺序与裁切蒙版**：
  - `draw_order` 置于 `max(mabuta_draw_order) + 5`（位于下眼睑肤色遮片之上、刘海图层之下，避免染红头发或出现眼下偏色）；
  - 绑定 `masks = [face_contour_id]` 裁切到脸部轮廓内，转头 `±30°` 时不溢出脸缘。

### 3. 连续形变替代离散贴图切换
- 眉与嘴如直接按风格号硬切独立贴图，跨情绪连续说话时可能出现单帧跳变。
- 可仅保留**一套中性眉**、**一对基础闭/开嘴（`口_基礎`）**以及**睁眼 / 闭眼 / 笑眼**三态，关闭其余离散替换眉/嘴/半睁眼精灵，由 `ParamBrowLY/RY/Angle` 与 `ParamMouthForm/OpenY/LipWidth/LipRound` 做连续形变，过渡更平滑且兼容全部 54 路情绪标签。

### 4. 头身父子层级与下半身形变
- **父子层级**：按 `Body`（`ParamBodyAngleX/Y/Z` + `ParamBreath`）→ `Neck` → `Head`（`ParamAngleX/Y/Z`）组织，使身体起伏与头部转动保持同步。
- **前发绑定**：刘海根部随 `Head` 同步转动，物理摆动主要作用于发梢，避免 `±30°` 转头时刘海遮挡眼睛。
- **下半身 Warp**：腰部与上身衔接、底部锚定，使全身及桌面模式下身体动作连贯。

### 5. 材质与混合模式细节
- 将网格的 `texture_repeat` 设为 `null`，避免边缘半像素渗色；
- 阴影层（`bm == 19`）设为 `BlendMode.MULTIPLICATIVE`。

### 6. 四组二段摆物理参考参数（60 FPS）

`Gravity = (0, -1)`、`Wind = (0, 0)`、`Normalization = [-10, 0, 10]`，每个物理组采用 3 节点二段摆（`n0` 锚点 `mobility=1.0`，`n1` `mobility=0.90`，`n2` `mobility=0.85`）：

| 物理组 | 输入参数与权重 | 输出参数 | `radius` | `delay` | `accel` | `scale` |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `PhysicsSetting_HairFront` | `AngleX(35, X)`, `AngleZ(40, ANGLE)`, `BodyAngleX(15, X)` | `ParamHairFront` | `14.0` | `0.84` | `0.92` | `4.5` |
| `PhysicsSetting_HairSide` | `AngleX(40, X)`, `AngleZ(45, ANGLE)`, `BodyAngleX(25, X)` | `ParamHairSide` | `18.0` | `0.86` | `0.90` | `6.5` |
| `PhysicsSetting_HairBack` | `AngleX(35, X)`, `AngleZ(40, ANGLE)`, `BodyAngleX(35, X)`, `BodyAngleZ(30, ANGLE)` | `ParamHairBack` | `22.0` | `0.88` | `0.88` | `7.5` |
| `PhysicsSetting_Tie` | `BodyAngleX(55, X)`, `BodyAngleZ(50, ANGLE)` | `ParamClothSwing` | `18.0` | `0.87` | `0.90` | `7.0` |

---

## 四、导出验收清单

导出 Cubism 5.0 Runtime 到 `assets/live2d/<套装名>/` 后，按顺序验证：
1. 运行 `npm.cmd run check:model`，确认无缺失文件、贴图与引用报错；
2. 在应用「环境 → 镜头 → 表情与动作」勾选 **使用参数联动表情和口型**，点击 **检查模型绑定**；
3. 依次抽查 **00 平视 / 01 单眼调侃 / 06 生气 / 18 合眼 / 23 笑意加深 / 26 羞涩移目 / 32 惊讶**，重点检查：眼睛是否保持圆形、脸红是否柔和且不染发/眼白、说话开口及停顿回正是否丝滑无卡顿。
