"""Conservative deterministic issuer and topic evidence for RSS articles."""
import re
from collections import defaultdict

MARKET = {"nifty","sensex","sebi","rbi","rupee","repo rate","indian equities","indian markets","crude oil","brent"}
KNOWN_ALIASES = {"OIL": ("Oil India", "Oil India Limited")}


def normalized(value):
    return " ".join(re.findall(r"[a-z0-9]+", value.lower()))


def contains(text, phrase):
    return bool(phrase) and f" {phrase} " in f" {text} "


def build_matchers(symbols, sectors, company_names=()):
    symbols = {s.strip().upper() for s in symbols if s}
    aliases = defaultdict(set)
    for symbol, name in list(company_names) + [(s,a) for s in symbols for a in KNOWN_ALIASES.get(s, ())]:
        if symbol in symbols and name and len(normalized(name).split()) >= 2:
            aliases[normalized(name)].add(symbol)
    return symbols, {s: normalized(s) for s in sectors if s}, aliases


def score_article(title, summary, matchers):
    symbols, sectors, aliases = matchers
    original = f"{title} {summary}"
    text = normalized(original)
    issuer, ambiguity = {}, set()
    for phrase, owners in aliases.items():
        if contains(text, phrase):
            if len(owners) == 1:
                issuer[next(iter(owners))] = "canonical_name_or_alias"
            else:
                ambiguity.update(owners)
    for symbol in symbols:
        token = re.escape(symbol)
        if re.search(r"(?<![\w])(?:NSE\s*:\s*" + token + r"|" + token + r"\.NS)(?![\w&.-])", original, re.I):
            issuer[symbol] = "exchange_qualified_ticker"
        elif re.search(r"(?<![\w&.-])" + token + r"(?![\w&.-])", original):
            ambiguity.add(symbol)
    ambiguity.difference_update(issuer)
    sector = sorted(name for name, term in sectors.items() if contains(text, term))
    market = any(contains(text, term) for term in MARKET)
    topic = ("issuer_specific" if issuer else "ambiguous_issuer" if ambiguity else "sector"
             if sector else "market" if market else "unrelated")
    score = 0.65 if issuer else 0.30 if sector else 0.20 if market else 0
    return {"symbols": sorted(issuer), "sector_hits": sector, "relevance": score,
            "relevance_band": "high" if issuer else "medium" if sector else "low" if market else "off_topic",
            "relevance_classification": topic, "ambiguous_symbols": sorted(ambiguity),
            "entity_matches": [{"symbol": s, "method": issuer[s], "verification": "matched"}
                               for s in sorted(issuer)]}


def article_key(article):
    from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
    url = urlsplit(article.get("url", ""))
    query = urlencode(sorted((k,v) for k,v in parse_qsl(url.query) if not k.lower().startswith("utm_")
                            and k.lower() not in {"gclid", "fbclid"}))
    return urlunsplit((url.scheme.lower(), url.netloc.lower(), url.path.rstrip("/"), query, ""))


def relevance_summary(articles: list[dict]) -> dict:
    """Aggregate coverage, published so the corpus can be judged, not assumed."""
    total = len(articles)
    if not total:
        return {
            "articles": 0,
            "tagged_with_symbols": 0,
            "symbol_tag_pct": 0.0,
            "bands": {},
            "tagged_article_id": None,
        }
    bands: dict[str, int] = {}
    tagged = 0
    tagged_id = None
    for a in articles:
        b = a.get("relevance_band") or "low"
        bands[b] = bands.get(b, 0) + 1
        if a.get("symbols"):
            tagged += 1
            if tagged_id is None:
                tagged_id = a.get("article_id")
    return {
        "articles": total,
        "tagged_with_symbols": tagged,
        "symbol_tag_pct": round(100.0 * tagged / total, 1),
        "bands": dict(sorted(bands.items(), key=lambda kv: -kv[1])),
        "tagged_article_id": tagged_id,
    }
