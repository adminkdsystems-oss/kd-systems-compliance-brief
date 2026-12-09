const TIMEOUT_MS = 12_000;
const SEC_USER_AGENT = 'KDSystemsComplianceBrief/1.0 (admin@kdsystems.io)';

let secTickersCache = null;

async function fetchJsonWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupGleif(query) {
  const q = String(query || '').trim();
  if (!q) return { source: 'gleif', ok: true, totalCount: 0, records: [] };

  const url = `https://api.gleif.org/api/v1/lei-records?filter[fulltext]=${encodeURIComponent(q)}&page[size]=5`;
  const data = await fetchJsonWithTimeout(url, {
    headers: { Accept: 'application/vnd.api+json' }
  });

  const rawRecords = Array.isArray(data?.data) ? data.data : [];
  const records = rawRecords.map((item) => {
    const attr = item?.attributes || {};
    const entity = attr?.entity || {};
    const reg = attr?.registration || {};
    const addr = entity?.legalAddress || {};
    return {
      lei: attr?.lei || item?.id || '',
      legalName: entity?.legalName?.name || 'Unknown',
      status: entity?.status || 'UNKNOWN',
      jurisdiction: entity?.jurisdiction || '',
      city: addr?.city || '',
      country: addr?.country || '',
      registrationStatus: reg?.status || 'UNKNOWN',
      nextRenewalDate: reg?.nextRenewalDate ? String(reg.nextRenewalDate).slice(0, 10) : ''
    };
  });

  return {
    source: 'gleif',
    ok: true,
    totalCount: Number(data?.meta?.pagination?.total ?? records.length),
    records
  };
}

async function getSecTickers() {
  if (secTickersCache) return secTickersCache;
  const raw = await fetchJsonWithTimeout('https://www.sec.gov/files/company_tickers.json', {
    headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' }
  });
  secTickersCache = Object.values(raw || {});
  return secTickersCache;
}

export async function lookupSecEdgar(query) {
  const q = String(query || '').trim();
  if (!q) return { source: 'sec', ok: true, company: null, totalFilings: 0, filings: [] };

  const tickers = await getSecTickers();
  const qUpper = q.toUpperCase();
  const qLower = q.toLowerCase();

  let match = tickers.find((t) => String(t?.ticker || '').toUpperCase() === qUpper);
  if (!match) {
    match = tickers.find((t) => String(t?.title || '').toLowerCase().includes(qLower));
  }

  if (!match) {
    return { source: 'sec', ok: true, company: null, totalFilings: 0, filings: [] };
  }

  const cik10 = String(match.cik_str).padStart(10, '0');
  const sub = await fetchJsonWithTimeout(`https://data.sec.gov/submissions/CIK${cik10}.json`, {
    headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' }
  });

  const recent = sub?.filings?.recent || {};
  const forms = recent.form || [];
  const filingDates = recent.filingDate || [];
  const reportDates = recent.reportDate || [];
  const accessionNumbers = recent.accessionNumber || [];
  const primaryDocuments = recent.primaryDocument || [];

  const cikNum = String(Number(cik10));
  const filings = [];
  const limit = Math.min(10, forms.length);
  for (let i = 0; i < limit; i++) {
    const accNo = String(accessionNumbers[i] || '').replace(/-/g, '');
    const doc = primaryDocuments[i] || '';
    const secUrl = accNo && doc
      ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accNo}/${doc}`
      : `https://www.sec.gov/edgar/browse/?CIK=${cik10}`;

    filings.push({
      form: forms[i] || '',
      filingDate: filingDates[i] || '',
      reportDate: reportDates[i] || '',
      primaryDocument: doc,
      secUrl
    });
  }

  return {
    source: 'sec',
    ok: true,
    company: {
      cik: cik10,
      ticker: match.ticker || '',
      name: sub?.name || match.title || '',
      sicDescription: sub?.sicDescription || '',
      stateOfIncorporation: sub?.stateOfIncorporation || ''
    },
    totalFilings: forms.length,
    filings
  };
}

export async function lookupUsaSpending(query) {
  const q = String(query || '').trim();
  if (!q) return { source: 'usaspending', ok: true, totalAmountUsd: 0, awards: [] };

  const body = {
    fields: [
      'Award ID',
      'Recipient Name',
      'Award Amount',
      'Awarding Agency',
      'Start Date',
      'End Date',
      'Description'
    ],
    filters: {
      recipient_search_text: [q],
      award_type_codes: ['A', 'B', 'C', 'D']
    },
    page: 1,
    limit: 10,
    sort: 'Award Amount',
    order: 'desc'
  };

  const data = await fetchJsonWithTimeout('https://api.usaspending.gov/api/v2/search/spending_by_award/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body)
  });

  const rawAwards = Array.isArray(data?.results) ? data.results : [];
  const awards = rawAwards.map((r) => ({
    awardId: r['Award ID'] || '',
    recipientName: r['Recipient Name'] || '',
    awardAmountUsd: Number(r['Award Amount'] || 0),
    awardingAgency: r['Awarding Agency'] || '',
    startDate: r['Start Date'] || '',
    endDate: r['End Date'] || '',
    description: r['Description'] || ''
  }));

  const totalAmountUsd = awards.reduce((sum, a) => sum + (Number.isFinite(a.awardAmountUsd) ? a.awardAmountUsd : 0), 0);

  return {
    source: 'usaspending',
    ok: true,
    totalAmountUsd,
    awards
  };
}
