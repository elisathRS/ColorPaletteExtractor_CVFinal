// Entry point: native ES modules, no bundler, no inline scripts (CSP). The engine starts loading as soon as engine.js is imported.
import { init } from './app/controller.js';

init();
