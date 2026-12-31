# 桌面陪伴与新电脑快速复刻指南

本指南帮助你在一台新 Windows 电脑上快速复刻完整的 **Amadeus Desktop v0.3.0** 环境（含自备 4 套 Live2D 模型的自动发现与导入），同时确保版权素材与个人隐私不进入公开仓库。

---

## 一、新电脑快速复刻：哪些本地文件是必须的？

Git 公开仓库只包含开源代码、文档和 56 张 AI 生成的场景图。要把你本机的完整角色效果迁移到另一台电脑，只需私下备份以下 **2 个必需文件夹 + 1 个可选文件夹**：

### 1. 必需：`assets/live2d/`（你的自备 Live2D 模型）

程序已内置**自动发现机制**（见 `main/characterReader.js`）：只要按以下目录名放好，启动时会自动加载全部已存在的套装，**不需要改任何代码或 `config/live2d.md`**：

```text
assets/live2d/
├── normal/                 # 常服（常规姿态）
│   ├── model.model3.json   # 必需：模型入口清单
│   ├── model.moc3          # 必需：Cubism 骨骼与网格二进制
│   ├── model.physics3.json # 必需：头发/衣物物理配置
│   ├── model.cdi3.json     # 必需：参数与部件显示名
│   └── textures/           # 必需：贴图目录（*.png）
├── labcoat/                # 白衣（常规姿态，结构同上）
├── c_normal/               # 握领常服（结构同上）
└── c_labcoat/              # 握领白衣（结构同上）
```

> 注：如果只有其中 1 套（例如只有 `normal/`），程序也会正常加载那 1 套；放齐 4 套则自动解锁衣橱 4 套切换与对应的左右朝向像素级触摸校准。如果想自己从正版游戏提取分层并从零按相同标准建模，请直接看 **[建模全参数、避坑指南与正版提取路线](MODEL_RIGGING_GUIDE.md)**。

### 2. 必需：`vendor/`（Live2D 前端渲染运行库）

共 3 个文件，缺一不可：

```text
vendor/
├── live2dcubismcore.min.js # Live2D Cubism 5 Core SDK
├── pixi.min.js             # PIXI.js v6
└── cubism4.min.js          # pixi-live2d-display (Cubism 4/5 适配)
```

> 若没有旧备份，也可按 [LIVE2D.md](LIVE2D.md) 提供的官方地址重新下载这 3 个文件放入 `vendor/`。

### 3. 可选：`assets/outfit-previews/`（衣橱预览缩略图）

```text
assets/outfit-previews/
├── normal.png
├── labcoat.png
├── c_normal.png
└── c_labcoat.png
```

不放也能正常运行换装，放了之后侧栏「衣橱」会显示精美的 4 套立绘缩略图。

### 4. 可选（私密迁移，切勿上传）：聊天记录与记忆

- 本地聊天历史、日记、长期记忆和加密后的设置位于：
  `%APPDATA%\AmadeusCommunity\profiles\id-kurisu\`
- **注意**：`settings.json` 里的密钥绑定了当前 Windows 账号的 DPAPI 加密，跨电脑直接复制无法解密密钥，因此换电脑时**建议直接在新电脑的设置界面重新填一次 API Key**；如需保留历史聊天和日记，仅私下复制该目录下的会话备份与记忆文件即可。

---

## 二、新电脑 3 步快速导入流程

1. **拉取代码、安装依赖并创建桌面/开始菜单图标**
   ```powershell
   git clone https://github.com/SH1N15/Amadeus-Desktop.git
   cd Amadeus-Desktop
   npm ci
   npm run shortcut
   ```
   之后直接通过 **桌面图标** 或 **开始菜单 `Amadeus Desktop`** 无黑框启动，并可右键固定到任务栏。
2. **拷贝本地私密素材**
   把上面备份的 `assets/live2d/`、`vendor/`（以及可选的 `assets/outfit-previews/`）原路径粘贴到 `Amadeus-Desktop/` 目录下。
3. **自检与启动**
   ```powershell
   npm.cmd run check:model
   npm.cmd start
   ```
   看到 4 套模型全部校验通过后，打开 **设置 → 模型与服务** 填入你的 API Key 即可完整复刻！

---

## 三、桌面陪伴模式操作速查

| 操作 | 效果 |
| --- | --- |
| 右侧顶部的 **十字圆珠（✥）** | 按住拖动角色位置（零闪烁，支持部分贴边/探出任务栏） |
| 鼠标在角色身上 **滚动滚轮** | 丝滑缩放大小（`0.35×` 至贴满屏幕高度），`Ctrl+0` 重置 |
| **单击角色**（头顶 / 脸颊 / 领带 / 身体） | 触发专属表情与本地 0 延迟缓存语音（连续摸头有彩蛋） |
| **右键角色** 或 **系统托盘图标** | 快速切模式、换装、置顶、开机自启、预生成触摸语音包 |
| `Alt+Shift+P` / `H` / `S` / `V` / `A` | 切模式 / 隐藏显示 / 唤起输入 / 语音输入 / 无闪烁看屏（均可在「设置 → 快捷键」自定义） |
