import {useState} from 'react';
import type {CredentialSource} from './use-ai-credentials';
import type {StudioState} from '../lib/studio-domain';
import {effectiveReferences} from '../lib/studio-post-projection';
import {firstPostContextFingerprint} from '../lib/first-post-intent';

export type InitialPostRequest = {
  pieceId: string;
  credentialSource: CredentialSource;
  credentialEpoch: number;
  instruction: string;
  claim: () => boolean;
  isCurrent: () => boolean;
  onSettled: (sent: boolean) => void;
};

type RequestOptions = Pick<InitialPostRequest, 'pieceId' | 'credentialSource' | 'credentialEpoch' | 'instruction'> & {
  expected: StudioState;
  getState: () => StudioState | null;
  isActive: () => boolean;
  onSettled?: (sent: boolean) => void;
};

/** Stage a single explicit gesture for the existing conversation's request path. */
export function useFirstPostRequest() {
  const [request, setRequest] = useState<InitialPostRequest | null>(null);

  function stageRequest({expected, getState, isActive, onSettled, ...scope}: RequestOptions) {
    const fingerprint = firstPostContextFingerprint(expected, scope.pieceId);
    const references = JSON.stringify(effectiveReferences(expected,scope.pieceId));
    let claimed = false;
    let settled = false;
    const next: InitialPostRequest = {
      ...scope,
      claim() {
        if (claimed) return false;
        claimed = true;
        return true;
      },
      isCurrent() {
        const current = getState();
        return Boolean(isActive() && current && current.selection?.pieceId === scope.pieceId &&
          (current.workflow.view === 'compose' || current.workflow.view === 'studio') &&
          firstPostContextFingerprint(current, scope.pieceId) === fingerprint &&
          JSON.stringify(effectiveReferences(current,scope.pieceId)) === references);
      },
      onSettled(sent) {
        if (settled) return;
        settled = true;
        setRequest(current => current === next ? null : current);
        onSettled?.(sent);
      },
    };
    setRequest(next);
  }

  return {request, stageRequest};
}
