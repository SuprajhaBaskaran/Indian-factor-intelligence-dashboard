#!/usr/bin/env python3
"""
Indian Regime/Factor/Portfolio Intelligence Pipeline
Reads: processed_financial_data.sqlite
Writes: public/data/*.json + financial_intelligence_outputs.sqlite + CSVs

Nodes:
  DataValidationAgent -> RegimeDetectionAgent -> FactorScoringAgent ->
  FactorForecastAgent -> AllocationOptimizerAgent -> PortfolioTransitionAgent ->
  RiskDiagnosticsAgent -> BacktestAgent -> ChartSignalAgent -> ExplanationAgent
"""

import sqlite3, json, os, math, csv, datetime, re, hashlib, urllib.request, xml.etree.ElementTree as ET
import numpy as np
from pathlib import Path
from email.utils import parsedate_to_datetime

import universe as universe_policy
import point_in_time as point_in_time_policy
import regime_model
import price_sanity
import factor_engine
from portfolio_construction import PortfolioConstraints, build_target_weights
import coverage_audit
import chronology
import market_observations
import news_relevance
import forward_outlook
import experiment_manifest
import data_freshness
import ensemble_optimizer

# All-in transaction cost in basis points of traded notional. India: brokerage,
# STT, exchange and SEBI charges, GST, stamp duty and spread together sit in
# this range for liquid NSE large/mid caps. The scenario is reported on the
# dashboard so the assumption is visible rather than buried.
COST_BPS = 20.0

# Hard portfolio limits, applied to the FINAL weights and verified on every
# rebalance. See portfolio_construction.py.
CONSTRAINTS = PortfolioConstraints(
    max_weight=0.05,
    min_weight=0.0,
    max_sector_weight=0.30,
    min_names=20,
    max_names=60,
)

# ─── Paths ───
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_DIR = SCRIPT_DIR.parent
INPUT_DB = Path(os.environ.get("PIPELINE_INPUT_DB", PROJECT_DIR / "data_input" / "processed_financial_data.sqlite"))
RUN_DIR = Path(os.environ.get("PIPELINE_OUTPUT_DIR", PROJECT_DIR))
RUN_AS_OF = os.environ.get("PIPELINE_AS_OF") or datetime.datetime.now(chronology.IST).isoformat()
if datetime.datetime.fromisoformat(RUN_AS_OF).utcoffset() is None:
    raise ValueError("PIPELINE_AS_OF must include a timezone offset")
OUTPUT_DB = RUN_DIR / "financial_intelligence_outputs.sqlite"
JSON_DIR = RUN_DIR / "public" / "data"
CSV_DIR = RUN_DIR / "output_csv"
RAW_DATA_DIR = PROJECT_DIR.parent.parent / "data"
RSS_SOURCE_FILE = RAW_DATA_DIR / "News Data" / "rss_sources.txt.txt"
#: Exact article set from the last successful fetch, so a run reproduces it
#: rather than re-reading live feeds that have moved on.
NEWS_SNAPSHOT = Path(os.environ.get("PIPELINE_NEWS_SNAPSHOT", INPUT_DB.parent / "news_snapshot.json"))

#: How this run obtained its news: "fetched-live" or "replayed". Recorded so
#: the manifest reports what actually happened rather than inferring it from
#: whether a snapshot file exists -- a live run also writes one.
NEWS_MODE = "fetched-live"
CSV_DIR.mkdir(parents=True, exist_ok=True)
JSON_DIR.mkdir(parents=True, exist_ok=True)

FACTORS = ["Momentum","Value","Quality","Low Volatility"]
# Names selected per factor per rebalance.
#
# This is tied to the position cap: a book made of N equally weighted names
# needs N * max_weight >= 1 to be fully invested. With TOP_K=10 and a 5% cap
# only 50% of capital can be placed, so the allocator had to leave the rest in
# cash and the portfolio collapsed to a handful of names. 30 names at 5% caps
# at 150%, which funds the book with room to vary position sizes.
TOP_K = 30
TX_COST = COST_BPS / 10_000  # per side on traded sleeve weight

# Months of history required before the regime model is allowed to score a
# month out of sample. Below this the mixture cannot be fitted and given
# anything but a memorised answer.
REGIME_MIN_TRAIN_MONTHS = 60

# ─── Helpers ───
def write_json(name, data):
    p = JSON_DIR / f"{name}.json"
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f, default=str)

def write_csv(name, rows, headers):
    p = CSV_DIR / f"{name}.csv"
    with open(p, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=headers, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)

def safe_float(v):
    if v is None: return None
    try:
        v = float(v)
        if math.isnan(v) or math.isinf(v): return None
        return round(v, 6)
    except: return None

def fmt_month(d):
    if isinstance(d, str): return d[:7]
    return d[:7]

def top_news_for_month(news_articles=None, month="", limit=5):
    month_key = str(month)[:7]
    rows = [
        a for a in (news_articles or [])
        if str(a.get("month", ""))[:7] == month_key
    ]
    rows.sort(key=lambda a: (
        float(a.get("risk_event_count", 0) or 0),
        abs(float(a.get("sentiment", 0) or 0))
    ), reverse=True)
    return rows[:limit]

def clean_text(s):
    if not s:
        return ""
    s = re.sub(r"<[^>]+>", " ", str(s))
    s = re.sub(r"&nbsp;|&#160;", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def parse_rss_datetime(value):
    if not value:
        return None
    try:
        stamp = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        try:
            stamp = datetime.datetime.fromisoformat(value)
        except (TypeError, ValueError):
            return None
    return stamp.astimezone(chronology.IST) if stamp.utcoffset() is not None else None


def find_child_text(node, names):
    for child in list(node):
        tag = child.tag.split("}")[-1].lower()
        if tag in names:
            return clean_text(child.text)
    return ""

def find_link(node):
    for child in list(node):
        tag = child.tag.split("}")[-1].lower()
        if tag == "link":
            href = child.attrib.get("href")
            if href:
                return href.strip()
            if child.text:
                return clean_text(child.text)
    return ""

def source_name_from_url(url):
    host = re.sub(r"^https?://", "", url).split("/")[0].lower()
    return host.replace("www.", "")

def sentiment_and_risk(title, summary):
    text = f"{title} {summary}".lower()
    positive = ["growth", "gain", "rally", "surge", "profit", "strong", "boost", "record", "upgrade", "eases", "cut", "inflows", "expansion", "beat", "buyback", "dividend", "expands", "recovers", "jumps", "rallying", "wins"]
    negative = ["fall", "falls", "drop", "loss", "weak", "stress", "crisis", "default", "downgrade", "inflation", "hike", "war", "selloff", "outflows", "slump", "crash", "risk", "miss", "misses", "sinks", "slashes", "plunges", "downturn", "strikes", "strike", "curbs", "penalty", "probe", "fraud", "warns", "cuts", "sheds"]
    risk_words = ["inflation", "rate hike", "rbi", "crude", "rupee", "fii", "selling", "recession", "default", "downgrade", "war", "banking stress", "liquidity", "crash", "volatility", "sebi", "policy", "strike", "probe", "fraud", "penalty", "curb", "ban", "writ", "notice", "default"]
    pos = sum(1 for w in positive if w in text)
    neg = sum(1 for w in negative if w in text)
    sentiment = 0.0 if pos == neg else (pos - neg) / max(1, pos + neg)
    risk_count = sum(1 for w in risk_words if w in text)
    return round(float(sentiment), 4), risk_count

def rss_news_agent():
    """Fetch news and derive monthly and daily sentiment features.

    The RSS feeds are live, so two runs minutes apart can see a different set of
    articles for the current week. That difference propagates: it moves the
    current month's `news_sentiment`, which moves `news_stress_score` and
    `transition_risk`, which moves the regime row, the allocation and the
    rebalance trades. Measured across two runs, it perturbed one month out of
    153 and changed no regime label -- but "it barely matters today" is not the
    same as "it is reproducible", and a backtest nobody else can re-run to the
    same number cannot be checked.

    Freshness wins by default, because this pipeline runs on a daily schedule
    and a dashboard showing yesterday's sentiment is worse than one that cannot
    be byte-reproduced. Reproducibility is bought back differently: **every**
    fetch is written to `data_input/news_snapshot.json` with a SHA-256 of the
    article set, that hash is folded into the experiment manifest's fingerprint,
    and `NEWS_REPLAY=1` re-runs the pipeline from the snapshot to reproduce a
    past run exactly.

    So a run is not silently reproducible and it is not silently unreproducible
    either -- it carries the evidence of which it was.

    Must be called exactly once per run. Two calls meant two network fetches,
    and the second overwrote the snapshot with an article set the regime model
    had never seen -- so the snapshot did not record what the run actually used.
    """
    global NEWS_MODE
    print("[RSSNewsAgent] Starting...")

    def _flag(name: str) -> bool:
        return os.environ.get(name, "").strip().lower() in ("1", "true", "yes", "on")

    if _flag("PIPELINE_NO_NEWS"):
        NEWS_MODE = "disabled"
        return _news_outputs_from([], [])
    replay = _flag("NEWS_REPLAY")
    if replay and NEWS_SNAPSHOT.exists():
        try:
            with open(NEWS_SNAPSHOT, encoding="utf-8") as f:
                snap = json.load(f)
            # The snapshot is an object with provenance and an `articles` list,
            # not a bare list. Checking the wrong shape here once meant every
            # run silently fell through to a live fetch.
            cached = snap.get("articles") if isinstance(snap, dict) else None
            if isinstance(cached, list) and cached:
                print(
                    f"  Replaying news snapshot: {len(cached)} articles fetched "
                    f"{snap.get('fetched_at', 'unknown')}, hash "
                    f"{str(snap.get('content_sha256', '?'))[:12]}."
                )
                NEWS_MODE = "replayed"
                return _news_outputs_from(cached, [], from_snapshot=True)
            raise ValueError("NEWS_REPLAY requires a valid snapshot with articles; use PIPELINE_NO_NEWS for empty input")
        except (OSError, json.JSONDecodeError, AttributeError, TypeError) as exc:
            raise ValueError("Frozen news snapshot is unreadable") from exc
    elif replay:
        raise FileNotFoundError("NEWS_REPLAY requires an existing news snapshot")

    NEWS_MODE = "fetched-live"

    sources = []
    if RSS_SOURCE_FILE.exists():
        for line in RSS_SOURCE_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = line.strip()
            if line.startswith("http"):
                sources.append(line)
    # General-interest feeds are deliberately absent.
    #
    # `economictimes.indiatimes.com/rssfeedstopstories.cms` was in this list and
    # was the sole source of every non-market headline that reached the model:
    # sports, temple politics, school appointments. Those articles carry a
    # sentiment score and a risk-event count, and `news_stress_score` feeds the
    # allocation optimiser, so an item about a US Federal Reserve speech or a
    # basketball endorsement was moving Indian factor weights. Every feed below
    # is market-specific by construction.
    working_feeds = [
        "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms",
        "https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms",
        "https://news.google.com/rss/search?q=India%20stock%20market%20Nifty%20RBI%20inflation%20when:7d&hl=en-IN&gl=IN&ceid=IN:en",
        "https://news.google.com/rss/search?q=India%20RBI%20repo%20rate%20inflation%20rupee%20crude%20when:7d&hl=en-IN&gl=IN&ceid=IN:en",
        "https://news.google.com/rss/search?q=India%20NSE%20BSE%20earnings%20market%20when:7d&hl=en-IN&gl=IN&ceid=IN:en"
    ]
    sources = list(dict.fromkeys(sources + working_feeds))

    articles_by_id = {}
    headers = {"User-Agent": "Mozilla/5.0 FinancialRegimeDashboard/1.0"}
    import feedparser
    failed_feeds = []

    # Entity tagging needs the universe, so the matcher tables are built once
    # from the database before any article is scored.
    matchers = build_news_matchers()

    for feed_url in sorted(sources):
        try:
            parsed = feedparser.parse(feed_url, request_headers=headers)
            nodes = list(parsed.entries or [])
        except Exception as exc:
            failed_feeds.append({"feed_url": feed_url, "reason": f"failed: {exc}"})
            continue

        if not nodes:
            failed_feeds.append({"feed_url": feed_url, "reason": "no entries"})
            continue

        src = source_name_from_url(feed_url)
        for node in nodes[:80]:
            title = clean_text(node.get("title", ""))
            summary = clean_text(node.get("summary", "") or node.get("description", ""))
            link = clean_text(node.get("link", ""))
            published_raw = node.get("published", "")
            published = parse_rss_datetime(published_raw)
            if not title or not link or published is None:
                continue
            sentiment, risk_count = sentiment_and_risk(title, summary)
            tags = news_relevance.score_article(title, summary, matchers)
            aid = hashlib.sha1(news_relevance.article_key({"url": link}).encode("utf-8")).hexdigest()[:16]
            articles_by_id.setdefault(aid, {
                "article_id": aid,
                "source": src,
                "title": title[:240],
                "summary": summary[:500],
                "url": link,
                "published_at": published.isoformat(),
                "published_date": published.date().isoformat(),
                "month": published.strftime("%Y-%m"),
                "sentiment": sentiment,
                "risk_event_count": risk_count,
                "is_negative": sentiment < -0.05,
                "symbols": tags["symbols"],
                "sector_hits": tags["sector_hits"],
                "relevance": tags["relevance"],
                "relevance_band": tags["relevance_band"],
                "feed_url": feed_url
            })

    articles = sorted(articles_by_id.values(), key=lambda x: x["published_at"], reverse=True)
    if failed_feeds and not articles_by_id:
        for f in failed_feeds:
            print(f"  RSS warning: {f['reason']} from {f['feed_url']}")
    elif failed_feeds:
        print(f"  RSS note: skipped {len(failed_feeds)} empty/unavailable optional feeds; fetched {len(articles_by_id)} unique articles.")
    _cov = news_relevance.relevance_summary(articles)
    print(f"  News tagging: {_cov['tagged_with_symbols']}/{_cov['articles']} articles name a "
          f"constituent ({_cov['symbol_tag_pct']}%); bands {_cov['bands']}")
    return _news_outputs_from(articles, failed_feeds)


def build_news_matchers():
    with sqlite3.connect(INPUT_DB.resolve().as_uri() + "?mode=ro", uri=True) as conn:
        rows = conn.execute("SELECT DISTINCT symbol,sector,company_name FROM fundamentals_monthly").fetchall()
    return news_relevance.build_matchers([r[0] for r in rows], [r[1] for r in rows], [(r[0],r[2]) for r in rows])


def _news_outputs_from(articles, failed_feeds, from_snapshot=False):
    """Derive monthly and daily features from an article list, and write them.

    Shared by the live-fetch and snapshot paths so both produce byte-identical
    outputs from the same articles.

    Sentiment and risk are aggregated as *relevance-weighted* means rather than
    plain means. A plain mean treats a story naming a constituent and a
    general-interest story as equally informative, so unrelated headlines
    diluted the signal and their keyword hits still raised `risk_event_count`.
    Weighting by `relevance` lets a strongly-tagged article dominate and leaves
    an untagged one contributing almost nothing, while the untagged article is
    still counted in `article_count` so coverage stays visible.
    """
    eligible = {}
    matchers = build_news_matchers() if articles else None
    for article in sorted(articles, key=lambda row: (row.get("published_at", ""), row.get("article_id", ""))):
        stamp = parse_rss_datetime(article.get("published_at"))
        if stamp and chronology.available_by(stamp.isoformat(), RUN_AS_OF):
            key = news_relevance.article_key(article)
            if key:
                evidence = news_relevance.score_article(article.get("title", ""), article.get("summary", ""), matchers)
                eligible.setdefault(key, {**article, **evidence, "published_at": stamp.isoformat(),
                    "published_date": stamp.date().isoformat(), "month": stamp.strftime("%Y-%m")})
    articles = list(eligible.values())
    monthly = {}
    daily = {}
    for a in articles:
        rel = float(a.get("relevance") or 0.0)
        for key, bucket in [(a["month"], monthly), (a["published_date"], daily)]:
            if key not in bucket:
                bucket[key] = {"wsum": 0.0, "sentiments": [], "negative": 0,
                               "risk": 0.0, "count": 0, "tagged": 0}
            bucket[key]["sentiments"].append((a["sentiment"], rel))
            bucket[key]["wsum"] += rel
            bucket[key]["negative"] += 1 if a["is_negative"] and rel > 0 else 0
            bucket[key]["risk"] += a["risk_event_count"] * rel
            bucket[key]["count"] += 1
            bucket[key]["tagged"] += 1 if a.get("symbols") else 0

    def feature_rows(bucket, key_name):
        rows = []
        for key in sorted(bucket):
            b = bucket[key]
            count = b["count"]
            wsum = b["wsum"]
            # Relevance-weighted mean sentiment. When nothing in the period was
            # tagged the weights are all zero, so fall back to the unweighted
            # mean and say so via `news_confidence = 0` rather than reporting a
            # flat 0.0 that would read as a genuinely neutral month.
            if wsum > 0:
                sent = sum(s * w for s, w in b["sentiments"]) / wsum
            else:
                sent = sum(s for s, _ in b["sentiments"]) / len(b["sentiments"]) if b["sentiments"] else 0.0
            # Confidence is coverage-weighted: it rises with the share of
            # articles that actually name the universe, and it is reported
            # against a fixed 20 tagged articles rather than 20 articles, so a
            # month of 40 untagged headlines cannot look high-confidence.
            conf = round(min(1.0, b["tagged"] / 20.0) * min(1.0, wsum / 3.0), 4)
            rows.append({
                key_name: key,
                "sentiment_score": round(float(sent), 4),
                "negative_ratio": round(b["negative"] / count, 4) if count else 0.0,
                "article_count": count,
                "tagged_article_count": b["tagged"],
                "relevance_mass": round(wsum, 4),
                "risk_event_count": round(b["risk"], 4),
                "news_confidence": conf,
            })
        return rows

    news_features = feature_rows(monthly, "month")
    news_daily = feature_rows(daily, "date")

    # Persist the exact article set this run used, so the next run reproduces it
    # exactly and so a reader can verify two runs saw the same articles.
    try:
        digest = hashlib.sha256(
            json.dumps(
                [[a.get("article_id"), a.get("title"), a.get("published_at")]
                 for a in articles],
                sort_keys=True,
            ).encode("utf-8")
        ).hexdigest()
        if from_snapshot:
            # Replaying: the snapshot already holds exactly these articles, so
            # rewriting it would only churn the file and its fetched_at stamp.
            pass
        else:
            NEWS_SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
            with open(NEWS_SNAPSHOT, "w", encoding="utf-8") as f:
                json.dump({
                    "fetched_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    "article_count": len(articles),
                    "content_sha256": digest,
                    "articles": articles,
                }, f, default=str)
            print(f"  News snapshot written ({len(articles)} articles, sha256 {digest[:12]}).")
    except OSError as exc:
        print(f"  WARNING: could not write news snapshot: {exc}")

    write_json("news_articles_raw", articles)
    write_json("news_features", news_features)
    write_json("news_features_daily", news_daily)
    write_csv("news_articles_raw", articles, ["article_id", "source", "title", "summary", "url", "published_at", "published_date", "month", "sentiment", "risk_event_count", "is_negative", "feed_url"])
    write_csv("news_features_monthly", news_features, ["month", "sentiment_score", "negative_ratio", "article_count", "risk_event_count", "news_confidence"])
    write_csv("news_features_daily", news_daily, ["date", "sentiment_score", "negative_ratio", "article_count", "risk_event_count", "news_confidence"])
    print(f"[RSSNewsAgent] Done. {len(articles)} articles, {len(news_features)} monthly rows.")
    return articles, news_features

# ─── DataValidationAgent ───
def compute_universe_coverage(conn):
    """Measure per-symbol data depth and decide the modeling universe.

    The exclusion set is derived from what the database actually contains
    rather than hardcoded, so a symbol is restored automatically once its
    fundamentals or price history become available. See `universe.py`.
    """
    cursor = conn.cursor()
    cursor.execute("SELECT symbol, COUNT(DISTINCT month) FROM stock_prices_monthly GROUP BY symbol")
    price_months = {r[0]: r[1] for r in cursor.fetchall()}
    cursor.execute("SELECT symbol, COUNT(DISTINCT month) FROM fundamentals_monthly GROUP BY symbol")
    fundamental_months = {r[0]: r[1] for r in cursor.fetchall()}

    coverage = universe_policy.assess_coverage(price_months, fundamental_months)
    report = universe_policy.build_report(coverage)

    stale = universe_policy.assert_no_stale_exclusions(coverage)
    if stale:
        print(
            "  NOTE: universe.py baseline can now be trimmed; these are supported again: "
            + ", ".join(stale)
        )

    # Survivorship, measured rather than asserted. The trading record is the
    # full list of symbols that traded on a given day, so it says both how many
    # database symbols could not have been held and how many tradable names the
    # database has never seen. Both numbers are needed: the first is fixable and
    # is fixed below, the second is not and is reported.
    cursor.execute("SELECT DISTINCT month FROM factor_scores_monthly ORDER BY month")
    scored_months = [r[0][:7] for r in cursor.fetchall()]
    db_symbols = set(price_months) | set(fundamental_months)

    project_dir = str(Path(__file__).resolve().parent.parent)
    pit = point_in_time_policy.load_point_in_time(project_dir)
    survivorship = point_in_time_policy.assess_survivorship(pit, db_symbols, scored_months)
    survivorship["first_traded"] = (point_in_time_policy.first_traded(pit)
                                    if pit else {})
    survivorship["backtest_month_range"] = (
        [scored_months[0], scored_months[-1]] if scored_months else None
    )
    survivorship["gate_enabled"] = bool(pit)
    write_json("point_in_time_universe", survivorship)
    report["point_in_time"] = {
        "gate_enabled": survivorship["gate_enabled"],
        "archive_floor": survivorship.get("archive_floor"),
        "backtest_months_gated": survivorship.get("backtest_months_gated"),
        "backtest_months_gated_pct": survivorship.get("backtest_months_gated_pct"),
    }

    if not pit:
        print(
            "  WARNING: no bhavcopy trading record at data_input/"
            "nse_trading_universe.json, so point-in-time gating is OFF and "
            "not-yet-listed symbols are scored in months they could not trade."
        )
    else:
        print(
            f"  Point-in-time: {survivorship['db_symbols_not_yet_listed_at_archive_start']}"
            f" database symbols were unlisted when the archive opens; gated out of "
            f"{survivorship['backtest_months_gated']} of "
            f"{len(scored_months)} backtest months. "
            f"{survivorship['stopped_trading_absent_from_db']} names that stopped "
            f"trading are absent from the database and remain an uncorrected bias."
        )
    return universe_policy.excluded_symbols(coverage), report, survivorship


def data_validation_agent(conn):
    print("[DataValidationAgent] Starting...")
    report = {}
    cursor = conn.cursor()

    # Check tables exist
    required_tables = [
        "market_index_monthly","stock_prices_monthly","macro_monthly","fundamentals_monthly",
        "news_articles_raw","news_features_monthly","factor_scores_monthly","regime_features_monthly",
        "sector_index_monthly","data_inventory"
    ]
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
    existing = {r[0] for r in cursor.fetchall()}
    missing = [t for t in required_tables if t not in existing]
    report["missing_tables"] = missing
    if missing:
        raise RuntimeError(f"Missing tables: {missing}")

    # Check for duplicates
    for table, key in [("stock_prices_monthly","month,symbol"),("factor_scores_monthly","month,symbol")]:
        cursor.execute(f"SELECT {key}, COUNT(*) c FROM {table} GROUP BY {key} HAVING c > 1 LIMIT 5")
        dups = cursor.fetchall()
        report[f"duplicates_{table}"] = len(dups)

    # Derive the modeling universe from measured data depth
    excluded, coverage_report, survivorship = compute_universe_coverage(conn)
    report["universe_coverage"] = coverage_report
    write_json("universe_coverage", coverage_report)
    if coverage_report["excluded_count"]:
        print(
            f"  Universe: {coverage_report['modeling_universe_size']}/"
            f"{coverage_report['index_size']} symbols usable; "
            f"{coverage_report['excluded_count']} excluded for insufficient data."
        )
        for sym, reason in coverage_report["excluded_symbols"].items():
            print(f"    - {sym}: {reason}")

    # Count symbols
    cursor.execute("SELECT COUNT(DISTINCT symbol) FROM stock_prices_monthly")
    report["stock_count"] = cursor.fetchone()[0]
    cursor.execute("SELECT COUNT(DISTINCT symbol) FROM factor_scores_monthly")
    report["factor_score_count"] = cursor.fetchone()[0]

    # Date range
    cursor.execute("SELECT MIN(month), MAX(month) FROM regime_features_monthly")
    row = cursor.fetchone()
    report["regime_date_range"] = [row[0], row[1]] if row else None

    # Data inventory
    cursor.execute("SELECT * FROM data_inventory")
    cols = [d[0] for d in cursor.description]
    inv = [dict(zip(cols, r)) for r in cursor.fetchall()]
    write_json("data_inventory", inv)

    # Build stocks metadata
    try:
        cursor.execute("SELECT DISTINCT symbol FROM stock_prices_monthly ORDER BY symbol")
        symbols = [r[0] for r in cursor.fetchall() if r[0] not in excluded]
    except:
        cursor.execute("SELECT DISTINCT symbol FROM factor_scores_monthly ORDER BY symbol")
        symbols = [r[0] for r in cursor.fetchall() if r[0] not in excluded]

    stocks = []
    for s in symbols:
        stocks.append({"symbol": s, "name": s, "sector": "Unknown"})
    # Try to get sector from fundamentals if available
    try:
        cursor.execute("SELECT DISTINCT symbol, sector FROM fundamentals_monthly")
        for sym, sec in cursor.fetchall():
            for st in stocks:
                if st["symbol"] == sym and sec:
                    st["sector"] = sec
    except:
        pass
    write_json("stocks", stocks)
    report["final_stock_count"] = len(symbols)
    print(f"[DataValidationAgent] Done. {len(symbols)} stocks.")
    return report, symbols, excluded, survivorship

# ─── RegimeDetectionAgent ───
def decision_timing(conn, months):
    calendar_path = os.environ.get("PIPELINE_TRADING_CALENDAR")
    calendar = json.loads(Path(calendar_path).read_text(encoding="utf-8")) if calendar_path else {}
    try:
        sessions = list(conn.execute(
            "SELECT date, fetched_at FROM market_index_daily WHERE upper(trim(index_name)) = 'NIFTY 200'"
        ))
    except sqlite3.OperationalError:
        sessions = []
    local_day = datetime.datetime.fromisoformat(RUN_AS_OF).astimezone(chronology.IST).date().isoformat()
    if any(day > local_day or (day == local_day and not chronology.available_by(stamp, RUN_AS_OF))
           for day, stamp in sessions):
        raise ValueError("The copied database contains price observations after PIPELINE_AS_OF")
    # Frozen historical verification can require a dated feature input in
    # addition to the presence of an observation in the current SQLite.
    observed = [day for day, stamp in sessions if chronology.available_by(stamp, RUN_AS_OF)]
    timely = [day for day, stamp in sessions if chronology.available_by(stamp, chronology.end_of_day(day))]
    if "verified_observation_sessions" in calendar:
        timely = sorted(set(timely).intersection(calendar["verified_observation_sessions"]))
    return chronology.decision_calendar(months, calendar.get("sessions", []), observed,
                                        RUN_AS_OF, calendar.get("first_complete_month"), timely)


def regime_detection_agent(conn, news_features=None):
    cursor = conn.execute("SELECT * FROM regime_features_monthly ORDER BY month")
    rows = [dict(zip((d[0] for d in cursor.description), row)) for row in cursor]
    months = [row["month"][:7] for row in rows]
    timing = decision_timing(conn, months)
    last_allowed_month = datetime.datetime.fromisoformat(RUN_AS_OF).astimezone(chronology.IST).strftime("%Y-%m")
    if months and months[-1] > last_allowed_month:
        raise ValueError("The copied database contains a monthly bucket after PIPELINE_AS_OF")
    folds = regime_model.walk_forward(rows, min_train=REGIME_MIN_TRAIN_MONTHS)
    verified = verified_feature_rows(timing)
    verified_folds = dict(zip((row["month"] for row in verified),
                              regime_model.walk_forward(verified, min_train=REGIME_MIN_TRAIN_MONTHS)))
    fields = {
        "Bull / Expansion": "prob_bull_expansion", "Bear / Stress": "prob_bear_stress",
        "Sideways / Neutral": "prob_sideways_neutral", "Recovery": "prob_recovery",
        "High Volatility / Risk-Off": "prob_high_vol_risk_off",
    }
    predictions = []
    previous = None
    previous_scope = None
    for month, fold in zip(months, folds):
        strict_fold = verified_folds.get(month)
        scope = "verified_point_in_time" if strict_fold else "legacy_monthly_research"
        fold = strict_fold or fold
        if scope != previous_scope:
            previous = None
        previous_scope = scope
        row = {
            "month": month, **timing[month], "input_scope": scope, **dict.fromkeys(fields.values()),
            "regime_label": "Unscored", "regime_cluster": None, "regime_confidence": None,
            "transition_risk": None, "is_warmup": fold is None,
            "model_version": "not-scored-warmup",
        }
        if fold:
            slot = fold["stable_id"]
            posterior = np.array(fold["posterior"])
            confidence = float(posterior[slot])
            instability = float(np.abs(previous - posterior).sum()) / 2 if previous is not None else None
            for component, name in fold["names"].items():
                row[fields[name]] = float(posterior[component])
            row.update(regime_label=fold["names"].get(slot, "Unclassified"),
                       regime_cluster=slot, regime_confidence=confidence,
                       membership_probability=confidence, stable_posterior=fold["posterior"],
                       unnamed_probability=sum(p for i, p in enumerate(fold["posterior"]) if i not in fold["names"]),
                       transition_risk=1 - confidence if instability is None else (1 - confidence + instability) / 2,
                       model_version="GMM-spherical-causal-v2",
                       fold_provenance={k: fold[k] for k in ("features", "training_start", "training_end",
                                                            "training_observations")} |
                                       {"information_cutoff": timing[month]["information_cutoff"]})
            previous = posterior
        predictions.append(row)

    outcomes = verified_outcomes(timing)
    separation = regime_model.cluster_separation(
        [outcomes.get(month, {}).get("nifty_200_return") for month in months],
        [row["regime_cluster"] if row["input_scope"] == "verified_point_in_time" else None
         for row in predictions],
    )
    write_json("regime_separation", separation)
    write_json("regime_predictions", predictions)
    write_csv("regime_predictions_monthly", predictions, [
        "month", "regime_label", "regime_cluster", "regime_confidence", "transition_risk",
        *fields.values(), "model_version", "is_warmup", "decision_status", "information_cutoff",
    ])
    return predictions


def verified_feature_rows(timing):
    path = os.environ.get("PIPELINE_VERIFIED_REGIME_FEATURES")
    if not path:
        return []
    source = json.loads(Path(path).read_text(encoding="utf-8"))
    verified = {}
    for row in source:
        month = row["month"]
        signal = timing.get(month, {})
        if (signal.get("decision_status") == "finalized" and signal["signal_date"] == row.get("observation_date")
                and chronology.available_by(row.get("available_at"), signal["information_cutoff"])):
            if month in verified:
                raise ValueError(f"Duplicate verified feature row for {month}")
            # No undocumented macro releases or non-market columns enter a fold.
            verified[month] = {"month": month, **{key: row.get(key) for key in regime_model.MARKET_FEATURE_COLUMNS}}
    return [verified[month] for month in sorted(verified)]


def verified_outcomes(timing):
    """Read externally verified executable outcomes. The legacy close proxy is ineligible."""
    path = os.environ.get("PIPELINE_VERIFIED_OUTCOMES")
    if not path:
        return {}
    rows = json.loads(Path(path).read_text(encoding="utf-8"))
    result = {}
    for row in rows:
        month = row["signal_month"]
        signal = timing.get(month, {})
        following = timing.get(chronology.month_after(month), {})
        start = signal.get("execution_date")
        end = following.get("execution_date")
        stamp = row.get("outcome_available_at")
        if (start and end and row.get("execution_date") == start and row.get("return_end_date") == end
                and chronology.available_by(chronology.end_of_day(end), stamp)
                and chronology.available_by(stamp, RUN_AS_OF)):
            if month in result:
                raise ValueError(f"Duplicate verified outcome for {month}")
            fields = [key + "_return" for key in ensemble_optimizer.FACTOR_KEYS]
            fields += ["nifty_200_return", "universe_equal_weight_return", "universe_equal_weight_turnover"]
            clean = {key: float(row[key]) if regime_model.finite(row.get(key)) else None for key in fields}
            if any(v is not None and (v < 0 if key.endswith("_turnover") else v <= -1)
                   for key, v in clean.items()):
                raise ValueError(f"Invalid observation for {month}")
            result[month] = {**row, **clean, "month": month}
    return result


# Factor scoring
def _rebuild_fundamental_factors(conn, months, excluded, cutoffs):
    """Rebuild Value and Quality from raw fundamentals, per month.

    Uses the engine in `factor_engine.py`, which winsorizes, sector-neutralises
    and applies a coverage rule. Returns
    month -> (Value scores, Quality scores, diagnostics), or an empty dict when
    `fundamentals_monthly` is unavailable.
    """
    try:
        cur = conn.cursor()
        cur.execute("SELECT * FROM fundamentals_monthly")
        fetched = cur.fetchall()
        fcols = [d[0] for d in cur.description]
    except sqlite3.Error:
        print("  WARNING: fundamentals_monthly unavailable; withholding Value/Quality")
        return {}
    metric_cols = [c for c in fcols if c in {
        "monthly_pe", "earnings_yield_ttm", "debt_equity",
        "profit_margin", "earnings_growth", "revenue_growth",
    }]
    out = {}
    by_month: dict[str, list[dict]] = {}
    for r in fetched:
        d = dict(zip(fcols, r))
        if d.get("symbol") in excluded:
            continue
        month = str(d["month"])[:7]
        if chronology.available_by(d.get("available_date"), cutoffs.get(month)):
            by_month.setdefault(month, []).append(d)

    for m in months:
        rows = by_month.get(m)
        if not rows:
            continue
        sectors = {d["symbol"]: (d.get("sector") or "Unknown") for d in rows}
        metrics = {
            d["symbol"]: {k: d[k] for k in metric_cols if d.get(k) is not None}
            for d in rows
        }
        if not any(metrics.values()):
            continue
        scores, diag = factor_engine.build_factor_scores(metrics, sectors)
        out[m] = (
            scores.get("Value", {}),
            scores.get("Quality", {}),
            diag,
        )
    return out


def factor_scoring_agent(conn, regime_preds, excluded=frozenset(), survivorship=None):
    print("[FactorScoringAgent] Starting...")
    cursor = conn.cursor()

    cursor.execute("SELECT * FROM factor_scores_monthly ORDER BY month, symbol")
    cols = [d[0] for d in cursor.description]
    rows = [dict(zip(cols, r)) for r in cursor.fetchall()]

    if not rows:
        print("  WARNING: No factor scores found")
        return [], []

    # Determine factor columns
    # Map each factor to its SCORE column.
    #
    # A plain substring match is wrong here: `momentum_rank` also contains
    # "momentum", and because it appears after `momentum_score` in the schema it
    # used to overwrite the score, so every basket carried a 1..N rank in its
    # `factor_score` field and the dashboard showed a column of integers under a
    # "Score" header. Rank columns are now excluded explicitly.
    factor_map = {}
    rank_suffixes = ("_rank", "rank", "_position", "_pct")
    for c in cols:
        cl = c.lower()
        # Only accept a column that is not a rank/ordinal and not overall.
        if cl.endswith(rank_suffixes) or cl.startswith("overall"):
            continue
        if "momentum" in cl:
            factor_map.setdefault("Momentum", c)
        elif "value" in cl:
            factor_map.setdefault("Value", c)
        elif "quality" in cl:
            factor_map.setdefault("Quality", c)
        elif "low_vol" in cl or "lowvol" in cl or "volatility" in cl:
            factor_map.setdefault("Low Volatility", c)

    # Fallback: use first 4 numeric columns after month+symbol
    if not factor_map:
        skip = {"month", "symbol"}
        numeric_cols = [c for c in cols if c not in skip]
        fnames = ["Momentum", "Value", "Quality", "Low Volatility"]
        for i, c in enumerate(numeric_cols[:4]):
            factor_map[fnames[i]] = c

    missing = [f for f in ["Momentum", "Value", "Quality", "Low Volatility"] if f not in factor_map]
    if missing:
        print(f"  WARNING: no score column found for: {', '.join(missing)}")
    print(f"  Factor score columns: {factor_map}")

    baskets = []
    months = sorted(set(r["month"][:7] for r in rows))

    regime_lookup = {str(p["month"])[:7]: p["regime_label"] for p in regime_preds}

    # Value and Quality are rebuilt from raw fundamentals so the stored
    # scores can be winsorized, sector-neutralised and coverage-checked. The
    # stored values came from a global z-score with no outlier bound, which let
    # a single 1893x P/E decide the ranking, and no coverage rule, which scored
    # stocks whose only populated metric was debt/equity.
    timing = decision_timing(conn, months)
    cutoffs = {m: row["information_cutoff"] for m, row in timing.items()}
    rebuilt = _rebuild_fundamental_factors(conn, months, frozenset(), cutoffs)
    price_dates = {}
    for symbol, month in conn.execute("SELECT DISTINCT symbol, month FROM stock_prices_monthly ORDER BY month"):
        price_dates.setdefault(symbol, []).append(month[:7])
    fundamental_dates = {}
    for symbol, month, available in conn.execute("SELECT DISTINCT symbol, month, available_date FROM fundamentals_monthly"):
        fundamental_dates.setdefault(symbol, []).append((month[:7], available))
    if rebuilt:
        val_n = sum(1 for m in rebuilt if rebuilt[m][0])
        qual_n = sum(1 for m in rebuilt if rebuilt[m][1])
        skipped_v = sum(
            1 for m in rebuilt for s, v in rebuilt[m][0].items() if v is None
        )
        print(
            f"  Rebuilt Value/Quality for {len(rebuilt)} months "
            f"(Value scored in {val_n}, Quality in {qual_n}; "
            f"{skipped_v} Value scores withheld by the coverage rule)."
        )

    coverage_report = {}
    first_traded = (survivorship or {}).get("first_traded") or {}
    db_symbols = {r.get("symbol") for r in rows if r.get("symbol")}
    for month in months:
        # Point-in-time eligibility. A symbol is only scoreable in a month it
        # was already trading, judged by the bhavcopy record. Before the archive
        # floor there is no evidence, so nothing is gated there and the residual
        # bias is reported rather than hidden.
        if first_traded:
            floor = min(first_traded.values())
            if month >= floor:
                tradable = {s for s in db_symbols if first_traded.get(s, floor) <= month}
            else:
                tradable = db_symbols
        else:
            tradable = db_symbols
        month_rows = [
            r for r in rows
            if r["month"][:7] == month
            and r.get("symbol") in tradable
            and sum(m <= month for m in price_dates.get(r["symbol"], [])) >= universe_policy.MIN_PRICE_MONTHS
            and len({m for m, stamp in fundamental_dates.get(r["symbol"], [])
                     if m <= month and chronology.available_by(stamp, cutoffs[month])})
                >= universe_policy.MIN_FUNDAMENTAL_MONTHS
        ]
        rb = rebuilt.get(month)
        for fname, fcol in factor_map.items():
            override = None
            if fname in ("Value", "Quality"):
                override = rb[0 if fname == "Value" else 1] if rb else {}
            scored = []
            for r in month_rows:
                sym = r.get("symbol")
                if override is not None:
                    # Rebuilt score; None means the coverage rule withheld it.
                    v = override.get(sym)
                    if v is None:
                        coverage_report.setdefault(fname, {})
                        coverage_report[fname][f"{month}|{sym}"] = "coverage or missing metrics"
                        continue
                else:
                    v = r.get(fcol)
                    if v is not None:
                        try:
                            v = float(v)
                            if math.isnan(v):
                                v = None
                        except (TypeError, ValueError):
                            v = None
                if v is not None:
                    scored.append((sym, v))

            scored.sort(key=lambda x: x[1], reverse=True)
            for rank, (sym, score) in enumerate(scored, 1):
                baskets.append({
                    "month": month,
                    "factor_name": fname,
                    "symbol": sym,
                    "factor_score": round(score, 6),
                    "factor_rank": rank,
                    "selected_flag": rank <= TOP_K
                })

    write_json("factor_baskets", baskets)
    if coverage_report:
        # Which factor-score months were withheld and why, so the coverage rule
        # is visible rather than silently shrinking the universe.
        write_json("factor_coverage_withheld", {
            "withheld_counts": {
                f: sum(1 for v in d.values() if v) for f, d in coverage_report.items()
            },
            "coverage_rule": "factor score withheld when fewer than 75% of the "
                             "composite metric weight is present",
            "examples": {
                f: dict(list(d.items())[:20]) for f, d in coverage_report.items()
            },
        })


    # A count of withheld scores is a symptom. This names the cause: which
    # symbols are structurally outside the fundamental factors because their
    # sector reports on different conventions (every bank here), and which are
    # a genuine ingestion gap instead.
    _audit = coverage_audit.analyse(
        str(INPUT_DB), sorted({r["month"] for r in baskets}),
    )
    if _audit.get("available"):
        write_json("fundamental_coverage_audit", _audit)
        _sc = _audit["summary"]
        _bc = _sc.get("by_classification", {})
        print(
            f"  Fundamental coverage: {_sc.get('total_symbols')} symbols -- "
            f"{_bc.get('measured', 0)} measured, "
            f"{_bc.get('structurally_excluded', 0)} structurally out "
            f"({_sc.get('structural_sector_exposure_pct', 0)}%), "
            f"{_bc.get('sparse', 0)} sparse, "
            f"{_bc.get('unexplained_gap', 0)} unexplained"
        )
    write_csv("factor_baskets_monthly", baskets, ["month","factor_name","symbol","factor_score","factor_rank","selected_flag"])
    print(f"[FactorScoringAgent] Done. {len(baskets)} basket entries.")
    return baskets, list(factor_map.keys())

# ─── FactorForecastAgent ───
def factor_forecast_agent(conn, baskets, regime_preds, excluded=frozenset()):
    print("[FactorForecastAgent] Starting...")
    cursor = conn.cursor()

    # Get stock prices for return calculation
    cursor.execute("SELECT month, symbol, monthly_close AS close, monthly_return FROM stock_prices_monthly ORDER BY month, symbol")
    cols = [d[0] for d in cursor.description]
    price_rows = [dict(zip(cols, r)) for r in cursor.fetchall()]

    # Corporate-action guard. `monthly_return` is derived from raw closes, so
    # a split or bonus issue is recorded as a real gain or loss. Values beyond
    # the plausible monthly bound are winsorised before anything downstream
    # sees them. See price_sanity.py for the full rationale.
    raw_return_rows = [
        (r["month"][:7], r.get("symbol"), r.get("monthly_return"))
        for r in price_rows
        if r.get("month")
    ]
    return_lookup, corrections = price_sanity.winsorize_returns(raw_return_rows)
    if corrections:
        summary = price_sanity.summarize(corrections)
        print(
            f"  Corporate-action guard: {summary['corrected_rows']} monthly returns "
            f"across {summary['symbols_affected']} symbols winsorised "
            f"(largest: {summary['max_abs_example']} at {summary['max_abs_raw_return']:+.1%})."
        )

    # Build price lookup: (symbol, month) -> close
    price_lookup = {}
    for r in price_rows:
        sym = r.get("symbol")
        m = r["month"][:7]
        close = r.get("close")
        if sym and close:
            price_lookup[(sym, m)] = float(close)

    months = sorted(set(r["month"][:7] for r in price_rows if r.get("month")))
    month_idx = {m: i for i, m in enumerate(months)}

    # Calculate factor returns
    factor_returns = []
    factors = ["Momentum","Value","Quality","Low Volatility"]

    for i in range(1, len(months)):
        prev_month = months[i-1]
        curr_month = months[i]

        if chronology.month_after(prev_month) != curr_month:
            continue
        fr = {"month": curr_month, "signal_month": prev_month,
              "return_definition": "legacy_calendar_close_proxy", "outcome_available_at": None}
        for fname in factors:
            # Get selected stocks from previous month
            selected = [b for b in baskets if str(b["month"])[:7] == prev_month and b["factor_name"] == fname and b["selected_flag"]]
            if not selected:
                fr[fname.lower().replace(" ", "_") + "_return"] = None
                continue

            rets = []
            for s in selected:
                sym = s["symbol"]
                # Use the guarded monthly return rather than recomputing from
                # raw closes, so the corporate-action correction applies.
                r = return_lookup.get((curr_month, sym))
                if r is not None:
                    rets.append(r)

            fr[fname.lower().replace(" ", "_") + "_return"] = round(float(np.mean(rets)), 6) if len(rets) == len(selected) else None

        factor_returns.append(fr)

    write_json("factor_returns", factor_returns)
    write_csv("factor_returns_monthly", factor_returns, ["month","momentum_return","value_return","quality_return","low_volatility_return"])

    # Build regime-conditional diagnostics.
    #
    # Both the covariance and the expected returns are computed from an
    # EXPANDING window of months up to and including the month being reported.
    # Two reasons:
    #   * Lookahead: the optimizer consumes this covariance, so a value built
    #     from the full sample would leak future factor returns into position
    #     sizing.
    #   * Honesty: a regime with fewer than two observations cannot support a
    #     correlation matrix. The previous code substituted an identity matrix,
    #     which displayed as a perfect 1.0 diagonal with fabricated zeros, and
    #     implied zero factor redundancy. It now reports null instead.
    regime_lookup = {str(p["month"])[:7]: p for p in regime_preds}
    diagnostics = []
    fkeys = [f.lower().replace(" ", "_") for f in factors]
    # Two observations are the minimum for a correlation, but a handful are
    # needed before a 4x4 matrix means anything.
    MIN_COV_OBS = 3

    def regime_of(month):
        return regime_lookup.get(str(month)[:7], {}).get("regime_label", "Sideways / Neutral")

    for idx, fr in enumerate(factor_returns):
        month = fr["month"]
        regime = regime_of(month)
        history = factor_returns[: idx + 1]
        group = [g for g in history if regime_of(g["month"]) == regime]

        # Expected return: mean of the regime group within the expanding
        # window, falling back to all history when the regime is too thin to
        # mean anything on its own.
        basis = group if len(group) >= MIN_COV_OBS else history
        er = {}
        for fname in factors:
            key = fname.lower().replace(" ", "_") + "_return"
            vals = [g[key] for g in basis if key in g and g[key] is not None]
            er[fname] = round(float(np.mean(vals)), 6) if vals else None

        ret_matrix = [
            [g[fk + "_return"] for fk in fkeys]
            for g in basis if all(regime_model.finite(g.get(fk + "_return")) for fk in fkeys)
        ]

        cov_dict = {fi: {} for fi in fkeys}
        corr_dict = {fi: {} for fi in fkeys}
        for i, fi in enumerate(fkeys):
            for j, fj in enumerate(fkeys):
                cov_dict[fi][fj] = None
                corr_dict[fi][fj] = None

        if len(ret_matrix) >= MIN_COV_OBS:
            arr = np.array(ret_matrix, dtype=float)
            with np.errstate(invalid="ignore", divide="ignore"):
                cov = np.cov(arr.T)
                # A factor that is constant within this window has an
                # undefined correlation; np.corrcoef returns NaN there, which
                # is reported as null below rather than coerced to 0.
                corr = np.corrcoef(arr.T)
            for i, fi in enumerate(fkeys):
                for j, fj in enumerate(fkeys):
                    cov_dict[fi][fj] = safe_float(cov[i, j])
                    cr = corr[i, j]
                    corr_dict[fi][fj] = (
                        round(float(cr), 6)
                        if np.isfinite(cr)
                        else None
                    )
            try:
                eigvals = np.linalg.eigvalsh(cov)
                total_eig = float(np.sum(eigvals))
                sq = float(np.sum(eigvals ** 2))
                max_eig_share = round(float(np.max(eigvals)) / total_eig, 4) if total_eig > 0 else None
                eff_factors = round(total_eig ** 2 / sq, 2) if sq > 0 else None
            except np.linalg.LinAlgError:
                max_eig_share = None
                eff_factors = None
        else:
            # Too few observations to compute a correlation. Report that rather
            # than inventing an identity matrix.
            max_eig_share = None
            eff_factors = None

        redundancy = (
            round(max(0.0, len(factors) - eff_factors) / len(factors), 4)
            if eff_factors is not None
            else None
        )

        diagnostics.append({
            "month": month,
            "regime_label": regime,
            "observation_count": len(ret_matrix),
            "expected_returns": er,
            "covariance_matrix": cov_dict,
            "correlation_matrix": corr_dict,
            "max_eigenvalue_share": max_eig_share,
            "effective_independent_factors": eff_factors,
            "risk_concentration_score": max_eig_share,
            "redundancy_score": redundancy,
        })

    write_json("factor_diagnostics", diagnostics)
    write_csv("regime_factor_diagnostics_monthly", diagnostics, ["month","regime_label","observation_count","expected_returns_json","covariance_matrix_json","correlation_matrix_json","max_eigenvalue_share","effective_independent_factors","risk_concentration_score","redundancy_score"])
    print(f"[FactorForecastAgent] Done. {len(factor_returns)} factor returns, {len(diagnostics)} diagnostics.")
    return factor_returns, diagnostics

# ─── AllocationOptimizerAgent ───
def assert_finalized_history(name, rows):
    """A preview or a revised input cannot silently replace a finalized record."""
    path = JSON_DIR / (name + ".json")
    if not path.exists():
        return
    previous = json.loads(path.read_text(encoding="utf-8"))
    by_month = {row["month"]: row for row in rows}
    for row in previous:
        if row.get("decision_status") == "finalized" and by_month.get(row["month"]) != row:
            raise ValueError(f"Existing finalized {name} for {row['month']} would change; replay to a new directory")


def allocation_optimizer_agent(factor_returns, diagnostics, regime_preds, news_features=None, news_articles=None):
    """Allocate on signal-month rows. Legacy close proxies cannot enter selection."""
    signals = {row["month"]: row for row in regime_preds}
    outcomes = verified_outcomes(signals)
    frozen = None
    previous = np.full(4, 0.25)
    allocations, decisions, previews = [], [], []
    factors = ensemble_optimizer.FACTOR_LABELS
    keys = ensemble_optimizer.FACTOR_KEYS
    for month, signal in sorted(signals.items()):
        cutoff = signal["information_cutoff"]
        status = signal["decision_status"]
        # Published RSS lacks a historically frozen, cutoff-specific feed for
        # inner selection. It can annotate a current preview only.
        articles = [article for article in (news_articles or [])
                    if article.get("month") == month
                    and chronology.available_by(article.get("published_at"), cutoff)] if status == "preview" else []
        history = ensemble_optimizer.eligible_history(outcomes, cutoff, month)
        if status == "finalized" and frozen is None:
            frozen = ensemble_optimizer.select_for_outer_decision(outcomes, signals, month, cutoff)
        candidate = frozen["candidate"] if frozen else ensemble_optimizer.FALLBACK
        weights, er, cov, utility, observations = ensemble_optimizer.allocate(
            candidate, history, ensemble_optimizer.eligible_regime(signal), {}, previous)
        turnover = float(abs(weights - previous).sum())
        timing = {k: signal[k] for k in ("signal_month", "observation_date", "signal_date",
                                         "information_cutoff", "execution_date", "decision_status",
                                         "return_measurement")}
        allocation = {
            "month": month, **timing, "regime_label": signal["regime_label"],
            "regime_confidence": signal["regime_confidence"], "transition_risk": signal["transition_risk"],
            **{key + "_weight": round(float(w), 6) for key, w in zip(keys, weights)},
            **{key: round(float(candidate["model_weights"][model]), 6) for key, model in (
                ("ensemble_gmm_weight", "gmm_regime"), ("ensemble_hmm_weight", "hmm_persistence"),
                ("ensemble_jump_weight", "jump_risk"), ("ensemble_bayesian_weight", "bayesian_recent"))},
            **{"er_" + key: None if er is None else round(float(er[i]), 6) for i, key in enumerate(keys)},
            "expected_return": None if er is None else round(float(weights @ er), 6),
            "expected_risk": None if cov is None else round(math.sqrt(float(weights @ cov @ weights)), 6),
            "er_window": candidate["er_window"], "er_halflife": candidate["er_halflife"],
            "er_observations": observations, "turnover": round(turnover, 6), "redundancy_score": None,
            "optimizer_status": "insufficient_verified_outcomes" if er is None else (
                "frozen_inner_validation" if frozen else "predeclared_parameters"),
            "parameter_selection_cutoff": frozen["selected_at"] if frozen else None,
            "optimizer_parameters": {k: v for k, v in candidate.items() if k != "model_weights"},
        }
        recommendation, improvement = ensemble_optimizer.review_allocation(
            candidate, weights, er, cov, utility, previous, signal)
        decision = {
            "month": month, **timing,
            "decision": recommendation,
            "reason": "Chronological allocation threshold met." if recommendation == "REBALANCE" else (
                "Elevated regime transition risk." if recommendation == "DEFENSIVE" else
                "Verified sessions and sufficient realized outcomes are required." if improvement is None else
                "Allocation change did not cross the review threshold."),
            "previous_allocation": dict(zip(factors, map(float, previous))),
            "recommended_allocation": dict(zip(factors, map(float, weights))),
            "expected_utility_delta": improvement, "regime_confidence": signal["regime_confidence"],
            "transition_risk": signal["transition_risk"], "supporting_news": top_news_for_month(articles, month),
        }
        effective = previous if recommendation == "RETAIN" else weights
        allocation["applied_factor_weights"] = dict(zip(keys, map(float, effective)))
        allocation["proposed_turnover"] = allocation["turnover"]
        allocation["turnover"] = round(float(abs(effective - previous).sum()), 6)
        allocation["applied_expected_return"] = None if er is None else round(float(effective @ er), 6)
        allocation["applied_expected_risk"] = None if cov is None else round(math.sqrt(float(effective @ cov @ effective)), 6)
        # Verified stock price, membership and action lineage is not available
        # from these research inputs. Never turn a sleeve decision into orders.
        decision["stock_execution_available"] = False
        if status == "preview":
            previews.append({"allocation": allocation, "decision": decision})
            continue
        allocations.append(allocation)
        decisions.append(decision)
        previous = effective.copy()

    assert_finalized_history("factor_allocations", allocations)
    assert_finalized_history("allocation_decisions", decisions)
    selected = frozen["candidate"] if frozen else ensemble_optimizer.FALLBACK
    write_json("ensemble_optimizer", {
        "method": "Chronologically frozen heuristic ensemble",
        "selection_mode": "weighted_ensemble",
        "selected_parameters": {k: v for k, v in selected.items() if k != "model_weights"},
        "selected_model_weights": selected["model_weights"],
        "component_definitions": ensemble_optimizer.MODEL_DEFINITIONS,
        "candidate_count": len(ensemble_optimizer.CANDIDATES) if frozen else 0,
        "selection": frozen,
    })
    write_json("monthly_decision_previews", previews)
    write_json("decision_run_timing", {
        "decision_generated_at": datetime.datetime.now(chronology.IST).isoformat(),
        "information_as_of": RUN_AS_OF,
        "input_sha256": {
            name: hashlib.sha256(Path(path).read_bytes()).hexdigest() if path else None
            for name, path in (
                ("sqlite", INPUT_DB), ("trading_calendar", os.environ.get("PIPELINE_TRADING_CALENDAR")),
                ("regime_features", os.environ.get("PIPELINE_VERIFIED_REGIME_FEATURES")),
                ("holding_period_outcomes", os.environ.get("PIPELINE_VERIFIED_OUTCOMES")),
                ("news_snapshot", NEWS_SNAPSHOT if NEWS_MODE in {"replayed", "fetched-live"} and NEWS_SNAPSHOT.exists() else None),
            )
        },
    })
    write_json("factor_allocations", allocations)
    write_csv("factor_allocations_monthly", allocations, ["month", "decision_status", "information_cutoff",
              "execution_date", "regime_label", "momentum_weight", "value_weight", "quality_weight",
              "low_volatility_weight", "expected_return", "expected_risk"])
    write_json("allocation_decisions", decisions)
    write_csv("allocation_decisions_monthly", decisions, ["month", "decision_status", "information_cutoff",
              "execution_date", "decision", "reason", "transition_risk", "regime_confidence"])
    return allocations, decisions


def portfolio_transition_agent(conn, baskets, allocations, regime_preds, excluded=frozenset()):
    print("[PortfolioTransitionAgent] Starting...")
    cursor = conn.cursor()

    # Price lookup
    cursor.execute("SELECT month, symbol, sector, monthly_close AS close FROM stock_prices_monthly ORDER BY month, symbol")
    cols = [d[0] for d in cursor.description]
    price_rows = [dict(zip(cols, r)) for r in cursor.fetchall()]
    price_lookup = {}
    # Sector per symbol, for the sector-exposure constraint. The column must be
    # selected above; without it every symbol maps to "Unknown", the whole book
    # looks like one sector, and the sector cap truncates it to 30%.
    stock_sector: dict[str, str] = {}
    for r in price_rows:
        if r.get("sector"):
            stock_sector[r.get("symbol")] = r["sector"]
    for r in price_rows:
        sym = r.get("symbol")
        m = r["month"][:7]
        close = r.get("close")
        if sym and close:
            price_lookup[(sym, m)] = float(close)

    regime_lookup = {str(p["month"])[:7]: p for p in regime_preds}
    factors = ["Momentum","Value","Quality","Low Volatility"]
    fkeys = ["momentum_weight","value_weight","quality_weight","low_volatility_weight"]

    portfolio_targets = []
    rebalance_trades = []
    prev_portfolio = {}  # symbol -> weight
    # Names the allocator resolved to zero weight, reported rather than silently
    # dropped, so the target count can be reconciled against the sleeve sizes.
    zero_weight_skipped: list[str] = []

    for alloc in allocations:
        month = alloc["month"]
        target_start = len(portfolio_targets)
        trade_start = len(rebalance_trades)
        month_key = str(month)[:7]
        regime_label = alloc.get("regime_label", "Sideways / Neutral")
        regime_conf = alloc.get("regime_confidence", 0.5)
        trans_risk = alloc.get("transition_risk", 0.5)

        # Get baskets for this month
        month_baskets = {}
        for fname in factors:
            selected = [b for b in baskets if str(b["month"])[:7] == month_key and b["factor_name"] == fname and b["selected_flag"]]
            month_baskets[fname] = selected

        # Factor-sleeve scores: a stock's appetite is the sum over the factor
        # sleeves that selected it, weighted by that sleeve's allocation.
        #
        # Factor scores are cross-sectional z-scores, so they are centred on
        # zero and roughly half are negative. Multiplying those straight into
        # the sleeve weight produced negative appetites, and the constrained
        # allocator (correctly) refused to hold a negative position. The book
        # collapsed to a handful of names. Each sleeve is therefore shifted to
        # a strictly positive appetite *within the sleeve's own selection*,
        # which is what "weight the sleeve, then pick its best names" means.
        stock_scores: dict[str, float] = {}
        factor_map_sym: dict[str, list[str]] = {}
        for i, fname in enumerate(factors):
            fw = alloc["applied_factor_weights"][fkeys[i].removesuffix("_weight")]
            basket = month_baskets.get(fname, [])
            if fw <= 0 or not basket:
                continue
            raw = {
                b["symbol"]: float(b["factor_score"] or 0.0)
                for b in basket
            }
            if not raw:
                continue
            # Within-sleeve shift: the weakest name in the sleeve gets ~0, the
            # strongest gets the sleeve's full weight. The ordering is
            # unchanged, which is the only thing the sleeve weight expresses.
            lo = min(raw.values())
            span = max(raw.values()) - lo
            for sym, val in raw.items():
                appetite = fw * (1.0 if span <= 1e-12 else (val - lo) / span)
                stock_scores[sym] = stock_scores.get(sym, 0.0) + appetite
                factor_map_sym.setdefault(sym, []).append(fname)

        # Constrained construction. The previous cap-then-renormalise sequence
        # scaled capped names back above the cap, so 114 of 150 months breached
        # 5% and the largest position reached 10%. The allocator applies every
        # limit to the final weights and verifies them.
        sectors = {s: stock_sector.get(s, "Unknown") for s in stock_scores}
        allocation = build_target_weights(
            stock_scores, sectors=sectors, constraints=CONSTRAINTS
        )
        stock_weights = {
            sym: {
                "weight": w,
                "factors": factor_map_sym.get(sym, []),
                "score": stock_scores.get(sym, 0.0),
            }
            for sym, w in allocation.weights.items()
        }
        for sym in allocation.dropped:
            stock_weights.pop(sym, None)

        # Portfolio targets
        #
        # A symbol whose weight publishes as zero is not a position. It gets
        # there two ways: the 5% cap plus water-filling leaves a name with
        # nothing, or the factor sleeve carrying it was allocated 0% to begin
        # with. The test is on the ROUNDED weight, because that is the number
        # the row publishes -- a residual of 4e-7 rounds to 0.0 and was being
        # written as a holding while displaying as 0.00%. The exit trade is
        # unaffected: it is generated from the previous month's holdings that
        # are absent here, not from the presence of a zero-weight row.
        for sym, info in stock_weights.items():
            _w = round(info["weight"], 6)
            if _w <= 0:
                zero_weight_skipped.append(sym)
                continue
            portfolio_targets.append({
                "month": month,
                "symbol": sym,
                "target_weight": _w,
                "factor_sources": info["factors"],
                "combined_score": round(info["score"], 6),
                "regime_label": regime_label,
                "sector": stock_sector.get(sym, "Unknown"),
                "allocation_method": "constrained_water_fill",
                "cash_residual": round(allocation.cash_residual, 6),
            })

        # Rebalance trades
        for sym, info in stock_weights.items():
            new_w = info["weight"]
            old_w = prev_portfolio.get(sym, 0)
            change = new_w - old_w
            price = price_lookup.get((sym, month_key), 0)

            if old_w == 0 and new_w > 0.001:
                sig = "BUY"
                reason = f"New position at {new_w:.2%}"
            elif old_w > 0 and new_w == 0:
                sig = "SELL"
                reason = f"Removed from portfolio"
            elif change > 0.005:
                sig = "ADD"
                reason = f"Increased from {old_w:.2%} to {new_w:.2%}"
            elif change < -0.005:
                sig = "REDUCE"
                reason = f"Reduced from {old_w:.2%} to {new_w:.2%}"
            elif abs(change) <= 0.001:
                sig = "HOLD"
                reason = f"Minimal change ({change:+.2%})"
            else:
                sig = "HOLD"
                reason = f"Minor adjustment"

            primary = info["factors"][0] if info["factors"] else "Momentum"
            rebalance_trades.append({
                "month": month,
                "symbol": sym,
                "signal_type": sig,
                "old_weight": round(old_w, 6),
                "new_weight": round(new_w, 6),
                "weight_change": round(change, 6),
                "signal_price": round(price, 2),
                "regime_label": regime_label,
                "regime_confidence": regime_conf,
                "transition_risk": trans_risk,
                "primary_factor": primary,
                "reason": reason
            })

        # Handle SELL for removed stocks
        for sym in list(prev_portfolio.keys()):
            if sym not in stock_weights and prev_portfolio[sym] > 0.001:
                price = price_lookup.get((sym, month_key), 0)
                rebalance_trades.append({
                    "month": month,
                    "symbol": sym,
                    "signal_type": "SELL",
                    "old_weight": round(prev_portfolio[sym], 6),
                    "new_weight": 0,
                    "weight_change": round(-prev_portfolio[sym], 6),
                    "signal_price": round(price, 2),
                    "regime_label": regime_label,
                    "regime_confidence": regime_conf,
                    "transition_risk": trans_risk,
                    "primary_factor": "Momentum",
                    "reason": "Removed from target portfolio"
                })

        timing = {key: alloc[key] for key in ("decision_status", "signal_date", "information_cutoff", "execution_date")}
        for row in portfolio_targets[target_start:] + rebalance_trades[trade_start:]:
            row.update(timing, stock_execution_available=False)

        # Update prev_portfolio
        prev_portfolio = {sym: info["weight"] for sym, info in stock_weights.items()}

    if zero_weight_skipped:
        print(f"  Zero-weight rows omitted from targets: {len(zero_weight_skipped)} "
              f"({', '.join(sorted(set(zero_weight_skipped))[:8])}"
              f"{'...' if len(zero_weight_skipped) > 8 else ''})")

    # Constraint-compliance audit, written alongside the targets so the
    # dashboard can show the limits actually honoured rather than the intended
    # ones. This is checked against the FINAL weights, after every adjustment.
    compliance = {
        "constraints": CONSTRAINTS.describe(),
        "months": {},
    }
    _months = sorted({t["month"] for t in portfolio_targets})
    breaches = []
    for _m in _months:
        _rows = [t for t in portfolio_targets if t["month"] == _m]
        _w = [t["target_weight"] for t in _rows]
        _mx = max(_w) if _w else 0.0
        _inv = sum(_w)
        _sec: dict[str, float] = {}
        for t in _rows:
            _s = stock_sector.get(t["symbol"], "Unknown")
            _sec[_s] = _sec.get(_s, 0.0) + t["target_weight"]
        _maxsec = max(_sec.values()) if _sec else 0.0
        # The stored weight is a sum of 6dp-rounded values, so a sector sitting
        # exactly on the 0.30 cap can sum to 0.3000004 and publish as
        # "0.300001" beside a cap of "0.3". That is float noise, but a reader
        # sees a number above the limit next to a flag saying it was respected,
        # and reasonably reads it as a contradiction. The excess is clamped for
        # publication only; the tolerance test below still runs on the true
        # value, so a genuine breach cannot be hidden by the clamp.
        _maxsec_pub = min(_maxsec, CONSTRAINTS.max_sector_weight)
        compliance["months"][_m] = {
            "positions": len(_rows),
            "invested": round(_inv, 6),
            "cash": round(1.0 - _inv, 6),
            "max_weight": round(_mx, 6),
            "max_sector_weight": round(_maxsec_pub, 6),
            "sector_exposure": {k: round(v, 4) for k, v in sorted(
                _sec.items(), key=lambda kv: -kv[1])[:8]},
            # Weights are persisted rounded to 6dp, so a sector summing to
            # 0.3000004 reads as 0.300001. The tolerance matches the stored
            # precision rather than exact float equality, so a genuine breach
            # still trips it.
            "sector_cap_respected": _maxsec <= CONSTRAINTS.max_sector_weight + 5e-6,
        }
        if _mx > CONSTRAINTS.max_weight + 1e-6:
            breaches.append((_m, _mx))
    compliance["months_breaching_max_weight"] = len(breaches)
    compliance["all_constraints_respected"] = not breaches and all(
        v["sector_cap_respected"] for v in compliance["months"].values()
    )
    write_json("portfolio_constraint_compliance", compliance)
    if breaches:
        print(f"  WARNING: {len(breaches)} months breach max_weight; first {breaches[0]}")
    else:
        print(
            f"  Constraints: max_weight {CONSTRAINTS.max_weight:.0%} respected in all "
            f"{len(_months)} months; sector cap "
            f"{CONSTRAINTS.max_sector_weight:.0%} respected in "
            f"{sum(1 for v in compliance['months'].values() if v['sector_cap_respected'])} months."
        )

    write_json("portfolio_targets", portfolio_targets)
    write_csv("portfolio_targets_monthly", portfolio_targets, ["month","symbol","sector","target_weight","factor_sources","combined_score","regime_label","allocation_method"])

    write_json("rebalance_trades", rebalance_trades)
    write_csv("rebalance_trades_monthly", rebalance_trades, ["month","symbol","signal_type","old_weight","new_weight","weight_change","signal_price","regime_label","regime_confidence","transition_risk","primary_factor","reason"])
    print(f"[PortfolioTransitionAgent] Done. {len(portfolio_targets)} targets, {len(rebalance_trades)} trades.")
    return portfolio_targets, rebalance_trades

# ─── RiskDiagnosticsAgent ───
def risk_diagnostics_agent(diagnostics, regime_preds):
    print("[RiskDiagnosticsAgent] Starting...")
    # Already covered in factor_diagnostics
    print("[RiskDiagnosticsAgent] Done (integrated into diagnostics).")
    return diagnostics

# ─── BacktestAgent ───
def backtest_agent(allocations, regime_preds):
    """Evaluate all strategies on identical verified, held-out execution intervals."""
    outcomes = verified_outcomes({row["month"]: row for row in regime_preds})
    strategies = ("Dynamic Regime Factor Allocation", "Static 25/25/25/25",
                  "Nifty 200 Buy & Hold", "Universe Equal-Weight")
    keys = ensemble_optimizer.FACTOR_KEYS
    points, summaries, evaluated = [], [], []
    previous = np.full(4, 0.25)
    prior_end = None
    contiguous = True
    for signal in allocations:
        month = signal["month"]
        if signal["optimizer_status"] != "frozen_inner_validation":
            continue
        outcome = outcomes.get(month, {})
        required = [k + "_return" for k in keys] + [
            "nifty_200_return", "universe_equal_weight_return", "universe_equal_weight_turnover"]
        weights = np.array([signal["applied_factor_weights"][k] for k in keys])
        turnover = float(abs(weights - previous).sum())
        previous = weights
        if not all(regime_model.finite(outcome.get(k)) for k in required):
            continue
        if prior_end is not None and prior_end != outcome["execution_date"]:
            contiguous = False
        prior_end = outcome["return_end_date"]
        sleeve_returns = np.array([outcome[k + "_return"] for k in keys])
        # Factor sleeves use the same 20 bps per side on sleeve reallocation;
        # benchmark turnover is supplied by the verified universe series.
        returns = [float(weights @ sleeve_returns) - turnover * TX_COST,
                   float(sleeve_returns.mean()), outcome["nifty_200_return"],
                   outcome["universe_equal_weight_return"] - outcome["universe_equal_weight_turnover"] * TX_COST]
        evaluated.append((signal, outcome, returns, turnover))
    for index, name in enumerate(strategies):
        values = [100.0]
        returns = []
        for signal, outcome, realized, turnover in evaluated:
            ret = realized[index]
            returns.append(ret)
            values.append(values[-1] * (1 + ret))
            points.append({
                "month": chronology.month_after(signal["month"]), "signal_month": signal["month"],
                "strategy_name": name, "monthly_return": ret,
                "execution_date": outcome["execution_date"], "return_end_date": outcome["return_end_date"],
                "outcome_available_at": outcome["outcome_available_at"],
                "portfolio_value": values[-1] if contiguous else None,
                "path_availability": {"reason": None if contiguous else "incomplete_return_path"},
                "drawdown": values[-1] / max(values) - 1 if contiguous else None,
                "turnover": turnover if index == 0 else (outcome["universe_equal_weight_turnover"] if index == 3 else 0),
                "regime_label": signal["regime_label"],
            })
        if returns:
            vol = float(np.std(returns, ddof=1)) * math.sqrt(12) if len(returns) > 1 else None
            growth = values[-1] / 100
            cagr = growth ** (12 / len(returns)) - 1 if contiguous and growth > 0 else None
            drawdown = min(v / max(values[:i + 1]) - 1 for i, v in enumerate(values)) if contiguous else None
            summaries.append({
                "strategy_name": name, "months": len(returns), "cagr": cagr,
                "performance_availability": {"reason": None if contiguous else "incomplete_return_path"},
                "statistics_scope": "continuous_path" if contiguous else "evaluated_periods_only",
                "total_return": growth - 1 if contiguous else None, "annual_volatility": vol,
                "sharpe": float(np.mean(returns)) * 12 / vol if vol else None,
                "max_drawdown": drawdown, "calmar": cagr / abs(drawdown) if cagr is not None and drawdown else None,
                "avg_turnover": float(np.mean([point["turnover"] for point in points if point["strategy_name"] == name])),
                "best_month": max(returns), "worst_month": min(returns),
            })
    write_json("backtest_portfolio", points)
    write_json("backtest_summary", summaries)
    write_json("backtest_chronological_coverage", {
        "available": bool(evaluated), "common_outer_periods": len(evaluated),
        "continuous": bool(evaluated) and contiguous,
        "reason": None if evaluated else "No common verified outer holding-period outcomes",
        "stock_level": "Committed baseline only; verified stock-level reproduction is outside Phase 1",
    })
    return points, summaries


def chart_signal_agent(conn, rebalance_trades, baskets, excluded=frozenset(),
                       news_features=None, allocations=None, regime_preds=None,
                       diagnostics=None, portfolio_targets=None, decisions=None):
    print("[ChartSignalAgent] Starting...")
    cursor = conn.cursor()

    # Build signal events for charts
    signal_events = []
    for t in rebalance_trades:
        if t["signal_type"] == "HOLD" or not t.get("signal_date"):
            continue
        # Find factor score
        fs = 0
        for b in baskets:
            if b["month"] == t["month"] and b["symbol"] == t["symbol"] and b["factor_name"] == t["primary_factor"]:
                fs = b["factor_score"]
                break

        signal_events.append({
            "date": t["signal_date"],
            "execution_date": t["execution_date"],
            "stock_execution_available": False,
            "month": t["month"],
            "symbol": t["symbol"],
            "signal_type": t["signal_type"],
            "signal_price": t["signal_price"],
            "old_weight": t["old_weight"],
            "new_weight": t["new_weight"],
            "weight_change": t["weight_change"],
            "regime": t["regime_label"],
            "regime_confidence": t["regime_confidence"],
            "transition_risk": t["transition_risk"],
            "primary_factor": t["primary_factor"],
            "factor_score": round(fs, 6),
            "reason": t["reason"]
        })

    write_json("stock_signal_events", signal_events)
    write_csv("stock_signal_events", signal_events, ["date","month","symbol","signal_type","signal_price","old_weight","new_weight","weight_change","regime","regime_confidence","transition_risk","primary_factor","factor_score","reason"])

    prices = market_observations.export_prices(conn, write_json, RUN_AS_OF)

    # Market index
    #
    # The columns are aliased in SQL rather than renamed in the dict lookup
    # below. These four tables store monthly values under `monthly_*` names, and
    # asking for the bare `close`/`return` returned None for every row, so
    # `market_index.json` shipped 306 rows of nulls. Aliasing makes the SQL the
    # single place where the physical name is mapped to the published one, and
    # a wrong name becomes a query error rather than silent nulls.
    #
    # There is no monthly OHLC in `market_index_monthly` -- the table holds a
    # month-end close only. open/high/low are published as explicit nulls with
    # a note rather than as invented values, so a consumer can tell "not
    # collected" from "collected and zero".
    cursor.execute(
        "SELECT month, index_name, monthly_close AS close, "
        "monthly_return AS return, monthly_drawdown AS drawdown, "
        "monthly_volatility AS volatility, vix_avg, vix_max "
        "FROM market_index_monthly ORDER BY month"
    )
    mkt_cols = [d[0] for d in cursor.description]
    mkt = []
    for r in cursor.fetchall():
        d = dict(zip(mkt_cols, r))
        mkt.append({
            "month": d.get("month","")[:7] if d.get("month") else "",
            "index_name": d.get("index_name","Nifty 200"),
            "open": None,
            "high": None,
            "low": None,
            "close": safe_float(d.get("close")),
            "return": safe_float(d.get("return")),
            "drawdown": safe_float(d.get("drawdown")),
            "volatility": safe_float(d.get("volatility")),
            "vix_avg": safe_float(d.get("vix_avg")),
            "vix_max": safe_float(d.get("vix_max")),
            "ohlc_note": "month-end close only; this table stores no intraday range"
        })
    write_json("market_index", mkt)

    # Macro
    try:
        cursor.execute(
            "SELECT month, monthly_cpi AS cpi, monthly_cpi_inflation AS cpi_inflation, "
            "monthly_iip AS iip, monthly_iip_growth AS iip_growth, "
            "monthly_yield AS ten_year_yield, monthly_usd_inr AS usd_inr, "
            "monthly_crude AS crude_oil, repo_rate, "
            "monthly_fii_flow AS fii_net, monthly_dii_flow AS dii_net "
            "FROM macro_monthly ORDER BY month"
        )
        mac_cols = [d[0] for d in cursor.description]
        macro = []
        for r in cursor.fetchall():
            d = dict(zip(mac_cols, r))
            macro.append({
                "month": d.get("month","")[:7] if d.get("month") else "",
                "cpi": safe_float(d.get("cpi")),
                "cpi_inflation": safe_float(d.get("cpi_inflation")),
                "iip": safe_float(d.get("iip")),
                "iip_growth": safe_float(d.get("iip_growth")),
                "repo_rate": safe_float(d.get("repo_rate")),
                "ten_year_yield": safe_float(d.get("ten_year_yield")),
                "usd_inr": safe_float(d.get("usd_inr")),
                "crude_oil": safe_float(d.get("crude_oil")),
                "fii_net": safe_float(d.get("fii_net")),
                "dii_net": safe_float(d.get("dii_net")),
            })
        # FII/DII coverage is partial, and the published note must say so.
        #
        # `scripts/repair_fii_dii.py` populates the columns from the scraped
        # daily file, which covers 2026-01 onward only -- 158 trading days
        # against a 414-month table. The earlier years are left null rather than
        # back-filled: a flow series that looked complete back to 1992 but had
        # been synthesised would be worse than an obviously short one.
        #
        # The regime model drops `fii_dii_trend` below its 10% coverage floor,
        # so no figure in this project depends on these values. The note is
        # emitted whenever coverage is incomplete, not only when it is zero, so
        # a reader never sees a partly-populated column presented as a whole one.
        if macro:
            _filled = sum(1 for row in macro if row["fii_net"] is not None)
            if _filled < len(macro):
                _note = (
                    f"FII/DII flows are populated for {_filled} of {len(macro)} months "
                    f"({_filled / len(macro) * 100:.0f}%), covering 2026 onward. The "
                    "scrape holds 158 trading days of daily fii_net/dii_net; earlier "
                    "years were never observed and are left null rather than "
                    "back-filled. Nothing in this project depends on these values: "
                    "the regime model drops fii_dii_trend below its coverage floor."
                )
                for row in macro:
                    row["flows_note"] = _note
        write_json("macro_monthly", macro)
    except Exception:
        write_json("macro_monthly", [])

    # INDIA VIX is a separate index row, not a macro column. It is read from
    # `market_index_monthly` and merged in by month rather than being asked for
    # from `macro_monthly`, where no such column has ever existed.
    vix_by_month: dict[str, float] = {}
    try:
        cursor.execute(
            "SELECT month, vix_avg FROM market_index_monthly "
            "WHERE UPPER(index_name) LIKE '%VIX%'"
        )
        for m, v in cursor.fetchall():
            if m and v is not None:
                vix_by_month[str(m)[:7]] = float(v)
    except Exception:
        pass
    for row in macro:
        row["india_vix"] = safe_float(vix_by_month.get(row["month"]))
    write_json("macro_monthly", macro)

    market_observations.export_sector(conn, write_json)

    write_json("research_news_availability", {"used_in_historical_backtest": False,
               "reason": "Historical publication and archive availability are unverified."})

    # News display: merge unverified historical context with recent figures.
    #
    # This used to re-read `news_features_monthly` and write the result over
    # `news_features.json`, which the news agent had just written correctly.
    # Two faults: the columns were named `sentiment_score` when the table calls
    # them `monthly_news_sentiment`, so every field came back None and 61 rows
    # of nulls overwrote good data; and it replaced live values for months both
    # sources cover, when the live figure is the one the model was given.
    try:
        cursor.execute(
            "SELECT month, monthly_news_sentiment, monthly_negative_news_ratio, "
            "       news_article_count, monthly_risk_event_count, news_confidence "
            "FROM news_features_monthly ORDER BY month"
        )
        stored = {}
        for _m, _s, _n, _c, _r, _cf in cursor.fetchall():
            stored[str(_m)[:7]] = {
                "month": str(_m)[:7],
                "sentiment_score": safe_float(_s),
                "negative_ratio": safe_float(_n),
                "article_count": safe_float(_c),
                "risk_event_count": safe_float(_r),
                "news_confidence": safe_float(_cf),
                "historical_availability_verified": False,
            }
        live = {str(r.get("month", ""))[:7]: r for r in (news_features or [])}
        news = []
        for _month in sorted(set(stored) | set(live)):
            _row = dict(stored.get(_month) or live.get(_month) or {"month": _month})
            _row["month"] = _month
            if _month in live:
                _row.update({k: v for k, v in live[_month].items() if v is not None})
            news.append(_row)
        write_json("news_features", news)
        _shared = len(set(stored) & set(live))
        print(f"  News features: {len(news)} months ({len(live)} live, "
              f"{len(stored) - _shared} historical, {_shared} shared)")
    except sqlite3.Error as exc:
        print(f"  WARNING: could not merge historical news features: {exc}")

    # ─── Forward outlook (T+1) and out-of-sample forecast scoring ───
    #
    # Built here rather than in its own agent because it needs the artefacts
    # every earlier node has just produced: the persisted per-sleeve expected
    # returns, the regime posteriors, the target book, and the factor returns
    # that supply the realised outcome.
    _emit_forward_outlook(allocations, regime_preds, portfolio_targets, decisions)

    print(f"[ChartSignalAgent] Done. {len(signal_events)} signals, {len(prices)} price points.")
    return signal_events


def _emit_forward_outlook(allocations, regime_preds, portfolio_targets, decisions):
    """Write `forward_outlook.json`: the T+1 view plus the accuracy record.

    The accuracy record is the part that matters. A forecast published without
    its own historical score cannot be checked, so both are written together
    and the panel reads from the same file.
    """
    alloc_by_month = {str(a.get("month"))[:7]: a for a in (allocations or [])}
    regime_by_month = {str(r.get("month"))[:7]: r for r in (regime_preds or [])}
    dec_by_month = {str(d.get("month"))[:7]: d for d in (decisions or [])}

    # The forecast scorer joins on signal month. Execution and outcome
    # availability are verified independently of the bucket label.
    realised = verified_outcomes(regime_by_month)

    targets_by_month: dict[str, dict] = {}
    for t in (portfolio_targets or []):
        m = str(t.get("month"))[:7]
        if not m:
            continue
        targets_by_month.setdefault(m, {})[t.get("symbol")] = {
            "weight": t.get("target_weight"),
            "sector": t.get("sector"),
            "factor_sources": t.get("factor_sources"),
        }

    forecasts = []
    for m in sorted(alloc_by_month):
        a = alloc_by_month[m]
        # A warm-up month has no regime posterior and no usable expected
        # return, so there is nothing to forecast. It is skipped rather than
        # published as a flat 0.0 that would read as a genuine prediction.
        if a.get("decision_status") != "finalized" or a.get("expected_return") is None:
            continue
        applied = a["applied_factor_weights"]
        merged = {**a, **{key + "_weight": weight for key, weight in applied.items()},
                  "expected_return": a["applied_expected_return"], "expected_risk": a["applied_expected_risk"]}
        outcome = realised.get(m)
        if outcome and all(regime_model.finite(outcome.get(key + "_return")) for key in applied):
            outcome["portfolio_return"] = sum(weight * outcome[key + "_return"] for key, weight in applied.items())
        d = dec_by_month.get(m)
        if d and d.get("decision"):
            merged["decision"] = d.get("decision")
        forecast = forward_outlook.build_forecast(merged, ensemble_optimizer.eligible_regime(regime_by_month.get(m, {})),
                                                 {}, targets_by_month.get(m))
        if forecast:
            forecast.update(horizon="Execution open to next execution open",
                            signal_date=a["signal_date"], information_cutoff=a["information_cutoff"],
                            execution_date=a["execution_date"], return_measurement=a["return_measurement"])
            forecasts.append(forecast)

    scored = forward_outlook.score_forecasts(forecasts, realised)

    latest = forecasts[-1] if forecasts else None
    payload = {
        "available": bool(forecasts),
        "unavailable_reason": None if forecasts else "No finalized signals with sufficient verified outcomes",
        "generated_for": (latest or {}).get("month"),
        "latest_forecast": latest,
        "forecast_history": forecasts,
        "accuracy": scored,
        "how_to_read": {
            "forecast": (
                "T+1 expected values from the optimiser's own decayed trailing "
                "window. No outcome month is an input."
            ),
            "accuracy": scored.get("interpretation"),
            "suppression_rule": (
                "Any accuracy measure with too few observations is reported as "
                "null with the count that blocked it, rather than as a number "
                "computed from a handful of months."
            ),
            "not_advice": "Research output. Not investment advice.",
        },
    }
    write_json("forward_outlook", payload)
    if latest:
        print(f"  Forward outlook for {latest.get('month')}: "
              f"E[r] {latest.get('expected_portfolio_return')}, "
              f"vol {latest.get('expected_volatility')}")
    print(f"  Forecast accuracy: {scored.get('interpretation')}")

# ─── ExplanationAgent ───
def explanation_agent(validation_report, regime_preds, baskets, factor_returns, diagnostics, allocations, decisions, portfolio_targets, rebalance_trades, bt_portfolio, bt_summary, signal_events):
    print("[ExplanationAgent] Starting...")
    report = []
    report.append("# Indian Regime/Factor/Portfolio Intelligence - Model Run Report\n")
    report.append(f"Generated: {datetime.datetime.now().isoformat()}\n")
    report.append("\n## Data Used\n")
    report.append(f"- Input database: processed_financial_data.sqlite\n")
    report.append(f"- Stocks in universe: {validation_report.get('final_stock_count', 'N/A')}\n")
    report.append(f"- Regime date range: {validation_report.get('regime_date_range', 'N/A')}\n")
    coverage = validation_report.get("universe_coverage", {})
    excluded_detail = coverage.get("excluded_symbols", {})
    if excluded_detail:
        report.append(
            f"- Universe coverage: {coverage.get('modeling_universe_size', 'N/A')}"
            f"/{coverage.get('index_size', 'N/A')} index symbols usable\n"
        )
        report.append("- Symbols excluded for insufficient upstream data:\n")
        for sym, reason in excluded_detail.items():
            report.append(f"  - {sym}: {reason}\n")
    else:
        report.append("- Symbols excluded: none\n")
    report.append("\n## Regime Model\n")
    report.append("- Model: Gaussian Mixture Model (5 clusters)\n")
    report.append(f"- Regime predictions: {len(regime_preds)}\n")
    if regime_preds:
        from collections import Counter
        rc = Counter(p["regime_label"] for p in regime_preds)
        for label, count in rc.most_common():
            report.append(f"  - {label}: {count} months\n")
    report.append("\n## Factor Model\n")
    report.append(f"- Factors: Momentum, Value, Quality, Low Volatility\n")
    report.append(f"- Top K per factor: {TOP_K}\n")
    report.append(f"- Factor basket entries: {len(baskets)}\n")
    report.append(f"- Factor return months: {len(factor_returns)}\n")
    report.append("\n## Allocation Optimizer\n")
    report.append("- Method: Grid search in 5% increments\n")
    report.append("- Objective: expected return / volatility, penalized for turnover and concentration\n")
    report.append("- Constraints: weights sum to 1, weights >= 0, max weight <= 0.50\n")
    report.append(f"- Allocations generated: {len(allocations)}\n")
    report.append(f"- Decisions: {len(decisions)}\n")
    if decisions:
        from collections import Counter
        dc = Counter(d["decision"] for d in decisions)
        for dec, count in dc.most_common():
            report.append(f"  - {dec}: {count}\n")
    report.append("\n## Signal Logic\n")
    report.append("- BUY: new symbol with target weight > 0\n")
    report.append("- ADD: existing symbol with increased weight\n")
    report.append("- REDUCE: existing symbol with reduced weight\n")
    report.append("- SELL: existing symbol removed from target\n")
    report.append("- HOLD: small weight change\n")
    report.append(f"- Total trades: {len(rebalance_trades)}\n")
    report.append(f"- Chart signal events: {len(signal_events)}\n")
    report.append("\n## Backtest Assumptions\n")
    report.append(f"- Transaction cost: {TX_COST*100:.2f}% per trade side\n")
    # Count distinct months rather than dividing the point count by a fixed
    # number of series: the number of strategies is a reporting choice, not a
    # constant, and hardcoding it silently corrupts this line when one is added.
    report.append(f"- Backtest months: {len({b['month'] for b in bt_portfolio if b.get('month')})}\n")
    report.append("\n### Performance Summary\n")
    if bt_summary:
        report.append("| Strategy | CAGR | Vol | Sharpe | Max DD | Calmar |\n")
        report.append("|----------|------|-----|--------|--------|--------|\n")
        for s in bt_summary:
            report.append(f"| {s['strategy_name']} | {s['cagr']:.2%} | {s['annual_volatility']:.2%} | {s['sharpe']:.2f} | {s['max_drawdown']:.2%} | {s['calmar']:.2f} |\n")
    report.append("\n## Known Limitations\n")
    report.append("- Grid search uses 5% increments, not continuous optimization\n")
    report.append("- Factor returns use equal weighting within baskets\n")
    report.append("- Regime detection uses GMM which may not capture all market dynamics\n")
    report.append("- No look-ahead bias in factor returns (uses previous month baskets)\n")
    report.append("- Transaction costs are symmetric and fixed\n")

    report_text = "".join(report)
    with open(RUN_DIR / "model_run_report.md", "w") as f:
        f.write(report_text)
    print("[ExplanationAgent] Done. Report written to model_run_report.md")
    return report_text

# ─── Main ───
def validate_replay_destination():
    if os.environ.get("PIPELINE_AS_OF") and RUN_DIR.resolve() == PROJECT_DIR.resolve():
        raise ValueError("Set PIPELINE_OUTPUT_DIR to a scratch directory for a frozen replay")


def main():
    validate_replay_destination()
    run_started = datetime.datetime.now(datetime.timezone.utc)
    print("=" * 60)
    print("Indian Regime/Factor/Portfolio Intelligence Pipeline")
    print("=" * 60)

    if not INPUT_DB.exists():
        raise FileNotFoundError(f"Input database not found at {INPUT_DB}")

    # Announce data currency before doing any work, not after. A pipeline that
    # quietly computes on four-day-old prices and prints a confident summary is
    # the failure mode worth being loud about, and the reader cannot tell from
    # the numbers alone.
    try:
        freshness = data_freshness.assess(str(INPUT_DB), datetime.datetime.fromisoformat(RUN_AS_OF))
        print(data_freshness.format_report(freshness))
        if freshness.get("status") == "stale":
            print(
                "  WARNING: the source data is stale. Every current-month figure "
                "below is out of date. Run scripts/daily_eod_refresh.py, or "
                "`python scripts/verify_data.py` to re-check."
            )
        print("-" * 60)
    except Exception as exc:
        print(f"  WARNING: data freshness check could not run: {exc}")

    conn = sqlite3.connect(INPUT_DB.resolve().as_uri() + "?mode=ro", uri=True)

    # Node 0: RSSNewsAgent
    news_articles, news_features = rss_news_agent()

    # Node 1: DataValidationAgent
    validation_report, symbols, excluded, survivorship = data_validation_agent(conn)

    # Node 2: RegimeDetectionAgent
    regime_preds = regime_detection_agent(conn, news_features)

    # Node 3: FactorScoringAgent
    baskets, factor_names = factor_scoring_agent(
        conn, regime_preds, excluded, survivorship
    )

    # Node 4: FactorForecastAgent
    factor_returns, diagnostics = factor_forecast_agent(conn, baskets, regime_preds, excluded)

    # Node 5: AllocationOptimizerAgent
    allocations, decisions = allocation_optimizer_agent(factor_returns, diagnostics, regime_preds, news_features, news_articles)

    # Node 6: PortfolioTransitionAgent
    portfolio_targets, rebalance_trades = portfolio_transition_agent(conn, baskets, allocations, regime_preds, excluded)

    # Node 7: RiskDiagnosticsAgent
    risk_diagnostics_agent(diagnostics, regime_preds)

    # Node 8: BacktestAgent
    bt_portfolio, bt_summary = backtest_agent(allocations, regime_preds)

    # Node 9: ChartSignalAgent
    # Also emits the forward outlook, which needs the optimiser's persisted
    # expected returns, the regime posteriors, the target book and the factor
    # returns that supply the realised outcome.
    signal_events = chart_signal_agent(
        conn, rebalance_trades, baskets, excluded, news_features,
        allocations=allocations, regime_preds=regime_preds,
        diagnostics=diagnostics, portfolio_targets=portfolio_targets,
        decisions=decisions,
    )

    # Node 10 was a second RSSNewsAgent call. Removed: it re-fetched the live
    # feeds, produced a different article set from the one the regime model had
    # consumed at Node 0, and overwrote the snapshot with it. The snapshot
    # exists to record what the run actually used, so re-fetching defeated it,
    # and the downstream outputs could no longer be reproduced from it. The
    # articles from Node 0 are the ones used throughout.

    # Node 11: ExplanationAgent
    explanation_agent(validation_report, regime_preds, baskets, factor_returns, diagnostics,
                     allocations, decisions, portfolio_targets, rebalance_trades,
                     bt_portfolio, bt_summary, signal_events)

    conn.close()

    # Section 24: record what this run consumed and assumed, so the numbers
    # above can be reproduced and so a later run knows whether it is even
    # comparable to this one.
    #
    # The manifest is written last, deliberately: `collect_caveats` reads the
    # artifacts the earlier nodes produced, so a caveat is read from the same
    # JSON it qualifies rather than restated by hand.
    try:
        runtime = (datetime.datetime.now(datetime.timezone.utc)
                   - run_started).total_seconds()
        manifest = experiment_manifest.build_manifest(
            str(INPUT_DB), str(SCRIPT_DIR), str(JSON_DIR), run_started, runtime,
            news_mode=NEWS_MODE, news_snapshot_path=str(NEWS_SNAPSHOT),
        )
        write_json("experiment_manifest", manifest)
        cs = manifest["caveat_summary"]
        fr = manifest.get("data_freshness") or {}
        print(f"[Manifest] fingerprint {manifest['run']['fingerprint'][:16]}  "
              f"news {NEWS_MODE}  data {fr.get('status', 'unknown')}  "
              f"{cs['high']} high / {cs['medium']} medium / {cs['low']} low caveats  "
              f"runtime {runtime:.1f}s")
    except Exception as exc:
        raise RuntimeError("Required experiment manifest could not be written") from exc

    print("\n" + "=" * 60)
    print("Pipeline complete!")
    print(f"  JSON outputs: {JSON_DIR}")
    print(f"  CSV outputs: {CSV_DIR}")
    print(f"  Report: {RUN_DIR / 'model_run_report.md'}")
    print("=" * 60)

if __name__ == "__main__":
    main()

















