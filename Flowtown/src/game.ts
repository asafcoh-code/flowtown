// FLOWTOWN — game session: owns state, fixed-step loop, actions. Orchestrator-owned.
import type { Actions, ColorId, GameApi, GameMode, GameState, SfxName, ThemeId, TileKind, UIState } from './types';
import { MAP_W, MAP_H, START_INVENTORY, MILESTONES } from './config';
import { generateTerrain } from './world/terrain';
import * as roads from './world/roads';
import * as bld from './world/buildings';
import { updateTraffic } from './sim/traffic';
import { seedInitialCity, updateGrowth, applyUpgrade } from './sim/growth';
import { createRenderer, Renderer } from './render/renderer';
import { createHud, Hud } from './ui/hud';
import { attachInput } from './input/input';
import { saveGame, AUTOSAVE_SLOT } from './systems/save';
import type { AudioSystem } from './systems/audio';
import { fitCamera } from './core/camera';
import { onEvent } from './core/events';
import { COLOR_NAMES } from './config';

export function createNewState(opts: { theme: ThemeId; seed: number; mode: GameMode; name: string }): GameState {
  const terrain = generateTerrain(opts.seed, opts.theme, MAP_W, MAP_H);
  const god = opts.mode === 'god';
  const state: GameState = {
    version: 1,
    name: opts.name,
    seed: opts.seed,
    theme: opts.theme,
    mode: opts.mode,
    terrain,
    roads: { edges: [], specials: {}, rev: 1 },
    houses: [],
    destinations: [],
    cars: [],
    inventory: { ...START_INVENTORY },
    stats: { deliveries: 0, avgTrip: 0, efficiency: 100, history: [], throughputHistory: [], heat: new Array(MAP_W * MAP_H).fill(0), bestEfficiency: 100 },
    growth: { timer: 20, nextMilestone: MILESTONES[0], milestoneIndex: 0, week: 1, status: 'growing' },
    time: { t: 0, speed: 1 },
    settings: { growthEnabled: true, growthRate: 1, unlimited: god },
    nextId: 1,
    pendingUpgrade: null,
  };
  seedInitialCity(state);
  return state;
}

const FIXED_DT = 1 / 60;
const AUTOSAVE_EVERY = 30; // real seconds

export class GameSession {
  readonly api: GameApi;
  private renderer: Renderer;
  private hud: Hud;
  private detachInput: () => void;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private autosaveAcc = 0;
  private offEvents: () => void;
  private running = true;

  constructor(
    public state: GameState,
    private canvas: HTMLCanvasElement,
    private hudRoot: HTMLElement,
    private audio: AudioSystem,
    private onQuit: () => void,
  ) {
    const ui: UIState = {
      tool: 'road',
      camera: { x: MAP_W / 2, y: MAP_H / 2, zoom: 24 },
      hoverTile: null,
      preview: [],
      motorwayStart: null,
      godColor: 0,
      heatmap: false,
      selected: null,
      moving: null,
      showStats: false,
      paused: false,
    };
    this.renderer = createRenderer(canvas);
    this.renderer.resize();
    fitCamera(ui.camera, state.terrain.width, state.terrain.height, canvas.clientWidth, canvas.clientHeight);

    const s = () => this.state;
    const self = this;
    let lastSfxAt = 0;
    const sfxFor = (r: { ok: boolean; reason?: string }, good: SfxName) => {
      const now = performance.now();
      const quiet = now - lastSfxAt < 80; // drags fire many actions per frame
      if (!quiet) lastSfxAt = now;
      if (r.ok) { if (!quiet) audio.sfx(good); }
      else { if (!quiet) audio.sfx('error'); if (r.reason) self.api.toast(r.reason, 'warn'); }
      return r;
    };
    const godOnly = (): { ok: false; reason: string } | null => (s().mode === 'god' ? null : { ok: false, reason: 'God mode only' });

    const actions: Actions = {
      addRoad: (a, b) => roads.addRoad(s(), a, b), // input layer batches drag sfx itself
      addMotorway: (a, b) => sfxFor(roads.addMotorway(s(), a, b), 'place'),
      eraseAt: (tile) => roads.eraseAt(s(), tile),
      placeSpecial: (tile, kind) => sfxFor(roads.placeSpecial(s(), tile, kind), 'place'),
      placeHouse: (tile, color) => sfxFor(godOnly() ?? bld.placeHouse(s(), tile, color), 'spawn'),
      placeDestination: (tile, color) => sfxFor(godOnly() ?? bld.placeDestination(s(), tile, color), 'spawn'),
      removeBuildingAt: (tile) => sfxFor(godOnly() ?? bld.removeBuildingAt(s(), tile), 'erase'),
      moveBuilding: (kind, id, tile) => sfxFor(godOnly() ?? bld.moveBuilding(s(), kind, id, tile), 'place'),
      recolorAt: (tile, color: ColorId) => sfxFor(godOnly() ?? bld.recolorAt(s(), tile, color), 'click'),
      setTerrain: (tile, kind: TileKind) => godOnly() ?? bld.setTerrain(s(), tile, kind),
      setSpeed: (sp) => { s().time.speed = sp; },
      chooseUpgrade: (i) => { applyUpgrade(s(), i); audio.sfx('upgrade'); },
      toggleGrowth: () => {
        const st = s(); st.settings.growthEnabled = !st.settings.growthEnabled;
        self.api.toast(st.settings.growthEnabled ? 'City growth resumed' : 'City growth frozen — tweak at your own pace', 'info');
      },
      setGrowthRate: (r) => { s().settings.growthRate = Math.max(0.25, Math.min(4, r)); },
      setUnlimited: (on) => { if (s().mode === 'god') s().settings.unlimited = on; },
      save: (slot) => {
        const ok = saveGame(s(), slot);
        self.api.toast(ok ? 'City saved' : 'Save failed', ok ? 'good' : 'warn');
      },
      quitToMenu: () => { saveGame(s(), AUTOSAVE_SLOT); self.destroy(); onQuit(); },
    };

    this.api = {
      get state() { return self.state; },
      ui,
      actions,
      toast: (m, k) => self.hud?.toast(m, k),
      sfx: (n) => audio.sfx(n),
      buildingAt: (tile) => bld.buildingAt(self.state, tile),
    };

    this.hud = createHud(hudRoot, this.api);
    this.detachInput = attachInput(canvas, this.api);

    this.offEvents = onEvent((e) => {
      switch (e.type) {
        case 'delivery': audio.sfx('deliver'); break;
        case 'spawnHouse': audio.sfx('spawn'); break;
        case 'spawnDest': {
          audio.sfx('spawn');
          const d = self.state.destinations.find((x) => x.id === e.destId);
          if (d) self.api.toast(`A new ${COLOR_NAMES[d.color]} destination opened`, 'info');
          break;
        }
        case 'milestone': audio.sfx('milestone'); break;
        case 'stalled': self.api.toast('Growth paused — traffic is struggling. Improve your roads to keep growing.', 'warn'); break;
        case 'growthResumed': self.api.toast('Traffic is flowing — the city is growing again', 'good'); break;
        case 'stressed': break;
      }
    });

    window.addEventListener('resize', this.onResize);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private onResize = () => this.renderer.resize();

  private frame = (nowMs: number) => {
    if (!this.running) return;
    const realDt = Math.min(0.1, (nowMs - this.last) / 1000);
    this.last = nowMs;
    const st = this.state;
    const ui = this.api.ui;
    const simulating = !ui.paused && !st.pendingUpgrade && st.time.speed > 0;
    if (simulating) {
      this.acc += realDt * st.time.speed;
      let steps = 0;
      while (this.acc >= FIXED_DT && steps < 16) {
        updateTraffic(st, FIXED_DT);
        updateGrowth(st, FIXED_DT);
        st.time.t += FIXED_DT;
        this.acc -= FIXED_DT;
        steps++;
      }
      if (steps >= 16) this.acc = 0;
    }
    this.audio.setIntensity(Math.min(1, st.houses.length / 60));
    this.renderer.render(st, ui, nowMs / 1000);
    this.hud.update();

    this.autosaveAcc += realDt;
    if (this.autosaveAcc > AUTOSAVE_EVERY) { this.autosaveAcc = 0; saveGame(st, AUTOSAVE_SLOT); }
    this.raf = requestAnimationFrame(this.frame);
  };

  destroy(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    this.detachInput();
    this.hud.destroy();
    this.offEvents();
    this.hudRoot.innerHTML = '';
  }
}
