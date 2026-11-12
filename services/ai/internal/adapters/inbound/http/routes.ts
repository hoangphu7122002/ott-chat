import { assertRoutesAreUnambiguous, requireUuidParams, type HttpApp, type Route } from '@ott/platform/http';
import {
  getAiStatus,
  getConsent,
  postConsent,
  postEmbed,
  postGenerate,
  postModerate,
  postTranscribe,
} from './handlers.js';
import type { AiDeps } from './types.js';

const routes: readonly Route<AiDeps>[] = requireUuidParams([
  { method: 'get', path: '/ai/status', handler: getAiStatus },
  { method: 'post', path: '/ai/moderate', handler: postModerate },
  { method: 'post', path: '/ai/generate', handler: postGenerate },
  { method: 'post', path: '/ai/embed', handler: postEmbed },
  { method: 'post', path: '/ai/transcribe', handler: postTranscribe },
  { method: 'get', path: '/ai/consent', handler: getConsent },
  { method: 'post', path: '/ai/consent', handler: postConsent },
]);

assertRoutesAreUnambiguous(routes);

/** AI gateway service's HTTP surface (D-142). */
export const aiApp: HttpApp<AiDeps> = {
  basePath: '/api/v1',
  routes,
};
