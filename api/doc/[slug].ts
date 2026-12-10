import { getServerSupabase, parseJsonBody } from '../livro/_shared.js';

const NO_CACHE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'Access-Control-Allow-Origin': '*',
};

function setHeaders(res: any, headers: Record<string, string>) {
  for (const [key, value] of Object.entries(headers)) {
    res.setHeader(key, value);
  }
}

function extractSlug(req: any): string {
  const raw = req.query?.slug;
  if (Array.isArray(raw)) return String(raw[0] || '').trim();
  return String(raw || '').trim();
}

function isAuthorizedPost(req: any): boolean {
  const authHeader = String(req.headers?.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;

  const validTokens = [
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SUPABASE_SECRET_KEY,
    process.env.HQ_BRIDGE_TOKEN,
  ].filter((t): t is string => Boolean(t && t.trim()));

  return validTokens.some((expected) => expected.trim() === token);
}

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    setHeaders(res, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    res.status(204).end();
    return;
  }

  const slug = extractSlug(req);
  if (!slug) {
    setHeaders(res, NO_CACHE_HEADERS);
    res.status(400).send('Slug obrigatório.');
    return;
  }

  const supabase = getServerSupabase();

  if (req.method === 'GET') {
    try {
      const { data, error } = await supabase
        .from('hq_shared_docs')
        .select('content, updated_at, updated_by')
        .eq('slug', slug)
        .maybeSingle();

      if (error) {
        setHeaders(res, NO_CACHE_HEADERS);
        res.status(500).send(`Erro ao buscar documento: ${error.message}`);
        return;
      }

      if (!data) {
        setHeaders(res, NO_CACHE_HEADERS);
        res.status(404).send(`Documento não encontrado: ${slug}`);
        return;
      }

      setHeaders(res, {
        ...NO_CACHE_HEADERS,
        'X-Doc-Updated-At': String(data.updated_at || ''),
        'X-Doc-Updated-By': String(data.updated_by || 'shev-bridge'),
      });
      res.status(200).send(data.content);
      return;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro interno ao ler documento.';
      setHeaders(res, NO_CACHE_HEADERS);
      res.status(500).send(message);
      return;
    }
  }

  if (req.method === 'POST') {
    if (!isAuthorizedPost(req)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const body = parseJsonBody<{
        title?: string;
        content?: string;
        updated_by?: string;
      }>(req);

      if (typeof body.content !== 'string') {
        res.status(400).json({ error: 'Campo "content" (string) obrigatório.' });
        return;
      }

      const payload = {
        slug,
        title: (body.title && body.title.trim()) || slug,
        content: body.content,
        updated_by: (body.updated_by && body.updated_by.trim()) || 'api-post',
      };

      const { data, error } = await supabase
        .from('hq_shared_docs')
        .upsert(payload, { onConflict: 'slug' })
        .select('slug, title, updated_by, updated_at')
        .single();

      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }

      res.status(200).json({ ok: true, doc: data });
      return;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro interno ao salvar documento.';
      res.status(500).json({ error: message });
      return;
    }
  }

  setHeaders(res, NO_CACHE_HEADERS);
  res.status(405).send('Method not allowed');
}
