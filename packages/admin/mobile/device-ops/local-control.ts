import { BusinessError } from '@hodor/core/middleware/errorHandler/businessError';
import { deviceProfile } from '../common/device-scope.js';

export interface LocalOpsSession {
  readonly sessionId: string;
  readonly clientId: string;
  readonly actorId: number;
  readonly expiresAt: number;
}

/** Process-local controller for a single Node host. No internal HTTP endpoints are exposed. */
export interface LocalOpsControl {
  readonly ready: () => Promise<void>;
  websocketUrl(sessionId: string): string;
  init(session: LocalOpsSession, ticketHash: string): Promise<void>;
  issueTicket(sessionId: string, ticketHash: string, operatorId: number): Promise<boolean>;
  revoke(sessionId: string): Promise<void>;
}

let active: LocalOpsControl | undefined;

/** Only a personal Node host can take ownership, and only until it shuts down. */
export function bindLocalOpsControl(control: LocalOpsControl): () => void {
  if (active || deviceProfile() !== 'personal') throw new Error('OPS_LOCAL_HOST_INVALID');
  active = control;
  return () => {
    if (active === control) active = undefined;
  };
}

/** A missing local controller must never re-enable cloud control of a personal device. */
export function localOpsControl(): LocalOpsControl | undefined {
  if (deviceProfile() !== 'personal') return undefined;
  if (!active) throw new BusinessError('OPS_REALTIME_UNAVAILABLE');
  return active;
}
