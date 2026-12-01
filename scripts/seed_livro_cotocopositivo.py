"""
Seed local do Livro Cotocopositivo 2026 a partir do PDF escaneado.
Extrai os 365 dias em blocos de páginas via Gemini Multimodal e faz upsert
seguro no Supabase (preservando reflexões já concluídas).
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import io
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from supabase import create_client

DEFAULT_PDF_PATH = Path(r"C:\Users\shev\Downloads\pdf-365-reflexoes-estoicas.pdf")
SCRIPT_DIR = Path(__file__).resolve().parent
REPO_DIR = SCRIPT_DIR.parent
ORCHESTRATOR_ENV = Path(r"C:\Users\shev\Documents\_orchestrator\.env")
CACHE_PATH = SCRIPT_DIR / ".livro_seed_cache.json"

GEMINI_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.5-flash",
]

DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
MONTH_NAMES = {
    1: "Janeiro",
    2: "Fevereiro",
    3: "Março",
    4: "Abril",
    5: "Maio",
    6: "Junho",
    7: "Julho",
    8: "Agosto",
    9: "Setembro",
    10: "Outubro",
    11: "Novembro",
    12: "Dezembro",
}

EXTRACTION_PROMPT = """Você está transcrevendo um livro escaneado de 365 reflexões diárias ("365 Reflexões Estoicas").
Extraia TODAS as reflexões diárias visíveis nestas páginas em formato JSON.

Retorne um objeto JSON com a chave "itens", contendo uma lista de objetos com exatamente estes campos:
- "dia": número inteiro do dia do mês (1 a 31)
- "mes": número inteiro do mês (1 a 12)
- "autor_original": string com o nome do autor citado, ou null se não houver
- "obra_referencia": string com o título da obra/livro citado, ou null se não houver
- "texto_original": string com a transcrição COMPLETA e fiel da citação e da reflexão do dia em português (corrigindo apenas quebras de linha no meio de frases, sem resumir nem omitir nada).

Se alguma página for apenas capa, sumário ou página em branco sem reflexão diária, ignore-a.
Retorne APENAS o JSON válido."""


def load_env_files() -> dict[str, str]:
    env: dict[str, str] = {}
    for env_path in (ORCHESTRATOR_ENV, REPO_DIR / ".env"):
        if not env_path.exists():
            continue
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            env[key.strip()] = val.strip().strip('"').strip("'")
    for k, v in os.environ.items():
        if v:
            env[k] = v
    return env


def to_dia_ano(dia: int, mes: int) -> int:
    acc = sum(DAYS_PER_MONTH[: mes - 1])
    clamped = min(max(1, dia), DAYS_PER_MONTH[mes - 1])
    return min(365, acc + clamped)


def call_gemini_pdf_chunk(pdf_bytes: bytes, api_key: str) -> list[dict]:
    b64_pdf = base64.b64encode(pdf_bytes).decode("ascii")
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "inline_data": {
                            "mime_type": "application/pdf",
                            "data": b64_pdf,
                        }
                    },
                    {"text": EXTRACTION_PROMPT},
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
            "response_mime_type": "application/json",
            "maxOutputTokens": 16384,
        },
    }

    last_err: Exception | None = None
    for attempt in range(2):
        for model in GEMINI_MODELS:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            req = urllib.request.Request(
                url,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=180) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                    candidates = body.get("candidates") or []
                    if not candidates:
                        raise RuntimeError(f"Sem candidates ({model}): {str(body)[:200]}")
                    content = candidates[0].get("content") or {}
                    parts = content.get("parts") or []
                    if not parts:
                        finish_reason = candidates[0].get("finishReason", "UNKNOWN")
                        raise RuntimeError(f"Sem parts ({model}, finishReason={finish_reason})")
                    raw_text = str(parts[0].get("text") or "").strip()
                    if raw_text.startswith("```"):
                        raw_text = raw_text.strip("`")
                        if raw_text.startswith("json"):
                            raw_text = raw_text[4:].strip()
                    parsed = json.loads(raw_text)
                    itens = parsed.get("itens", [])
                    if isinstance(itens, list):
                        return itens
                    raise RuntimeError(f"JSON sem lista 'itens' ({model})")
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="ignore")
                last_err = RuntimeError(f"HTTP {e.code} ({model}): {err_body[:300]}")
                if e.code == 429:
                    time.sleep(20)
                    continue
                if e.code in (404, 503):
                    time.sleep(3)
                    continue
                raise last_err from e
            except Exception as e:
                last_err = e
                continue
        if attempt == 0:
            time.sleep(10)

    raise RuntimeError(f"Falha ao extrair chunk com Gemini: {last_err}")


def extract_all_days(pdf_path: Path, api_key: str, chunk_size: int = 4) -> dict[int, dict]:
    reader = PdfReader(str(pdf_path))
    total_pages = len(reader.pages)
    print(f"PDF carregado: {total_pages} páginas.", flush=True)

    cache: dict[str, list[dict]] = {}
    if CACHE_PATH.exists():
        cache = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    cache_lock = threading.Lock()

    chunks: list[tuple[int, int, str, bytes | None]] = []
    for start in range(0, total_pages, chunk_size):
        end = min(total_pages, start + chunk_size)
        chunk_key = f"{start}:{end}"
        if chunk_key in cache:
            chunks.append((start, end, chunk_key, None))
        else:
            writer = PdfWriter()
            for p in range(start, end):
                writer.add_page(reader.pages[p])
            buf = io.BytesIO()
            writer.write(buf)
            chunks.append((start, end, chunk_key, buf.getvalue()))

    def process_chunk(item: tuple[int, int, str, bytes | None]) -> list[dict]:
        start, end, chunk_key, pdf_bytes = item
        if pdf_bytes is None:
            itens = cache[chunk_key]
            print(f"  [cache] Páginas {start + 1}-{end}: {len(itens)} itens", flush=True)
            return itens
        print(f"  [gemini] Extraindo páginas {start + 1}-{end}...", flush=True)
        itens = call_gemini_pdf_chunk(pdf_bytes, api_key)
        with cache_lock:
            cache[chunk_key] = itens
            CACHE_PATH.write_text(
                json.dumps(cache, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        print(f"  [ok] Páginas {start + 1}-{end}: {len(itens)} itens", flush=True)
        return itens

    by_dia_ano: dict[int, dict] = {}
    all_extracted: list[dict] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
        for itens in executor.map(process_chunk, chunks):
            all_extracted.extend(itens)

    for item in all_extracted:
            try:
                dia = int(item["dia"])
                mes = int(item["mes"])
                texto = str(item.get("texto_original") or "").strip()
            except (KeyError, TypeError, ValueError):
                continue

            if not (1 <= mes <= 12 and 1 <= dia <= 31 and len(texto) >= 10):
                continue

            dia_ano = to_dia_ano(dia, mes)
            data_label = f"{dia} de {MONTH_NAMES[mes]}"
            autor = item.get("autor_original")
            obra = item.get("obra_referencia")

            record = {
                "dia_ano": dia_ano,
                "data_label": data_label,
                "mes": mes,
                "autor_original": str(autor).strip()[:150] if autor else None,
                "obra_referencia": str(obra).strip()[:200] if obra else None,
                "texto_original": texto,
            }

            existing = by_dia_ano.get(dia_ano)
            if not existing or len(texto) > len(existing["texto_original"]):
                by_dia_ano[dia_ano] = record

    return by_dia_ano


def sync_to_supabase(records: dict[int, dict], env: dict[str, str]) -> None:
    supabase_url = env.get("SUPABASE_URL") or env.get("VITE_SUPABASE_URL")
    supabase_key = (
        env.get("SUPABASE_SERVICE_ROLE_KEY")
        or env.get("SUPABASE_KEY")
        or env.get("VITE_SUPABASE_ANON_KEY")
    )
    if not supabase_url or not supabase_key:
        raise RuntimeError("SUPABASE_URL ou SUPABASE_KEY não configurados.")

    client = create_client(supabase_url, supabase_key)
    existing_resp = client.table("livro_cotocopositivo").select("dia_ano").execute()
    existing_days = {int(r["dia_ano"]) for r in (existing_resp.data or [])}

    to_insert = []
    to_update = []
    for dia_ano in sorted(records):
        rec = records[dia_ano]
        if dia_ano in existing_days:
            to_update.append(rec)
        else:
            to_insert.append({**rec, "status": "pendente"})

    for i in range(0, len(to_insert), 100):
        client.table("livro_cotocopositivo").insert(to_insert[i : i + 100]).execute()

    for rec in to_update:
        dia_ano = rec["dia_ano"]
        client.table("livro_cotocopositivo").update(
            {
                "data_label": rec["data_label"],
                "mes": rec["mes"],
                "autor_original": rec["autor_original"],
                "obra_referencia": rec["obra_referencia"],
                "texto_original": rec["texto_original"],
            }
        ).eq("dia_ano", dia_ano).execute()

    print(
        f"Supabase sincronizado! Total: {len(records)} | "
        f"Novos: {len(to_insert)} | Atualizados: {len(to_update)}"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed Livro Cotocopositivo 2026")
    parser.add_argument("--pdf", type=Path, default=DEFAULT_PDF_PATH)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    if not args.pdf.exists():
        print(f"ERRO: PDF não encontrado em {args.pdf}", file=sys.stderr)
        return 1

    env = load_env_files()
    api_key = env.get("GEMINI_API_KEY") or env.get("VITE_GEMINI_API_KEY")
    if not api_key:
        print("ERRO: GEMINI_API_KEY não encontrada no .env.", file=sys.stderr)
        return 1

    records = extract_all_days(args.pdf, api_key)
    print(f"Total de dias únicos extraídos: {len(records)} / 365")

    if args.dry_run:
        return 0

    try:
        sync_to_supabase(records, env)
    except Exception as exc:
        print(
            f"ERRO ao sincronizar com Supabase: {exc}\n"
            "Certifique-se de ter executado scripts/migration_livro_cotocopositivo.sql "
            "no SQL Editor do Supabase.",
            file=sys.stderr,
        )
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
