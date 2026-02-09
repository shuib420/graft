// Empty stub for Node.js-only modules that should be excluded in browser builds.
// WebTorrent's browser field maps these to false, but some code still calls
// EventEmitter methods on the resulting objects, so we provide a minimal mock.
import { EventEmitter } from 'events';

export class Client extends EventEmitter {
  destroy(cb?: () => void) {
    if (cb) cb();
  }
}

export default {};
