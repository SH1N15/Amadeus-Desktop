# Live2D 舞台配置

这里设置模型入口、衣装、表情、动作和口型。程序只读取下方唯一的 JSON 代码块，修改后请保存为 UTF-8，重启应用。

- 没有模型时保留空的 `models`。默认角色会尝试 `assets/live2d/normal/model.model3.json`。指定了 `models.normal` 时优先使用填写的路径。
- 使用自制参数模型时，请按[建模与验收](../docs/RIG.md)设置。没有旧表情文件和动作组时，把 `expressions` 和 `motions` 设为 `{}`，`idle_motion` 设为 `null`，在应用里打开参数联动。
- 调整眉眼、唇形、俯仰和词表见[参数说明](../docs/PERFORMANCE.md)。表内名称和索引需与自己的模型一致。角色设定和声线分别在[人设卡](../characters/template.json)及[配音配置](voice.md)中。

```json
{
  "live2d": {
    "default_outfit": "normal",
    "models": {},
    "outfit_groups": [
      {
        "id": "classic",
        "label": "常规姿态"
      },
      {
        "id": "collar",
        "label": "握领姿态"
      }
    ],
    "outfits": {
      "normal": {
        "label": "常服",
        "short": "常服",
        "group": "classic",
        "stage": "CASUAL",
        "preview": "assets/outfit-previews/normal.png"
      },
      "labcoat": {
        "label": "白衣",
        "short": "白衣",
        "group": "classic",
        "stage": "LABCOAT",
        "preview": "assets/outfit-previews/labcoat.png"
      },
      "c_normal": {
        "label": "握领常服",
        "short": "握领常服",
        "group": "collar",
        "stage": "COLLAR CASUAL",
        "preview": "assets/outfit-previews/c_normal.png"
      },
      "c_labcoat": {
        "label": "握领白衣",
        "short": "握领白衣",
        "group": "collar",
        "stage": "COLLAR LABCOAT",
        "preview": "assets/outfit-previews/c_labcoat.png"
      }
    },
    "expressions": {},
    "motions": {},
    "parameters": {
      "ParamArmPose": "ParamArmPose"
    },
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
    },
    "idle_motion": null,
    "expression_offsets": {},
    "motion_durations": {},
    "skip_blink": []
  }
}
```
