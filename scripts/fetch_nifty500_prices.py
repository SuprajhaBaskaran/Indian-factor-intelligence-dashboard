"""Collect NSE closing prices for Nifty 500 / LargeMidcap 250 stocks outside the model universe.

usage: python scripts/fetch_nifty500_prices.py <out.json> <symbols.json> <sessions.json>

Sources (NSE public archives):
  * sec_bhavdata_full_DDMMYYYY.csv          (Sep 2019 onwards)
  * historical/EQUITIES/YYYY/MON/cmDDMONYYYYbhav.csv.zip (older years)
Month-end close = last trading day of each month. Daily = the dashboard's
52 existing sessions. One request at a time with a pause between requests.
"""
import csv, datetime as dt, io, json, sys, time, urllib.error, urllib.request, zipfile
from pathlib import Path

OUT = Path(sys.argv[1])
SYMBOLS = set(json.loads(Path(sys.argv[2]).read_text()))
SESSIONS = json.loads(Path(sys.argv[3]).read_text())
UA = {"User-Agent": "Mozilla/5.0"}
PAUSE = 1.0
MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]


def get(url):
    time.sleep(PAUSE)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def rows_for(day: dt.date):
    """Return {symbol: (open, high, low, close, volume)} for EQ series, or None if no file."""
    if day >= dt.date(2019, 9, 1):
        url = f"https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{day:%d%m%Y}.csv"
        raw = get(url)
        if raw:
            out = {}
            for row in csv.DictReader(io.StringIO(raw.decode("utf-8", "replace"))):
                row = {k.strip(): (v or "").strip() for k, v in row.items() if k}
                if row.get("SERIES") in ("EQ", "BE", "RR") and row.get("SYMBOL") in SYMBOLS and not (row.get("SERIES") != "EQ" and row["SYMBOL"] in out):
                    f = lambda k: float(row[k]) if row.get(k) not in ("", "-", None) else None
                    out[row["SYMBOL"]] = (f("OPEN_PRICE"), f("HIGH_PRICE"), f("LOW_PRICE"), f("CLOSE_PRICE"), f("TTL_TRD_QNTY"))
            return out, url
    url = f"https://nsearchives.nseindia.com/content/historical/EQUITIES/{day.year}/{MON[day.month-1]}/cm{day:%d}{MON[day.month-1]}{day.year}bhav.csv.zip"
    raw = get(url)
    if not raw:
        return None, url
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        text = z.read(z.namelist()[0]).decode("utf-8", "replace")
    out = {}
    for row in csv.DictReader(io.StringIO(text)):
        row = {k.strip(): (v or "").strip() for k, v in row.items() if k}
        if row.get("SERIES") in ("EQ", "BE", "RR") and row.get("SYMBOL") in SYMBOLS and not (row.get("SERIES") != "EQ" and row["SYMBOL"] in out):
            f = lambda k: float(row[k]) if row.get(k) else None
            out[row["SYMBOL"]] = (f("OPEN"), f("HIGH"), f("LOW"), f("CLOSE"), f("TOTTRDQTY"))
    return out, url


def month_end(year, month):
    nxt = dt.date(year + (month == 12), month % 12 + 1, 1)
    day = nxt - dt.timedelta(days=1)
    for _ in range(8):
        if day.weekday() < 5 and day <= dt.date.today():
            data, url = rows_for(day)
            if data is not None:
                return day, data, url
        day -= dt.timedelta(days=1)
    return None, None, None


state = json.loads(OUT.read_text()) if OUT.exists() else {"monthly": [], "daily": [], "missing_months": [], "done_months": [], "done_sessions": []}
today = dt.date.today()
for year in range(2014, today.year + 1):
    for month in range(1, 13):
        key = f"{year}-{month:02d}"
        if dt.date(year, month, 1) > today or key in state["done_months"]:
            continue
        day, data, url = month_end(year, month)
        if day is None:
            state["missing_months"].append(key)
        else:
            for sym, (o, h, l, c, v) in data.items():
                if c and c > 0:
                    state["monthly"].append({"month": key, "date": day.isoformat(), "symbol": sym, "close": c, "volume": v, "source": url})
        state["done_months"].append(key)
        OUT.write_text(json.dumps(state))
        print(key, day, len(data or {}), flush=True)

for s in SESSIONS:
    if s in state["done_sessions"]:
        continue
    data, url = rows_for(dt.date.fromisoformat(s))
    for sym, (o, h, l, c, v) in (data or {}).items():
        if c and c > 0:
            state["daily"].append({"date": s, "symbol": sym, "open": o, "high": h, "low": l, "close": c, "volume": v, "source": url})
    state["done_sessions"].append(s)
    OUT.write_text(json.dumps(state))
    print("daily", s, len(data or {}), flush=True)
print("DONE", len(state["monthly"]), len(state["daily"]), "missing", state["missing_months"], flush=True)
