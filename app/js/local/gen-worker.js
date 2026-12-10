// Web Worker entry: forwards messages to the GenService (worldgen off the
// main thread). See gen-service.js for the protocol + build note.
import { GenService } from './gen-service.js';

const service = new GenService((msg, transfer) => self.postMessage(msg, transfer || []));
self.onmessage = (e) => service.handle(e.data);
