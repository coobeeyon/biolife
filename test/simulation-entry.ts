// Bundle the real runtime for Node tests, as Vite does for the app. The
// collision dependency has extensionless ESM imports that Node cannot load
// directly from the CommonJS TypeScript output.
export { createWorld, initializeWorld, step } from '../src/simulation';
export { CollisionSystem } from '../src/collision';
