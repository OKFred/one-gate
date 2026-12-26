import { encryptSensitiveText } from '@hodor/admin/mobile/device/infrastructure/crypto.js';
import { MobileOpsArtifactError, parseMobileOpsArtifactFrame } from './mobile-ops-artifact.js';
import type { MobileOpsPersistence, SessionMetadata } from './mobile-ops-persistence.js';

const MAX_FRAME_BYTES = 64 * 1024;
const ALLOWED_OPERATIONS = new Set([
  'device.ops.capabilities',
  'device.audio.get',
  'device.audio.set',
  'device.audio.mute',
  'device.audio.unmute',
  'device.storage.stat',
  'device.files.list',
  'device.foreground.get',
  'device.network.get',
  'device.screen.capture',
]);

export type OpsRole = 'device' | 'operator';

interface OpsRelay {
  readonly role: OpsRole;
  readonly close: (code: number, reason: string) => void;
  readonly send: (message: string | ArrayBuffer) => void;
  readonly active: () => Promise<boolean>;
}

/** Both hosts must check the same allowed requests, audit them once and relay no screenshot bytes to storage. */
export async function relayMobileOpsFrame(
  relay: OpsRelay,
  metadata: SessionMetadata,
  message: string | ArrayBuffer,
  persistence: MobileOpsPersistence,
): Promise<void> {
  if (typeof message !== 'string') {
    if (relay.role !== 'device') {
      relay.close(1008, 'OPS_BINARY_NOT_ALLOWED');
      return;
    }
    try {
      const header = parseMobileOpsArtifactFrame(message, metadata.sessionId);
      const audit = await persistence.findAudit(metadata.sessionId, header.requestId);
      if (
        audit?.operation !== 'device.screen.capture' ||
        audit.status !== 'EXECUTING' ||
        (audit.responseBytes ?? 0) > 0
      ) {
        relay.close(1008, 'OPS_ARTIFACT_NOT_EXPECTED');
        return;
      }
      const artifactClaimed = await persistence.claimArtifact(
        metadata.sessionId,
        header.requestId,
        message.byteLength,
      );
      if (!artifactClaimed) {
        relay.close(1008, 'OPS_ARTIFACT_NOT_EXPECTED');
        return;
      }
      if (!(await relay.active())) return;
      relay.send(message);
      await persistence.updateSession(metadata, {
        status: 'CONNECTED',
      });
    } catch (error) {
      const artifactError =
        error instanceof MobileOpsArtifactError
          ? error
          : new MobileOpsArtifactError('OPS_ARTIFACT_INVALID');
      relay.close(artifactError.closeCode, artifactError.message);
    }
    return;
  }
  if (new TextEncoder().encode(message).byteLength > MAX_FRAME_BYTES) {
    relay.close(1009, 'OPS_FRAME_TOO_LARGE');
    return;
  }
  let frame: Record<string, unknown>;
  try {
    frame = JSON.parse(message) as Record<string, unknown>;
  } catch {
    relay.close(1008, 'OPS_FRAME_INVALID');
    return;
  }
  if (!frame || frame.protocolVersion !== 1 || frame.sessionId !== metadata.sessionId) {
    relay.close(1008, 'OPS_FRAME_INVALID');
    return;
  }
  const now = Date.now();
  if (relay.role === 'operator') {
    if (
      frame.type !== 'request' ||
      typeof frame.requestId !== 'string' ||
      typeof frame.operation !== 'string' ||
      !ALLOWED_OPERATIONS.has(frame.operation)
    ) {
      relay.close(1008, 'OPS_REQUEST_NOT_ALLOWED');
      return;
    }
    const requestId = frame.requestId;
    const ciphertext = await encryptSensitiveText(
      message,
      `mobile-ops:${metadata.sessionId}:${requestId}:request`,
    );
    const inserted = await persistence.insertRequest({
      metadata,
      requestId,
      operation: frame.operation,
      bytes: new TextEncoder().encode(message).byteLength,
      ciphertext,
      now,
    });
    if (!inserted || !(await relay.active())) return;
    relay.send(message);
  } else {
    if (frame.type === 'response' && typeof frame.requestId === 'string') {
      const ciphertext = await encryptSensitiveText(
        message,
        `mobile-ops:${metadata.sessionId}:${frame.requestId}:response`,
      );
      await persistence.finishResponse({
        sessionId: metadata.sessionId,
        requestId: frame.requestId,
        status: typeof frame.status === 'string' ? frame.status : 'FAILURE',
        code: typeof frame.code === 'string' ? frame.code : null,
        durationMs: typeof frame.durationMs === 'number' ? frame.durationMs : null,
        bytes: new TextEncoder().encode(message).byteLength,
        ciphertext,
        now,
      });
    }
    if (!(await relay.active())) return;
    relay.send(message);
  }
  await persistence.updateSession(metadata, {
    status: 'CONNECTED',
    connected: relay.role === 'device',
  });
}
