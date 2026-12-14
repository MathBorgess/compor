const IG_CAPTION_LIMIT = 2200;
const IG_CAPTION_WARNING = 2000;

export default function StudioCaptionCount({ length, id, prefix }: { length: number; id?: string; prefix?: string }) {
  const status = length > IG_CAPTION_LIMIT ? 'over' : length >= IG_CAPTION_WARNING ? 'near' : undefined;

  return <span id={id} className="studio-hint studio-caption-count" data-status={status}>
    {prefix}{length} / {IG_CAPTION_LIMIT} caracteres
    {status === 'over' ? ' · Limite do Instagram excedido' : status === 'near' ? ' · Próximo do limite do Instagram' : null}
  </span>;
}
