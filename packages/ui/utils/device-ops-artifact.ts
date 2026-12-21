import { sha256Hex as rpaSha256Hex } from '@this-time-tech/rpa-core';
import {
  OPS_MAX_ARTIFACT_BYTES,
  OPS_MAX_ARTIFACT_HEADER_BYTES,
  decodeAndVerifyMobileOpsArtifactFrame,
  parseMobileOpsArtifactFrameHeader,
  type MobileOpsArtifactHeader,
} from '@this-time-tech/rpa-mobile-protocol';

export {
  OPS_MAX_ARTIFACT_BYTES,
  OPS_MAX_ARTIFACT_HEADER_BYTES,
  decodeAndVerifyMobileOpsArtifactFrame,
};

export type DeviceOpsArtifactHeader = MobileOpsArtifactHeader;

/** Parse one bounded screenshot frame without trusting device metadata (delegates to `@this-time-tech/rpa-mobile-protocol`). */
export function parseDeviceOpsArtifactFrame(
  message: ArrayBuffer,
  expectedSessionId: string,
): { header: DeviceOpsArtifactHeader; content: Uint8Array } {
  const { header, payloadOffset } = parseMobileOpsArtifactFrameHeader(message, expectedSessionId);
  const content = new Uint8Array(message).subarray(payloadOffset);
  return {
    header,
    content,
  };
}

/** Calculate a lowercase SHA-256 digest for screenshot integrity validation (delegates to `@this-time-tech/rpa-core`). */
export async function sha256Hex(content: Uint8Array): Promise<string> {
  return rpaSha256Hex(content);
}
