import { requireOptionalNativeModule } from 'expo';

type MusicResult = { ok: boolean; state?: string; reason?: string; title?: string; artist?: string; count?: number; kind?: string };
type MusicModule = {
  authorize(): Promise<boolean>;
  command(action: string, kind: string, term: string): Promise<MusicResult>;
};

const music = requireOptionalNativeModule<MusicModule>('BeyondRepMusic');
export const nativeMusicAvailable = !!music;

export async function nativeMusicCommand(message: unknown, current: () => boolean): Promise<MusicResult> {
  const m = message as { action?: unknown; kind?: unknown; term?: unknown } | null;
  const action = m?.action;
  if (typeof action !== 'string' || !['authorize','search','play','resume','pause','stop','next','previous','status'].includes(action))
    return {ok:false,reason:'unsupported'};
  if (!music || !current()) return {ok:false,reason:'unavailable'};
  if (action === 'authorize') return {ok:await music.authorize(),reason:'permission'};
  const kind = m?.kind ?? 'any', term = m?.term ?? '';
  if (typeof kind !== 'string' || !['any','song','artist','album','playlist'].includes(kind) ||
      typeof term !== 'string' || term.length > 120 || (action === 'search' && !term.trim()))
    return {ok:false,reason:'query'};
  if (!current()) return {ok:false,reason:'unavailable'};
  return music.command(action,kind,term.trim());
}
