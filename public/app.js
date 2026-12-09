let appConfig = { priceUsd: 9, hasCheckoutUrl: false, checkoutUrl: '' };
let lastReport = null;
let currentUnlockKey = '';

const $ = (id) => document.getElementById(id);

function fmtUsd(n) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n || 0);
}

function showStatus(msg) {
  const el = $('status-banner');
  el.textContent = msg;
  el.classList.remove('hidden');
}

function hideStatus() {
  $('status-banner').classList.add('hidden');
}

function renderGleif(gleif) {
  if (!gleif.ok) return `<p class="muted">Source temporarily unavailable: ${gleif.error}</p>`;
  if (!gleif.records.length) return `<p class="muted">No GLEIF LEI records found for this query.</p>`;

  const rows = gleif.records.map((r) => `
    <tr>
      <td><code>${r.lei}</code></td>
      <td>${r.legalName}</td>
      <td>${r.status}</td>
      <td>${[r.city, r.country].filter(Boolean).join(', ') || r.jurisdiction || '—'}</td>
      <td>${r.nextRenewalDate || '—'}</td>
    </tr>
  `).join('');

  const lockNote = gleif.lockedCount > 0
    ? `<div class="locked-note">+ ${gleif.lockedCount} more LEI record(s) locked in free preview. Unlock full brief to view.</div>`
    : '';

  return `
    <table>
      <thead><tr><th>LEI</th><th>Legal Name</th><th>Status</th><th>Location</th><th>Next Renewal</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${lockNote}
  `;
}

function renderSec(sec) {
  if (!sec.ok) return `<p class="muted">Source temporarily unavailable: ${sec.error}</p>`;
  if (!sec.company) return `<p class="muted">No U.S. SEC EDGAR registrant matched this query.</p>`;

  const header = `<p class="muted"><strong>${sec.company.name}</strong> (${sec.company.ticker}) • CIK ${sec.company.cik} • ${sec.company.sicDescription || 'N/A'}</p>`;
  const rows = sec.filings.map((f) => `
    <tr>
      <td><strong>${f.form}</strong></td>
      <td>${f.filingDate}</td>
      <td>${f.reportDate || '—'}</td>
      <td><a href="${f.secUrl}" target="_blank" rel="noopener">View Filing</a></td>
    </tr>
  `).join('');

  const lockNote = sec.lockedCount > 0
    ? `<div class="locked-note">+ ${sec.lockedCount} more recent SEC filing(s) locked in free preview. Unlock full brief to view.</div>`
    : '';

  return `
    ${header}
    <table>
      <thead><tr><th>Form</th><th>Filed</th><th>Period</th><th>Document</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${lockNote}
  `;
}

function renderUsaSpending(usa) {
  if (!usa.ok) return `<p class="muted">Source temporarily unavailable: ${usa.error}</p>`;
  if (!usa.awards.length) return `<p class="muted">No federal contract awards found for this recipient.</p>`;

  const rows = usa.awards.map((a) => `
    <tr>
      <td>${a.awardId}</td>
      <td>${a.recipientName}</td>
      <td>${fmtUsd(a.awardAmountUsd)}</td>
      <td>${a.awardingAgency}</td>
      <td>${a.startDate || '—'}</td>
    </tr>
  `).join('');

  const lockNote = usa.lockedCount > 0
    ? `<div class="locked-note">+ ${usa.lockedCount} more federal contract award(s) locked in free preview. Unlock full brief to view.</div>`
    : '';

  return `
    <table>
      <thead><tr><th>Award ID</th><th>Recipient</th><th>Amount</th><th>Agency</th><th>Start</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${lockNote}
  `;
}

async function runLookup(query) {
  if (!query) return;
  showStatus(`Pulling live GLEIF, SEC EDGAR, and USAspending data for "${query}"...`);
  $('results-area').classList.add('hidden');

  const url = `/api/lookup?q=${encodeURIComponent(query)}${currentUnlockKey ? `&key=${encodeURIComponent(currentUnlockKey)}` : ''}`;
  const res = await fetch(url);
  const data = await res.json();
  hideStatus();

  if (!data.ok) {
    showStatus(data.error || 'Lookup failed.');
    return;
  }

  lastReport = data;
  $('results-area').classList.remove('hidden');

  const topLei = data.gleif.records[0];
  $('kpi-lei').textContent = topLei ? topLei.status : 'None';
  $('kpi-lei-sub').textContent = topLei ? `${data.gleif.totalCount} match(es) • ${topLei.legalName}` : 'No LEI found';

  $('kpi-sec').textContent = data.sec.company ? `${data.sec.totalFilings}` : '0';
  $('kpi-sec-sub').textContent = data.sec.company ? `${data.sec.company.ticker} • ${data.sec.company.name}` : 'No SEC registrant';

  $('kpi-usa').textContent = fmtUsd(data.usaspending.totalAmountUsd);
  $('kpi-usa-sub').textContent = `${data.usaspending.awards.length} top award(s) shown`;

  $('gleif-body').innerHTML = renderGleif(data.gleif);
  $('sec-body').innerHTML = renderSec(data.sec);
  $('usa-body').innerHTML = renderUsaSpending(data.usaspending);

  if (data.unlocked) {
    $('paywall-bar').classList.add('hidden');
    $('export-bar').classList.remove('hidden');
  } else {
    $('paywall-bar').classList.remove('hidden');
    $('export-bar').classList.add('hidden');
  }
}

function downloadCsv() {
  if (!lastReport) return;
  const lines = [['Source', 'ID_or_Form', 'Name_or_Description', 'Status_or_Agency', 'Amount_or_Date', 'Extra']];
  for (const r of lastReport.gleif.records) {
    lines.push(['GLEIF', r.lei, r.legalName, r.status, r.nextRenewalDate, `${r.city} ${r.country}`.trim()]);
  }
  for (const f of lastReport.sec.filings) {
    lines.push(['SEC_EDGAR', f.form, lastReport.sec.company?.name || '', f.reportDate, f.filingDate, f.secUrl]);
  }
  for (const a of lastReport.usaspending.awards) {
    lines.push(['USAspending', a.awardId, a.recipientName, a.awardingAgency, String(a.awardAmountUsd), a.startDate]);
  }
  const csv = lines.map((row) => row.map((v) => `"${String(v || '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${lastReport.query.replace(/[^a-z0-9]/gi, '_')}_compliance_brief.csv`;
  a.click();
}

async function init() {
  try {
    const res = await fetch('/api/config');
    appConfig = await res.json();
    $('paywall-heading').textContent = `Unlock Full Report + PDF / CSV Export — $${appConfig.priceUsd}`;
    $('checkout-btn').textContent = `Unlock Full Brief — $${appConfig.priceUsd}`;
  } catch {}

  $('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runLookup($('query-input').value.trim());
  });

  document.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('query-input').value = btn.dataset.q;
      runLookup(btn.dataset.q);
    });
  });

  $('checkout-btn').addEventListener('click', () => {
    if (appConfig.hasCheckoutUrl && appConfig.checkoutUrl) {
      window.open(appConfig.checkoutUrl, '_blank', 'noopener');
    } else {
      alert(`Add your $${appConfig.priceUsd} Gumroad or Stripe Payment Link to 05_compliance_brief_app/config.json ("checkoutUrl") to accept live payments. To test right now, enter unlock code: KDSYSTEMS-PRO`);
    }
  });

  $('unlock-btn').addEventListener('click', () => {
    currentUnlockKey = $('unlock-input').value.trim();
    const q = $('query-input').value.trim();
    if (q) runLookup(q);
  });

  $('csv-btn').addEventListener('click', downloadCsv);
  $('pdf-btn').addEventListener('click', () => window.print());
}

init();
