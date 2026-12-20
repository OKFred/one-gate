// Core shared package exports (initializes @this-time-tech/server-core brand compatibility)
export * from './types/app.js';
export {
  ONE_GATE_INFRA_BRAND,
  configureInfraBrand,
  createInfraAuthClient,
  formatNewApiToken,
  getInfraBrand,
  getInfraEnv,
  hasAcceptedApiTokenPrefix,
  isAcceptedApiToken,
  isAcceptedBearerApiTokenHeader,
} from './utils/env.js';
