export default function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(410).json({
    ok: false,
    status: 410,
    error: 'gone',
    message: 'Radar Ofertas foi desativado permanentemente.',
    method: req?.method || 'GET',
  });
}
