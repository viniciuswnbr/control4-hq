import { createRequire } from 'node:module';
import Busboy from 'busboy';
import { getServerSupabase } from './_shared.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const require = createRequire(import.meta.url);

interface ParsedDia {
  dia_ano: number;
  data_label: string;
  mes: number;
  autor_original: string | null;
  obra_referencia: string | null;
  texto_original: string;
}

const MESES_MAP: Record<string, { num: number; nome: string }> = {
  janeiro: { num: 1, nome: 'Janeiro' },
  fevereiro: { num: 2, nome: 'Fevereiro' },
  marco: { num: 3, nome: 'Março' },
  abril: { num: 4, nome: 'Abril' },
  maio: { num: 5, nome: 'Maio' },
  junho: { num: 6, nome: 'Junho' },
  julho: { num: 7, nome: 'Julho' },
  agosto: { num: 8, nome: 'Agosto' },
  setembro: { num: 9, nome: 'Setembro' },
  outubro: { num: 10, nome: 'Outubro' },
  novembro: { num: 11, nome: 'Novembro' },
  dezembro: { num: 12, nome: 'Dezembro' },
};

const DIAS_POR_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function normalizeMonthKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function toDiaAno(dia: number, mes: number): number {
  let acc = 0;
  for (let i = 0; i < mes - 1; i++) {
    acc += DIAS_POR_MES[i];
  }
  const maxDiaMes = DIAS_POR_MES[mes - 1] || 31;
  const clampedDia = Math.min(Math.max(1, dia), maxDiaMes);
  return Math.min(365, acc + clampedDia);
}

function cleanPdfBlockText(raw: string): string {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    // Remove números de página isolados no rodapé/cabeçalho
    .filter((line) => !/^\d{1,3}$/.test(line));

  const paragraphs: string[] = [];
  let current = '';

  for (const line of lines) {
    if (!line) {
      if (current) {
        paragraphs.push(current.trim());
        current = '';
      }
      continue;
    }

    // Preserva linha de atribuição separada
    if (/^[—–-]\s*\S/.test(line) && current) {
      paragraphs.push(current.trim());
      current = line;
      continue;
    }

    if (!current) {
      current = line;
    } else if (/[.!?:"”»)]$/.test(current) && /^[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ“"«(—–-]/.test(line)) {
      paragraphs.push(current.trim());
      current = line;
    } else {
      // Junta quebra de linha de fluxo contínuo do PDF
      current = `${current} ${line}`;
    }
  }

  if (current) {
    paragraphs.push(current.trim());
  }

  return paragraphs.join('\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}

function extractAttribution(cleanText: string): {
  texto: string;
  autor: string | null;
  obra: string | null;
} {
  const parts = cleanText.split('\n\n').filter(Boolean);
  if (parts.length < 2) {
    return { texto: cleanText, autor: null, obra: null };
  }

  const last = parts[parts.length - 1].trim();
  const isAttributionLine =
    /^[—–-]\s*/.test(last) ||
    /^(?:Fonte|Obra|Livro|Autor)\s*:/i.test(last) ||
    (last.length <= 140 && !/[.!?]$/.test(last));

  if (!isAttributionLine) {
    return { texto: cleanText, autor: null, obra: null };
  }

  const body = parts.slice(0, -1).join('\n\n').trim();
  const stripped = last
    .replace(/^[—–-]\s*/, '')
    .replace(/^(?:Fonte|Obra|Livro|Autor)\s*:\s*/i, '')
    .trim();

  // Tenta separar "Autor, Obra" ou "Autor — Obra" ou "Autor (Obra)"
  const parenMatch = stripped.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (parenMatch) {
    return {
      texto: body,
      autor: parenMatch[1].trim().slice(0, 150) || null,
      obra: parenMatch[2].trim().slice(0, 200) || null,
    };
  }

  const sepMatch = stripped.match(/^(.+?)\s*(?:,|—|–|\s-\s|;|\bem\b|\bin\b)\s*(.+)$/i);
  if (sepMatch) {
    return {
      texto: body,
      autor: sepMatch[1].trim().slice(0, 150) || null,
      obra: sepMatch[2].trim().slice(0, 200) || null,
    };
  }

  return {
    texto: body,
    autor: stripped.slice(0, 150) || null,
    obra: null,
  };
}

function parseCamelotPdfText(rawText: string): ParsedDia[] {
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ');

  // Casa padrões como "22 de Março", "01 de janeiro", "5 de Marco — ..."
  const dateHeaderRegex =
    /(?:^|\n)\s*(\d{1,2})\s+de\s+(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b[^\n]*/gi;

  const matches = Array.from(normalized.matchAll(dateHeaderRegex));
  const byDiaAno = new Map<number, ParsedDia>();

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const diaNum = Number.parseInt(match[1], 10);
    const mesInfo = MESES_MAP[normalizeMonthKey(match[2])];
    if (!mesInfo || !Number.isFinite(diaNum) || diaNum < 1 || diaNum > 31) {
      continue;
    }

    const startIdx = (match.index ?? 0) + match[0].length;
    const endIdx =
      i + 1 < matches.length
        ? (matches[i + 1].index ?? normalized.length)
        : normalized.length;

    const rawBody = normalized.slice(startIdx, endIdx).trim();
    const cleaned = cleanPdfBlockText(rawBody);
    if (!cleaned || cleaned.length < 10) {
      continue;
    }

    const dia_ano = toDiaAno(diaNum, mesInfo.num);
    const data_label = `${diaNum} de ${mesInfo.nome}`;
    const { texto, autor, obra } = extractAttribution(cleaned);

    const existing = byDiaAno.get(dia_ano);
    // Se a data aparecer no sumário e depois no conteúdo, mantém o bloco mais completo
    if (!existing || texto.length > existing.texto_original.length) {
      byDiaAno.set(dia_ano, {
        dia_ano,
        data_label,
        mes: mesInfo.num,
        autor_original: autor,
        obra_referencia: obra,
        texto_original: texto,
      });
    }
  }

  return Array.from(byDiaAno.values()).sort((a, b) => a.dia_ano - b.dia_ano);
}

function readMultipartPdfBuffer(req: any): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '');
    if (!contentType.includes('multipart/form-data')) {
      reject(new Error('Envie o arquivo PDF via multipart/form-data.'));
      return;
    }

    const busboy = Busboy({
      headers: req.headers,
      limits: { fileSize: 25 * 1024 * 1024, files: 1 },
    });

    const chunks: Buffer[] = [];
    let foundFile = false;

    busboy.on('file', (_fieldname, file) => {
      foundFile = true;
      file.on('data', (chunk: Buffer) => chunks.push(chunk));
      file.on('limit', () =>
        reject(new Error('O arquivo PDF excede o limite de 25 MB.'))
      );
    });

    busboy.on('error', (err) => reject(err));
    busboy.on('finish', () => {
      if (!foundFile || chunks.length === 0) {
        reject(new Error('Nenhum arquivo PDF válido foi recebido.'));
        return;
      }
      resolve(Buffer.concat(chunks));
    });

    req.pipe(busboy);
  });
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const pdfBuffer = await readMultipartPdfBuffer(req);
    const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (
      buf: Buffer
    ) => Promise<{ text: string; numpages: number }>;

    const parsedPdf = await pdfParse(pdfBuffer);
    const dias = parseCamelotPdfText(parsedPdf.text || '');

    if (dias.length === 0) {
      res.status(422).json({
        error:
          'Não foi possível identificar reflexões com datas no formato "DD de Mês" neste PDF.',
      });
      return;
    }

    const supabase = getServerSupabase();
    const { data: existingRows, error: fetchError } = await supabase
      .from('livro_cotocopositivo')
      .select('dia_ano, status');

    if (fetchError) {
      throw new Error(`Erro ao consultar tabela existente: ${fetchError.message}`);
    }

    const existingSet = new Set(
      (existingRows || []).map((row) => Number(row.dia_ano))
    );

    const toInsert: ParsedDia[] = [];
    const toUpdate: ParsedDia[] = [];

    for (const item of dias) {
      if (existingSet.has(item.dia_ano)) {
        toUpdate.push(item);
      } else {
        toInsert.push(item);
      }
    }

    // Insere novos dias em lotes de 100
    for (let i = 0; i < toInsert.length; i += 100) {
      const batch = toInsert.slice(i, i + 100).map((item) => ({
        ...item,
        status: 'pendente',
      }));
      const { error } = await supabase
        .from('livro_cotocopositivo')
        .insert(batch);
      if (error) {
        throw new Error(`Erro ao inserir novos dias: ${error.message}`);
      }
    }

    // Atualiza apenas metadados originais dos dias existentes, preservando versao_pt, versao_en e status
    for (let i = 0; i < toUpdate.length; i += 25) {
      const batch = toUpdate.slice(i, i + 25);
      await Promise.all(
        batch.map(async (item) => {
          const { error } = await supabase
            .from('livro_cotocopositivo')
            .update({
              data_label: item.data_label,
              mes: item.mes,
              autor_original: item.autor_original,
              obra_referencia: item.obra_referencia,
              texto_original: item.texto_original,
            })
            .eq('dia_ano', item.dia_ano);
          if (error) {
            throw new Error(
              `Erro ao atualizar dia ${item.dia_ano}: ${error.message}`
            );
          }
        })
      );
    }

    res.status(200).json({
      total_importado: dias.length,
      novos: toInsert.length,
      atualizados: toUpdate.length,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro interno ao importar PDF.';
    res.status(500).json({ error: message });
  }
}
