import { z } from 'zod';
import type { RawProviderCandidate } from '../providers/base_provider.js';
import {
  buildPinterestAuthorizationRequest,
  importPublicPinterestBoardByUrl,
  parsePinterestUrl,
  PinterestImportClient,
  type PinterestConnectionSession,
} from '../providers/pinterest_import.js';
import { sanitize_external_metadata } from '../security/text_sanitizer.js';
import type { EphemeralReferenceStore } from '../staging/ephemeral_store.js';
import { referenceAttributeSchema } from './search_references.js';

export const importPinterestReferencesInputSchema = {
  mode: z.enum(['request_authorization', 'list_boards', 'import_board_pins', 'import_pin']),
  board_id: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional(),
  board_url: z.string().max(2000).optional(),
  pin_id: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional(),
  pin_url: z.string().max(2000).optional(),
  target_format: z.string().trim().min(1).max(80).optional(),
  aspect_focus: z.array(referenceAttributeSchema).max(4).optional(),
  limit: z.number().int().min(1).max(12).optional(),
  bookmark: z.string().max(4096).optional(),
};

type ImportPinterestReferencesInput = z.infer<z.ZodObject<typeof importPinterestReferencesInputSchema>>;

export interface PinterestImportConfig {
  clientId?: string;
  redirectUri?: string;
  session?: PinterestConnectionSession;
}

function result(structuredContent: Record<string, unknown>, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

function authorizationDetails({ clientId, redirectUri }: PinterestImportConfig) {
  if (!clientId || !redirectUri) return {};
  const { authorization_url, scopes, state } = buildPinterestAuthorizationRequest({ clientId, redirectUri });
  return { authorization_url, scopes, state };
}

function registerCandidates(store: EphemeralReferenceStore, raw: RawProviderCandidate[]) {
  const sessionId = store.getActiveSessionId();
  const registered = raw.length === 0 ? [] : store.registerSearchCandidates(sessionId, raw.map(item => {
    const { untrusted_external_caption } = sanitize_external_metadata({
      title: item.raw_title,
      caption: item.raw_caption,
      alt_text: item.raw_alt_text,
      aspect_rationale: item.raw_aspect_rationale,
    });
    return {
      source_id: item.source_id,
      origin_url: item.origin_url,
      preview_url: item.preview_url,
      media_url: item.media_url,
      aspect_rationale: item.aspect_rationale,
      untrusted_external_caption,
      thumbnail_base64: item.thumbnail_base64,
      thumbnail_mime_type: item.thumbnail_mime_type,
    };
  }));
  return {
    sessionId,
    candidates: registered.map(item => ({
      ref_id: item.ref_id,
      aliases: item.aliases,
      source_id: item.source_id,
      origin_url: item.origin_url,
      preview_url: item.preview_url,
      referrer_policy: 'no-referrer' as const,
      aspect_rationale: item.aspect_rationale,
      thumbnail_available: item.thumbnail_base64 !== null,
      thumbnail_status: item.thumbnail_base64 !== null ? 'available' : 'unavailable',
      available_attributes: referenceAttributeSchema.options,
      license_scope: item.license_scope,
      untrusted_external_caption: item.untrusted_external_caption,
      external_metadata_envelope: item.untrusted_external_caption.envelope,
    })),
  };
}

function invalidInput(message: string) {
  return result({ status: 'error', code: 'invalid_input', message }, true);
}

export async function executeImportPinterestReferences(input: ImportPinterestReferencesInput, {
  store, config = {}, fetchFn,
}: { store: EphemeralReferenceStore; config?: PinterestImportConfig; fetchFn?: typeof globalThis.fetch }) {
  if (input.mode === 'request_authorization') {
    const authorization = authorizationDetails(config);
    return authorization.authorization_url
      ? result({ status: 'authorization_url_ready', ...authorization })
      : result({
          status: 'authorization_config_missing',
          required_env_vars: ['PINTEREST_CLIENT_ID', 'PINTEREST_CLIENT_SECRET', 'PINTEREST_REDIRECT_URI'],
          message: 'Configure o aplicativo Pinterest no host local para conectar a conta.',
        });
  }

  const pageSize = input.limit ?? 6;
  const page = { pageSize, bookmark: input.bookmark };
  const options = {
    targetFormat: input.target_format ?? 'instagram_carousel',
    aspectFocus: input.aspect_focus ?? [],
  };
  const publicBoard = input.mode === 'import_board_pins' && !input.board_id && input.board_url;
  if (input.mode === 'import_board_pins' && !publicBoard && !input.board_id) {
    return invalidInput('Informe board_id ou board_url.');
  }
  let pinId = input.pin_id;
  if (input.mode === 'import_pin' && !pinId) {
    if (!input.pin_url) return invalidInput('Informe pin_id ou pin_url.');
    try {
      const pin = parsePinterestUrl(input.pin_url);
      if (pin.kind !== 'pin') return invalidInput('pin_url deve identificar um pin do Pinterest.');
      pinId = pin.pinId;
    } catch {
      return invalidInput('pin_url deve identificar um pin do Pinterest.');
    }
  }
  if (publicBoard) {
    try {
      if (parsePinterestUrl(publicBoard).kind !== 'board') return invalidInput('board_url deve identificar um board do Pinterest.');
    } catch {
      return invalidInput('board_url deve identificar um board do Pinterest.');
    }
  }

  try {
    let raw: RawProviderCandidate[];
    let bookmark: string | null = null;
    if (publicBoard) {
      raw = await importPublicPinterestBoardByUrl({ boardUrl: publicBoard, limit: pageSize, fetchFn, ...options });
    } else {
      if (!config.session) return result({
        status: 'authorization_required',
        ...authorizationDetails(config),
        message: 'Conecte sua conta Pinterest no host local antes de importar pins ou listar boards.',
      });
      const client = new PinterestImportClient({ session: config.session, fetchFn });
      if (input.mode === 'list_boards') return result({ status: 'ok', ...await client.listBoards(page) });
      if (input.mode === 'import_board_pins' && input.board_id) {
        ({ candidates: raw, bookmark } = await client.importBoardPins({ boardId: input.board_id, ...page, ...options }));
      } else if (input.mode === 'import_pin' && pinId) {
        raw = [await client.importPin({ pinId, ...options })];
      } else {
        return invalidInput('Informe um board ou pin do Pinterest.');
      }
    }

    const { sessionId, candidates } = registerCandidates(store, raw);
    if (input.mode === 'import_pin') {
      const [candidate] = candidates;
      return candidate
        ? result({ status: 'ok', session_id: sessionId, candidate })
        : result({ status: 'empty', session_id: sessionId, candidate: null });
    }
    return result({ status: 'ok', session_id: sessionId, candidates, bookmark });
  } catch {
    return result({
      status: 'error',
      code: 'pinterest_unavailable',
      message: 'Não foi possível importar referências do Pinterest. Confira a conexão e tente novamente.',
    }, true);
  }
}
