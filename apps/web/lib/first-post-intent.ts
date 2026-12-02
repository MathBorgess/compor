import type {Brief,PostContext,StudioState} from './studio-domain';
import {postContextSchema} from './studio-domain';
import {conversationDirection,postContext,postFormatOf,postTargetFrameCountOf} from './studio-post-projection';

export function postRequestTextIsValid(message: string) {
  return postContextSchema.shape.message.safeParse(message).success;
}

/** Only return text explicitly present in a simple "divulgar X para Y" request. */
export function suggestFirstPostContext(message: string, brief: Pick<Brief,'offer'|'audience'>) {
  const matched = message.trim().match(/^(?:divulgar|anunciar|apresentar)\s+(.+?)\s+para\s+([^.!?\n]+)[.!?]?$/iu);
  if (!matched) return {};
  return {
    ...(!brief.offer.trim() ? {offer:matched[1].trim()} : {}),
    ...(!brief.audience.trim() ? {audience:matched[2].trim()} : {}),
  };
}

export function firstPostInstruction(message: PostContext['message'], photoId?: string) {
  // The full user wording is already in the protected postContext.message.
  const instruction = 'Crie a arte e a legenda para o pedido deste post. Use a mensagem e o contexto informados.';
  const withPhoto = photoId
    ? `${instruction} Use o upload selecionado de ID ${photoId} na arte como foto do produto. Preserve a identidade e as características visuais do produto fotografado.`
    : instruction;
  const withRequest = `${withPhoto}\n\nPedido: ${message.trim()}`;
  return withRequest.length <= 4000 ? withRequest : withPhoto;
}

export function firstPostContextFingerprint(
  state: StudioState,
  pieceId: string,
) {
  return JSON.stringify([
    postContext(state,pieceId), postFormatOf(state,pieceId), postTargetFrameCountOf(state,pieceId),
    state.brief, state.persona, state.offerFacts, conversationDirection(state,pieceId),
  ]);
}
