let invalidateConsent = () => {};

// The session can clear tab authority before loading the studio's validators.
export function registerReferenceAuthorityInvalidator(invalidate: () => void) {
  invalidateConsent = invalidate;
}

export function clearReferenceAuthorityConsent() {
  invalidateConsent();
}
