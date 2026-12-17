import type {Brief,PostContext,StudioMessage,StudioState} from './studio-domain';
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

const instruction = 'Crie a arte e a legenda para o pedido deste post. Use a mensagem e o contexto informados. Prossiga com decisões criativas reversíveis. Faça uma única pergunta curta, com opções, somente se houver um conflito ou dado indispensável que mude o resultado.';
const photoPrefix = ' Use o upload selecionado de ID ';

export function composerDayDecision(day:string) {
  return `O dia do evento que deve constar na arte e na legenda é ${day.toLowerCase()}.`;
}

export function firstPostInstruction(message: PostContext['message'], photoId?: string, confirmedDecision?:string) {
  // The full user wording is already in the protected postContext.message.
  const withPhoto = photoId
    ? `${instruction}${photoPrefix}${photoId} na arte como foto do produto. Preserve a identidade e as características visuais do produto fotografado.`
    : instruction;
  const context=confirmedDecision?`${withPhoto}\nDecisão confirmada pela pessoa: ${confirmedDecision}`:withPhoto;
  const withRequest = `${context}\n\nPedido: ${message.trim()}`;
  return withRequest.length <= 4000 ? withRequest : context;
}

/** Project only an exact composer instruction, using the request frozen at send time. */
export function firstPostDisplayText({id,text}:StudioMessage, adjustments:StudioState['adjustments']) {
  if(!text.startsWith(instruction))return text;
  const message=adjustments.find(item=>item.messageId===id)?.context.postContext?.message;
  if(!message)return text;
  const photo=text.startsWith(photoPrefix,instruction.length)?text.slice(instruction.length+photoPrefix.length).split(' ',1)[0]:undefined;
  const generated=firstPostInstruction(message,photo)===text||
    composerDateConflict(message)?.some(day=>firstPostInstruction(message,photo,composerDayDecision(day))===text);
  return generated?message.trim():text;
}

/** Two separately attributed dates require a decision. Mentioning a range does not. */
export function composerDateConflict(message:string) {
  const weekdays='segunda-feira|terça-feira|quarta-feira|quinta-feira|sexta-feira|sábado|domingo';
  const namedDay=(context:string)=>message.match(new RegExp('\\b(?:'+context+')\\b[^.!?\\n]*?('+weekdays+')\\b','iu'))?.[1]?.toLowerCase();
  const event=namedDay('oficina|evento|aula|encontro');
  const agenda=namedDay('na agenda|no calendário|na programação');
  return event&&agenda&&event!==agenda?[event,agenda].map(day=>day[0].toUpperCase()+day.slice(1)):null;
}

export function firstPostContextFingerprint(
  state: StudioState,
  pieceId: string,
) {
  return JSON.stringify([
    state.posts[pieceId]?.name, postContext(state,pieceId), postFormatOf(state,pieceId), postTargetFrameCountOf(state,pieceId),
    state.brief, state.persona, state.offerFacts, conversationDirection(state,pieceId),
  ]);
}
