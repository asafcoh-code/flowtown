// FLOWTOWN — game session: owns state, fixed-step loop, actions. Orchestrator-owned.
import type { Actions, GameApi, GameState, SfxName, ThemeId, UIState } from './types';
import { MAP_W, MAP_H, START_INVENTORY, MILESTONES, START_BOUNDS } from './config';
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
import { onEvent } from './core/events';
import { COLOR_NAMES, GAME_OVER_SEC } from './config';

export function createNewState(opts: { theme: ThemeId; seed: number; name: string }): GameState {
  const terrain = generateTerrain(opts.seed, opts.theme, MAP_W, MAP_H);
  const state: GameState = {
    version: 5,
    bounds: (() => { const x0 = Math.floor((MAP_W - START_BOUNDS.w) / 2), y0 = Math.floor((MAP_H - START_BOUNDS.h) / 2); return { x0, y0, x1: x0 + START_BOUNDS.w, y1: y0 + START_BOUNDS.h }; })(),
    name: opts.name,
    seed: opts.seed,
    theme: opts.theme,
    terrain,
    roads: { edges: [], specials: {}, rev: 1 },
    houses: [],
    destinations: [],
    cars: [],
    inventory: { ...START_INVENTORY },
    stats: { deliveries: 0, avgTrip: 0, efficiency: 100, history: [], throughputHistory: [], heat: new Array(MAP_W * MAP_H).fill(0), bestEfficiency: 100 },
    growth: { timer: 20, nextMilestone: MILESTONES[0], milestoneIndex: 0, week: 1, status: 'growing', age: 0, ticks: 0, lastMallTick: 0, plan: null },
    time: { t: 0, speed: 1 },
    settings: { growthEnabled: true, growthRate: 1, unlimited: false, gameMode: 'endless' },
    nextId: 1,
    pendingUpgrade: null,
    gameOver: null,
    hoods: [null, null, null, null, null],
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
  // v4.1 render-on-demand bookkeeping (framesDrawn / framesTotal are read by the perf check)
  private lastRenderMs = 0;
  private lastSig = '';
  framesDrawn = 0;
  framesTotal = 0;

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
      heatmap: false,
      selected: null,
      showStats: false,
      paused: false,
    };
    this.renderer = createRenderer(canvas);
    this.renderer.resize();
    this.fitToBounds(ui, true);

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

    const actions: Actions = {
      addRoad: (a, b) => roads.addRoad(s(), a, b), // input layer batches drag sfx itself
      addMotorway: (a, b) => sfxFor(roads.addMotorway(s(), a, b), 'place'),
      eraseAt: (tile) => roads.eraseAt(s(), tile),
      placeSpecial: (tile, kind) => sfxFor(roads.placeSpecial(s(), tile, kind), 'place'),
      setSpeed: (sp) => { s().time.speed = sp; },
      chooseUpgrade: (i) => { applyUpgrade(s(), i); audio.sfx('upgrade'); },
      toggleGrowth: () => {
        const st = s(); st.settings.growthEnabled = !st.settings.growthEnabled;
        self.api.toast(st.settings.growthEnabled ? 'City growth resumed' : 'City growth frozen — tweak at your own pace', 'info');
      },
      setUnlimited: (on) => {
        s().settings.unlimited = on;
        audio.sfx('click');
        self.api.toast(on ? 'God mode on — unlimited roads, motorways and pieces' : 'God mode off — pieces count again', 'info');
      },
      setGameMode: (m) => {
        const st = s();
        if (st.settings.gameMode === m) return;
        st.settings.gameMode = m;
        for (const d of st.destinations) d.overflowTime = 0;
        audio.sfx('click');
        self.api.toast(m === 'classic'
          ? `Classic: a mall that stays full for ${GAME_OVER_SEC}s ends the game`
          : 'Endless: no game over — keep improving forever', 'info');
      },
      continueEndless: () => {
        const st = s();
        const go = st.gameOver;
        st.settings.gameMode = 'endless';
        st.gameOver = null;
        for (const d of st.destinations) {
          d.overflowTime = 0;
          if (go && d.id === go.destId) d.pins = Math.max(d.assigned, d.capacity - 2);
        }
        audio.sfx('click');
        self.api.toast('Continuing in Endless mode', 'info');
      },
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
          if (d) self.api.toast(`A new ${COLOR_NAMES[d.color]} mall opened`, 'info');
          break;
        }
        case 'mallPlanned':
          self.api.toast(e.newColour
            ? `A new ${COLOR_NAMES[e.color]} neighbourhood is coming — the dashed lot shows where its mall opens`
            : `A new ${COLOR_NAMES[e.color]} mall opens soon — plan your roads to the dashed lot`, 'info');
          break;
        case 'milestone': audio.sfx('milestone'); break;
        case 'stalled': self.api.toast('Growth paused — traffic is struggling. Improve your roads to keep growing.', 'warn'); break;
        case 'growthResumed': self.api.toast('Traffic is flowing — the city is growing again', 'good'); break;
        case 'stressed': break;
        case 'mallLevelUp': {
          audio.sfx('upgrade');
          const d = self.state.destinations.find((x) => x.id === e.destId);
          if (d) self.api.toast(`${COLOR_NAMES[d.color]} mall grew to level ${e.level} — expect more shoppers`, 'good');
          break;
        }
        case 'mallLevelDown': {
          audio.sfx('error');
          const d = self.state.destinations.find((x) => x.id === e.destId);
          if (d) self.api.toast(`${COLOR_NAMES[d.color]} mall shrank to level ${e.level} — it was overloaded too long`, 'warn');
          break;
        }
        case 'mallAlert': {
          if (e.level !== 2) break;
          audio.sfx('error');
          const d = self.state.destinations.find((x) => x.id === e.destId);
          if (d) self.api.toast(`${COLOR_NAMES[d.color]} mall is full — shoppers are piling up!`, 'warn');
          break;
        }
        case 'gift':
          audio.sfx('upgrade');
          self.api.toast(e.key === 'bridges' ? `New land has water — +${e.amount} bridges` : `New land has hills — +${e.amount} tunnel${e.amount > 1 ? 's' : ''}`, 'good');
          break;
        case 'pickup': case 'dropoff': case 'roadRemoved': break;
        case 'overflowWarning': {
          audio.sfx('error');
          const d = self.state.destinations.find((x) => x.id === e.destId);
          if (d) self.api.toast(`${COLOR_NAMES[d.color]} mall is overflowing — game over in ${Math.ceil(e.secondsLeft)}s!`, 'warn');
          break;
        }
        case 'gameOver': audio.sfx('milestone'); saveGame(self.state, AUTOSAVE_SLOT); break;
        case 'mapExpanded': self.api.toast('The map has grown — new land to build on', 'info'); self.fitToBounds(self.api.ui, false); break;
      }
    });

    window.addEventListener('resize', this.onResize);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private onResize = () => this.renderer.resize();

  /** camera target that frames the playable bounds; eased each frame (instant on first call) */
  private camTarget: { x: number; y: number; zoom: number } | null = null;
  fitToBounds(ui: UIState, instant: boolean): void {
    const b = this.state.bounds;
    const vw = this.canvas.clientWidth || window.innerWidth, vh = this.canvas.clientHeight || window.innerHeight;
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const zoom = Math.max(8, Math.min(70, Math.min((vw - 160) / bw, (vh - 240) / bh)));
    const t = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, zoom };
    if (instant) { ui.camera.x = t.x; ui.camera.y = t.y; ui.camera.zoom = t.zoom; this.camTarget = null; }
    else this.camTarget = t;
  }

  private frame = (nowMs: number) => {
    if (!this.running) return;
    const realDt = Math.min(0.1, (nowMs - this.last) / 1000);
    this.last = nowMs;
    const st = this.state;
    const ui = this.api.ui;
    const simulating = !ui.paused && !st.pendingUpgrade && !st.gameOver && st.time.speed > 0;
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
    if (this.camTarget) {
      const c = ui.camera, t = this.camTarget, k = Math.min(1, realDt * 2.2);
      c.x += (t.x - c.x) * k; c.y += (t.y - c.y) * k; c.zoom += (t.zoom - c.zoom) * k;
      if (Math.abs(t.zoom - c.zoom) < 0.05 && Math.abs(t.x - c.x) < 0.02) this.camTarget = null;
    }
    this.audio.setIntensity(Math.min(1, st.houses.length / 60));
    // v4.1 render-on-demand: while the simulation runs cars move, so draw every frame. When it's paused
    // (speed 0, menu, milestone, game over) draw only when something the player sees changed, plus a
    // gentle 10 fps for ambient animation (water shimmer, alert pulses) — near-zero idle CPU/GPU.
    const sig = simulating ? '' : [
      ui.camera.x.toFixed(4), ui.camera.y.toFixed(4), ui.camera.zoom.toFixed(3),
      ui.hoverTile ? ui.hoverTile.x + ',' + ui.hoverTile.y : '-', ui.tool, ui.preview.length,
      ui.preview.length ? ui.preview[ui.preview.length - 1].b : '-', ui.motorwayStart ?? '-',
      ui.heatmap, ui.selected ? ui.selected.id : '-', ui.showStats, ui.paused,
      st.roads.rev, st.roads.edges.length, st.houses.length, st.destinations.length,
      st.pendingUpgrade ? 1 : 0, st.gameOver ? 1 : 0, st.settings.gameMode, st.settings.unlimited,
      this.canvas.clientWidth, this.canvas.clientHeight, this.camTarget ? 1 : 0,
    ].join('|');
    const idleDue = nowMs - this.lastRenderMs >= 100;
    if (simulating || sig !== this.lastSig || idleDue) {
      this.renderer.render(st, ui, nowMs / 1000);
      this.lastRenderMs = nowMs;
      this.lastSig = sig;
      this.framesDrawn++;
    }
    this.framesTotal++;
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
