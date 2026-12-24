import argparse
import gc
import json
import os
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright
from supabase import create_client


def load_env_files():
    """Carrega variáveis do .env local ou do _orchestrator/.env sem sobrescrever o ambiente."""
    root_dir = Path(__file__).resolve().parent.parent
    candidates = [
        root_dir / ".env",
        root_dir.parent / "_orchestrator" / ".env",
    ]
    for env_path in candidates:
        if not env_path.is_file():
            continue
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env_files()

SUPABASE_URL = os.getenv("SUPABASE_URL", "https://eyinimyrycqaafupkaaa.supabase.co")
SUPABASE_KEY = os.getenv("SUPABASE_KEY") or os.getenv("SUPABASE_SECRET_KEY") or ""

if not SUPABASE_KEY:
    raise RuntimeError("SUPABASE_KEY não encontrada no ambiente ou nos arquivos .env")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

ACTIVE_STORES = ["Tauste", "Carrefour", "Nagumo", "Pão de Açúcar"]

# Pão de Açúcar — Unidade Av. Independência, 821 (Taubaté/SP, CEP 12031-000 / 12031-001)
PAO_DE_ACUCAR_CEP = os.getenv("PAO_DE_ACUCAR_CEP", "12031000")
PAO_DE_ACUCAR_STORE_ID = int(os.getenv("PAO_DE_ACUCAR_STORE_ID", "461"))
PAO_DE_ACUCAR_SEARCH_API = "https://api.vendas.gpa.digital/pa/search/search"
PAO_DE_ACUCAR_RATE_LIMIT_SEC = 0.35

STOP_WORDS = {
    "de", "da", "do", "das", "dos", "com", "sem", "para", "em", "e", "ou", "tipo",
    "rolos", "rolo", "garrafa", "pet", "squeeze", "frasco", "embalagem", "unidade", "unidades",
}
SEARCH_NOISE_WORDS = {
    "garrafa", "pet", "squeeze", "frasco", "embalagem", "glicerina", "liquido", "sem", "acucar",
}
SIZE_RE = re.compile(r"\b(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|litros?)\b", re.I)
PACK_RE = re.compile(r"\b(\d+)\s*rolos?\b", re.I)
PRICE_RE = re.compile(r"R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})(?!\s*/)")

EXCLUSIONS = {
    "leite": [
        "condensado", "creme de leite", "coco", "doce de leite", "achocolatado",
        "iogurte", "composto lacteo", "bebida lactea", "em po", "cafe com leite",
        "sachet", "sache", "cappuccino", "fermentado", "activia", "yakult",
    ],
    "integral": ["semidesnatado", "semi-desnatado", "desnatado"],
    "arroz": ["tempero", "chips", "biscoito", "bolacha", "farinha", "vinagre", "arroz doce", "bebida"],
    "cafe": ["capsula", "cappuccino", "achocolatado", "filtro", "biscoito", "bala"],
    "azeite": ["sardinha", "atum", "molho", "tempero", "azeitona"],
    "oleo": ["azeite", "corporal", "capilar", "motor"],
    "acucar": ["adocante", "bala", "doce", "achocolatado"],
    "feijao": ["tempero", "caldo"],
    "frango": ["tempero", "caldo", "nuggets", "empanado", "salsicha", "mortadela", "hamburguer"],
    "peito": ["asa", "coxa", "sobrecoxa", "coxinha", "pedacos"],
    "sabao": ["amaciante", "agua sanitaria"],
}


def _ml_to_liters(match: re.Match) -> str:
    val = int(match.group(1))
    if val >= 1000 and val % 100 == 0:
        liters = val / 1000
        return f"{int(liters)}l" if liters.is_integer() else f"{liters:g}l"
    return match.group(0)


def normalize_text(value: str) -> str:
    no_accents = "".join(
        c for c in unicodedata.normalize("NFD", value.lower())
        if unicodedata.category(c) != "Mn"
    )
    no_accents = re.sub(r"(\d),(\d)", r"\1.\2", no_accents)
    no_accents = re.sub(r"\b(\d{4,})\s*ml\b", _ml_to_liters, no_accents)
    no_accents = re.sub(r"\b(\d+(?:\.\d+)?)\s*(litros?)\b", r"\1l", no_accents)
    no_accents = re.sub(r"\b(\d+(?:\.\d+)?)\s+(kg|g|ml|l)\b", r"\1\2", no_accents)
    return no_accents


def build_fallback_query(termo: str) -> str | None:
    """Remove palavras de embalagem/ruído (ex.: Garrafa, Squeeze) para ampliar busca nos sites."""
    tokens = termo.split()
    cleaned = [
        tok for tok in tokens
        if normalize_text(tok) not in SEARCH_NOISE_WORDS and normalize_text(tok) not in {"com", "de", "da", "do"}
    ]
    fallback = " ".join(cleaned).strip()
    if not fallback or fallback.lower() == termo.strip().lower():
        return None
    return fallback


def parse_exclude_keywords(raw_value) -> list[str]:
    if not raw_value:
        return []
    if isinstance(raw_value, list):
        return [normalize_text(str(x)).strip() for x in raw_value if str(x).strip()]
    if isinstance(raw_value, str):
        return [normalize_text(x).strip() for x in re.split(r"[,;|]", raw_value) if x.strip()]
    return []


def is_url_valid_for_product(url: str, query: str, exclude_keywords: list[str] | None = None) -> bool:
    norm_url = normalize_text(re.sub(r"[-_/]+", " ", urllib.parse.unquote(url)))
    norm_query = normalize_text(query)

    if "integral" in norm_query:
        for forbidden in ("semidesnatado", "semi desnatado", "semi-desnatado", "desnatado"):
            if forbidden in norm_url:
                return False

    for kw in exclude_keywords or []:
        if kw and kw not in norm_query and kw in norm_url:
            return False
    return True


def matches_product(
    title: str,
    query: str,
    price: float,
    ref: float = 0.0,
    exclude_keywords: list[str] | None = None,
) -> bool:
    norm_title = normalize_text(title)
    norm_query = normalize_text(query)

    # 1. Trava de sanidade de preço (evita miniatura/preço por 100g/erro >75% OFF)
    if ref > 0 and price < ref * 0.25:
        return False

    # 1b. Regra estrita para Leite Integral e Zero Lactose
    if "integral" in norm_query:
        for forbidden in ("semidesnatado", "semi desnatado", "semi-desnatado", "desnatado"):
            if forbidden in norm_title:
                return False

    if "zero lactose" in norm_query:
        if "zero lactose" not in norm_title and "sem lactose" not in norm_title:
            return False

    # 1c. Filtro negativo explícito do banco (exclude_keywords)
    for kw in exclude_keywords or []:
        if kw and kw not in norm_query and kw in norm_title:
            return False

    # 2. Exclusões semânticas (ex: não aceitar "semidesnatado" ao buscar "integral")
    for head, blocked_words in EXCLUSIONS.items():
        if re.search(rf"\b{head}\b", norm_query):
            for bw in blocked_words:
                if bw not in norm_query and bw in norm_title:
                    return False

    # 3. Peso / volume exato com fronteira de palavra
    query_sizes = [f"{m.group(1)}{m.group(2)}" for m in SIZE_RE.finditer(norm_query)]
    for sz in query_sizes:
        if not re.search(rf"(?<![\d.]){re.escape(sz)}\b", norm_title):
            return False

    # Se a busca não especificou tamanho, evita sachês/miniaturas/itens em gramas (<500ml ou g)
    if not query_sizes and ref >= 5.0:
        if re.search(r"\b\d+g\b", norm_title) or re.search(r"\b[1-4]\d{2}ml\b", norm_title):
            return False

    # 4. Quantidade de rolos (ex: "12 rolos")
    for m in PACK_RE.finditer(norm_query):
        qty = m.group(1)
        if not re.search(rf"(?<!\d){qty}(?:\s*(?:rolos?|un|unidades?)|(?=\s|$))", norm_title):
            return False

    # 5. Palavras-chave principais (com sinônimo "sabao em po" <-> "lava roupas po")
    if "sabao" in norm_query and "po" in norm_query:
        has_sabao_po = ("sabao" in norm_title and "po" in norm_title) or (
            "lava" in norm_title and "roupas" in norm_title and "po" in norm_title
        )
        if not has_sabao_po:
            return False
        return True

    tokens = [
        t for t in re.split(r"[^a-z0-9.]+", norm_query)
        if len(t) >= 2 and t not in STOP_WORDS and not SIZE_RE.fullmatch(t) and not t.isdigit()
    ]
    if not tokens:
        return True
    return all(re.search(rf"\b{re.escape(tok)}", norm_title) for tok in tokens)


def extract_best_price_from_text(text: str) -> float | None:
    prices = []
    for m in PRICE_RE.finditer(text):
        raw = m.group(1).replace(".", "").replace(",", ".")
        try:
            val = float(raw)
            if 0.5 <= val <= 5000:
                prices.append(val)
        except ValueError:
            pass
    return min(prices) if prices else None


def pick_best_candidate(
    candidates: list[tuple[str, float, str]],
    query: str,
    ref: float = 0.0,
    exclude_keywords: list[str] | None = None,
) -> tuple[float, str, str] | None:
    valid = []
    for title, price, link in candidates:
        if matches_product(title, query, price, ref, exclude_keywords):
            valid.append((price, link, title))
    if not valid:
        return None
    return min(valid, key=lambda x: x[0])


def otimizar_pagina(page):
    """Bloqueia imagens, mídia e fontes (mantém CSS para não quebrar layout/visibilidade)."""
    page.route(
        "**/*",
        lambda route: route.abort()
        if route.request.resource_type in ["image", "media", "font"]
        else route.continue_(),
    )


def infer_store_from_url(url: str) -> str | None:
    low = url.lower()
    if "tauste.com" in low:
        return "Tauste"
    if "carrefour.com" in low:
        return "Carrefour"
    if "nagumo.com" in low:
        return "Nagumo"
    if "paodeacucar.com" in low:
        return "Pão de Açúcar"
    return None


def scrape_exact_url(
    page,
    exact_url: str,
    query: str,
    ref: float = 0.0,
    exclude_keywords: list[str] | None = None,
):
    """Raspa diretamente a URL exata validada, garantindo que o título respeita as regras semânticas."""
    try:
        page.goto(exact_url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2000)
        info = page.evaluate("""() => {
            const h1 = document.querySelector('h1, .page-title span, [data-testid="product-title"]');
            const title = (h1?.innerText || document.title || '').replace(/\\s+/g, ' ').trim();
            const priceEl = document.querySelector(
                '[data-price-type="finalPrice"] .price, .price-box .price, [data-testid="price-value"], .product-price'
            );
            const priceText = (priceEl?.innerText || document.body?.innerText || '').slice(0, 1500);
            return { title, priceText };
        }""")
        title = info.get("title") or exact_url
        price = extract_best_price_from_text(info.get("priceText", ""))
        if price and matches_product(title, query, price, ref, exclude_keywords):
            return price, exact_url, title
    except Exception:
        pass
    return None, None, None


def buscar_carrefour(
    page,
    termo: str,
    ref: float = 0.0,
    exclude_keywords: list[str] | None = None,
    search_query: str | None = None,
):
    try:
        q = search_query or termo
        url = f"https://mercado.carrefour.com.br/busca/{urllib.parse.quote(q)}"
        page.goto(url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2800)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('a[href*="/produto/"]')).map(a => ({
                href: a.getAttribute('href') || '',
                title: (a.querySelector('h2, h3')?.innerText || a.innerText || '').replace(/\\s+/g, ' ').trim(),
                text: (a.innerText || '').replace(/\\s+/g, ' ').trim()
            })).filter(c => c.text.includes('R$') && c.text.length < 300);
        }""")
        candidates = []
        for c in cards:
            price = extract_best_price_from_text(c["text"])
            if price:
                link = f"https://mercado.carrefour.com.br{c['href']}" if c["href"].startswith("/") else url
                candidates.append((c["title"], price, link))
        best = pick_best_candidate(candidates, termo, ref, exclude_keywords)
        if best:
            return best[0], best[1], best[2]
    except Exception:
        pass
    return None, None, None


def buscar_tauste(
    page,
    termo: str,
    ref: float = 0.0,
    exclude_keywords: list[str] | None = None,
    search_query: str | None = None,
):
    try:
        q = search_query or termo
        url = f"https://tauste.com.br/taubate/catalogsearch/result/?q={urllib.parse.quote_plus(q)}"
        page.goto(url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2000)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('.product-item')).map(el => ({
                title: (el.querySelector('.product-item-name a')?.innerText || '').replace(/\\s+/g, ' ').trim(),
                priceText: (el.querySelector('[data-price-type="finalPrice"] .price, .price-box .price')?.innerText || '').replace(/\\s+/g, ' ').trim(),
                href: el.querySelector('.product-item-name a')?.getAttribute('href') || ''
            })).filter(c => c.title && c.priceText);
        }""")
        candidates = []
        for c in cards:
            price = extract_best_price_from_text(c["priceText"])
            if price:
                candidates.append((c["title"], price, c["href"] or url))
        best = pick_best_candidate(candidates, termo, ref, exclude_keywords)
        if best:
            return best[0], best[1], best[2]
    except Exception:
        pass
    return None, None, None


def buscar_nagumo(
    page,
    termo: str,
    ref: float = 0.0,
    exclude_keywords: list[str] | None = None,
    search_query: str | None = None,
):
    try:
        q = search_query or termo
        url = f"https://www.nagumo.com.br/busca?q={urllib.parse.quote_plus(q)}"
        page.goto(url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2500)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('.productCard, [class*="productCard"]')).map(el => ({
                text: (el.innerText || '').replace(/\\s+/g, ' ').trim(),
                href: el.querySelector('a[href]')?.getAttribute('href') || ''
            })).filter(c => c.text.includes('R$') && !c.text.includes('Produto Indisponível'));
        }""")
        candidates = []
        for c in cards:
            price = extract_best_price_from_text(c["text"])
            if price:
                href = c["href"]
                link = f"https://www.nagumo.com.br{href}" if href.startswith("/") else (href or url)
                candidates.append((c["text"], price, link))
        best = pick_best_candidate(candidates, termo, ref, exclude_keywords)
        if best:
            return best[0], best[1], best[2]
    except Exception:
        pass
    return None, None, None


def _query_pao_de_acucar_api(term: str, results_per_page: int = 20) -> list[dict]:
    """Consulta a API pública de busca do Pão de Açúcar (GPA Digital) com rate-limit leve."""
    time.sleep(PAO_DE_ACUCAR_RATE_LIMIT_SEC)
    payload = json.dumps({
        "terms": term,
        "page": 1,
        "sortBy": "relevance",
        "resultsPerPage": results_per_page,
        "allowRedirect": False,
        "storeId": PAO_DE_ACUCAR_STORE_ID,
        "department": "ecom",
        "customerPlus": True,
        "partner": "fallback",
        "postalCode": PAO_DE_ACUCAR_CEP,
    }).encode("utf-8")
    req = urllib.request.Request(
        PAO_DE_ACUCAR_SEARCH_API,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Origin": "https://www.paodeacucar.com",
            "Referer": "https://www.paodeacucar.com/",
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            ),
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return data.get("products") or []


def _parse_gpa_product_price(prod_item: dict) -> float | None:
    raw = prod_item.get("price")
    if raw is None:
        raw = prod_item.get("sellPrice") or prod_item.get("priceFrom")
    try:
        val = float(raw)
        if 0.5 <= val <= 5000:
            return round(val, 2)
    except (TypeError, ValueError):
        pass
    return None


def buscar_pao_de_acucar(
    page,
    termo: str,
    ref: float = 0.0,
    exclude_keywords: list[str] | None = None,
    search_query: str | None = None,
):
    q = search_query or termo
    search_url = f"https://www.paodeacucar.com/busca?terms={urllib.parse.quote_plus(q)}"
    candidates: list[tuple[str, float, str]] = []

    # 1. Tentativa principal via API pública GPA Digital
    try:
        products = _query_pao_de_acucar_api(q, results_per_page=20)
        for item in products:
            if item.get("stock") is False:
                continue
            title = str(item.get("name") or "").strip()
            price = _parse_gpa_product_price(item)
            if not title or not price:
                continue
            link = item.get("urlDetails") or item.get("url") or search_url
            if isinstance(link, str) and link.startswith("/"):
                link = f"https://www.paodeacucar.com{link}"
            candidates.append((title, price, str(link)))

        best = pick_best_candidate(candidates, termo, ref, exclude_keywords)
        if best:
            return best[0], best[1], best[2]
    except Exception:
        pass

    # 2. Fallback seguro via Playwright DOM caso a API falhe ou limite
    try:
        page.goto(search_url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(3000)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('a[href*="/produto/"]')).map(a => ({
                href: a.getAttribute('href') || '',
                title: (a.querySelector('h2, h3, p')?.innerText || a.innerText || '').replace(/\\s+/g, ' ').trim(),
                text: (a.closest('[class*="card" i], [class*="product" i]')?.innerText || a.parentElement?.innerText || a.innerText || '').replace(/\\s+/g, ' ').trim()
            })).filter(c => c.text.includes('R$') && c.text.length < 360);
        }""")
        dom_candidates = []
        for c in cards:
            price = extract_best_price_from_text(c["text"])
            if price:
                href = c["href"]
                link = f"https://www.paodeacucar.com{href}" if href.startswith("/") else (href or search_url)
                dom_candidates.append((c["title"], price, link))
        best = pick_best_candidate(dom_candidates, termo, ref, exclude_keywords)
        if best:
            return best[0], best[1], best[2]
    except Exception:
        pass

    return None, None, None


STORE_FETCHERS = {
    "Tauste": buscar_tauste,
    "Carrefour": buscar_carrefour,
    "Nagumo": buscar_nagumo,
    "Pão de Açúcar": buscar_pao_de_acucar,
}


CATALOG_DISCOVERY_TERMS = [
    ("leite", "Laticínios"),
    ("queijo", "Laticínios"),
    ("manteiga", "Laticínios"),
    ("iogurte", "Laticínios"),
    ("arroz", "Mercearia"),
    ("feijao", "Mercearia"),
    ("cafe", "Mercearia"),
    ("oleo", "Mercearia"),
    ("azeite", "Mercearia"),
    ("acucar", "Mercearia"),
    ("macarrao", "Mercearia"),
    ("molho", "Mercearia"),
    ("biscoito", "Mercearia"),
    ("frango", "Carnes & Frios"),
    ("carne", "Carnes & Frios"),
    ("ovos", "Carnes & Frios"),
    ("banana", "Hortifruti"),
    ("tomate", "Hortifruti"),
    ("batata", "Hortifruti"),
    ("sabao", "Limpeza & Higiene"),
    ("detergente", "Limpeza & Higiene"),
    ("papel higienico", "Limpeza & Higiene"),
    ("refrigerante", "Bebidas"),
    ("cerveja", "Bebidas"),
]


def explorar_carrefour(page, termo: str) -> list[tuple[str, float, str]]:
    items = []
    try:
        url = f"https://mercado.carrefour.com.br/busca/{urllib.parse.quote(termo)}"
        page.goto(url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2500)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('a[href*="/produto/"]')).slice(0, 30).map(a => ({
                href: a.getAttribute('href') || '',
                title: (a.querySelector('h2, h3')?.innerText || a.innerText || '').replace(/\\s+/g, ' ').trim(),
                text: (a.innerText || '').replace(/\\s+/g, ' ').trim()
            })).filter(c => c.title && c.text.includes('R$') && c.text.length < 320);
        }""")
        for c in cards:
            price = extract_best_price_from_text(c["text"])
            if price:
                link = f"https://mercado.carrefour.com.br{c['href']}" if c["href"].startswith("/") else url
                items.append((c["title"][:220], round(price, 2), link))
    except Exception:
        pass
    return items


def explorar_tauste(page, termo: str) -> list[tuple[str, float, str]]:
    items = []
    try:
        url = f"https://tauste.com.br/taubate/catalogsearch/result/?q={urllib.parse.quote_plus(termo)}"
        page.goto(url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2000)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('.product-item')).slice(0, 30).map(el => ({
                title: (el.querySelector('.product-item-name a')?.innerText || '').replace(/\\s+/g, ' ').trim(),
                priceText: (el.querySelector('[data-price-type="finalPrice"] .price, .price-box .price')?.innerText || '').replace(/\\s+/g, ' ').trim(),
                href: el.querySelector('.product-item-name a')?.getAttribute('href') || ''
            })).filter(c => c.title && c.priceText);
        }""")
        for c in cards:
            price = extract_best_price_from_text(c["priceText"])
            if price:
                items.append((c["title"][:220], round(price, 2), c["href"] or url))
    except Exception:
        pass
    return items


def explorar_nagumo(page, termo: str) -> list[tuple[str, float, str]]:
    items = []
    try:
        url = f"https://www.nagumo.com.br/busca?q={urllib.parse.quote_plus(termo)}"
        page.goto(url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2200)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('.productCard, [class*="productCard"]')).slice(0, 30).map(el => ({
                text: (el.innerText || '').replace(/\\s+/g, ' ').trim(),
                href: el.querySelector('a[href]')?.getAttribute('href') || ''
            })).filter(c => c.text.includes('R$') && !c.text.includes('Produto Indisponível'));
        }""")
        for c in cards:
            price = extract_best_price_from_text(c["text"])
            if price:
                href = c["href"]
                link = f"https://www.nagumo.com.br{href}" if href.startswith("/") else (href or url)
                clean_title = re.sub(r"\s*R\$\s*[\d.,]+.*$", "", c["text"]).strip() or c["text"][:140]
                items.append((clean_title[:220], round(price, 2), link))
    except Exception:
        pass
    return items


def explorar_pao_de_acucar(page, termo: str) -> list[tuple[str, float, str]]:
    items = []
    search_url = f"https://www.paodeacucar.com/busca?terms={urllib.parse.quote_plus(termo)}"
    try:
        products = _query_pao_de_acucar_api(termo, results_per_page=30)
        for item in products:
            if item.get("stock") is False:
                continue
            title = str(item.get("name") or "").strip()
            price = _parse_gpa_product_price(item)
            if not title or not price:
                continue
            link = item.get("urlDetails") or item.get("url") or search_url
            if isinstance(link, str) and link.startswith("/"):
                link = f"https://www.paodeacucar.com{link}"
            items.append((title[:220], round(price, 2), str(link)))
        if items:
            return items
    except Exception:
        pass

    try:
        page.goto(search_url, timeout=15000, wait_until="domcontentloaded")
        page.wait_for_timeout(2800)
        cards = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('a[href*="/produto/"]')).slice(0, 30).map(a => ({
                href: a.getAttribute('href') || '',
                title: (a.querySelector('h2, h3, p')?.innerText || a.innerText || '').replace(/\\s+/g, ' ').trim(),
                text: (a.closest('[class*="card" i], [class*="product" i]')?.innerText || a.parentElement?.innerText || a.innerText || '').replace(/\\s+/g, ' ').trim()
            })).filter(c => c.title && c.text.includes('R$') && c.text.length < 360);
        }""")
        for c in cards:
            price = extract_best_price_from_text(c["text"])
            if price:
                href = c["href"]
                link = f"https://www.paodeacucar.com{href}" if href.startswith("/") else (href or search_url)
                items.append((c["title"][:220], round(price, 2), link))
    except Exception:
        pass
    return items


STORE_EXPLORERS = {
    "Tauste": explorar_tauste,
    "Carrefour": explorar_carrefour,
    "Nagumo": explorar_nagumo,
    "Pão de Açúcar": explorar_pao_de_acucar,
}


def update_product_price(
    prod: dict,
    preco_encontrado: float,
    mercado: str,
    link: str,
    matched_title: str | None,
):
    now_iso = datetime.now(timezone.utc).isoformat()
    ref = float(prod.get("preco_referencia") or 0)
    novo_preco_loja = round(float(preco_encontrado), 2)

    current_price_raw = (
        prod.get("preco_atual")
        if prod.get("preco_atual") is not None
        else prod.get("menor_preco_encontrado")
    )
    current_price = round(float(current_price_raw), 2) if current_price_raw is not None else None

    prices_by_store = dict(prod.get("prices_by_store") or {})
    prev_store_entry = prices_by_store.get(mercado)
    if not isinstance(prev_store_entry, dict):
        prev_store_entry = {}

    old_store_price_raw = prev_store_entry.get("price")
    old_store_price = (
        round(float(old_store_price_raw), 2)
        if isinstance(old_store_price_raw, (int, float)) and old_store_price_raw > 0
        else None
    )
    store_prev_price = prev_store_entry.get("previous_price")
    if old_store_price is not None and old_store_price != novo_preco_loja:
        store_prev_price = old_store_price

    old_store_lowest_raw = prev_store_entry.get("lowest_price")
    if isinstance(old_store_lowest_raw, (int, float)) and old_store_lowest_raw > 0:
        store_lowest = round(min(float(old_store_lowest_raw), novo_preco_loja), 2)
    elif old_store_price is not None:
        store_lowest = round(min(old_store_price, novo_preco_loja), 2)
    else:
        store_lowest = novo_preco_loja

    prices_by_store[mercado] = {
        "price": novo_preco_loja,
        "previous_price": round(float(store_prev_price), 2) if isinstance(store_prev_price, (int, float)) else None,
        "lowest_price": store_lowest,
        "link": link,
        "matched_title": (matched_title or "")[:240] or None,
        "updated_at": now_iso,
    }
    prod["prices_by_store"] = prices_by_store

    valid_entries = [
        (store_name, entry)
        for store_name, entry in prices_by_store.items()
        if isinstance(entry, dict) and isinstance(entry.get("price"), (int, float)) and entry["price"] > 0
    ]

    if valid_entries:
        best_store, best_entry = min(valid_entries, key=lambda kv: float(kv[1]["price"]))
        menor_preco = round(float(best_entry["price"]), 2)
        best_link = best_entry.get("link") or link
        best_title = best_entry.get("matched_title") or matched_title
    else:
        best_store = mercado
        menor_preco = novo_preco_loja
        best_link = link
        best_title = matched_title

    existing_hist_raw = prod.get("menor_preco_historico")
    if existing_hist_raw is not None and float(existing_hist_raw) > 0:
        menor_historico = round(min(float(existing_hist_raw), menor_preco), 2)
    else:
        menor_historico = menor_preco

    desconto = ((ref - menor_preco) / ref) * 100 if ref > 0 else 0
    super_oferta = desconto >= 50.0

    update_payload = {
        "menor_preco_encontrado": menor_preco,
        "preco_atual": menor_preco,
        "menor_preco_historico": menor_historico,
        "mercado_vencedor": best_store,
        "link_oferta": best_link,
        "matched_title": (best_title or "")[:240] or None,
        "super_oferta": super_oferta,
        "atualizado_em": now_iso,
        "ultima_atualizacao": now_iso,
        "prices_by_store": prices_by_store,
    }
    if current_price is not None and current_price != menor_preco:
        update_payload["preco_anterior"] = current_price
        prod["preco_anterior"] = current_price

    prod["preco_atual"] = menor_preco
    prod["menor_preco_encontrado"] = menor_preco
    prod["menor_preco_historico"] = menor_historico
    prod["ultima_atualizacao"] = now_iso
    prod["atualizado_em"] = now_iso

    optional_cols = {
        "prices_by_store",
        "preco_anterior",
        "preco_atual",
        "menor_preco_historico",
        "ultima_atualizacao",
        "matched_title",
    }
    for _ in range(len(optional_cols) + 1):
        try:
            supabase.table("radar_produtos").update(update_payload).eq("id", prod["id"]).execute()
            return
        except Exception as exc:
            msg = str(exc)
            match = re.search(r"Could not find the '([^']+)' column", msg)
            if match and match.group(1) in optional_cols and match.group(1) in update_payload:
                missing_col = match.group(1)
                print(f"  [DB] Coluna opcional '{missing_col}' ausente no Supabase; ignorando até rodar a migração.")
                update_payload.pop(missing_col, None)
                continue
            raise


def update_sync_status(
    supermarket: str,
    status: str,
    progress_current: int,
    progress_total: int,
    set_last_updated: bool = False,
):
    payload = {
        "supermarket": supermarket,
        "status": status,
        "progress_current": progress_current,
        "progress_total": progress_total,
    }
    if set_last_updated:
        payload["last_updated_at"] = datetime.now(timezone.utc).isoformat()
    supabase.table("radar_supermarket_sync").upsert(payload, on_conflict="supermarket").execute()


def fetch_produtos_for_scope(only_favorites: bool = False, produto_id: str | None = None) -> list[dict]:
    query = supabase.table("radar_produtos").select("*")
    if produto_id:
        query = query.eq("id", produto_id)
    elif only_favorites:
        query = query.eq("is_favorite", True)
    else:
        query = query.eq("monitorado", True)
    return query.execute().data or []


def clear_invalid_exact_url(prod: dict, reason: str):
    """Remove exact_url inválida (ex.: semidesnatado em item integral) no banco e em memória."""
    prod_id = prod["id"]
    old_url = prod.get("exact_url")
    prod["exact_url"] = None
    print(f"  [SHIELD] Limpando exact_url inválida para '{prod['nome']}' ({reason}): {old_url}")
    try:
        supabase.table("radar_produtos").update({"exact_url": None}).eq("id", prod_id).execute()
    except Exception as exc:
        print(f"  [SHIELD] Aviso ao limpar exact_url no Supabase: {exc}")


def fetch_store_for_product(page, prod: dict, store: str):
    """Busca 1 produto em 1 supermercado, validando exact_url e exclude_keywords."""
    nome = prod["nome"]
    ref = float(prod.get("preco_referencia") or 0)
    exclude_keywords = parse_exclude_keywords(prod.get("exclude_keywords"))
    exact_url = (prod.get("exact_url") or "").strip()

    if exact_url:
        if not is_url_valid_for_product(exact_url, nome, exclude_keywords):
            clear_invalid_exact_url(prod, "URL viola regra semântica")
            exact_url = ""
        elif infer_store_from_url(exact_url) == store:
            preco, link, matched_title = scrape_exact_url(
                page, exact_url, nome, ref, exclude_keywords
            )
            if preco and preco > 0:
                return preco, link, matched_title
            clear_invalid_exact_url(prod, "título raspado violou regra semântica ou sem preço")

    fn = STORE_FETCHERS[store]
    preco, link, matched_title = fn(page, nome, ref, exclude_keywords)
    if preco and preco > 0:
        return preco, link, matched_title

    fallback_query = build_fallback_query(nome)
    if fallback_query:
        # Remove descritores secundários de embalagem/fórmula apenas no fallback, mantendo "sem açúcar" na validação
        match_tokens = [
            tok for tok in nome.split()
            if normalize_text(tok) not in {"garrafa", "pet", "squeeze", "frasco", "embalagem", "glicerina", "com"}
        ]
        match_query = " ".join(match_tokens).strip() or nome
        return fn(page, match_query, ref, exclude_keywords, search_query=fallback_query)
    return None, None, None


def run_favorites_mode(produto_id: str | None = None):
    """Atualiza apenas os favoritos da Juliana (ou 1 item específico) nos 3 mercados."""
    produtos = fetch_produtos_for_scope(only_favorites=not bool(produto_id), produto_id=produto_id)
    if not produtos:
        print("[FAVORITES] Nenhum item favorito encontrado.")
        return

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            locale="pt-BR",
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        )
        page = context.new_page()
        otimizar_pagina(page)

        for prod in produtos:
            nome = prod["nome"]
            print(f"[FAVORITES] Buscando nos 3 mercados: {nome}...")

            resultados = []
            for mercado in ACTIVE_STORES:
                preco, link, matched_title = fetch_store_for_product(page, prod, mercado)
                if preco and preco > 0:
                    print(f"  - {mercado}: R$ {preco:.2f} | {(matched_title or '')[:55]}")
                    resultados.append((preco, mercado, link, matched_title))
                else:
                    print(f"  - {mercado}: indisponível / sem match válido")

            if resultados:
                for preco_loja, mercado_loja, link_loja, title_loja in resultados:
                    update_product_price(prod, preco_loja, mercado_loja, link_loja, title_loja)
                menor_preco, mercado, _, matched_title = min(resultados, key=lambda x: x[0])
                print(f"  -> Vencedor: {mercado} | R$ {menor_preco:.2f} | {(matched_title or '')[:60]}")

        browser.close()


def run_store_mode(store_arg: str = "all"):
    """Executa atualização em blocos por supermercado com progresso ao vivo em radar_supermarket_sync."""
    stores = ACTIVE_STORES if store_arg == "all" else [store_arg]
    produtos = fetch_produtos_for_scope(only_favorites=False)
    total = len(produtos)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            locale="pt-BR",
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        )
        page = context.new_page()
        otimizar_pagina(page)

        for idx_store, store in enumerate(stores):
            if store not in STORE_FETCHERS:
                print(f"[STORE] Loja desconhecida ignorada: {store}")
                continue

            print(f"[STORE] Iniciando bloco {store} ({total} itens)...")
            update_sync_status(store, "updating", 0, total)

            try:
                for idx, prod in enumerate(produtos, start=1):
                    nome = prod["nome"]
                    preco, link, matched_title = fetch_store_for_product(page, prod, store)

                    if preco and preco > 0:
                        print(f"  [{store} {idx}/{total}] {nome} -> R$ {preco:.2f}")
                        update_product_price(
                            prod,
                            preco,
                            store,
                            link,
                            matched_title,
                        )
                    else:
                        print(f"  [{store} {idx}/{total}] {nome} -> não encontrado")

                    update_sync_status(store, "updating", idx, total)

                update_sync_status(store, "done", total, total, set_last_updated=True)
                print(f"[STORE] Bloco {store} concluído!")
            except Exception as exc:
                print(f"[STORE] Erro no bloco {store}: {exc}")
                update_sync_status(store, "error", 0, total)

            gc.collect()
            if idx_store < len(stores) - 1:
                time.sleep(2)

        browser.close()


def run_explore_catalog_mode(store_arg: str = "all", termo: str | None = None):
    """Explora os catálogos de Tauste, Carrefour e Nagumo e salva itens descobertos em radar_catalogo_descoberta."""
    stores = ACTIVE_STORES if store_arg == "all" else [store_arg]
    clean_term = (termo or "").strip()
    term_pairs = [(clean_term, "Busca")] if clean_term else CATALOG_DISCOVERY_TERMS

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            locale="pt-BR",
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        )
        page = context.new_page()
        otimizar_pagina(page)

        for store in stores:
            if store not in STORE_EXPLORERS:
                continue
            explorer_fn = STORE_EXPLORERS[store]
            print(f"[EXPLORE] Varrendo catálogo de {store} ({len(term_pairs)} termo(s))...")

            for search_q, cat_label in term_pairs:
                found = explorer_fn(page, search_q)
                if not found:
                    continue

                now_iso = datetime.now(timezone.utc).isoformat()
                dedup: dict[str, dict] = {}
                for title, price, link in found:
                    dedup[title] = {
                        "supermarket": store,
                        "title": title,
                        "price": price,
                        "link": link,
                        "category": cat_label,
                        "search_term": search_q,
                        "updated_at": now_iso,
                    }

                rows = list(dedup.values())
                try:
                    supabase.table("radar_catalogo_descoberta").upsert(
                        rows, on_conflict="supermarket,title"
                    ).execute()
                    print(f"  [{store}] '{search_q}': {len(rows)} itens catalogados")
                except Exception as exc:
                    print(f"  [{store}] Aviso ao salvar '{search_q}' em radar_catalogo_descoberta: {exc}")

            gc.collect()

        browser.close()


def pode_rodar_geral() -> bool:
    res = (
        supabase.table("radar_execucoes")
        .select("finalizado_em")
        .eq("tipo", "geral")
        .eq("status", "concluido")
        .order("finalizado_em", desc=True)
        .limit(1)
        .execute()
    )
    if not res.data or not res.data[0].get("finalizado_em"):
        return True
    ultimo = datetime.fromisoformat(res.data[0]["finalizado_em"].replace("Z", "+00:00"))
    return (datetime.now(timezone.utc) - ultimo) >= timedelta(hours=8)


def processar_execucao(execucao: dict):
    exec_id = execucao["id"]
    tipo = execucao.get("tipo") or "geral"
    produto_id = execucao.get("produto_id")
    store_filter = execucao.get("store_filter") or "all"

    if tipo == "geral" and not pode_rodar_geral():
        print("Execução geral bloqueada: intervalo mínimo de 8 horas não atingido.")
        supabase.table("radar_execucoes").update({"status": "bloqueado_8h"}).eq(
            "id", exec_id
        ).execute()
        return

    supabase.table("radar_execucoes").update({"status": "rodando"}).eq(
        "id", exec_id
    ).execute()

    try:
        if tipo == "favoritos":
            run_favorites_mode()
        elif tipo == "individual" and produto_id:
            run_favorites_mode(produto_id=produto_id)
        elif tipo == "explorar_catalogo":
            if "|" in store_filter:
                store_part, term_part = store_filter.split("|", 1)
                run_explore_catalog_mode(store_part or "all", term_part or None)
            else:
                run_explore_catalog_mode(store_filter or "all", None)
        elif tipo in ("sync_all", "geral"):
            run_store_mode("all")
        elif tipo == "bloco":
            run_store_mode(store_filter)
        else:
            run_store_mode("all")

        supabase.table("radar_execucoes").update(
            {
                "status": "concluido",
                "finalizado_em": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("id", exec_id).execute()
        print(f"Execução {tipo} finalizada!")
    except Exception as exc:
        print(f"Erro na execução {tipo}: {exc}")
        supabase.table("radar_execucoes").update(
            {
                "status": "erro",
                "finalizado_em": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("id", exec_id).execute()


def parse_args():
    parser = argparse.ArgumentParser(description="Radar Ofertas V3 Worker")
    parser.add_argument(
        "--mode",
        choices=["favorites", "all", "explore", "daemon", "store"],
        default="daemon",
        help="Modo de execução: daemon (polling padrão), favorites (agendado 2x/dia), all (manual 21 itens), explore (descobrir catálogo) ou store (bloco por loja)",
    )
    parser.add_argument(
        "--store",
        choices=["Tauste", "Carrefour", "Nagumo", "Pão de Açúcar", "pao_de_acucar", "all"],
        default="all",
        help="Supermercado alvo quando --mode store ou --mode explore",
    )
    parser.add_argument(
        "--termo",
        default="",
        help="Termo opcional de busca quando --mode explore",
    )
    return parser.parse_args()


if __name__ == "__main__":
    print("[Radar V3] Inativado: coletor desligado permanentemente (código histórico preservado).")
    raise SystemExit(0)

    args = parse_args()
    if args.store == "pao_de_acucar":
        args.store = "Pão de Açúcar"

    if args.mode == "favorites":
        print("Radar Worker V3 — Modo Favoritos (4 supermercados)...")
        run_favorites_mode()
    elif args.mode == "all":
        print("Radar Worker V3 — Modo Lista Total Manual (4 supermercados)...")
        run_store_mode("all")
    elif args.mode == "explore":
        print(f"Radar Worker V3 — Modo Explorar Catálogo ({args.store}, termo='{args.termo}')...")
        run_explore_catalog_mode(args.store, args.termo or None)
    elif args.mode == "store":
        print(f"Radar Worker V3 — Modo Bloco ({args.store})...")
        run_store_mode(args.store)
    else:
        print("Radar Worker V3 (Daemon: Tauste, Carrefour, Nagumo, Pão de Açúcar + Favoritos) ativo...")
        while True:
            try:
                res = (
                    supabase.table("radar_execucoes")
                    .select("*")
                    .eq("status", "pendente")
                    .order("criado_em")
                    .limit(1)
                    .execute()
                )
                if res.data:
                    processar_execucao(res.data[0])
            except Exception as exc:
                print(f"Erro transitório no polling do Supabase: {exc}")
                time.sleep(5)
            time.sleep(4)
