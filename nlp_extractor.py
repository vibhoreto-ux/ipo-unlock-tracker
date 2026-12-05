import sys
import json
import argparse
import requests
import pdfplumber
import re
from io import BytesIO


def get_page_texts(pdf_bytes, max_pages=250):
    """Ultra-fast page text extraction with PyMuPDF (fitz) fallback to pdfplumber."""
    try:
        import fitz
        doc = fitz.open(stream=pdf_bytes, filetype='pdf')
        texts = []
        for i in range(min(max_pages, len(doc))):
            texts.append(doc[i].get_text() or "")
        return texts
    except Exception:
        pass

    try:
        texts = []
        with pdfplumber.open(BytesIO(pdf_bytes)) as pdf:
            for i, page in enumerate(pdf.pages[:max_pages]):
                texts.append(page.extract_text() or "")
        return texts
    except Exception:
        return []


def extract_peer_comparison(pdf_bytes):
    """
    Extract the Peer Comparison / Comparison of Accounting Ratios table from an RHP.
    
    Strategy:
    - Scan for section header keywords (e.g. "Comparison of Accounting Ratios",
      "listed industry peers", "Peer Competitors").
    - Collect the lines of the table: rows where the last 4+ tokens are numeric-like.
    - Detect and reconstruct wrapped company names from the following line(s).
    - Return {columns, rows} where rows = [{name, values}].
    """
    # Only trigger on the SPECIFIC section heading, not general "peer group" text in notes
    PEER_TRIGGER = re.compile(
        r'comparison of accounting ratios|peer competitor.*comparison|'
        r'comparison with.*industry peer|comparison of.*ratio.*peer|'
        r'accounting ratios with.*peer|listed industry peers',
        re.IGNORECASE
    )
    # Separate looser trigger for "peer group" that needs more context
    PEER_GROUP_TRIGGER = re.compile(
        r'^\s*(?:\d+\.\s+)?(?:peer group|peer comparator|peer companies)\s*$',
        re.IGNORECASE
    )
    # Numeric-like token: number (possibly with commas), %, N.A, [●], placeholder
    NUM_RE = re.compile(
        r'^(?:\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?%?|n\.?a\.?|\[[\u25cf\u25e6●•]\]|'
        r'\[-\]|-|\[.*?\])$',
        re.IGNORECASE
    )

    def is_num(tok):
        t = tok.strip().rstrip('*^#')
        if not t:
            return False
        if NUM_RE.match(t):
            return True
        # bare number test
        try:
            float(t.replace(',', '').replace('%', ''))
            return True
        except ValueError:
            pass
        return False

    def count_trailing_nums(tokens):
        cnt = 0
        for tok in reversed(tokens):
            if is_num(tok):
                cnt += 1
            else:
                break
        return cnt

    # Common non-company first words to skip if line looks like a subheader
    SKIP_FIRST_WORD = re.compile(
        r'^(?:source|note|notes|\*|\^|\#|\d+\.|for|set|comparison|name|face|revenue|basic|diluted|'
        r'return|nav|roe|ronw|cmp|total|income|ebitda|ebit|pat|debt|equity|kpi|'
        r'fiscal|financial|year|period|weighted|average|quarter)$',
        re.IGNORECASE
    )
    # Section separator lines — stop absorbing name continuation if we hit these
    SECTION_SEPARATOR = re.compile(
        r'^(?:peer group|peer competitors|peer comparator|our company|the ipo company|'
        r'issuer|notes?:|source:|the above|investors should|accordingly|\*\*|\^\^)$',
        re.IGNORECASE
    )

    try:
        page_texts = get_page_texts(pdf_bytes, 250)

        # Find pages that contain peer comparison sections
        peer_pages = []
        for idx, pt in enumerate(page_texts):
            if PEER_TRIGGER.search(pt):
                peer_pages.append(idx)

        if not peer_pages:
            return None

        rows = []

        for pidx in peer_pages:
            # Gather a window of up to 3 pages starting from this trigger page
            window_lines = []
            for wpi in range(pidx, min(pidx + 3, len(page_texts))):
                window_lines.extend(page_texts[wpi].split('\n'))
            window_lines.append('')  # sentinel

            found_table = False
            i = 0
            while i < len(window_lines):
                line = window_lines[i].strip()
                i += 1
                if not line:
                    continue

                # Re-check trigger on this line to mark table start
                if PEER_TRIGGER.search(line):
                    found_table = True
                    continue

                if not found_table:
                    continue

                # Stop if we hit section end markers well past the table
                low = line.lower()
                if re.search(r'^(investors should read|the trading price|key operational|'
                             r'key performance indicators)', low):
                    break

                tokens = line.split()
                if not tokens:
                    continue

                # Skip header/label rows where first word is a known column header
                if SKIP_FIRST_WORD.match(tokens[0]) and len(tokens) < 8:
                    continue

                tc = count_trailing_nums(tokens)
                if tc < 4:
                    continue

                name_tokens = tokens[:-tc]
                value_tokens = tokens[-tc:]

                if not name_tokens:
                    continue

                name = ' '.join(name_tokens)
                # Strip trailing decorators from name (e.g. "Zydus*" → "Zydus")
                name = re.sub(r'[\*\^\#]+\s*$', '', name).strip()

                # Look-ahead: next line may be a wrapped name continuation
                while i < len(window_lines):
                    next_line = window_lines[i].strip()
                    if not next_line:
                        break
                    # Stop if it's a section separator
                    if SECTION_SEPARATOR.match(next_line):
                        break
                    next_tokens = next_line.split()
                    next_tc = count_trailing_nums(next_tokens)
                    # If next line itself is a data row, stop
                    if next_tc >= 4:
                        break
                    # If short (≤5 words) and no numbers, assume it's the wrapped name tail
                    if len(next_tokens) <= 5 and next_tc == 0:
                        # Don't absorb section separators
                        if SECTION_SEPARATOR.match(next_line):
                            break
                        tail = re.sub(r'[\*\^\#]+\s*$', '', next_line).strip()
                        name += ' ' + tail
                        i += 1
                    else:
                        break

                # Final name cleanup
                name = re.sub(r'\s+', ' ', name).strip()

                # Normalise special placeholders
                clean_values = []
                for v in value_tokens:
                    v2 = v.strip().rstrip('*^#')
                    if re.match(r'^\[.+\]$', v2):
                        v2 = '—'
                    clean_values.append(v2)

                rows.append({'name': name, 'values': clean_values})

            # Post-collection: filter out noise rows from WACA/weight tables
            # These are rows like "Fiscal year ended March 31, 2025  3.55  1"
            NOISE_NAME_RE = re.compile(
                r'^(?:fiscal year|financial year|year ended|quarter ended|'
                r'for the (?:year|period)|fy\s*\d{2,4})',
                re.IGNORECASE
            )
            def is_noise_row(row):
                # Skip rows with date-like names
                if NOISE_NAME_RE.match(row['name']):
                    return True
                # Skip rows where values look like [date_part, year, ratio, weight_int]
                # i.e. last value is a small integer 1–5 (weight) and second-to-last is a year-like value
                vals = row['values']
                if len(vals) == 4:
                    try:
                        last = int(vals[-1])
                        if 1 <= last <= 5 and ',' in vals[0]:
                            return True
                    except ValueError:
                        pass
                return False

            rows = [r for r in rows if not is_noise_row(r)]

            if rows:
                break  # stop at first successful page match

        if not rows:
            return None

        # Detect column headers: look for a line on the trigger page that contains
        # MULTIPLE RHP column-header keywords together (stricter than single match).
        detected_cols = []
        HEADER_KW_LIST = [
            'face value', r'\beps\b', 'diluted', 'basic', r'\bp/e\b', r'\bpe\b',
            'return', 'ronw', r'\bnav\b', 'revenue', 'cmp', 'total income',
            'ebitda', r'\bpat\b', 'debt.equity', r'\bkpi\b'
        ]
        HEADER_MULTI = re.compile(
            '|'.join(HEADER_KW_LIST), re.IGNORECASE
        )
        for pidx2 in peer_pages:
            lines2 = page_texts[pidx2].split('\n')
            in_section = False
            for line in lines2:
                if PEER_TRIGGER.search(line):
                    in_section = True
                if not in_section:
                    continue
                matches = HEADER_MULTI.findall(line)
                if len(matches) >= 2:
                    toks = [t.strip() for t in line.split() if t.strip()]
                    # Must be a reasonable header line length, not a paragraph
                    if 3 <= len(toks) <= 15:
                        detected_cols = toks
                        break
            if detected_cols:
                break

        # Fallback to generic headers if detection failed
        if not detected_cols:
            num_vals = rows[0]['values'] if rows else []
            generic = ['Face Val', 'Revenue(₹M)', 'Basic EPS', 'Diluted EPS',
                       'P/E', 'RoNW%', 'NAV/Share', 'CMP', 'Total Income']
            detected_cols = generic[:len(num_vals)]

        return {'columns': detected_cols, 'rows': rows}

    except Exception as e:
        import traceback
        sys.stderr.write(f"PEER_EXTRACT ERROR: {e}\n")
        traceback.print_exc(file=sys.stderr)
        return None


def extract_preipo_names(pdf_bytes, company_name=None):
    """
    Extract structured Pre-IPO / Non-Promoter investors and WACA from a Capital Structure or RHP PDF.

    Uses PyMuPDF (fitz) table detection (`find_tables()`) across Shareholder (1%+, Top 10,
    Pre-Offer Shareholding), Equity Share Capital History, and WACA sections, falling back to
    line-based regex extraction when bordered tables are not detected.
    """
    try:
        import fitz

        doc = fitz.open(stream=pdf_bytes, filetype='pdf')
        num_pages = len(doc)
        page_texts = []
        for i in range(num_pages):
            page_texts.append(doc[i].get_text() or "")

        base_company_word = ""
        if company_name:
            parts = [
                p.lower() for p in company_name.split()
                if len(p) > 2 and p.lower() not in ['the', 'and', 'ltd', 'ltd.', 'limited', 'private', 'india', 'industries', 'enterprises']
            ]
            if parts:
                base_company_word = re.sub(r'[^a-z0-9]', '', parts[0])

        def norm_name(s):
            if not s:
                return ""
            s = re.sub(r'\(\s*(?:formerly|now|also)\s+[^)]+\)', '', s, flags=re.I)
            s = re.sub(r'[\*\^\#\@\†\‡\(\)\d,;]+$', '', s.strip())
            s = re.sub(r'^(?:mr\.?|mrs\.?|ms\.?|dr\.?|m/s\.?)\s+', '', s, flags=re.I)
            s = re.sub(r'\b(?:private\s+limited|pvt\.?\s*ltd\.?|limited|ltd\.?)\b', 'ltd', s, flags=re.I)
            return re.sub(r'[^a-z0-9]', '', s.lower())

        def clean_investor_label(s):
            if not s:
                return ""
            s = re.sub(r'\s+', ' ', s).strip()
            # Strip "(formerly known as ...)" / "(now known as ...)" / "(also the ...)"
            s = re.sub(r'\(\s*(?:formerly|now|also)\s+[^)]+\)', '', s, flags=re.I).strip()
            # Strip footnote markers & trailing punctuation
            s = re.sub(r'(?:\(\d+\)|[\*\^\#\@\†\‡,;\.])+$', '', s).strip()
            # Preserve "Ltd." / "Pvt." / "Inc." / "Co." dot if stripped accidentally
            s = re.sub(r'\b(Ltd|Pvt|Inc|Co|Corp|Dr|Mr|Mrs|Ms)$', r'\1.', s)
            s = re.sub(r'^\d+\.\s*', '', s).strip()
            s = re.sub(r'\s+', ' ', s).strip()
            return s

        def parse_int_val(s):
            if s is None:
                return None
            raw = str(s).strip()
            if not re.match(r'^[\d,\s]+$', raw):
                return None
            cleaned = re.sub(r'[^\d]', '', raw)
            if not cleaned:
                return None
            try:
                v = int(cleaned)
                return v if v >= 100 else None
            except ValueError:
                return None

        def parse_float_val(s):
            if s is None:
                return None
            cleaned = re.sub(r'[^\d\.]', '', str(s).replace(',', ''))
            if not cleaned or cleaned == '.':
                return None
            try:
                return float(cleaned)
            except ValueError:
                return None

        INSTITUTIONAL_HINT_RE = re.compile(
            r'\b(fund|funds|venture|ventures|capital|partners|holdings|investments?|investor|'
            r'trust|llp|llc|lp|pte|inc|vcc|pcc|plc|fii|aif|fvci|mutual|bank|insurance|'
            r'securities|finance|financial|equity|growth|opportunities|mauritius|singapore|'
            r'cayman|private limited|pvt\.?\s*ltd)\b',
            re.I
        )

        BAD_NAME_RE = re.compile(
            r'^(?:total.*|sub[- ]*\s*total.*|grand\s+total.*|nil|n\.?a\.?|na|none|others?|public|ipo|'
            r'cash|other\s+than\s+cash|on\s+incorporation|private\s+placement|preferential\s+allotment|'
            r'rights\s+issue|bonus\s+issue|upto|up\s+to|'
            r'other\s+public\s+shareholders?|public\s+shareholders?|non[- ]?promoter\s+public.*|'
            r'promoter(?:\s+and\s+promoter\s+group)?|promoter\s+group|non[- ]?promoter|'
            r'additional\s+top\s+\d+.*|directors?|managing\s+director|whole[- ]time\s+director|regulations?|key\s+managerial.*|senior\s+management|'
            r'sr\.?\s*no\.?|s\.?\s*no\.?|name(?:\s+of\s+(?:the\s+)?(?:shareholder|allottee|investor|promoter)s?)?|'
            r'particulars|category|number\s+of.*|no\.?\s+of.*|percentage.*|shareholding.*|'
            r'equity\s+shares.*|face\s+value.*|pre[- ]?(?:offer|issue).*|post[- ]?(?:offer|issue).*|'
            r'allotment.*|transfer.*|bonus.*|split.*|sub[- ]?division.*|notes?[:\s].*|'
            r'aggregat.*|cumulativ.*|paid[- ]?up.*|authorised.*|authorized.*|issued.*|'
            r'selling\s+shareholders?.*|institutional.*|corporate\s+bodies.*|individuals?.*)$',
            re.I
        )

        MONTH_DAY_RE = re.compile(
            r'\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|'
            r'jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\b',
            re.I
        )

        def is_valid_investor_name(n):
            if not n:
                return False
            n = clean_investor_label(n)
            if len(n) < 4 or len(n) > 90:
                return False
            # Real names/entities start with an uppercase letter (not lowercase fragment or '(' or digit)
            if not n[0].isupper():
                return False
            if BAD_NAME_RE.match(n):
                return False
            if MONTH_DAY_RE.search(n):
                return False
            low = n.lower()
            if re.match(r'^[\d,\.\s\%\-\/₹\(\)]+$', n):
                return False
            bad_phrases = [
                'up to ', 'fresh issue', 'offer for sale', 'divided into', 'the issue',
                'net issue', 'equity shares of face value', 'aggregate nominal',
                'basis of allotment', 'red herring prospectus', 'draft red herring',
                'options vested', 'options granted', 'options exercised',
                'pursuant to', 'resolved that', 'board of directors', 'shareholders holding',
                'minimum promoters', 'as of the date', 'prior to the date', 'post-offer',
                'pre-offer', 'fully diluted', 'existing equity', 'note:', 'source:',
                'promoters shareholding', 'collectively hold', 'extraordinary general',
                'applicable provisions', 'companies act', 'resolution passed', 'sub-division',
                'sub division', 'other than cash', 'on incorporation', 'in accordance with',
                'board and the members', 'managing director'
            ]
            if any(p in low for p in bad_phrases):
                return False
            # Reject single-word generic terms unless it looks like an org/person with >=4 letters
            if len(n.split()) == 1 and len(n) < 5:
                return False
            return True

        # --- 1. Locate relevant pages ---
        sh_pages = []
        history_pages = []
        waca_pages = []
        promoter_pages = []

        for idx, pt in enumerate(page_texts):
            tl = pt.lower()
            if any(k in tl for k in [
                '1% or more', 'one percent or more', 'one per cent or more',
                'top 10 shareholders', 'additional top 10', 'major shareholders',
                'pre-offer shareholding', 'pre-issue shareholding', 'pre- offer shareholding'
            ]):
                sh_pages.append(idx)
            if any(k in tl for k in [
                'history of equity', 'equity share capital history',
                'build up of', 'build-up of', 'preferential allotment',
                'private placement', 'pre-ipo', 'name of allottees'
            ]):
                history_pages.append(idx)
            if 'weighted average cost of acquisition' in tl or 'waca' in tl:
                waca_pages.append(idx)
            if any(k in tl for k in [
                'minimum promoters', 'shareholding of our promoter',
                'build-up of our promoter', 'build up of our promoter',
                'details of our promoter'
            ]):
                promoter_pages.append(idx)

        # Include immediate continuation pages for multi-page shareholder tables
        expanded_sh_pages = []
        seen_sh = set()
        for idx in sh_pages:
            for offset in (0, 1):
                p = idx + offset
                if p < num_pages and p not in seen_sh:
                    seen_sh.add(p)
                    expanded_sh_pages.append(p)

        # --- 2. Extract WACA (global + per-shareholder) ---
        waca_val = None
        price_by_name = {}
        date_by_name = {}

        def valid_waca(v):
            return v is not None and 0.1 <= v <= 10000.0

        # Scan WACA tables with find_tables() first
        for p in waca_pages[:12]:
            try:
                tabs = doc[p].find_tables()
                for t in tabs.tables:
                    rows = t.extract()
                    if not rows or len(rows) < 2:
                        continue
                    header_text = ' '.join(str(c or '') for r in rows[:4] for c in r).lower()
                    if 'weighted average cost' in header_text or 'waca' in header_text:
                        for row in rows:
                            cells = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in row]
                            row_str = ' '.join(cells).lower()
                            # Per-shareholder WACA table (Name | Shares | WACA ...)
                            if len(cells) >= 3:
                                cand_name = clean_investor_label(cells[0])
                                if not cand_name or re.match(r'^\d+\.?$', cand_name):
                                    cand_name = clean_investor_label(cells[1]) if len(cells) > 1 else ''
                                if cand_name and is_valid_investor_name(cand_name):
                                    # Find first plausible price float after shares
                                    nums = []
                                    for c in cells[1:]:
                                        fv = parse_float_val(c)
                                        if fv is not None and valid_waca(fv) and '.' in c:
                                            nums.append(fv)
                                    if nums:
                                        price_by_name[norm_name(cand_name)] = nums[0]
                            # Aggregate primary/secondary WACA row
                            if 'based on secondary' in row_str or 'based on primary' in row_str or 'weighted average cost of acquisition' in row_str:
                                for c in cells[1:]:
                                    fv = parse_float_val(c)
                                    if valid_waca(fv) and ('.' in c or fv >= 1):
                                        if waca_val is None:
                                            waca_val = fv
                                        break
            except Exception:
                pass

        if waca_val is None:
            waca_text = '\n'.join(page_texts[p] for p in waca_pages[:15]).lower() if waca_pages else ''
            for pat in [
                r'based on secondary transactions[\s\S]{0,80}?([\d,]+\.\d{1,2})',
                r'based on primary issuances[\s\S]{0,80}?([\d,]+\.\d{1,2})',
                r'weighted average cost of acquisition\s+([\d,]+\.\d{1,2})(?:\^|\#|$|\s)',
                r'\bwaca\b.{0,80}?([\d,]+\.\d{1,2})',
                r'last (?:\(?\d+\)?\s+)?(?:1 year|one.*?year|18 months|eighteen.*?months|3 years|three.*?years)\s+([\d,]+\.\d{1,2})',
            ]:
                m = re.search(pat, waca_text)
                if m:
                    fv = parse_float_val(m.group(1))
                    if valid_waca(fv):
                        waca_val = fv
                        break

        # --- 3. Extract Promoters Set (strictly from Promoter-headed tables) ---
        promoters_norm = set()
        for p in (promoter_pages + expanded_sh_pages + waca_pages)[:25]:
            try:
                tabs = doc[p].find_tables()
                for t in tabs.tables:
                    rows = t.extract()
                    if not rows:
                        continue
                    header_flat = ' '.join(str(c or '') for r in rows[:4] for c in r).lower()
                    is_promoter_only_table = (
                        'name of the promoter' in header_flat or
                        'name of promoter' in header_flat or
                        'names of the promoter' in header_flat or
                        ('promoter' in header_flat and 'selling shareholder' not in header_flat and 'public' not in header_flat and '1%' not in page_texts[p].lower())
                    )
                    if is_promoter_only_table:
                        for row in rows:
                            cells = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in row if c and str(c).strip()]
                            if not cells:
                                continue
                            cname = clean_investor_label(cells[1] if re.match(r'^\d+\.?$', cells[0]) and len(cells) > 1 else cells[0])
                            if is_valid_investor_name(cname) and not INSTITUTIONAL_HINT_RE.search(cname):
                                promoters_norm.add(norm_name(cname))
            except Exception:
                pass

        # Also extract Promoter names explicitly listed in "Our Promoters" / "Promoters" text headings
        for p in (promoter_pages + sh_pages)[:15]:
            pt = page_texts[p]
            for pm in re.finditer(r'(?:Our\s+Promoters?\s+(?:are|is)|Promoters?\s+of\s+our\s+Company\s+(?:are|is))\s+([A-Z][^\.\n]{4,140})', pt):
                chunk = pm.group(1)
                for part in re.split(r',|\band\b', chunk):
                    cname = clean_investor_label(part)
                    if is_valid_investor_name(cname) and not INSTITUTIONAL_HINT_RE.search(cname):
                        promoters_norm.add(norm_name(cname))

        def is_promoter_match(nk):
            if not nk:
                return False
            if nk in promoters_norm:
                return True
            for pk in promoters_norm:
                if len(pk) >= 6 and len(nk) >= 6 and (pk.startswith(nk) or nk.startswith(pk)):
                    return True
            return False

        # --- 4. Extract Equity Share Capital History prices/dates, corporate actions & allotments ---
        history_investors = {}
        DATE_RE = re.compile(r'((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+(?:19|20)\d\d|\d{1,2}[-/]\d{1,2}[-/](?:19|20)\d\d)', re.I)

        equity_events = []
        recorded_corp_actions = set()
        curr_date = None
        curr_price = None
        curr_nature = None
        curr_fv = None
        prev_fv = None

        for p in sorted(set(history_pages))[:30]:
            p_low = page_texts[p].lower()
            # Stop if we moved into Preference Share History or Secondary Transfers table on its own page
            is_equity_history_page = any(k in p_low for k in [
                'history of equity', 'equity share capital', 'date of allotment', 'name of allottees', 'names of allottees'
            ])
            if not is_equity_history_page:
                continue

            # Check page-level sub-division notice (e.g. "sub-divided from ₹10 per equity share to ₹1 per equity share")
            for sm in re.finditer(r'sub[- ]?divided\s+from\s+(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)\s*(?:per\s+equity\s+share\s*)?(?:each\s*)?(?:of\s+our\s+company\s*)?to\s+(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)', p_low):
                old_fv = float(sm.group(1))
                new_fv = float(sm.group(2))
                if old_fv > new_fv > 0:
                    ca_key = f"split_{p}_{old_fv}_{new_fv}"
                    if ca_key not in recorded_corp_actions:
                        recorded_corp_actions.add(ca_key)
                        equity_events.append({'type': 'split', 'factor': old_fv / new_fv})

            try:
                tabs = doc[p].find_tables()
            except Exception:
                continue

            for t in tabs.tables:
                rows = t.extract()
                if not rows or len(rows) < 2:
                    continue
                header_flat = ' '.join(str(c or '') for r in rows[:4] for c in r).lower()
                # Skip preference share history / secondary transfer tables here
                if 'preference share' in header_flat and 'equity share' not in header_flat:
                    continue
                if 'transferor' in header_flat and 'transferee' in header_flat:
                    continue

                is_allot_table = any(k in header_flat for k in [
                    'allottee', 'issue price', 'nature of allotment', 'reason', 'date of allotment'
                ])
                # Also allow headerless continuation tables on equity history pages if first row has Sr. No. + Name + Shares
                if not is_allot_table and curr_date:
                    first_cells = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in rows[0]]
                    has_sr_row = any(
                        re.match(r'^\d{1,3}\.?$', first_cells[ci]) and ci + 1 < len(first_cells) and is_valid_investor_name(clean_investor_label(first_cells[ci + 1]))
                        for ci in range(len(first_cells) - 1)
                    )
                    if has_sr_row:
                        is_allot_table = True

                if not is_allot_table:
                    continue

                # Detect column positions in this table if header is present
                price_col_idx = None
                fv_col_idx = None
                for hr in rows[:4]:
                    for ci, hcell in enumerate(hr):
                        hcl = re.sub(r'\s+', ' ', str(hcell or '')).strip().lower()
                        if 'issue price' in hcl or 'price per' in hcl:
                            price_col_idx = ci
                        if 'face value' in hcl:
                            fv_col_idx = ci

                for row in rows:
                    cells = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in row]
                    joined = ' '.join(cells)
                    jlow = joined.lower()

                    # Detect inline split row
                    sm_row = re.search(r'sub[- ]?divided\s+from\s+(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?).*?to\s+(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)', jlow)
                    if sm_row:
                        old_fv = float(sm_row.group(1))
                        new_fv = float(sm_row.group(2))
                        if old_fv > new_fv > 0:
                            ca_key = f"split_row_{old_fv}_{new_fv}_{len(equity_events)}"
                            equity_events.append({'type': 'split', 'factor': old_fv / new_fv})
                            curr_fv = new_fv
                        continue

                    dm = DATE_RE.search(joined)
                    if dm:
                        curr_date = dm.group(1)
                        curr_price = None  # Reset so previous allotment's price never leaks
                        if 'bonus' in jlow:
                            curr_nature = 'Bonus Issue'
                            curr_price = 0.0
                            # Extract bonus ratio: "2:1" or "0.64:1" or "2,825 Equity Shares for every one"
                            bm = re.search(r'ratio\s+of\s+([\d,]+(?:\.\d+)?)\s*:\s*([\d,]+(?:\.\d+)?)', jlow)
                            bfactor = None
                            if bm:
                                num_new = float(bm.group(1).replace(',', ''))
                                num_base = float(bm.group(2).replace(',', ''))
                                if num_base > 0 and num_new > 0:
                                    bfactor = 1.0 + (num_new / num_base)
                            else:
                                bm2 = re.search(r'([\d,]+(?:\.\d+)?)\s+(?:new\s+)?equity\s+shares?.*?for\s+every\s+(one|1|\d+)', jlow)
                                if bm2:
                                    num_new = float(bm2.group(1).replace(',', ''))
                                    b_str = bm2.group(2)
                                    num_base = 1.0 if b_str == 'one' else float(b_str)
                                    if num_base > 0 and num_new > 0:
                                        bfactor = 1.0 + (num_new / num_base)
                            if bfactor and bfactor > 1.0:
                                ca_key = f"bonus_{curr_date}_{round(bfactor, 4)}"
                                if ca_key not in recorded_corp_actions:
                                    recorded_corp_actions.add(ca_key)
                                    equity_events.append({'type': 'bonus', 'factor': bfactor})
                        elif 'preferential' in jlow:
                            curr_nature = 'Preferential Allotment'
                        elif 'private placement' in jlow:
                            curr_nature = 'Private Placement'
                        elif 'rights' in jlow:
                            curr_nature = 'Rights Issue'
                        elif 'transfer' in jlow:
                            curr_nature = 'Secondary Transfer'
                        elif 'pre-ipo' in jlow:
                            curr_nature = 'Pre-IPO Placement'
                        elif 'conversion' in jlow or 'ccps' in jlow:
                            curr_nature = 'CCPS Conversion'
                        elif 'memorandum of association' in jlow or 'initial subscription' in jlow or 'incorporation' in jlow:
                            curr_nature = 'MOA Subscription'
                        else:
                            curr_nature = 'Pre-IPO Allotment'

                        # Detect face value & transition
                        if fv_col_idx is not None and fv_col_idx < len(cells):
                            fv_v = parse_float_val(cells[fv_col_idx])
                            if fv_v and fv_v in (1.0, 2.0, 5.0, 10.0, 100.0):
                                if prev_fv and fv_v < prev_fv and not any(e['type'] == 'split' for e in equity_events[-2:]):
                                    equity_events.append({'type': 'split', 'factor': prev_fv / fv_v})
                                prev_fv = fv_v
                                curr_fv = fv_v

                        # Extract numeric issue/transfer price
                        if curr_nature not in ('Bonus Issue', 'CCPS Conversion'):
                            # Prefer explicit price column if detected
                            if price_col_idx is not None and price_col_idx < len(cells):
                                p_cell = cells[price_col_idx]
                                if p_cell and not any(x in p_cell.lower() for x in ('n.a', 'na', 'nil', '-')):
                                    fv = parse_float_val(p_cell)
                                    if fv and 1.0 <= fv <= 1000000.0:
                                        curr_price = fv
                            if curr_price is None:
                                for ci, cell in enumerate(cells):
                                    if not cell or DATE_RE.search(cell):
                                        continue
                                    if fv_col_idx is not None and ci == fv_col_idx:
                                        continue
                                    # Skip likely share count or cumulative capital
                                    if re.match(r'^[\d,]+$', cell):
                                        iv = parse_int_val(cell)
                                        if iv is None or iv in (1, 2, 5, 10) or iv > 100000:
                                            continue
                                    m_p = re.match(r'^(?:₹|Rs\.?)?\s*([\d,]+\.\d{1,2})\s*$', cell)
                                    if m_p:
                                        fv = parse_float_val(m_p.group(1))
                                        if fv and 1.0 <= fv <= 1000000.0:
                                            curr_price = fv
                                            break

                    # Check for inline allottee sub-rows: "... | 1. | Name | 59,327 | ..."
                    for ci in range(len(cells) - 1):
                        if re.match(r'^\d{1,3}\.?$', cells[ci]):
                            cand_name = clean_investor_label(cells[ci + 1])
                            if is_valid_investor_name(cand_name):
                                shares = None
                                for cj in range(ci + 2, min(len(cells), ci + 5)):
                                    raw_s = cells[cj].strip()
                                    if re.match(r'^[\d,]+$', raw_s):
                                        cleaned_s = re.sub(r'[^\d]', '', raw_s)
                                        if cleaned_s:
                                            sv = int(cleaned_s)
                                            if sv >= 1:
                                                shares = sv
                                                break
                                nk = norm_name(cand_name)
                                if nk and not is_promoter_match(nk) and shares and curr_nature not in ('Bonus Issue', 'MOA Subscription'):
                                    equity_events.append({
                                        'type': 'allot',
                                        'nk': nk,
                                        'name': cand_name,
                                        'shares': shares,
                                        'price': curr_price,
                                        'date': curr_date or 'Pre-IPO',
                                        'nature': curr_nature or 'Pre-IPO Allottee'
                                    })

        # Walk equity_events backwards to adjust pre-bonus & pre-split shares and prices
        certified_waca_names = set(price_by_name.keys())
        cum_factor = 1.0
        for ev in reversed(equity_events):
            if ev['type'] in ('bonus', 'split'):
                cum_factor *= ev['factor']
            elif ev['type'] == 'allot':
                adj_shares = int(round(ev['shares'] * cum_factor))
                if adj_shares < 100:
                    continue
                adj_price = round(ev['price'] / cum_factor, 2) if ev['price'] is not None and ev['price'] > 0 else None
                if adj_price is not None and adj_price < 0.01:
                    adj_price = None
                nk = ev['nk']
                if adj_price is not None and nk not in price_by_name:
                    price_by_name[nk] = adj_price
                if ev['date'] and ev['date'] != 'Pre-IPO' and nk not in date_by_name:
                    date_by_name[nk] = ev['date']
                prev = history_investors.get(nk)
                if not prev:
                    history_investors[nk] = {
                        'name': ev['name'],
                        'shares': adj_shares,
                        'buyPrice': price_by_name.get(nk),
                        'date': date_by_name.get(nk) or ev['date'],
                        'category': ev['nature']
                    }
                else:
                    # Accumulate multiple acquisition tranches and compute weighted price if available
                    old_sh = prev['shares']
                    new_sh = old_sh + adj_shares
                    if nk not in certified_waca_names:
                        if prev.get('buyPrice') is not None and adj_price is not None and new_sh > 0:
                            prev['buyPrice'] = round((prev['buyPrice'] * old_sh + adj_price * adj_shares) / new_sh, 2)
                            price_by_name[nk] = prev['buyPrice']
                        elif adj_price is not None and prev.get('buyPrice') is None:
                            prev['buyPrice'] = adj_price
                            price_by_name[nk] = adj_price
                    prev['shares'] = new_sh

        # --- 5. Extract Authoritative Current Pre-Offer Shareholders (1%+, Top 10, Public) ---
        current_investors = {}
        found_current_1pct = False

        for p in expanded_sh_pages:
            p_text_low = page_texts[p].lower()
            is_historical_page = any(k in p_text_low for k in [
                'one year prior', 'two years prior', '1 year prior', '2 years prior',
                'as of one year', 'as of two years'
            ])
            try:
                tabs = doc[p].find_tables()
            except Exception:
                continue

            for t in tabs.tables:
                rows = t.extract()
                if not rows or len(rows) < 2:
                    continue

                header_flat = ' '.join(str(c or '') for r in rows[:6] for c in r).lower()
                is_sh_table = any(k in header_flat for k in [
                    'name of the shareholder', 'name of shareholder', 'shareholder',
                    'equity shares', 'fully diluted'
                ]) and any(k in header_flat for k in ['%', 'percentage', 'shareholding', 'shares'])

                # Also match headerless continuation tables (e.g. split after "Additional top 10 Shareholders" heading)
                is_continuation_table = False
                if not is_sh_table and len(rows[0]) >= 3:
                    first_row = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in rows[0]]
                    if re.match(r'^\d+\.?$', first_row[0]) and is_valid_investor_name(first_row[1]) and any(re.match(r'^[\d,]+$', c) for c in first_row[2:]):
                        is_continuation_table = True

                if not is_sh_table and not is_continuation_table:
                    continue

                # Check text immediately above this table's y-position for section context ("one year prior", "Additional top 10", etc.)
                table_ctx = ''
                try:
                    y0 = t.bbox[1]
                    above_blocks = sorted(
                        [b for b in doc[p].get_text('blocks') if b[1] < y0 + 2 and b[3] >= max(0, y0 - 160)],
                        key=lambda b: b[1]
                    )
                    table_ctx = ' '.join(b[4] for b in above_blocks).lower()
                except Exception:
                    pass

                is_hist_table = any(k in table_ctx for k in ['one year prior', 'two years prior', '1 year prior', '2 years prior', 'as of one year', 'as of two years'])
                if is_hist_table and found_current_1pct:
                    continue

                # Determine the LAST (closest) section marker above this continuation table
                last_public_pos = max([table_ctx.rfind(k) for k in ['additional top 10', 'other public', 'public shareholders', 'non-promoter', '1% or more', 'major shareholders']] + [-1])
                last_prom_pos = max([table_ctx.rfind(k) for k in ['promoter', 'promoter group']] + [-1])

                if is_continuation_table and last_prom_pos > last_public_pos:
                    # This continuation table is purely Promoter / Promoter Group
                    for row in rows:
                        cells = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in row]
                        if len(cells) >= 2 and re.match(r'^\d+\.?$', cells[0]):
                            cn = clean_investor_label(cells[1])
                            if is_valid_investor_name(cn) and not INSTITUTIONAL_HINT_RE.search(cn):
                                promoters_norm.add(norm_name(cn))
                    continue

                # Detect column indices from header rows
                name_col = None
                shares_col = None
                pct_col = None
                for hr in rows[:6]:
                    for ci, cell in enumerate(hr):
                        cl = re.sub(r'\s+', ' ', str(cell or '')).strip().lower()
                        if name_col is None and ('name of' in cl or cl == 'name'):
                            name_col = ci
                        if 'fully diluted' in cl and ('number' in cl or 'equity shares' in cl or 'no. of' in cl):
                            shares_col = ci
                        elif shares_col is None and ('number of equity' in cl or 'no. of equity' in cl or 'equity shares held' in cl):
                            shares_col = ci
                        if 'fully diluted' in cl and ('%' in cl or 'percentage' in cl):
                            pct_col = ci
                        elif pct_col is None and ('%' in cl or 'percentage' in cl):
                            pct_col = ci

                in_promoter_section = False
                in_public_section = 'additional top 10' in table_ctx or 'other public' in table_ctx
                table_has_rows = False

                for row in rows:
                    cells = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in row]
                    non_empty = [c for c in cells if c]
                    if not non_empty:
                        continue
                    row_join = ' '.join(non_empty).lower()

                    # Section switches inside Pre-Offer Shareholding tables
                    if re.match(r'^(?:[a-z0-9]+[\.\)]\s*)?promoters?(?:\s+and\s+promoter\s+group|\s+group)?(?:\s*\([a-z0-9]+\))?$', non_empty[0].lower()):
                        in_promoter_section = True
                        in_public_section = False
                        continue
                    if any(k in row_join for k in ['additional top 10', 'other public', 'public shareholders', 'non-promoter', 'selling shareholders', 'investor shareholders']):
                        in_promoter_section = False
                        in_public_section = True
                        if len(non_empty) <= 2 or not any(re.match(r'^[\d,]+$', c) for c in non_empty):
                            continue
                    if re.match(r'^(?:grand\s+total|sub[- ]?total|total)\b', row_join):
                        if in_promoter_section:
                            in_promoter_section = False
                        continue
                    if any(k in row_join for k in ['key managerial', 'directors', 'senior management']) and len(non_empty) <= 2:
                        continue

                    # Identify candidate name + shares + pct from row
                    cand_name = None
                    if name_col is not None and name_col < len(cells):
                        cand_name = clean_investor_label(cells[name_col])
                    if not cand_name or re.match(r'^\d+\.?$', cand_name):
                        for ci, c in enumerate(cells):
                            if re.match(r'^\d{1,3}\.?$', c) and ci + 1 < len(cells):
                                cand_name = clean_investor_label(cells[ci + 1])
                                break
                    if not cand_name:
                        for c in cells:
                            if len(c) > 3 and not re.match(r'^[\d,\.\s\%\-\[\●\]]+$', c):
                                cand_name = clean_investor_label(c)
                                break

                    if not is_valid_investor_name(cand_name):
                        continue

                    nk = norm_name(cand_name)
                    if not nk or (base_company_word and base_company_word in nk and not INSTITUTIONAL_HINT_RE.search(cand_name)):
                        continue

                    # If inside Promoter section of Pre-Offer Shareholding table, record as promoter and skip
                    if in_promoter_section and not INSTITUTIONAL_HINT_RE.search(cand_name):
                        promoters_norm.add(nk)
                        continue
                    if nk in promoters_norm or is_promoter_match(nk):
                        if not INSTITUTIONAL_HINT_RE.search(cand_name):
                            continue

                    # Extract shares & percentage
                    shares = None
                    if shares_col is not None and shares_col < len(cells):
                        shares = parse_int_val(cells[shares_col])
                    if not shares:
                        # Look for largest integer >= 100 in cells (prefer pre-offer column before post-offer [●])
                        for c in cells:
                            if '[●]' in c:
                                break
                            if re.match(r'^[\d,]+$', c):
                                iv = parse_int_val(c)
                                if iv and iv >= 100:
                                    shares = iv
                                    break
                    if not shares:
                        continue

                    pct = None
                    if pct_col is not None and pct_col < len(cells):
                        pv = parse_float_val(cells[pct_col])
                        if pv is not None and 0 < pv <= 100:
                            pct = round(pv, 2)
                    if pct is None:
                        for c in cells:
                            if '[●]' in c:
                                break
                            if re.match(r'^[\d]{1,2}\.\d{1,2}%?$', c):
                                pv = parse_float_val(c)
                                if pv is not None and 0 < pv <= 100:
                                    pct = round(pv, 2)
                                    break

                    # Skip historical ₹10 face-value tables if we already got higher-share-count current tables
                    if is_historical_page and nk in current_investors and shares < current_investors[nk]['shares']:
                        continue

                    table_has_rows = True
                    cat_label = f"Pre-IPO Investor ({pct}%)" if pct is not None else (
                        "Top 10 Public Shareholder" if in_public_section else "Pre-IPO Shareholder"
                    )
                    if nk not in current_investors or shares > current_investors[nk]['shares']:
                        current_investors[nk] = {
                            'name': cand_name,
                            'shares': shares,
                            'buyPrice': price_by_name.get(nk),
                            'date': date_by_name.get(nk) or 'Pre-IPO',
                            'category': cat_label
                        }

                if table_has_rows and not is_historical_page:
                    found_current_1pct = True

        # --- 5b. Visual word-row fallback for borderless shareholder tables (e.g. Swara Baby) ---
        if len(current_investors) < 2:
            for p in expanded_sh_pages:
                p_low = page_texts[p].lower()
                if any(k in p_low for k in ['one year prior', 'two years prior', '1 year prior', '2 years prior']) and len(current_investors) > 0:
                    continue
                try:
                    words = doc[p].get_text('words')
                except Exception:
                    continue
                # Group words into horizontal lines by y0 proximity (<= 3pt)
                words.sort(key=lambda w: (w[1], w[0]))
                vlines = []
                for w in words:
                    if not vlines or abs(w[1] - vlines[-1][0][1]) > 3.5:
                        vlines.append([w])
                    else:
                        vlines[-1].append(w)

                in_sh_sec = False
                in_prom_sec = False
                for vl in vlines:
                    vl.sort(key=lambda w: w[0])
                    line_txt = ' '.join(w[4] for w in vl).strip()
                    low = line_txt.lower()
                    if any(k in low for k in ['one year prior', 'two years prior', '1 year prior', '2 years prior']) and len(current_investors) > 0:
                        break
                    if any(k in low for k in ['1% or more', 'major shareholders', 'additional top 10', 'pre-offer shareholding', 'pre-issue shareholding']):
                        in_sh_sec = True
                        in_prom_sec = False
                        continue
                    if re.match(r'^(?:[a-z0-9]+[\.\)]\s*)?promoters?(?:\s+and\s+promoter\s+group|\s+group)?$', low):
                        in_prom_sec = True
                        continue
                    if any(k in low for k in ['additional top 10', 'other public', 'public shareholders', 'non-promoter']):
                        in_prom_sec = False
                        in_sh_sec = True
                        continue
                    if re.match(r'^(?:grand\s+total|sub[- ]?total|total)\b', low):
                        in_prom_sec = False
                        continue
                    if not in_sh_sec:
                        continue

                    # Match "[sr?] Name  Shares  Pct?"
                    m = re.match(r'^(?:\d{1,3}\.?\s+)?([A-Za-z][A-Za-z0-9\s\.\&\(\)\-\,\'\/]{2,80}?)\s+([\d,]{4,15})(?:\s+([\d]{1,3}\.\d{1,2})%?)?(?:\s|$)', line_txt)
                    if not m:
                        continue
                    cand_name = clean_investor_label(m.group(1))
                    shares = parse_int_val(m.group(2))
                    pct = parse_float_val(m.group(3)) if m.group(3) else None
                    if not shares or not is_valid_investor_name(cand_name):
                        continue
                    nk = norm_name(cand_name)
                    if not nk or (base_company_word and base_company_word in nk and not INSTITUTIONAL_HINT_RE.search(cand_name)):
                        continue
                    if in_prom_sec and not INSTITUTIONAL_HINT_RE.search(cand_name):
                        promoters_norm.add(nk)
                        continue
                    if is_promoter_match(nk) and not INSTITUTIONAL_HINT_RE.search(cand_name):
                        continue
                    if pct is not None and pct > 100:
                        pct = None
                    cat_label = f"Pre-IPO Investor ({pct}%)" if pct is not None else "Pre-IPO Shareholder"
                    if nk not in current_investors or shares > current_investors[nk]['shares']:
                        current_investors[nk] = {
                            'name': cand_name,
                            'shares': shares,
                            'buyPrice': price_by_name.get(nk),
                            'date': date_by_name.get(nk) or 'Pre-IPO',
                            'category': cat_label
                        }

        # Merge history_investors (non-promoter pre-IPO allottees like Mukul Agrawal in Integris)
        # that aren't already in current_investors (also match middle-name variants with same shares)
        def find_existing_key(hinv):
            hnk = norm_name(hinv['name'])
            if hnk in merged_investors:
                return hnk
            parts = [p.lower() for p in hinv['name'].split() if len(p) > 1]
            if len(parts) >= 2:
                first, last = parts[0], parts[-1]
                for ek, eobj in merged_investors.items():
                    eparts = [p.lower() for p in eobj['name'].split() if len(p) > 1]
                    if len(eparts) >= 2 and eparts[0] == first and eparts[-1] == last:
                        if abs(eobj['shares'] - hinv['shares']) <= max(10, int(0.01 * max(eobj['shares'], 1))):
                            return ek
            return None

        merged_investors = dict(current_investors)
        for nk, hinv in history_investors.items():
            if is_promoter_match(nk) and not INSTITUTIONAL_HINT_RE.search(hinv['name']):
                continue
            ek = find_existing_key(hinv)
            if not ek:
                merged_investors[nk] = hinv
            else:
                if merged_investors[ek].get('buyPrice') is None and hinv.get('buyPrice') is not None:
                    merged_investors[ek]['buyPrice'] = hinv['buyPrice']
                if merged_investors[ek].get('date') == 'Pre-IPO' and hinv.get('date') and hinv['date'] != 'Pre-IPO':
                    merged_investors[ek]['date'] = hinv['date']

        final_list = []
        for inv in merged_investors.values():
            shares = inv['shares']
            bp = inv.get('buyPrice')
            obj = {
                'name': inv['name'],
                'shares': shares,
                'sharesFormatted': f"{shares:,}",
                'date': inv.get('date') or 'Pre-IPO',
                'category': inv.get('category') or 'Pre-IPO Investor'
            }
            if bp is not None:
                obj['buyPrice'] = bp
                obj['acquisitionPrice'] = bp
            final_list.append(obj)

        final_list.sort(key=lambda x: x['shares'], reverse=True)
        return {"investors": final_list[:50], "waca": waca_val}
    except Exception as e:
        import traceback
        sys.stderr.write(f"EXTRACTION ERROR: {e}\n")
        traceback.print_exc(file=sys.stderr)
        return {"investors": [], "waca": None}


def main():
    parser = argparse.ArgumentParser(description="Extract Pre-IPO investors from RHP PDF")
    parser.add_argument("--company_name", help="Pass the base company name to filter out related-party promoters")
    parser.add_argument("--ipo_name", help="(Deprecated) Anchor investors now extracted via Node.js")
    parser.add_argument("--is_sme", action="store_true", help="(Deprecated)")
    parser.add_argument("--rhp", help="URL of RHP PDF")
    
    args = parser.parse_args()
    
    result = {
        "anchorInvestors": [],
        "preIpoInvestors": [],
        "waca": None,
        "peerComparison": None
    }
    
    if args.rhp:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept': 'application/pdf,application/octet-stream,*/*',
        }
        try:
            r = requests.get(args.rhp, headers=headers, timeout=45)
            if r.status_code == 200:
                content = r.content
                if content.startswith(b'PK\x03\x04') or args.rhp.lower().endswith('.zip'):
                    import zipfile
                    with zipfile.ZipFile(BytesIO(content)) as z:
                        pdf_names = [n for n in z.namelist() if n.lower().endswith('.pdf')]
                        if pdf_names:
                            # Prioritize PDFs with 'rhp' or 'prospectus' in the filename, excluding 'gid'
                            candidates = [n for n in pdf_names if ('rhp' in n.lower() or 'prospectus' in n.lower()) and 'gid' not in n.lower()]
                            if not candidates:
                                candidates = [n for n in pdf_names if 'gid' not in n.lower()]
                            if not candidates:
                                candidates = pdf_names
                            candidates.sort(key=lambda n: z.getinfo(n).file_size, reverse=True)
                            content = z.read(candidates[0])
                import contextlib
                with contextlib.redirect_stdout(sys.stderr):
                    extract_res = extract_preipo_names(content, args.company_name)
                    result["preIpoInvestors"] = extract_res.get("investors", [])
                    result["waca"] = extract_res.get("waca")
                    peer_res = extract_peer_comparison(content)
                    if peer_res:
                        result["peerComparison"] = peer_res
        except Exception:
            pass
            
    print(json.dumps(result))

if __name__ == "__main__":
    main()
