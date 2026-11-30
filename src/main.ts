import './style.css';
import { Game } from './game/Game';

const game = new Game(document.getElementById('app')!);

// Expose for debugging / automated smoke tests in dev builds only.
if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
