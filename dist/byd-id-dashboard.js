/* ============================================================
 * BYD ID Dashboard Card  v2.1.1
 * 三栏车辆仪表盘（VW ID4 Dashboard 仅作布局参考，全部数据取自 BYD 真实实体）
 *
 * 核心特性：
 *  - 配置只需填车牌号（plate），卡片自动在 HA 里按 license_plate
 *    找到对应车辆，拼出全部实体 ID —— 不用手写任何实体 ID
 *  - 支持多车：plate 填数组，顶部出现切换按钮；单车自动隐藏
 *  - 三栏：概览(Overview) / 车身充电(Body) / 空调健康(Climate)
 *    每一项均来自 byd_china 实体，集成不提供的项不显示，无占位符
 *
 * 用法（YAML）：
 *   type: custom:byd-id-dashboard
 *   plate: 沪A12345
 *   # 多车：plate: [沪A12345, 沪A67890]
 * ============================================================ */

const CARD_VERSION = '2.1.2';
const SUFFIX_LICENSE = '_license_plate';

class BydIdDashboardCard extends HTMLElement {
  constructor() {
    super();
    this._hass = null;
    this._config = {};
    this._plates = [];
    this._currentPlate = null;
    this._root = null;
    this._acModal = null; // 开空调设置弹窗状态：{ plate, temp, fan, preset, swing }
    this._temps = {}; // 每辆车的设定温度（climate.temperature 读不回，本地记忆），key=prefix
  }

  connectedCallback() {
    if (!this._root) {
      this._root = this.attachShadow({ mode: 'open' });
      this._root.addEventListener('click', (e) => this._onClick(e));
    }
    this._render();
  }

  setConfig(config) {
    if (!config.plate) {
      throw new Error('请填写车牌号 plate，例如 plate: 沪A12345');
    }
    this._config = config;
    this._plates = (Array.isArray(config.plate) ? config.plate : [config.plate])
      .map((x) => String(x).trim())
      .filter(Boolean);
    if (!this._currentPlate || !this._plates.includes(this._currentPlate)) {
      this._currentPlate = this._plates[0];
    }
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return 16;
  }

  static getStubConfig() {
    return { plate: '沪A12345', title: '我的车', map_panel: '/local/gaode_maps/www/index.html', amap_key: '', map_zoom: 15, map_coord: 'wgs84' };
  }

  /* ---------- 工具 ---------- */

  _norm(s) {
    return String(s == null ? '' : s).replace(/\s/g, '').toUpperCase();
  }

  // 按车牌找到实体前缀，如 your_car_prefix_a12345
  _findPrefix(plate) {
    if (!this._hass || !this._hass.states) return null;
    const target = this._norm(plate);
    const ids = Object.keys(this._hass.states).filter(
      (id) => id.startsWith('sensor.') && id.endsWith(SUFFIX_LICENSE)
    );
    for (const id of ids) {
      if (this._norm(this._hass.states[id].state) === target) {
        return id.slice('sensor.'.length, -SUFFIX_LICENSE.length);
      }
    }
    const key = target.replace(/[^A-Z0-9]/g, '');
    if (key.length >= 4) {
      for (const id of ids) {
        const prefix = id.slice('sensor.'.length, -SUFFIX_LICENSE.length);
        if (this._norm(prefix).endsWith(key)) return prefix;
      }
    }
    return null;
  }

  _e(p, suffix, domain = 'sensor') {
    return this._hass && p ? this._hass.states[`${domain}.${p}_${suffix}`] : null;
  }

  _st(p, suffix, domain = 'sensor', def = '—') {
    const e = this._e(p, suffix, domain);
    if (!e || e.state == null || e.state === 'unknown' || e.state === 'unavailable') return def;
    return e.state;
  }

  _attr(p, suffix, key, domain = 'sensor', def = '—') {
    const e = this._e(p, suffix, domain);
    if (!e || !e.attributes || e.attributes[key] == null) return def;
    return e.attributes[key];
  }

  _num(p, suffix, def = 0) {
    const v = parseFloat(this._st(p, suffix, 'sensor', ''));
    return isNaN(v) ? def : v;
  }

  // 只在有真实值时生成一行信息；缺失项不渲染（无占位符）
  _row(label, val) {
    if (val == null || val === '' || val === '—' || val === 'unknown' || val === 'null') return '';
    const text = this._esc(val);
    return `<div class="info-line"><span>${label}</span><b class="ellip" title="${text}">${text}</b></div>`;
  }

  _relTime(iso) {
    if (!iso || iso === '—') return '';
    const t = Date.parse(iso);
    if (isNaN(t)) return String(iso).slice(0, 16);
    const d = Math.max(0, Date.now() - t) / 1000;
    if (d < 60) return '刚刚';
    if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
    return Math.floor(d / 86400) + ' 天前';
  }

  _isOpen(state) {
    return /开|open/i.test(String(state));
  }

  _winText(state) {
    const s = String(state);
    if (/未配备/.test(s)) return '未配备';
    return /开|open/i.test(s) ? '开' : '关';
  }

  _lockText(state) {
    return /unlock|解锁/i.test(String(state)) ? '未锁' : '已锁';
  }

  _esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------- 事件 ---------- */

  _onClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el || !this._hass) return;
    const action = el.getAttribute('data-action');
    if (action === 'ac_modal_noop') return; // 点弹窗内部空白不关闭
    const p = this._findPrefix(this._currentPlate);
    if (!p) return;

    if (action === 'switch') {
      this._currentPlate = el.getAttribute('data-plate');
      this._acModal = null;
      this._render();
      return;
    }

    /* ---- 开空调设置弹窗 ---- */
    // 点开空调：先弹设置卡片（草稿值来自实体当前值），不立即下发
    if (action === 'ac_open_modal') {
      const st = this._hass.states[`climate.${p}_climate_control`];
      const at = (st && st.attributes) || {};
      const min = Number(at.min_temp) || 17, max = Number(at.max_temp) || 33;
      const cloud = Number(at.temperature);
      const curTemp = (!isNaN(cloud) && cloud >= min && cloud <= max) ? cloud : (this._temps[p] || 25);
      this._acModal = {
        plate: this._currentPlate,
        temp: curTemp,
        fan: at.fan_mode || '自动',
        preset: at.preset_mode || '内循环',
        swing: at.swing_mode || '10分钟',
      };
      this._render();
      return;
    }
    // 关闭弹窗
    if (action === 'ac_modal_close') {
      this._acModal = null;
      this._render();
      return;
    }
    // 弹窗内改温度（仅改草稿）
    if (action === 'ac_modal_temp') {
      if (!this._acModal) return;
      const st = this._hass.states[`climate.${p}_climate_control`];
      const at = (st && st.attributes) || {};
      const min = Number(at.min_temp) || 17, max = Number(at.max_temp) || 33;
      const step = Number(at.target_temp_step) || 1;
      const delta = parseFloat(el.getAttribute('data-delta')) || 0;
      this._acModal.temp = Math.max(min, Math.min(max, this._acModal.temp + delta * step));
      this._render();
      return;
    }
    // 弹窗内选风量/循环/扫风（仅改草稿）
    if (action === 'ac_modal_opt') {
      if (!this._acModal) return;
      const which = el.getAttribute('data-which');
      if (['fan', 'preset', 'swing'].includes(which)) {
        this._acModal[which] = el.getAttribute('data-value');
        this._render();
      }
      return;
    }
    // 确认开启：一次性下发温度+风量+循环+扫风（set_temperature 带温度会自动开空调）
    if (action === 'ac_modal_confirm') {
      if (!this._acModal) return;
      const cid = `climate.${p}_climate_control`;
      if (this._hass.states[cid]) {
        const t = this._acModal.temp;
        this._temps[p] = t;
        this._hass.callService('climate', 'set_temperature', { entity_id: cid, temperature: t });
        // 其余三项稍发，避免同一次 OPENAIR 互相覆盖；用 optimistic 状态保持
        const opts = [
          ['set_fan_mode', 'fan_mode', this._acModal.fan],
          ['set_preset_mode', 'preset_mode', this._acModal.preset],
          ['set_swing_mode', 'swing_mode', this._acModal.swing],
        ];
        opts.forEach(([svc, key, val]) => {
          if (val) this._hass.callService('climate', svc, { entity_id: cid, [key]: val });
        });
      }
      this._acModal = null;
      this._render();
      return;
    }

    const map = {
      lock: 'door_lock',
      unlock: 'door_unlock',
      windows: 'close_windows',
      trunk: 'open_trunk',
      ac_off: 'turn_off_a_c',
      find: 'find_car',
      flash: 'flash_lights',
    };
    if (map[action]) {
      const id = `button.${p}_${map[action]}`;
      if (this._hass.states[id]) {
        this._hass.callService('button', 'press', { entity_id: id });
      }
    }
  }

  /* ---------- 渲染 ---------- */

  _render() {
    if (!this._root || !this._hass) return;

    const p = this._findPrefix(this._currentPlate);
    const title = this._config.title || '我的车';

    if (!p) {
      this._root.innerHTML = `${this._style()}<ha-card><div class="missing">
        <div class="missing-icon">🚗</div>
        <div class="missing-title">未找到车牌「${this._esc(this._currentPlate)}」对应的车辆</div>
        <div class="missing-sub">请确认 byd_china 集成已添加、车辆已连接，且车牌与集成里显示的一致。</div>
        <div class="missing-sub">当前配置：plate: ${this._esc(this._plates.join(' / '))}</div>
      </div></ha-card>`;
      return;
    }

    /* ---- 核心数据（全部真实实体）---- */
    const bat = Math.round(this._num(p, 'battery_level'));
    const range = Math.round(this._num(p, 'ev_range'));
    const odo = Math.round(this._num(p, 'odometer'));
    const speed = Math.round(this._num(p, 'speed'));
    const gear = this._st(p, 'power_gear');

    const chargeState = this._st(p, 'charging_state');
    const charging = /充电中|正在充电|charging/i.test(chargeState);
    const powerNum = parseFloat(this._st(p, 'charging_power', 'sensor', ''));
    const hasPower = !isNaN(powerNum) && powerNum > 0;
    // 环形仪表：有充电功率显示 kW，否则显示真实电量%
    const gaugeVal = hasPower ? powerNum.toFixed(1) : String(bat);
    const gaugeUnit = hasPower ? 'kW' : '%';
    const gaugeLabel = hasPower ? '实时充电功率' : '当前电量';
    const gaugePct = hasPower ? Math.min(100, powerNum / 120 * 100) : bat;
    const gaugeColor = hasPower ? '#ffca28' : '#4dd0e1';

    const remain = this._remainText(p);
    const loc = this._st(p, 'location', 'device_tracker');
    const locText = /home/.test(loc) ? '在家' : (/not_home/.test(loc) ? '外出' : loc);
    const lockState = this._st(p, 'door_locks', 'lock');
    const updated = this._relTime(this._st(p, 'last_updated'));
    const carType = this._st(p, 'car_type');
    const color = this._st(p, 'exterior_color');
    const brand = this._st(p, 'brand_channel');
    const account = this._st(p, 'account_type');
    const vin = this._st(p, 'vin');
    const gpsTime = this._relTime(this._st(p, 'gps_last_updated'));

    // 车辆图片：byd_china 把 URL 放在 state 里
    const imgState = this._st(p, 'vehicle_image');
    const imageUrl = /^https?:/.test(imgState) ? imgState : '';

    /* ---- 能耗 ---- */
    const e50 = this._st(p, 'recent_50km_avg_consumption_electric');
    const eCum = this._st(p, 'cumulative_avg_consumption_electric');
    const f50 = this._st(p, 'recent_50km_avg_consumption_fuel');
    const fCum = this._st(p, 'cumulative_avg_consumption_fuel');
    // 纯电/混动判断：车型含 DM/PHEV/HEV/混动 或有油耗/HEV里程数据视为混动，否则纯电
    const isHybrid = /DM|DM-i|PHEV|HEV|混动|插混/i.test(carType)
      || (parseFloat(f50) > 0) || (parseFloat(fCum) > 0)
      || (parseFloat(this._st(p, 'fuel_level')) > 0)
      || (parseFloat(this._st(p, 'hev_mileage')) > 0);

    /* ---- 车身：门窗锁 ---- */
    const doors = [
      ['左前', 'front_left_door'], ['右前', 'front_right_door'],
      ['左后', 'rear_left_door'], ['右后', 'rear_right_door'],
    ].map(([n, s]) => ({ n, v: this._st(p, s) }));
    const wins = [
      ['左前', 'front_left_window'], ['右前', 'front_right_window'],
      ['左后', 'rear_left_window'], ['右后', 'rear_right_window'],
    ].map(([n, s]) => ({ n, v: this._winText(this._st(p, s)) }));
    const doorLocks = [
      ['左前', 'front_left_door_lock'], ['右前', 'front_right_door_lock'],
      ['左后', 'rear_left_door_lock'], ['右后', 'rear_right_door_lock'],
    ].map(([n, s]) => ({ n, v: this._st(p, s) }));
    const trunk = this._st(p, 'trunk');
    const skylight = this._st(p, 'skylight');

    /* ---- 空调（真实属性：温度无数据，用风量/循环/扫风/hvac_action）---- */
    const cl = this._e(p, 'climate_control', 'climate');
    const ca = (cl && cl.attributes) || {};
    const climateState = cl ? cl.state : '';
    const climateOn = /^(on|heat_cool|cool|heat|fan|dry)$/i.test(climateState);
    const fan = ca.fan_mode;
    const preset = ca.preset_mode;
    const swing = ca.swing_mode;
    const hvac = ca.hvac_action;
    // hvac_action 是 HA 标准英文枚举，翻译成中文显示（保留原始值便于排查）
    const hvacText = {
      off: '已关闭', idle: '待机中', heating: '制热中', cooling: '制冷中',
      fan: '送风中', drying: '除湿中', heat: '制热中', cool: '制冷中',
      dry: '除湿中', auto: '自动', unknown: '未知'
    }[String(hvac || '').toLowerCase()] || hvac;
    const cid = `climate.${p}_climate_control`;

    // 设定温度：byd_china 的 climate.temperature 常为 null（读不回），
    // 优先用实体真实值，否则用本地按车记忆的设定值，默认 25°C；范围 17~33，步长 1
    const tempMin = Number(ca.min_temp) || 17;
    const tempMax = Number(ca.max_temp) || 33;
    const tempStep = Number(ca.target_temp_step) || 1;
    const cloudTemp = Number(ca.temperature);
    const hasCloudTemp = !isNaN(cloudTemp) && cloudTemp >= tempMin && cloudTemp <= tempMax;
    const setTemp = hasCloudTemp ? cloudTemp : (this._temps[p] || 25);

    // 空调设置项：主面板只读显示当前值；修改统一在「开空调」弹窗里进行
    const climateFields = [
      { key: 'fan', label: '风量', icon: '🌀', cur: fan, opts: ca.fan_modes || [] },
      { key: 'preset', label: '循环', icon: '🔄', cur: preset, opts: ca.preset_modes || [] },
      { key: 'swing', label: '扫风', icon: '🌬️', cur: swing, opts: ca.swing_modes || [] },
    ];
    const climateTile = (f) => `<div class="tile" title="当前值（点开空调可修改）">
      <div class="tile-h">${f.icon} ${f.label}</div><b>${this._esc(f.cur || '—')}</b>
    </div>`;

    /* ---- 胎压 ---- */
    const tires = [
      ['左前', 'front_left_tire_pressure', 'front_left_tire_status'],
      ['右前', 'front_right_tire_pressure', 'front_right_tire_status'],
      ['左后', 'rear_left_tire_pressure', 'rear_left_tire_status'],
      ['右后', 'rear_right_tire_pressure', 'rear_right_tire_status'],
    ].map(([n, ps, ts]) => ({ n, v: this._st(p, ps), ok: /正常/.test(this._st(p, ts)) }));

    /* ---- 系统健康 ---- */
    const systems = [
      ['ABS', 'abs_warning'], ['制动', 'braking_system'], ['稳定', 'esp'],
      ['转向', 'steering_system'], ['动力', 'power_system'], ['电池', 'power_battery_status'],
      ['充电', 'charging_system'], ['发动机', 'engine_status'], ['机油', 'oil_pressure_system'],
      ['气囊', 'srs'], ['胎压', 'tire_pressure_system'], ['变速箱', 'ect'],
    ].map(([n, s]) => ({ n, v: this._st(p, s) }));

    /* ---- 顶部徽章（真实状态）---- */
    const badges = [
      { icon: '🔒', label: '车门', val: this._lockText(lockState), ok: !/未/.test(this._lockText(lockState)) },
      { icon: '📦', label: '后备箱', val: this._isOpen(trunk) ? '打开' : '关闭', ok: !this._isOpen(trunk) },
      { icon: '🪟', label: '天窗', val: this._isOpen(skylight) ? '打开' : '关闭', ok: !this._isOpen(skylight) },
      { icon: '🔌', label: '充电', val: chargeState || '—', ok: true },
      { icon: '⚙️', label: '动力', val: this._st(p, 'power_system'), ok: /正常/.test(this._st(p, 'power_system')) },
      { icon: '🕐', label: '更新', val: updated || '—', ok: true },
    ];

    const switcher = this._plates.length > 1
      ? `<div class="switcher">${this._plates.map((pl) =>
          `<button class="sw ${pl === this._currentPlate ? 'active' : ''}" data-action="switch" data-plate="${this._esc(pl)}">${this._esc(pl)}</button>`
        ).join('')}</div>`
      : '';

    this._root.innerHTML = `${this._style()}
      <ha-card>
        <div class="header">
          <div class="title">🚗 ${this._esc(title)}</div>
          ${switcher}
        </div>

        <div class="badges">
          ${badges.map((b) => `<div class="badge ${b.ok ? '' : 'bad'}"><span>${b.icon}</span><b>${this._esc(b.val)}</b><small>${b.label}</small></div>`).join('')}
        </div>

        <div class="cols">

          <!-- ============ 左：概览 ============ -->
          <section class="col">
            <h3>概览</h3>
            <div class="panel car-panel">
              <div class="car-row">
                ${imageUrl ? `<img class="car-img" src="${this._esc(imageUrl)}" alt="car">` : '<div class="car-img-ph">🚙</div>'}
                <div class="car-meta">
                  <div class="plate ellip" title="${this._esc(this._currentPlate)}">${this._esc(this._currentPlate)}</div>
                  <div class="car-sub ellip" title="位置 ${this._esc(locText)} · 档位 ${this._esc(gear)}">📍 ${this._esc(locText)} · ⚙️ ${this._esc(gear)}</div>
                  <div class="car-sub ellip" title="颜色 ${this._esc(color || '—')} · ${this._esc(brand || '—')}">🎨 ${this._esc(color || '—')} · ${this._esc(brand || '—')}</div>
                </div>
              </div>
              <div class="bat-row">
                <div class="bat-bar"><i style="width:${bat}%"></i></div>
                <div class="bat-pct">${bat}%</div>
              </div>
              <div class="car-foot">
                <span>续航 <b>${range} km</b></span>
                <span>车速 <b>${speed} km/h</b></span>
                <span>里程 <b>${odo.toLocaleString()} km</b></span>
              </div>
            </div>

            <div class="panel">
              <div class="panel-h">能耗</div>
              <div class="stat3">
                <div><b>${e50}</b><small>近50km 电耗</small></div>
                <div><b>${eCum}</b><small>累计电耗</small></div>
              </div>
              <div class="e-bar"><i style="width:${Math.min(100, (parseFloat(e50) || 0) / 30 * 100)}%"></i></div>
              ${isHybrid ? `<div class="mini-row"><span>油耗 近50km <b>${f50}</b> L · 累计 <b>${fCum}</b> L</span></div>` : ''}
            </div>

            <div class="panel info">
              ${this._row('车型', carType)}
              ${this._row('账号', account)}
              ${this._row('GPS 更新', gpsTime)}
              ${this._row('数据更新', updated)}
            </div>

            <div class="panel map-panel">
              <div class="panel-h">📍 车辆位置</div>
              ${this._mapHtml(p)}
            </div>
          </section>

          <!-- ============ 中：车身与充电 ============ -->
          <section class="col">
            <h3>车身与充电</h3>
            <div class="panel">
              <div class="chip-row">
                <span class="chip ${charging ? 'on' : ''}">${this._esc(chargeState || '未知')}</span>
                <span class="chip">🔋 ${bat}%</span>
              </div>
              <div class="gauge-wrap">
                <div class="gauge" style="--p:${gaugePct}%;--gc:${gaugeColor}"><div class="gauge-in">
                  <b>${gaugeVal}</b><small>${gaugeUnit}</small>
                </div></div>
                <div class="gauge-label">${gaugeLabel}</div>
              </div>
              ${remain ? `<div class="two-tiles"><div class="tile"><div class="tile-h">⏱ 充电剩余</div><b>${remain}</b></div><div class="tile"><div class="tile-h">🛣️ 续航</div><b>${range} km</b></div></div>` : ''}
              <div class="two-tiles">
                <div class="tile"><div class="tile-h">🔌 充电系统</div><b>${this._esc(this._st(p, 'charging_system'))}</b></div>
                <div class="tile"><div class="tile-h">🔋 动力电池</div><b>${this._esc(this._st(p, 'power_battery_status'))}</b></div>
              </div>
            </div>

            <div class="panel">
              <div class="panel-h">车门 · 车窗 · 门锁</div>
              <div class="grid4">
                ${doors.map((d) => `<div class="cell ${this._isOpen(d.v) ? 'warn' : ''}"><small>${d.n}门</small><b>${this._esc(d.v)}</b></div>`).join('')}
              </div>
              <div class="grid4">
                ${wins.map((d) => `<div class="cell ${this._isOpen(d.v) ? 'warn' : ''}"><small>${d.n}窗</small><b>${this._esc(d.v)}</b></div>`).join('')}
              </div>
              <div class="grid4">
                ${doorLocks.map((d) => `<div class="cell ${/未/.test(d.v) ? 'warn' : ''}"><small>${d.n}锁</small><b>${this._esc(d.v)}</b></div>`).join('')}
              </div>
              <div class="two-tiles tight">
                <div class="tile"><div class="tile-h">📦 后备箱</div><b>${this._isOpen(trunk) ? '打开' : '关闭'}</b></div>
                <div class="tile"><div class="tile-h">🪟 天窗</div><b>${this._isOpen(skylight) ? '打开' : '关闭'}</b></div>
              </div>
            </div>

            <div class="panel">
              <div class="panel-h">远程控制</div>
              <div class="btn-grid">
                <button data-action="lock" class="ctl green">🔒 锁车</button>
                <button data-action="unlock" class="ctl orange">🔓 解锁</button>
                <button data-action="windows" class="ctl blue">🪟 关窗</button>
                <button data-action="trunk" class="ctl purple">📦 后备箱</button>
                <button data-action="ac_open_modal" class="ctl cyan">❄️ 开空调</button>
                <button data-action="ac_off" class="ctl gray">🚫 关空调</button>
                <button data-action="find" class="ctl red">📍 找车</button>
                <button data-action="flash" class="ctl yellow">💡 闪灯</button>
              </div>
            </div>
          </section>

          <!-- ============ 右：空调与健康 ============ -->
          <section class="col">
            <h3>空调</h3>
            <div class="panel">
              <div class="temp-row readonly">
                <div class="temp-val"><span class="temp-h">🌡️ 设定温度</span><b>${setTemp}°C</b></div>
              </div>
              <div class="two-tiles">
                ${climateTile(climateFields[0])}
                ${climateTile(climateFields[1])}
              </div>
              <div class="two-tiles">
                ${climateTile(climateFields[2])}
                <div class="tile"><div class="tile-h">⚙️ 运行</div><b title="原始状态：${this._esc(hvac || '—')}">${this._esc(hvacText || '—')}</b></div>
              </div>
              <div class="btn-grid two">
                <button data-action="ac_open_modal" class="ctl cyan">❄️ 开空调</button>
                <button data-action="ac_off" class="ctl gray">🚫 关空调</button>
              </div>
            </div>

            <div class="panel">
              <div class="panel-h">🛞 胎压 · kPa</div>
              <div class="grid4">
                ${tires.map((t) => `<div class="cell ${t.ok ? '' : 'warn'}"><small>${t.n}</small><b>${this._esc(t.v)}</b></div>`).join('')}
              </div>
              <div class="mini-row">胎压系统 <b>${this._esc(this._st(p, 'tire_pressure_system'))}</b></div>
            </div>

            <div class="panel">
              <div class="panel-h">🩺 系统健康</div>
              <div class="sys-grid">
                ${systems.map((s) => `<div class="sys ${/正常/.test(s.v) ? '' : 'bad'}"><i></i><span>${s.n}</span><b>${this._esc(s.v)}</b></div>`).join('')}
              </div>
            </div>

            <div class="panel info">
              ${this._row('车牌', this._currentPlate)}
              ${this._row('VIN', vin)}
              ${this._row('车型', carType)}
              ${this._row('颜色', color)}
            </div>
          </section>
        </div>
        <div class="foot">BYD ID Dashboard v${CARD_VERSION} · 车牌自动发现实体 · 数据源 byd_china</div>
      </ha-card>
      ${this._acModalHtml()}`;

    // 静态地图失败回退：innerHTML 重建后重新绑定图片 error 事件
    this._wireMap();
  }

  /* 开空调设置弹窗：4 项设定先改草稿，点确认才一次性下发并开启远程空调 */
  _acModalHtml() {
    const m = this._acModal;
    if (!m) return '';
    const p = this._findPrefix(m.plate);
    const st = this._hass && p ? this._hass.states[`climate.${p}_climate_control`] : null;
    const at = (st && st.attributes) || {};
    const min = Number(at.min_temp) || 17, max = Number(at.max_temp) || 33;
    const step = Number(at.target_temp_step) || 1;
    const optRow = (key, label, icon, cur, opts) => {
      const btns = (opts || []).map((v) => `<button class="ac-opt ${String(v) === String(cur) ? 'on' : ''}" data-action="ac_modal_opt" data-which="${key}" data-value="${this._esc(v)}">${this._esc(v)}</button>`).join('');
      return `<div class="ac-field"><div class="ac-field-h">${icon} ${label}</div><div class="ac-opts">${btns || '<span class="ac-na">—</span>'}</div></div>`;
    };
    return `<div class="ac-overlay" data-action="ac_modal_close">
      <div class="ac-dialog" role="dialog" aria-label="开空调设置" data-action="ac_modal_noop">
        <div class="ac-dialog-h"><span>❄️ 开空调 · 设置</span><button class="ac-x" data-action="ac_modal_close" title="关闭">✕</button></div>
        <div class="ac-dialog-b">
          <div class="ac-field"><div class="ac-field-h">🌡️ 设定温度</div>
            <div class="ac-temp">
              <button class="temp-btn" data-action="ac_modal_temp" data-delta="-1">−</button>
              <b>${m.temp}°C</b>
              <button class="temp-btn" data-action="ac_modal_temp" data-delta="1">+</button>
            </div>
          </div>
          ${optRow('fan', '风量', '🌀', m.fan, at.fan_modes)}
          ${optRow('preset', '循环', '🔄', m.preset, at.preset_modes)}
          ${optRow('swing', '扫风', '🌬️', m.swing, at.swing_modes)}
        </div>
        <div class="ac-dialog-f">
          <button class="ac-cancel" data-action="ac_modal_close">取消</button>
          <button class="ac-confirm" data-action="ac_modal_confirm">✅ 开启空调</button>
        </div>
        <div class="ac-dialog-note">点「开启空调」后按以上设定下发到车机</div>
      </div>
    </div>`;
  }

  _remainText(p) {
    // 剩余时间是两个实体：charge_remaining_hours（小时）+ charge_remaining_minutes（分钟）
    // 例：hours=6、minutes=50 → "6 小时 50 分"；旧版只取 minutes 导致漏掉小时
    const m = parseFloat(this._st(p, 'charge_remaining_minutes', 'sensor', ''));
    const h = parseFloat(this._st(p, 'charge_remaining_hours', 'sensor', ''));
    const hasM = !isNaN(m) && m >= 0;
    const hasH = !isNaN(h) && h >= 0;
    if (!hasM && !hasH) return '';
    let hh = hasH ? Math.floor(h) : 0;
    let mm = hasM ? Math.round(m) : 0;
    // 分钟满 60 时进位到小时，避免出现 "6 小时 120 分"
    if (mm >= 60) { hh += Math.floor(mm / 60); mm = mm % 60; }
    if (hh > 0 && mm > 0) return `${hh} 小时 ${mm} 分`;
    if (hh > 0) return `${hh} 小时`;
    if (mm > 0) return `${mm} 分`;
    return '0 分';
  }

  // 读取车辆经纬度：优先 device_tracker 的 latitude/longitude 属性，回退到 gps sensor
  _mapPoint(p) {
    if (!this._hass || !p) return null;
    const trk = this._e(p, 'location', 'device_tracker');
    let lat = trk && trk.attributes ? parseFloat(trk.attributes.latitude) : NaN;
    let lng = trk && trk.attributes ? parseFloat(trk.attributes.longitude) : NaN;
    if (isNaN(lat) || isNaN(lng)) {
      lat = parseFloat(this._st(p, 'gps_latitude', 'sensor', ''));
      lng = parseFloat(this._st(p, 'gps_longitude', 'sensor', ''));
    }
    if (isNaN(lat) || isNaN(lng) || Math.abs(lat) < 1 || Math.abs(lng) < 1) return null;
    return { lat, lng };
  }

  // WGS-84 → GCJ-02（高德中国区使用 GCJ-02）。map_coord: wgs84 时启用
  _toGcj02(lng, lat) {
    const out = lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
    if (out) return [lng, lat];
    const a = 6378245.0, ee = 0.00669342162296594323;
    let dLat = -100 + 2 * lng + 3 * lat + 0.2 * lat * lat + 0.1 * lng * lat + 0.2 * Math.sqrt(Math.abs(lng));
    dLat += (20 * Math.sin(6 * lng * Math.PI) + 20 * Math.sin(2 * lng * Math.PI)) * 2 / 3;
    dLat += (20 * Math.sin(lat * Math.PI) + 40 * Math.sin(lat / 3 * Math.PI)) * 2 / 3;
    dLat += (160 * Math.sin(lat / 12 * Math.PI) + 320 * Math.sin(lat * Math.PI / 30)) * 2 / 3;
    let dLng = 300 + lng + 2 * lat + 0.1 * lng * lng + 0.1 * lng * lat + 0.1 * Math.sqrt(Math.abs(lng));
    dLng += (20 * Math.sin(6 * lng * Math.PI) + 20 * Math.sin(2 * lng * Math.PI)) * 2 / 3;
    dLng += (20 * Math.sin(lng * Math.PI) + 40 * Math.sin(lng / 3 * Math.PI)) * 2 / 3;
    dLng += (150 * Math.sin(lng / 12 * Math.PI) + 300 * Math.sin(lng / 30 * Math.PI)) * 2 / 3;
    const radLat = lat / 180 * Math.PI;
    let magic = Math.sin(radLat);
    magic = 1 - ee * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = dLat * 180 / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
    dLng = dLng * 180 / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
    return [lng + dLng, lat + dLat];
  }

  // 免 Key 位置卡片：车牌 + 经纬度 + 墨澜/高德跳转（静态图失败时的回退方案）
  _mapFallbackHtml(L, A) {
    // 高德 URI 单点标注：无需 key，手机可调起高德 App；coordinate=gaode 表示已是 GCJ-02
    const amap = `https://uri.amap.com/marker?position=${L},${A}&name=${encodeURIComponent(this._currentPlate)}&src=byd-dashboard&coordinate=gaode&callnative=1`;
    const panel = String(this._config.map_panel || '/local/gaode_maps/www/index.html').trim();
    const panelHtml = panel
      ? `<a class="map-btn primary" href="${this._esc(panel)}" target="_blank" rel="noopener" title="打开墨澜地图面板，车辆已作为设备显示在图上">🗺️ 打开墨澜地图</a>`
      : '';
    return `<div class="map-card">
      <div class="map-coord-row">
        <div class="map-pin">📍</div>
        <div class="map-coord-text">
          <b>${this._esc(this._currentPlate)}</b>
          <span>${A}, ${L}</span>
        </div>
      </div>
      <div class="map-btns">
        ${panelHtml}
        <a class="map-btn" href="${this._esc(amap)}" target="_blank" rel="noopener" title="免 Key，在高德地图/App 中定位到车辆">📱 高德定位</a>
      </div>
      <div class="map-hint">墨澜地图里点左侧设备列表中的本车即可定位</div>
    </div>`;
  }

  // 高德地图面板：有有效 Web服务 Key 显示静态地图打点，失败自动回退位置卡片。代码不内置任何 key
  _mapHtml(p) {
    const pt = this._mapPoint(p);
    if (!pt) return `<div class="map-empty">🗺️ 暂无车辆位置数据</div>`;
    let { lat, lng } = pt;
    // 高德中国区按 GCJ-02 定位；HA 原始坐标多为 WGS-84，选 wgs84 时转换
    const isWgs = String(this._config.map_coord || 'wgs84').toLowerCase() === 'wgs84';
    if (isWgs) [lng, lat] = this._toGcj02(lng, lat);
    const L = lng.toFixed(6), A = lat.toFixed(6);

    const key = String(this._config.amap_key || '').trim();
    const validKey = key && !/请在|apply|your[ _-]?key|占位|placeholder|replace|这里/i.test(key);
    const fallback = this._mapFallbackHtml(L, A);

    if (!validKey) {
      return `<div class="map-static-wrap">${fallback}</div>`;
    }

    const zoom = Math.max(3, Math.min(18, parseInt(this._config.map_zoom, 10) || 15));
    const url = `https://restapi.amap.com/v3/staticmap?location=${L},${A}&zoom=${zoom}&size=340*180&markers=large,0x2196F3,A:${L},${A}&key=${encodeURIComponent(key)}`;
    // 静态图在上层，回退卡片隐藏在 .map-fallback 里；img 加载失败时由 _wireMap() 切换显示
    return `<div class="map-static-wrap">
      <a class="map-link" href="https://uri.amap.com/marker?position=${L},${A}&name=${encodeURIComponent(this._currentPlate)}&src=byd-dashboard&coordinate=gaode&callnative=1" target="_blank" rel="noopener" title="点击在高德地图中查看车辆位置">
        <img class="map-static-img" src="${this._esc(url)}" alt="车辆位置地图">
        <span class="map-tip">📍 ${A}, ${L} · 点击查看大图</span>
      </a>
      <div class="map-fallback" hidden>${fallback}</div>
    </div>`;
  }

  // 静态地图加载失败时（高德错误码返回 JSON，img 触发 error）切到免 Key 位置卡片。
  // HA 前端有 CSP，不能用内联 onerror，必须在渲染后用 addEventListener 绑定。
  _wireMap() {
    if (!this._root) return;
    this._root.querySelectorAll('.map-static-img').forEach((img) => {
      img.addEventListener('error', () => {
        img.style.display = 'none';
        const tip = img.parentElement && img.parentElement.querySelector('.map-tip');
        if (tip) tip.style.display = 'none';
        const fb = this._root.querySelector('.map-fallback');
        if (fb) fb.hidden = false;
      }, { once: true });
    });
  }

  _style() {
    return `<style>
      :host{display:block}
      ha-card{
        display:block;padding:16px;color:#eaf7fb;
        background:linear-gradient(135deg,#0d6a86 0%,#0a5872 45%,#083f54 100%);
        border-radius:16px;font-family:var(--paper-font-body1_-_font-family,system-ui,sans-serif)
      }
      .header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
      .title{font-size:20px;font-weight:700;letter-spacing:.5px}
      .switcher{display:flex;gap:6px;flex-wrap:wrap}
      .sw{border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:#dff;
        padding:5px 12px;border-radius:14px;font-size:12px;cursor:pointer}
      .sw.active{background:#4dd0e1;color:#042b38;border-color:#4dd0e1;font-weight:700}
      .badges{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
      .badge{display:flex;align-items:center;gap:6px;background:rgba(255,255,255,.10);
        border:1px solid rgba(255,255,255,.14);border-radius:20px;padding:5px 11px;font-size:11px}
      .badge b{font-size:12px;color:#fff}
      .badge small{opacity:.72}
      .badge.bad b{color:#ffb4b4}
      .cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;width:100%}
      .col{min-width:0;overflow:hidden}
      .col h3{margin:0 0 10px;font-size:14px;font-weight:700;opacity:.9;letter-spacing:1px}
      .panel{background:rgba(255,255,255,.09);border:1px solid rgba(255,255,255,.14);
        border-radius:14px;padding:12px;margin-bottom:12px;min-width:0;overflow:hidden}
      /* 长文本一律单行省略：阻止车型/VIN/颜色撑开列宽，鼠标悬停看全文 */
      .ellip{display:block;min-width:0;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .panel-h{font-size:12px;opacity:.85;margin-bottom:10px;font-weight:600}
      .car-row{display:flex;align-items:center;gap:10px;min-width:0}
      .car-img{width:104px;height:70px;object-fit:contain;flex:none}
      .car-img-ph{width:104px;height:70px;display:flex;align-items:center;justify-content:center;font-size:46px;flex:none}
      .car-meta{flex:1 1 0;min-width:0;overflow:hidden}
      .plate{font-size:17px;font-weight:800;letter-spacing:1px}
      .car-sub{font-size:11px;opacity:.85;margin-top:4px}
      .bat-row{display:flex;align-items:center;gap:8px;margin:12px 0 8px}
      .bat-bar{flex:1;height:10px;background:rgba(255,255,255,.15);border-radius:6px;overflow:hidden}
      .bat-bar i{display:block;height:100%;background:linear-gradient(90deg,#43e97b,#38f9d7);border-radius:6px}
      .bat-pct{font-weight:800;font-size:14px}
      .car-foot{display:flex;justify-content:space-between;gap:4px;font-size:10px;opacity:.9;min-width:0}
      .car-foot span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .car-foot b{color:#fff;font-size:11px}
      .stat3{display:flex;justify-content:space-around;text-align:center;margin-bottom:8px}
      .stat3 div{display:flex;flex-direction:column}
      .stat3 b{font-size:19px}
      .stat3 small{font-size:10px;opacity:.75}
      .e-bar{height:8px;background:rgba(255,255,255,.15);border-radius:5px;overflow:hidden;margin:8px 0}
      .e-bar i{display:block;height:100%;background:linear-gradient(90deg,#4dd0e1,#1976d2);border-radius:5px}
      .mini-row{margin-top:8px;font-size:10px;opacity:.9}
      .mini-row b{color:#fff}
      .info-line{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:11px;padding:4px 0;border-bottom:1px dashed rgba(255,255,255,.12);min-width:0}
      .info-line:last-child{border-bottom:none}
      .info-line span{opacity:.72;flex:0 0 auto}
      .info-line b{flex:1 1 0;text-align:right;font-weight:600;min-width:0}
      .map-panel{text-align:center}
      .map-empty{height:100px;display:flex;flex-direction:column;align-items:center;justify-content:center;
        gap:6px;background:rgba(0,0,0,.16);border-radius:10px;font-size:13px;opacity:.72}
      .map-empty small{font-size:10px;opacity:.8}
      .map-static-wrap{min-width:0;overflow:hidden}
      .map-link{display:block;position:relative;border-radius:10px;overflow:hidden;text-decoration:none;min-height:120px}
      .map-static-img{display:block;width:100%;height:auto;min-height:120px;border-radius:10px;background:rgba(0,0,0,.16)}
      .map-tip{position:absolute;left:0;right:0;bottom:0;padding:4px 6px;font-size:9px;
        color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.65));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .map-fallback[hidden]{display:none}
      .map-card{background:rgba(0,0,0,.16);border-radius:10px;padding:12px}
      .map-coord-row{display:flex;align-items:center;gap:10px;text-align:left}
      .map-pin{font-size:26px;flex:none}
      .map-coord-text{display:flex;flex-direction:column;min-width:0;flex:1}
      .map-coord-text b{font-size:14px}
      .map-coord-text span{font-size:11px;opacity:.8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .map-btns{display:flex;gap:8px;margin-top:10px}
      .map-btn{flex:1;display:block;text-align:center;text-decoration:none;padding:9px 6px;border-radius:9px;
        font-size:12px;font-weight:700;background:rgba(255,255,255,.14);color:#eaf7fb;border:1px solid rgba(255,255,255,.18)}
      .map-btn.primary{background:#4dd0e1;color:#042b38;border-color:#4dd0e1}
      .map-btn:hover{filter:brightness(1.12)}
      .map-hint{font-size:9px;opacity:.6;margin-top:8px;line-height:1.5}
      .chip-row{margin-bottom:10px;display:flex;gap:6px;flex-wrap:wrap}
      .chip{display:inline-block;padding:4px 12px;border-radius:12px;background:rgba(255,255,255,.14);font-size:11px}
      .chip.on{background:#ffb74d;color:#3a2600;font-weight:700}
      .temp-row{display:flex;align-items:center;gap:8px;margin-bottom:10px;background:rgba(0,0,0,.16);border-radius:10px;padding:7px 9px}
      .temp-btn{flex:none;width:30px;height:30px;border:1px solid rgba(77,208,225,.4);border-radius:8px;background:rgba(77,208,225,.12);
        color:inherit;font-size:18px;line-height:1;cursor:pointer;font-family:inherit;transition:background .15s}
      .temp-btn:hover{background:rgba(77,208,225,.3)}
      .temp-val{flex:1;min-width:0;text-align:center}
      .temp-h{display:block;font-size:10px;opacity:.8}
      .temp-val b{display:block;font-size:17px;color:#4dd0e1}
      .temp-row.readonly{justify-content:center;cursor:default}
      .two-tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
      .two-tiles.tight{margin:8px 0 0}
      .tile{background:rgba(0,0,0,.16);border-radius:10px;padding:9px;text-align:center;min-width:0;overflow:hidden}
      .tile-h{font-size:10px;opacity:.8;margin-bottom:5px}
      .tile b{font-size:15px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .clim-tile{cursor:pointer;border:1px solid rgba(255,255,255,.1);font-family:inherit;color:inherit;transition:background .15s,border-color .15s}
      .clim-tile:hover{background:rgba(77,208,225,.14);border-color:rgba(77,208,225,.45)}
      .clim-tile.open{background:rgba(77,208,225,.2);border-color:#4dd0e1}
      .clim-caret{font-size:8px;opacity:.7;margin-left:2px}
      .clim-tile.open .clim-caret{transform:rotate(180deg);display:inline-block}
      .clim-menu{grid-column:1 / -1;background:rgba(0,0,0,.24);border:1px solid rgba(77,208,225,.28);
        border-radius:10px;padding:8px;margin:-2px 0 8px}
      .clim-menu-t{font-size:10px;opacity:.8;margin-bottom:6px;text-align:left}
      .clim-opts{display:flex;flex-wrap:wrap;gap:5px}
      .clim-opt{cursor:pointer;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.08);
        color:inherit;border-radius:7px;padding:5px 9px;font-size:11px;font-family:inherit}
      .clim-opt:hover{background:rgba(255,255,255,.18)}
      .clim-opt.on{background:#4dd0e1;color:#042b38;border-color:#4dd0e1;font-weight:700}
      .gauge-wrap{display:flex;flex-direction:column;align-items:center;margin:6px 0 12px}
      .gauge{width:108px;height:108px;border-radius:50%;position:relative;
        background:conic-gradient(var(--gc) 0 var(--p),rgba(255,255,255,.14) var(--p) 100%)}
      .gauge-in{position:absolute;inset:11px;border-radius:50%;background:#0a4a61;
        display:flex;flex-direction:column;align-items:center;justify-content:center}
      .gauge-in b{font-size:24px}
      .gauge-in small{font-size:11px;opacity:.8}
      .gauge-label{font-size:10px;opacity:.7;margin-top:6px}
      .grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-bottom:6px}
      .cell{background:rgba(0,0,0,.16);border-radius:8px;padding:6px 2px;text-align:center}
      .cell small{display:block;font-size:9px;opacity:.7}
      .cell b{display:block;font-size:10px;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .cell.warn b{color:#ffb4b4}
      .sys-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
      .sys{display:flex;align-items:center;gap:5px;background:rgba(0,0,0,.16);
        border-radius:8px;padding:6px;font-size:10px}
      .sys i{width:6px;height:6px;border-radius:50%;background:#69f0ae;flex:none}
      .sys.bad i{background:#ff8a80}
      .sys span{opacity:.8;flex:none}
      .sys b{font-weight:600;margin-left:auto;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .sys.bad b{color:#ffb4b4}
      .btn-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:7px}
      .btn-grid.two{grid-template-columns:1fr 1fr;margin-top:10px}
      .ctl{border:none;border-radius:10px;padding:9px 4px;color:#07232e;font-size:11px;font-weight:700;
        cursor:pointer;transition:transform .1s,filter .1s}
      .ctl:hover{filter:brightness(1.12)}
      .ctl:active{transform:scale(.95)}
      .green{background:#69f0ae}.orange{background:#ffb74d}.blue{background:#64b5f6}
      .purple{background:#ba68c8}.cyan{background:#4dd0e1}.gray{background:#b0bec5}
      .red{background:#ff8a80}.yellow{background:#ffd54f}
      .foot{margin-top:12px;text-align:center;font-size:10px;opacity:.55}
      .missing{padding:40px 20px;text-align:center}
      .missing-icon{font-size:52px}
      .missing-title{font-size:17px;font-weight:700;margin:12px 0}
      .missing-sub{font-size:12px;opacity:.8;margin:6px 0}
      @media(max-width:900px){.cols{grid-template-columns:1fr}}
      /* 开空调设置弹窗 */
      .ac-overlay{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,.62);padding:16px}
      .ac-dialog{width:100%;max-width:330px;background:linear-gradient(160deg,#16323f,#0e2733);
        border:1px solid rgba(77,208,225,.3);border-radius:16px;box-shadow:0 18px 60px rgba(0,0,0,.55);
        color:#e8f6fa;font-family:inherit;overflow:hidden}
      .ac-dialog-h{display:flex;align-items:center;justify-content:space-between;padding:13px 16px;
        font-size:14px;font-weight:700;border-bottom:1px solid rgba(255,255,255,.1)}
      .ac-x{border:none;background:transparent;color:inherit;font-size:16px;cursor:pointer;opacity:.7;padding:2px 6px}
      .ac-x:hover{opacity:1}
      .ac-dialog-b{padding:12px 16px}
      .ac-field{margin-bottom:13px}
      .ac-field-h{font-size:11px;opacity:.82;margin-bottom:6px}
      .ac-temp{display:flex;align-items:center;justify-content:center;gap:18px}
      .ac-temp b{font-size:24px;color:#4dd0e1;min-width:74px;text-align:center}
      .ac-opts{display:flex;flex-wrap:wrap;gap:6px}
      .ac-opt{padding:6px 11px;border:1px solid rgba(255,255,255,.16);border-radius:9px;
        background:rgba(255,255,255,.06);color:inherit;font-size:11px;cursor:pointer;font-family:inherit;transition:all .15s}
      .ac-opt:hover{background:rgba(77,208,225,.18)}
      .ac-opt.on{background:#4dd0e1;color:#06232c;border-color:#4dd0e1;font-weight:700}
      .ac-na{font-size:11px;opacity:.5}
      .ac-dialog-f{display:grid;grid-template-columns:1fr 1.4fr;gap:8px;padding:0 16px 8px}
      .ac-cancel,.ac-confirm{border:none;border-radius:10px;padding:11px;font-size:13px;font-weight:700;
        cursor:pointer;font-family:inherit}
      .ac-cancel{background:rgba(255,255,255,.12);color:inherit}
      .ac-confirm{background:#4dd0e1;color:#06232c}
      .ac-confirm:hover{filter:brightness(1.08)}
      .ac-dialog-note{text-align:center;font-size:9px;opacity:.55;padding:0 16px 12px}
    </style>`;
  }
}

// HA 里 type: custom:byd-id-dashboard 会解析为 <byd-id-dashboard> 元素，
// 因此必须以此为正式注册名，否则卡片会一直转圈（元素找不到）。
if (!customElements.get('byd-id-dashboard')) {
  customElements.define('byd-id-dashboard', BydIdDashboardCard);
}
// 兼容旧标签名（预览页等直接引用 <byd-id-dashboard-card> 的场景）
if (!customElements.get('byd-id-dashboard-card')) {
  customElements.define('byd-id-dashboard-card', class extends BydIdDashboardCard {});
}

class BydIdDashboardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...config };
    if (!this._root) {
      this._root = this.attachShadow({ mode: 'open' });
      this._root.innerHTML = `<style>
        .wrap{padding:12px;display:flex;flex-direction:column;gap:12px;color:var(--primary-text-color)}
        label{font-size:13px;font-weight:600}
        input,select{width:100%;box-sizing:border-box;padding:9px;border-radius:8px;
          border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color)}
        .hint{font-size:11px;opacity:.7;line-height:1.5}
      </style>
      <div class="wrap">
        <label>车牌号（多车用英文逗号分隔）</label>
        <input id="plate" placeholder="沪A12345,沪A67890">
        <div class="hint">只填车牌号即可，卡片会自动在 HA 里找到这台车的全部实体。多车时顶部会出现切换按钮。</div>
        <label>卡片标题</label>
        <input id="title" placeholder="我的车">
        <div class="hint">三栏数据全部来自 byd_china 真实实体：能耗、门窗锁、胎压、系统健康、空调风量/循环模式、8 个远程控制。集成不提供的项不显示。</div>
        <label>高德 Web服务 Key（可选，显示静态地图）</label>
        <input id="amap_key" placeholder="你的高德 Web服务 Key">
        <div class="hint">填了才会显示带车辆打点的静态地图；留空或 Key 无效时自动回退到「位置卡片 + 高德定位」，不会破图。Key 需在 console.amap.com 申请，服务平台选「Web服务」（不是 Web端 JS API）。本项目不内置任何 Key。</div>
        <label>静态地图缩放级别（可选，默认 15）</label>
        <input id="map_zoom" placeholder="15" type="number" min="3" max="18">
        <label>墨澜地图面板路径（可选）</label>
        <input id="map_panel" placeholder="/local/gaode_maps/www/index.html">
        <div class="hint">位置卡片会显示「打开墨澜地图」按钮，点击跳转此地址。墨澜地图里点左侧设备列表中的本车即可定位。若你的墨澜面板地址不同请改这里；留空则只显示「高德定位」按钮。</div>
        <label>坐标类型（可选）</label>
        <select id="map_coord">
          <option value="wgs84">WGS-84（默认，HA 原始坐标自动转高德坐标）</option>
          <option value="gcj02">GCJ-02（坐标已是高德偏移坐标时选此项）</option>
        </select>
      </div>`;
      this._root.querySelector('#plate').addEventListener('input', (e) => {
        const raw = e.target.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
        this._config.plate = raw.length > 1 ? raw : (raw[0] || '');
        this._fire();
      });
      this._root.querySelector('#title').addEventListener('input', (e) => {
        this._config.title = e.target.value;
        this._fire();
      });
      this._root.querySelector('#amap_key').addEventListener('input', (e) => {
        this._config.amap_key = e.target.value.trim();
        this._fire();
      });
      this._root.querySelector('#map_zoom').addEventListener('input', (e) => {
        this._config.map_zoom = e.target.value;
        this._fire();
      });
      this._root.querySelector('#map_panel').addEventListener('input', (e) => {
        this._config.map_panel = e.target.value.trim();
        this._fire();
      });
      this._root.querySelector('#map_coord').addEventListener('change', (e) => {
        this._config.map_coord = e.target.value;
        this._fire();
      });
    }
    const pl = this._config.plate;
    this._root.querySelector('#plate').value = Array.isArray(pl) ? pl.join(',') : (pl || '');
    this._root.querySelector('#title').value = this._config.title || '';
    this._root.querySelector('#amap_key').value = this._config.amap_key || '';
    this._root.querySelector('#map_zoom').value = this._config.map_zoom || '';
    this._root.querySelector('#map_panel').value = this._config.map_panel || '/local/gaode_maps/www/index.html';
    this._root.querySelector('#map_coord').value = this._config.map_coord || 'wgs84';
  }

  _fire() {
    this.dispatchEvent(new CustomEvent('config-changed', {
      detail: { config: this._config }, bubbles: true, composed: true,
    }));
  }
}

if (!customElements.get('byd-id-dashboard-editor')) {
  customElements.define('byd-id-dashboard-editor', BydIdDashboardEditor);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type: 'byd-id-dashboard',
  name: 'BYD ID Dashboard',
  description: '三栏 BYD 车辆仪表盘，只填车牌号自动发现实体（VW ID4 布局参考）',
  preview: true,
});

console.info(`%c BYD ID Dashboard ${CARD_VERSION} %c loaded`,
  'background:#0d6a86;color:#fff', '');
