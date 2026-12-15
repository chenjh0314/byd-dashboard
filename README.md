# BYD ID Dashboard Card

一个 Home Assistant 自定义仪表盘卡片。**VW ID4 Dashboard 仅作布局参考**，三栏内容全部由 BYD 真实实体驱动。

**最大的特点：不用手写任何实体 ID，只要填车牌号。**

卡片会在 HA 的实体里按 `*_license_plate` 的值自动找到你的车，然后拼出全部传感器、按钮实体的 ID。换车、加车都不用改配置。

## 效果

三栏布局，一屏显示（全部来自 `byd_china` 真实实体）：

- **概览 / Overview**：BYD 官方车辆图片、车牌、位置、档位、颜色、电量条、续航、车速、总里程；近 50km / 累计电耗与油耗；车型、账号、数据更新时间
- **车身 / Body & Charge**：充电状态、电量环形表（有充电功率时显示实时 kW，否则显示电量%）、充电剩余时间、充电系统、动力电池；四门 / 四窗 / 四门锁 / 后备箱 / 天窗状态；8 个远程控制按钮
- **空调 / Climate**：空调开关、风量、内外循环、扫风、运行状态；四轮胎压与胎压系统；12 项系统健康（ABS/制动/稳定/转向/动力/电池/充电/发动机/机油/气囊/胎压/变速箱）；车牌、VIN、车型、颜色

顶部一排状态徽章（车门/后备箱/天窗/充电/动力/数据更新）。

> 首页 `byd-id-dashboard-preview.html` 是直接加载本卡片 JS + 注入真实实体快照的效果预览，与装进 HA 后完全一致（控制按钮在预览里只弹提示）。

## 安装

### 方式一：Marketplace（HA 2026.11+，推荐）

1. 设置 → **Marketplace** → 右上角 `⋮` → **自定义仓库**
2. 添加本仓库地址，类别选 **Dashboard / 仪表盘卡片**
3. 在 Marketplace 里搜 **BYD ID Dashboard** → 下载
4. 按提示重载浏览器（`Ctrl+F5`）

### 方式二：HACS

1. HACS → 前端 / Frontend → `⋮` → 自定义仓库
2. 地址填本仓库，类别选 **Dashboard / Lovelace**
3. 搜 **BYD ID Dashboard** → 安装 → 重载浏览器

### 方式三：手动安装（无 Marketplace / HACS）

把 `dist/byd-id-dashboard.js` 复制到 HA 配置目录的 `www/` 下，然后在
设置 → 仪表盘 → 资源 添加：

```yaml
url: /local/byd-id-dashboard.js
type: module
```

## 使用（不用写 YAML）

编辑仪表盘 → 添加卡片 → 搜索 **BYD ID Dashboard** → 添加。

在可视化编辑器里：

- **车牌号**：填 `沪A12345`（多车用英文逗号分隔：`沪A12345,沪A67890`）
- **卡片标题**：随便填，默认"我的车"
- **墨澜地图面板路径**（可选）：车辆位置卡片上「打开墨澜地图」按钮的跳转地址，默认 `/local/gaode_maps/www/index.html`

就这么简单，不用填任何实体 ID，也不用填地图 Key。单车时顶部无切换按钮；多车时顶部出现车牌按钮，点击即切换整页数据。

### 车辆位置卡片（墨澜地图 / 高德定位，均免 Key）

左列底部显示车辆位置卡片（车牌 + 经纬度），带两个跳转按钮：

- **🗺️ 打开墨澜地图**：跳转墨澜地图面板（`/local/gaode_maps/www/index.html`，可在编辑器改 `map_panel`）。你的车已作为 `device_tracker` 显示在墨澜地图上，进入后点左侧设备列表里的本车即可定位。
- **📱 高德定位**：用高德 URI API 单点标注链接在网页/手机高德 App 中定位到车辆，无需任何 Key。

位置数据取自 `byd_china` 的 `device_tracker` 经纬度，切车自动跟随。

> 说明：墨澜地图本身不支持通过 URL 参数直接传经纬度定位（它只认 `zoom` 和一个限定设备的 `idlist` 参数），所以按钮是"打开墨澜地图面板"而非"直接飞到坐标"——打开后点设备列表里的车即可定位到它。若高德定位有明显偏移，把「坐标类型」切成 `wgs84`（默认 `gcj02`）。

YAML 示例（含位置卡片）：

```yaml
type: custom:byd-id-dashboard
plate: 沪A12345
title: 我的车
map_panel: /local/gaode_maps/www/index.html
map_coord: gcj02
```

如果你更喜欢写 YAML：

```yaml
type: custom:byd-id-dashboard
plate: 沪A12345
title: 我的车
```

多车：

```yaml
type: custom:byd-id-dashboard
plate:
  - 沪A12345
  - 沪A67890
title: 我的车
```

## 前置条件

- 已安装 **byd_china** 集成，且车辆已成功接入 HA
- 车牌号要与集成里 `sensor.*_license_plate` 显示的一致（大小写、空格不敏感，也支持省略汉字省份简称的字母数字简写，如 `A12345`）
- 卡片本身不依赖任何第三方前端库，离线可用

## 关于数据完整性

v2 全部显示 BYD 真实实体，**已移除 VW 截图里那些 BYD 集成不提供的占位项**（预约出发时间表、目标电量、车内/目标温度、外温、示意电耗柱状图）。

- 空调：`byd_china` 的 climate 实体 `current_temperature` / `temperature` 为 null，因此改用真实存在的**风量 / 循环模式 / 扫风 / hvac_action** 展示
- 充电功率：集成返回 unknown 时，环形仪表自动改显真实电量%，不会显示 `—`
- 车窗显示「未配备」的车辆（如部分元 PLUS 车型）会如实显示，不误报为已关闭

## 版本

- v2.0.5 — 位置面板改为免 Key 方案：移除会破图的高德静态地图，改为位置卡片 + 「打开墨澜地图」/「高德定位」两个跳转按钮；墨澜面板路径可配置（`map_panel`）
- v2.0.4 — 新增可选高德地图小地图：左列底部显示车辆位置（静态地图打点 + 点击跳转高德看大图），需用户自行配置 amap_key，支持缩放级别与坐标类型；无 Key 时优雅降级
- v2.0.3 — 固定三栏列宽：车型 / VIN / 颜色等长文本改为单行省略（鼠标悬停看全文），不再随文字长度撑开左侧卡片或导致换行跳动
- v2.0.2 — 修复卡片一直转圈的问题：正式注册名改为 `byd-id-dashboard`，与 `type: custom:byd-id-dashboard` 匹配（原 `byd-id-dashboard-card` 保留为兼容别名）
- v2.0.1 — 移除文档与示例中的真实车牌/VIN（改为虚构示例）；统一版本号并加入更新检测所需的 git tag
- v2.0.0 — 三栏内容全部改为 BYD 真实实体，移除所有 VW 占位项；修复车辆图片读取；新增胎压/门窗锁/系统健康/空调模式；车图走 state
- v1.0.0 — 初始版本，三栏布局 + 车牌自动发现 + 多车切换
