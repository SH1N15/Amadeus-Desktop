# Amadeus Desktop（v0.3.0）

一款以牧濑红莉栖为默认角色的 Windows 桌面陪伴应用，支持**剧场模式**与**透明桌面常驻模式**无缝切换，集成了中日双语流式对话、免二次点击语音交互、无闪烁屏幕感知、54 路全表情联动与跨会话长期记忆。

看《命运石之门 0》时，总想着如果真的能有一个属于自己的 Amadeus 就好了——不只停留在对话框里，而是能在日常工作或发呆的时候，安静地待在桌面一角，随口聊上几句、一起看看屏幕里的东西。于是顺着这份念想一点点打磨出了这个版本，希望能把这份陪伴再往真实里推近一点。

> 本项目基于 [bjvjhf/Amadeus-Community](https://github.com/bjvjhf/Amadeus-Community)（上游源自 [Code-Amadeus/Amadeus](https://github.com/Code-Amadeus/Amadeus)）在 **GNU AGPL v3.0** 协议下进行了深度重构与功能扩展。完整上游版权与修改记录见 [NOTICE.md](NOTICE.md)。

[快速开始](#快速开始) · [相比原版的核心增强](#相比原版的核心增强) · [新电脑快速复刻与模型导入](docs/DESKTOP_AND_MIGRATION.md) · [建模全参数与正版提取指南](docs/MODEL_RIGGING_GUIDE.md) · [配置指南](docs/CONFIG.md)

---

## 相比原版的核心增强

### 1. 透明桌面陪伴模式（桌面模式 ↔ 剧场模式一键切换）
- **真透明像素级点击穿透**：桌面模式下仅角色实体与暖白微圆珠响应鼠标，周围透明区域 100% 穿透至底层桌面与浏览器，不再遮挡日常工作。
- **右侧 4 颗暖白微圆珠 + 独立防闪烁拖动**：待机自动隐身，悬停轻柔浮现（独立拖动 / 语音 / 看屏 / 对话），并支持任务栏与屏幕边缘自动避让，拖到屏幕局部边缘时圆珠依然始终可点。
- **无漂移丝滑缩放与居中悬浮输入条**：鼠标滚轮在角色上无闪烁平滑缩放（`0.35×` 至贴满屏幕高度），适配 Windows 高 DPI 无右漂；独立居中悬浮输入条随呼随用。
- **4 套装像素级校准触摸互动 + 本地 0 延迟语音包**：支持摸头（含连续摸头彩蛋）、戳脸、拉领带（含红领带像素色识别与常规/握领左右朝向自适应）、碰身体，内置 15 条可预生成本地缓存的触摸语音，点击秒播。
- **开机自启动与全局眼神跟随**：支持在设置或托盘菜单一键开启「开机自动启动（直接进入桌面模式）」，全屏跨窗口平滑眼神跟随。

### 2. 零闪烁屏幕视觉感知（“看看我的屏幕”）
- **Windows 原生内容保护截屏（`WDA_EXCLUDEFROMCAPTURE`）**：截屏瞬间角色在你眼前 **0ms 不闪烁、不消失**，但抓取给视觉大模型的屏幕画面中自动隐去角色与输入条，完整呈现背后的真实桌面内容。
- **窗口隐私保护过滤**：主动陪伴与看屏时自动屏蔽密码管理器、无痕/隐私浏览、网银/支付、登录页与敏感密钥字符串。

### 3. 54 路全覆盖表情引擎 & 日语人名读音校正
- **54 路语义情绪标签**：覆盖 39 项与 28 项神态表全部槽位（100% 槽位覆盖），内置连续对话表情防重复轮换机制。
- **丝滑回正无 1 帧卡顿**：重写说话结束后的视线、微扫视与口型阻尼收敛，彻底消除说完话离开鼠标时的表情瞬间跳变。
- **TTS 难读汉字官方读音校正**：发送给 Fish Audio 合成前自动将 `牧瀬紅莉栖` → `まきせクリス`、`紅莉栖` → `クリス`、`岡部倫太郎`、`鳳凰院凶真` 等当て字人名转成官方假名读音，屏幕字幕和聊天记录依然保留原汉字。

### 4. 免二次点击语音对话（VAD）与全量自定义快捷键
- **自适应底噪静音停录（VAD）**：开麦后自动校准环境底噪，开口说话并停顿约 1.5 秒后自动停录、转写并发送（也可随时再按一次提前发送，或在设置中切换为纯手动）。
- **设置 → 快捷键自由定制**：全部 6 项快捷键均支持点击录制、自动冲突与系统占用检测、`Backspace` 清空禁用与一键恢复默认：
  - 全局：`Alt+Shift+P` 切模式 · `Alt+Shift+S` 唤起输入 · `Alt+Shift+V` 语音输入 · `Alt+Shift+A` 看看屏幕
  - 剧场：`Ctrl+Shift+P` 选择图片 · `Ctrl+Shift+S` 切换联网模式

### 5. 自动联网搜索 & 免费多引擎 + 自定义语音接口
- **自动 / 手动 / 关闭三档联网**：自动模式下询问天气、新闻、价格、发售日或明确要求查资料时由助手自动搜索，日常闲聊不误触发。
- **免 Key 开箱即用 + Tavily 免费额度**：内置免 Key 必应搜索与 Open-Meteo 实时气象直查；同时支持 **Tavily**（每月 1,000 次免费额度，开启 `include_answer` 直接提炼正文结论）与 DeepSeek 官方搜索。
- **Fish Audio 支持自定义接口地址**：可在设置中按需修改 TTS 服务端点地址。

---

## 快速开始

1. 在 Windows x64 上安装 [Node.js 24](https://nodejs.org/)（最低 22.12），保留默认 npm 选项。
2. 克隆或下载解压本仓库，在目录中安装依赖并创建标准 Windows 应用快捷方式（无需 `.bat` 黑框启动）：
   ```powershell
   npm ci
   npm run shortcut
   ```
   之后即可直接从 **桌面图标** 或 **开始菜单搜索 `Amadeus Desktop`** 无黑框启动，也支持右键固定到任务栏（首次懒得敲命令也可运行一次 `启动公开版.bat` 自动完成安装与快捷方式创建）。
3. 打开 **设置 → 模型与服务**：
   - **主对话**：填入 DeepSeek 或任意 OpenAI 兼容服务的 API Key、地址与模型名；
   - **语音合成 · Fish Audio**：填入 Fish Audio API Key、接口地址与获授权的声线 ID，选 `s2.1-pro-free` 或 `s3-pro-free`；
   - **语音输入 · 硅基流动**：填入硅基流动 API Key 即可使用免二次点击语音对话；
   - **联网与识图**：默认「免费免 Key」开箱可用，推荐配置免费的 Tavily Key 获得更精准的网页正文摘要。

---

## 新电脑快速复刻（导入自有 Live2D 模型）

> **版权声明**：为严格遵守版权与开源协议，本公开仓库**不包含**任何游戏提取的角色模型、贴图、原声、预览图、Live2D SDK 运行库或个人密钥/聊天记录。

**没有模型也能完整体验聊天、语音、看屏与长期记忆。** 若要在新电脑上 1 分钟复刻完整 4 套装红莉栖 Live2D 效果，只需把你本地备份好的以下目录复制到项目根目录即可（程序启动时会自动发现全部 4 套服装，**无需手动改任何配置文件**）：

| 本地目录 | 是否必需 | 说明 |
| --- | --- | --- |
| `assets/live2d/` | **必需** | 放入 `normal/`、`labcoat/`、`c_normal/`、`c_labcoat/`（每套含 `model.model3.json`、`model.moc3`、`model.physics3.json`、`model.cdi3.json`、`textures/`） |
| `vendor/` | **必需** | 放入 3 个前端渲染库：`live2dcubismcore.min.js`、`pixi.min.js`、`cubism4.min.js` |
| `assets/outfit-previews/` | 可选 | 衣橱 4 张预览图：`normal.png`、`labcoat.png`、`c_normal.png`、`c_labcoat.png` |

详细的新电脑迁移步骤与验收命令见 **[桌面陪伴与新机复刻指南](docs/DESKTOP_AND_MIGRATION.md)**。

---

## 技术文档与测试

- **[Live2D 建模全参数、6 大避坑指南与正版提取路线](docs/MODEL_RIGGING_GUIDE.md)**（含 39/28 槽全部参数范围、腮红高斯喷枪与蒙版配方、防眼型变形、头身联动、4 组实测物理数值及 `emote-to-cubism` 正版提取流程）
- [桌面陪伴与新机复刻指南](docs/DESKTOP_AND_MIGRATION.md)
- [账号申请、配置与数据去向](docs/CONFIG.md)
- [人设与记忆](docs/CHARACTER.md) · [Live2D 接入基础](docs/LIVE2D.md) · [神态与配音参数](docs/PERFORMANCE.md) · [技术架构](docs/PIPELINE.md)

运行核心回归测试：
```powershell
node --test scripts/pet.test.cjs scripts/performance.test.cjs scripts/rig.test.cjs
```

## 致谢与许可

本项目为非官方同人作品。衷心感谢上游项目 [bjvjhf/Amadeus-Community](https://github.com/bjvjhf/Amadeus-Community) 与 [Code-Amadeus/Amadeus](https://github.com/Code-Amadeus/Amadeus) 的原作者与所有贡献者。代码采用 **[GNU AGPL v3.0](LICENSE.md)** 许可发布，详情与完整修改记录见 [NOTICE.md](NOTICE.md)。
