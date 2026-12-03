interface CheckoutTarget {
  id: string;
  brand: string;
  name: string;
  url: string;
  price: number | null;
}

const CHECKOUT_TARGETS: CheckoutTarget[] = [
  {
    id: 'desafio-30-dias',
    brand: 'CotocoPositivo',
    name: 'Desafio 30 Dias de Clareza Mental',
    url: 'https://pay.hotmart.com/L108783003K?off=tjxbvq00',
    price: 19.9,
  },
  {
    id: 'bem-estar-3-etapas',
    brand: 'CotocoPositivo',
    name: 'Técnicas Simples de Bem-Estar em 3 Etapas',
    url: 'https://pay.hotmart.com/Y105534592Y',
    price: null,
  },
  {
    id: 'multi-agentes-ia',
    brand: 'CotocoPositivo',
    name: 'Criando Meu Primeiro Multi-Agentes de IA',
    url: 'https://pay.hotmart.com/N105811785J',
    price: null,
  },
  {
    id: 'vitrine-express',
    brand: 'Control 4 Sistemas',
    name: 'Vitrine Express (Contratação 100% Online)',
    url: 'https://pay.hotmart.com/W108591562M',
    price: null,
  },
];

async function probeCheckout(target: CheckoutTarget) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const response = await fetch(target.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Control4-HQ-HealthCheck/1.0 (+https://control4-hq.vercel.app)',
      },
    });

    const latencyMs = Date.now() - startedAt;
    const html = await response.text();
    const lower = html.toLowerCase();
    const unavailable =
      lower.includes('não está mais disponível') ||
      lower.includes('produto não encontrado') ||
      lower.includes('offer not found') ||
      lower.includes('indisponível');

    return {
      ...target,
      ok: response.ok && !unavailable,
      httpStatus: response.status,
      unavailable,
      finalUrl: response.url,
      latencyMs,
    };
  } catch (err) {
    return {
      ...target,
      ok: false,
      httpStatus: 0,
      unavailable: false,
      finalUrl: target.url,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Request failed',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const results = await Promise.all(CHECKOUT_TARGETS.map(probeCheckout));
  const allHealthy = results.every((item) => item.ok);

  res.status(200).json({
    ok: allHealthy,
    checkedAt: new Date().toISOString(),
    results,
  });
}
