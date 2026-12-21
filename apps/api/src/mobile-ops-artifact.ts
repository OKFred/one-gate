import {
  MobileOpsArtifactError,
  OPS_MAX_ARTIFACT_BYTES,
  OPS_MAX_ARTIFACT_HEADER_BYTES,
  decodeAndVerifyMobileOpsArtifactFrame,
  encodeMobileOpsArtifactFrame,
  parseMobileOpsArtifactFrameHeader,
  type MobileOpsArtifactHeader,
} from '@this-time-tech/rpa-mobile-protocol';

export {
  MobileOpsArtifactError,
  OPS_MAX_ARTIFACT_BYTES,
  OPS_MAX_ARTIFACT_HEADER_BYTES,
  decodeAndVerifyMobileOpsArtifactFrame,
  encodeMobileOpsArtifactFrame,
  type MobileOpsArtifactHeader,
};

/** Parse and validate one device screenshot binary frame without retaining it. */
export function parseMobileOpsArtifactFrame(
  message: ArrayBuffer,
  expectedSessionId: string,
): MobileOpsArtifactHeader {
  return parseMobileOpsArtifactFrameHeader(message, expectedSessionId).header;
}
