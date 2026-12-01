import {
  computeLivroStats,
  getServerSupabase,
  type LivroRegistro,
} from './_shared.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const tab = String(req.query?.tab || 'fila');
    const mesParam = String(req.query?.mes || 'todos');
    const busca = String(req.query?.busca || '').trim().toLowerCase();

    const supabase = getServerSupabase();
    const stats = await computeLivroStats(supabase);

    let query = supabase
      .from('livro_cotocopositivo')
      .select('*')
      .order('dia_ano', { ascending: true });

    if (tab === 'fila') {
      query = query.eq('status', 'pendente').limit(5);
    } else if (tab === 'concluidas') {
      query = query.eq('status', 'concluido');
    } else if (tab === 'faltantes') {
      query = query.eq('status', 'pendente');
    }

    if (tab !== 'fila' && mesParam !== 'todos') {
      const mesNum = Number.parseInt(mesParam, 10);
      if (Number.isFinite(mesNum) && mesNum >= 1 && mesNum <= 12) {
        query = query.eq('mes', mesNum);
      }
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`Erro ao listar reflexões: ${error.message}`);
    }

    let itens = (data || []) as LivroRegistro[];

    if (tab !== 'fila' && busca) {
      itens = itens.filter((item) => {
        const haystack = [
          item.data_label,
          item.autor_original || '',
          item.obra_referencia || '',
          item.texto_original,
          item.versao_pt || '',
          item.versao_en || '',
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(busca);
      });
    }

    res.status(200).json({ itens, stats });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro interno ao buscar registros.';
    res.status(500).json({ error: message });
  }
}
