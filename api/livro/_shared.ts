import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface LivroRegistro {
  id: number;
  dia_ano: number;
  data_label: string;
  mes: number;
  autor_original: string | null;
  obra_referencia: string | null;
  texto_original: string;
  versao_pt: string | null;
  versao_en: string | null;
  status: 'pendente' | 'concluido';
  atualizado_em: string;
}

export interface LivroStats {
  total: number;
  concluidas: number;
  faltantes: number;
  percentual: number;
}

const DEFAULT_SUPABASE_URL = 'https://eyinimyrycqaafupkaaa.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV5aW5pbXlyeWNxYWFmdXBrYWFhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUzOTEzNjAsImV4cCI6MjExMDk2NzM2MH0.s8hXWZ7FEg8CF0gccz9_txft-2nui1bEX_NPosdHaZ4';

export function getServerSupabase(): SupabaseClient {
  const url =
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL;

  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_ANON_KEY;

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function computeLivroStats(
  supabase: SupabaseClient
): Promise<LivroStats> {
  const { data, error } = await supabase
    .from('livro_cotocopositivo')
    .select('status');

  if (error) {
    throw new Error(`Erro ao calcular estatísticas: ${error.message}`);
  }

  const rows = data || [];
  const total = rows.length;
  const concluidas = rows.filter((r) => r.status === 'concluido').length;
  const faltantes = Math.max(0, total - concluidas);
  const percentual =
    total > 0 ? Math.round((concluidas / total) * 1000) / 10 : 0;

  return { total, concluidas, faltantes, percentual };
}

export function parseJsonBody<T = Record<string, unknown>>(req: any): T {
  if (!req.body) return {} as T;
  if (typeof req.body === 'string') {
    return JSON.parse(req.body || '{}') as T;
  }
  return req.body as T;
}
