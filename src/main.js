import './style.css';
import { renderHome, renderLocalSetup } from './ui/lobby.js';
import { mountGame } from './ui/game-ui.js';

const root = document.querySelector('#app');
let cleanupGame = null;

function clearGame() {
  if (cleanupGame) {
    cleanupGame();
    cleanupGame = null;
  }
}

function goHome() {
  clearGame();
  renderHome(root, { onLocal: goSetup });
}

function goSetup() {
  clearGame();
  renderLocalSetup(root, { onStart: startGame, onBack: goHome });
}

function startGame(players) {
  clearGame();
  const game = mountGame(root, { players, onHome: goHome });
  cleanupGame = game.cleanup;
}

goHome();
