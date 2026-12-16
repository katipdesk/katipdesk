// Belge JSON → tek dosyalık, yazdırılabilir A4 HTML.
// Harici kaynak yok (font/CSS/görsel gömülü); logo varsa data URI olarak gömülür.
// Hesaplar lib/documents/calc.mjs'den gelir — burada hesap kuralı yazılmaz.
import fs from 'node:fs';
import path from 'node:path';
import { computeTotals, packingTotals, lineAmount } from './calc.mjs';
import { labelsFor } from './labels.mjs';

export const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** CSS string literal; `<` kaçışı </style> ile dışarı kaçmayı engeller. */
const cssString = (v) => `"${String(v ?? '').replace(/[\\"]/g, '\\$&').replace(/</g, '\\3C ').replace(/[\r\n]+/g, ' ')}"`;

/** Çok satırlı serbest metin: escape + satır sonları <br>. */
const multiline = (v) => esc(v).replace(/\r?\n/g, '<br>');

function fmt(L) {
  const money = new Intl.NumberFormat(L.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const qty = new Intl.NumberFormat(L.locale, { maximumFractionDigits: 3 });
  const dateLocale = L.locale === 'en-US' ? 'en-GB' : L.locale;
  const dateF = new Intl.DateTimeFormat(dateLocale, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
  let region = null;
  try { region = new Intl.DisplayNames([L.locale], { type: 'region' }); } catch { /* eski Node */ }
  return {
    money: (n) => money.format(Number(n) || 0),
    qty: (n) => (n === null || n === undefined || n === '' ? '' : qty.format(Number(n) || 0)),
    date: (s) => {
      if (!s) return '';
      const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
      return Number.isNaN(d.getTime()) ? esc(s) : dateF.format(d);
    },
    country: (code) => {
      if (!code) return '';
      if (region && /^[A-Za-z]{2}$/.test(code)) { try { return region.of(code.toUpperCase()); } catch { /* geç */ } }
      return code;
    },
  };
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.webp': 'image/webp' };

/** seller.logo → data URI. Göreli yol data/settings/ klasörüne göredir. */
export function logoDataUri(seller, settingsDir) {
  if (!seller?.logo) return null;
  const p = path.isAbsolute(seller.logo) ? seller.logo : path.resolve(settingsDir, seller.logo);
  const mime = MIME[path.extname(p).toLowerCase()];
  if (!mime || !fs.existsSync(p)) return null;
  return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
}

/** Firma kaydından alıcı anlık görüntüsü (belgede `buyer` yoksa render bunu kullanır). */
export function buyerFromCompany(company) {
  if (!company) return null;
  return {
    name: company.name || '',
    address: [company.address, company.address && company.city && !String(company.address).includes(company.city) ? company.city : (!company.address ? company.city : '')].filter(Boolean).join(', '),
    country: company.country || '',
    taxId: company.taxId || '',
  };
}

/** Açıklama SKU'yu zaten içeriyorsa tekrar yazma. */
const skuPrefix = (it) => (it.sku && !String(it.description || '').includes(it.sku) ? `<span class="sku">${esc(it.sku)}</span> ` : '');

function partyBlock(title, p, L, f) {
  if (!p) return `<div class="party"><h3>${esc(title)}</h3><p class="muted">—</p></div>`;
  const lines = [];
  lines.push(`<p class="pname">${esc(p.name)}</p>`);
  if (p.address) lines.push(`<p>${multiline(p.address)}</p>`);
  if (p.country) lines.push(`<p>${esc(f.country(p.country))}</p>`);
  if (p.taxId) lines.push(`<p><span class="k">${esc(L.taxId)}:</span> ${esc(p.taxId)}</p>`);
  if (p.contact) lines.push(`<p><span class="k">Attn:</span> ${esc(p.contact)}</p>`);
  if (p.phone) lines.push(`<p><span class="k">${esc(L.phone)}:</span> ${esc(p.phone)}</p>`);
  if (p.email) lines.push(`<p><span class="k">${esc(L.email)}:</span> ${esc(p.email)}</p>`);
  return `<div class="party"><h3>${esc(title)}</h3>${lines.join('')}</div>`;
}

function kvTable(rows) {
  const r = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (!r.length) return '';
  return `<table class="kv">${r.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join('')}</table>`;
}

function refsRows(doc, L) {
  const refs = doc.refs || {};
  return Object.entries(refs)
    .filter(([, v]) => v)
    .map(([k, v]) => [L.refs[k] || k, esc(v)]);
}

function termsRows(doc, L, f, seller) {
  const t = doc.transport || {};
  const isPL = doc.type === 'packing-list';
  const rows = [];
  if (!isPL) {
    if (doc.incoterm) rows.push([L.incoterm, esc([doc.incoterm, doc.incotermPlace].filter(Boolean).join(' '))]);
    if (doc.paymentTerms) rows.push([L.paymentTerms, multiline(doc.paymentTerms)]);
    if (doc.deliveryTime) rows.push([L.deliveryTime, esc(doc.deliveryTime)]);
    if (doc.type === 'quote' && doc.validUntil) rows.push([L.validUntil, f.date(doc.validUntil)]);
    if (doc.type === 'invoice' && doc.dueDate) rows.push([L.dueDate, f.date(doc.dueDate)]);
    if (doc.currency) rows.push([L.currency, esc(doc.currency)]);
  }
  if (t.mode) rows.push([L.transport, esc(L.modes[t.mode] || t.mode)]);
  if (t.from) rows.push([L.from, esc(t.from)]);
  if (t.to) rows.push([L.to, esc(t.to)]);
  if (t.vehicle) rows.push([L.vehicle, esc(t.vehicle)]);
  if (doc.type === 'invoice' || isPL) {
    const origin = doc.origin || seller?.country;
    if (origin) rows.push([L.origin, esc(f.country(origin))]);
  }
  return rows;
}

function itemsTable(doc, L, f, totals) {
  const items = doc.items || [];
  const showHs = items.some((it) => it.hsCode);
  const showDisc = items.some((it) => Number(it.discountPct));
  const head = [
    `<th class="c">${esc(L.cols.no)}</th>`,
    `<th>${esc(L.cols.description)}</th>`,
    showHs ? `<th>${esc(L.cols.hs)}</th>` : '',
    `<th class="r">${esc(L.cols.qty)}</th>`,
    `<th>${esc(L.cols.unit)}</th>`,
    `<th class="r">${esc(L.cols.unitPrice)}</th>`,
    showDisc ? `<th class="r">${esc(L.cols.disc)}</th>` : '',
    `<th class="r">${esc(L.cols.amount)}</th>`,
  ].join('');
  const body = items.map((it, i) => `<tr>
    <td class="c">${i + 1}</td>
    <td>${skuPrefix(it)}${multiline(it.description)}</td>
    ${showHs ? `<td class="nowrap">${esc(it.hsCode)}</td>` : ''}
    <td class="r">${f.qty(it.qty)}</td>
    <td>${esc(it.unit)}</td>
    <td class="r">${f.money(it.unitPrice)}</td>
    ${showDisc ? `<td class="r">${it.discountPct ? f.qty(it.discountPct) : ''}</td>` : ''}
    <td class="r">${f.money(lineAmount(it))}</td>
  </tr>`).join('');
  const cols = 6 + (showHs ? 1 : 0) + (showDisc ? 1 : 0);
  const empty = items.length ? '' : `<tr><td colspan="${cols}" class="muted c">—</td></tr>`;
  return `<table class="items"><thead><tr>${head}</tr></thead><tbody>${body}${empty}</tbody></table>`;
}

function totalsBlock(doc, L, f, t) {
  const cur = esc(doc.currency || '');
  const rows = [];
  rows.push([L.subtotal, f.money(t.subtotal)]);
  for (const c of doc.charges || []) rows.push([c.label, f.money(c.amount)]);
  if (t.charges || t.vatRate) rows.push([L.taxBase, f.money(t.taxBase)]);
  rows.push([`${L.vat} %${f.qty(t.vatRate)}`, f.money(t.vat)]);
  const body = rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v} ${cur}</td></tr>`).join('');
  return `<table class="totals">
    <tr class="muted-row"><th>${esc(L.totalQty)}</th><td>${f.qty(t.qtyTotal)}</td></tr>
    ${body}
    <tr class="grand"><th>${esc(L.total)}</th><td>${f.money(t.total)} ${cur}</td></tr>
  </table>`;
}

function paymentsBlock(doc, L, f, t) {
  if (doc.type !== 'invoice') return '';
  const cur = esc(doc.currency || '');
  const pays = doc.payments || [];
  const rows = pays.map((p) => `<tr><td>${f.date(p.date)}</td><td>${esc(p.note)}</td><td class="r">${f.money(p.amount)} ${cur}</td></tr>`).join('');
  return `<section class="block avoid">
    <h3>${esc(L.payments)}</h3>
    <table class="items small"><thead><tr><th>${esc(L.paymentDate)}</th><th>${esc(L.paymentNote)}</th><th class="r">${esc(L.amount)}</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="3" class="muted c">—</td></tr>'}</tbody>
    <tfoot><tr><th colspan="2">${esc(L.paid)}</th><td class="r">${f.money(t.paid)} ${cur}</td></tr>
    <tr class="grand"><th colspan="2">${esc(L.balance)}</th><td class="r">${f.money(t.balance)} ${cur}</td></tr></tfoot></table>
  </section>`;
}

function bankBlock(doc, L, seller) {
  const accs = [...(seller?.bankAccounts || [])];
  if (!accs.length || doc.type === 'packing-list') return '';
  accs.sort((a, b) => (b.currency === doc.currency) - (a.currency === doc.currency));
  const list = accs.map((a) => `<div class="bank">${kvTable([
    [L.accountCurrency, esc(a.currency)],
    [L.bankName, esc(a.bank)],
    [L.branch, esc(a.branch)],
    [L.iban, a.iban ? `<span class="mono">${esc(a.iban)}</span>` : ''],
    [L.swift, a.swift ? `<span class="mono">${esc(a.swift)}</span>` : ''],
  ])}</div>`).join('');
  return `<section class="block avoid"><h3>${esc(L.bank)}</h3><div class="banks">${list}</div></section>`;
}

function packagesTable(doc, L, f, pt) {
  const pk = doc.packages || [];
  const rows = pk.map((p, i) => {
    const items = p.items || [];
    const contents = items.map((it) => `${skuPrefix(it)}${esc(it.description)}`).join('<br>');
    const qty = items.map((it) => `${f.qty(it.qty)} ${esc(it.unit || '')}`).join('<br>');
    const dims = p.dims ? `${f.qty(p.dims.l)} × ${f.qty(p.dims.w)} × ${f.qty(p.dims.h)}` : '';
    return `<tr>
      <td class="c">${esc(p.no ?? i + 1)}</td><td>${esc(p.type)}</td><td>${contents}</td>
      <td class="r nowrap">${qty}</td><td class="r">${f.qty(p.netKg)}</td><td class="r">${f.qty(p.grossKg)}</td>
      <td class="c nowrap">${dims}</td><td class="r">${pt.volumes[i] ? f.qty(pt.volumes[i]) : ''}</td></tr>`;
  }).join('');
  return `<table class="items"><thead><tr>
    <th class="c">${esc(L.pkCols.no)}</th><th>${esc(L.pkCols.type)}</th><th>${esc(L.pkCols.contents)}</th>
    <th class="r">${esc(L.pkCols.qty)}</th><th class="r">${esc(L.pkCols.net)}</th><th class="r">${esc(L.pkCols.gross)}</th>
    <th class="c">${esc(L.pkCols.dims)}</th><th class="r">${esc(L.pkCols.vol)}</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="8" class="muted c">—</td></tr>'}</tbody>
    <tfoot><tr><th colspan="3">${esc(L.total)}</th><td class="r">${f.qty(pt.qtyTotal)}</td><td class="r">${f.qty(pt.netKg)}</td><td class="r">${f.qty(pt.grossKg)}</td><td></td><td class="r">${f.qty(pt.volumeM3)}</td></tr></tfoot>
  </table>`;
}

function sellerHeader(seller, L, f, logo) {
  const s = seller || {};
  const contact = [
    s.phone ? `${esc(L.phone)}: ${esc(s.phone)}` : '',
    s.email ? `${esc(L.email)}: ${esc(s.email)}` : '',
    s.website ? esc(s.website) : '',
  ].filter(Boolean).join(' · ');
  const tax = [s.taxOffice ? `${esc(L.taxOffice)}: ${esc(s.taxOffice)}` : '', s.taxId ? `${esc(L.taxId)}: ${esc(s.taxId)}` : ''].filter(Boolean).join(' · ');
  return `<div class="seller">
    ${logo ? `<img class="logo" src="${logo}" alt="">` : ''}
    <div>
      <p class="sname">${esc(s.name)}</p>
      ${s.address ? `<p>${multiline(s.address)}${s.country ? `, ${esc(f.country(s.country))}` : ''}</p>` : ''}
      ${contact ? `<p>${contact}</p>` : ''}
      ${tax ? `<p>${tax}</p>` : ''}
    </div>
  </div>`;
}

const CSS = `
@page{size:A4;margin:14mm 13mm 16mm 13mm;@bottom-center{content:__FOOTER__ "  ·  " counter(page) " / " counter(pages);font:8pt Helvetica,Arial,sans-serif;color:#555}}
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;color:#111;background:#fff;font:9.5pt/1.38 "Helvetica Neue",Helvetica,Arial,sans-serif}
.page{max-width:184mm;margin:0 auto;padding:0}
@media screen{body{background:#e9e9e9}.page{background:#fff;padding:14mm 13mm;margin:10mm auto;box-shadow:0 2px 12px rgba(0,0,0,.18);max-width:210mm;min-height:297mm}}
p{margin:0}
h3{font-size:8pt;text-transform:uppercase;letter-spacing:.06em;margin:0 0 3pt;color:#333;font-weight:700}
.muted{color:#666}
.mono{font-family:Menlo,Consolas,"Courier New",monospace;font-size:.95em}
.sku{font-family:Menlo,Consolas,"Courier New",monospace;font-size:.88em;color:#333}
.nowrap{white-space:nowrap}
header.top{display:flex;justify-content:space-between;align-items:flex-start;gap:12pt;padding-bottom:8pt;border-bottom:2pt solid #111}
.seller{display:flex;gap:10pt;align-items:flex-start;font-size:8.5pt;color:#222;max-width:62%}
.seller .logo{max-height:46pt;max-width:120pt;object-fit:contain}
.seller .sname{font-size:12pt;font-weight:700;color:#000;margin-bottom:2pt}
.titlebox{text-align:right;min-width:150pt}
.titlebox h1{font-size:17pt;margin:0 0 4pt;letter-spacing:.02em;text-transform:uppercase}
.titlebox table{margin-left:auto;border-collapse:collapse;font-size:9pt}
.titlebox th{text-align:right;font-weight:400;color:#555;padding:0 6pt 0 0}
.titlebox td{text-align:right;font-weight:700}
.badge{display:inline-block;border:1.5pt solid #000;padding:1pt 6pt;font-weight:700;letter-spacing:.12em;font-size:9pt;margin-bottom:4pt}
.watermark{position:fixed;top:42%;left:0;right:0;text-align:center;font-size:96pt;font-weight:800;color:rgba(0,0,0,.07);transform:rotate(-28deg);letter-spacing:.1em;pointer-events:none;z-index:0}
.parties{display:grid;grid-template-columns:1fr 1fr;gap:8pt;margin-top:9pt}
.party{border:.75pt solid #999;padding:6pt 8pt;min-height:58pt;font-size:9pt}
.party .pname{font-weight:700;font-size:10pt;margin-bottom:1pt}
.party .k,.kv th{color:#555;font-weight:400}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:8pt;margin-top:8pt}
table.kv{border-collapse:collapse;width:100%;font-size:8.8pt}
table.kv th{text-align:left;padding:1.5pt 8pt 1.5pt 0;vertical-align:top;white-space:nowrap;width:1%}
table.kv td{padding:1.5pt 0;vertical-align:top}
.block{margin-top:9pt}
.avoid{break-inside:avoid}
table.items{width:100%;border-collapse:collapse;margin-top:9pt;font-size:8.8pt}
table.items.small{margin-top:2pt}
table.items thead{display:table-header-group}
table.items th{background:#eee;border-top:1pt solid #111;border-bottom:1pt solid #111;padding:3pt 4pt;text-align:left;font-size:8pt;text-transform:uppercase;letter-spacing:.03em}
table.items td{padding:3pt 4pt;border-bottom:.5pt solid #bbb;vertical-align:top}
table.items tr{break-inside:avoid}
table.items tfoot th,table.items tfoot td{border-top:1pt solid #111;border-bottom:none;background:none;padding:3pt 4pt;font-weight:700}
table.items tfoot th{text-align:right}
.r,table.items th.r{text-align:right}.c,table.items th.c{text-align:center}
.sumrow{display:flex;justify-content:space-between;gap:12pt;align-items:flex-start;margin-top:6pt}
.sumrow .left{flex:1;font-size:8.8pt}
table.totals{border-collapse:collapse;min-width:220pt;font-size:9pt;break-inside:avoid}
table.totals th{text-align:left;font-weight:400;padding:2pt 10pt 2pt 0;color:#333}
table.totals td{text-align:right;padding:2pt 0;white-space:nowrap}
table.totals tr.muted-row th,table.totals tr.muted-row td{color:#666;font-size:8.3pt}
tr.grand th,tr.grand td{font-weight:700;font-size:10.5pt;border-top:1.25pt solid #111;padding-top:3pt;color:#000}
.banks{display:grid;grid-template-columns:1fr 1fr;gap:6pt 14pt}
.bank{border-left:2pt solid #999;padding-left:6pt}
.notes{font-size:8.8pt;border:.75pt solid #bbb;padding:5pt 7pt}
.decl{font-size:8.3pt;color:#333;margin-top:8pt}
.sign{display:flex;justify-content:flex-end;margin-top:16pt;break-inside:avoid}
.sign .box{width:200pt;text-align:center;font-size:8.5pt}
.sign .line{border-top:.75pt solid #111;margin-top:42pt;padding-top:3pt}
footer.foot{margin-top:12pt;padding-top:4pt;border-top:.5pt solid #999;font-size:7.8pt;color:#555;display:flex;justify-content:space-between;gap:10pt}
`;

/**
 * @param {object} doc belge JSON'u
 * @param {object} ctx { seller, company, settings, logo }
 */
export function renderHtml(doc, { seller = {}, company = null, settings = {}, logo = null } = {}) {
  const L = labelsFor(doc.lang);
  const f = fmt(L);
  const type = doc.type;
  const title = L.titles[type] || type;
  const isPL = type === 'packing-list';
  const buyer = doc.buyer || buyerFromCompany(company);
  const consignee = doc.consignee;
  const stamp = doc.status === 'draft' ? L.draft : doc.status === 'cancelled' ? L.cancelled : null;

  const refs = refsRows(doc, L);
  const terms = termsRows(doc, L, f, seller);

  let body;
  if (isPL) {
    const pt = packingTotals(doc);
    body = `
      ${packagesTable(doc, L, f, pt)}
      <div class="sumrow avoid">
        <div class="left">${doc.marks ? `<h3>${esc(L.marks)}</h3><p class="mono">${multiline(doc.marks)}</p>` : ''}</div>
        <table class="totals">
          <tr><th>${esc(L.packages)}</th><td>${f.qty(pt.packages)}</td></tr>
          <tr><th>${esc(L.netWeight)}</th><td>${f.qty(pt.netKg)} kg</td></tr>
          <tr><th>${esc(L.grossWeight)}</th><td>${f.qty(pt.grossKg)} kg</td></tr>
          <tr class="grand"><th>${esc(L.volume)}</th><td>${f.qty(pt.volumeM3)} m³</td></tr>
        </table>
      </div>`;
  } else {
    const t = computeTotals(doc);
    body = `
      ${itemsTable(doc, L, f, t)}
      <div class="sumrow">
        <div class="left"></div>
        ${totalsBlock(doc, L, f, t)}
      </div>
      ${paymentsBlock(doc, L, f, t)}
      ${bankBlock(doc, L, seller)}`;
  }

  const decl = type === 'invoice'
    ? `<p class="decl">${esc(L.declaration)}${(doc.origin || seller.country) ? ` ${esc(L.originDecl(f.country(doc.origin || seller.country)))}.` : ''}</p>`
    : '';
  const footerText = [seller.shortName || seller.name, `${title} ${doc.number}`].filter(Boolean).join(' · ');

  return `<!doctype html>
<html lang="${esc(doc.lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} ${esc(doc.number)}</title>
<style>${CSS.replace('__FOOTER__', cssString(footerText))}</style>
</head>
<body>
${stamp ? `<div class="watermark" aria-hidden="true">${esc(stamp)}</div>` : ''}
<div class="page">
  <header class="top">
    ${sellerHeader(seller, L, f, logo)}
    <div class="titlebox">
      ${stamp ? `<div class="badge">${esc(stamp)}</div>` : ''}
      <h1>${esc(title)}</h1>
      <table>
        <tr><th>${esc(L.number)}</th><td>${esc(doc.number)}</td></tr>
        <tr><th>${esc(L.date)}</th><td>${f.date(doc.date)}</td></tr>
      </table>
    </div>
  </header>

  <div class="parties">
    ${partyBlock(L.buyer, buyer, L, f)}
    ${consignee ? partyBlock(L.consignee, consignee, L, f) : `<div class="party"><h3>${esc(L.consignee)}</h3><p class="muted">${esc(L.sameAsBuyer)}</p></div>`}
  </div>

  ${(refs.length || terms.length) ? `<div class="meta">
    <div>${refs.length ? `<h3>${esc(L.references)}</h3>${kvTable(refs)}` : ''}</div>
    <div>${terms.length ? `<h3>${esc(isPL ? L.shipment : L.terms)}</h3>${kvTable(terms)}` : ''}</div>
  </div>` : ''}

  ${body}

  ${doc.notes ? `<section class="block avoid"><h3>${esc(L.notes)}</h3><div class="notes">${multiline(doc.notes)}</div></section>` : ''}
  ${decl}

  <div class="sign">
    <div class="box">
      <div class="line">${esc(L.signature)}</div>
      <div>${esc(L.forSeller(seller.name || ''))}</div>
      ${seller.signatory ? `<div class="muted">${esc([seller.signatory.name, seller.signatory.title].filter(Boolean).join(' — '))}</div>` : ''}
    </div>
  </div>

  ${settings.footer ? `<footer class="foot"><span>${multiline(settings.footer)}</span></footer>` : ''}
</div>
</body>
</html>
`;
}
