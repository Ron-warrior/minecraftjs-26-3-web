import {replaceRespawnPlayer} from './respawn-player.js';
import {PLAYER_DATA,respawnPolicy,clampMaxHealth} from './player-native.js';
import {WorldBorder} from '../world/world-border.js';
import {BorderRenderer} from '../render/world-border.js';
import {turnPlayer} from './mouse-look.js';
import {capturePerformance} from '../debug/capture-performance.