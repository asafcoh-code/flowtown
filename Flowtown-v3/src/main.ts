// FLOWTOWN — bootstrap. Orchestrator-owned.
import './ui/styles.css';
import { createNewState, GameSession } from './game';
import { showMainMenu } from './ui/menu';
import { createAudio } from './systems/audio';
import { listSaves, loadGame, deleteSave } from './systems/save';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud') as HTMLElement;
const menuRoot = document.getElementById('menu') as HTMLElement;
const audio = createAudio();

const SETTINGS_KEY = 'flowtown3.settings';
let settings = { music: true, volume: 0.7 };
try { settings = { ...settings, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { /* ignore */ }
audio.setVolume(settings.volume);
audio.setMusic(settings.music);

let session: GameSession | null = null;
// browsers require a gesture before audio
window.addEventListener('pointerdown', () => audio.resume(), { once: true });
window.addEventListener('keydown', () => audio.resume(), { once: true });

function openMenu(): void {
  menuRoot.style.display = 'block';
  const close = showMainMenu(menuRoot, {
    listSaves,
    onDelete: (slot) => deleteSave(slot),
    getSettings: () => settings,
    onSettings: (s) => {
      settings = s;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
      audio.setVolume(s.volume); audio.setMusic(s.music);
    },
    onNewGame: (opts) => { close(); start(createNewState(opts)); },
    onLoad: (slot) => {
      const st = loadGame(slot);
      if (!st) return;
      close(); start(st);
    },
  });
}

function start(state: ReturnType<typeof createNewState>): void {
  audio.resume();
  menuRoot.style.display = 'none';
  menuRoot.innerHTML = '';
  session = new GameSession(state, canvas, hudRoot, audio, () => { session = null; openMenu(); });
  (window as unknown as { __flowtown: unknown }).__flowtown = session; // debug/testing hook
}

openMenu();
