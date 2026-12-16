// Belge etiketleri — belge JSON'undaki `lang` alanı seçer (en | tr). Bilinmeyen dil → en.

const en = {
  locale: 'en-US',
  titles: { quote: 'Quotation', proforma: 'Proforma Invoice', invoice: 'Commercial Invoice', 'packing-list': 'Packing List' },
  draft: 'DRAFT',
  cancelled: 'CANCELLED',
  number: 'No.', date: 'Date', page: 'Page',
  seller: 'Seller / Exporter', buyer: 'Buyer', consignee: 'Consignee', sameAsBuyer: 'Same as buyer',
  taxId: 'Tax ID', taxOffice: 'Tax office', phone: 'Phone', email: 'E-mail', web: 'Web', country: 'Country',
  references: 'References',
  refs: { quote: 'Quotation', proforma: 'Proforma', invoice: 'Invoice', customerOrder: 'Customer order', order: 'Order', packingList: 'Packing list', eInvoice: 'e-Invoice no.' },
  terms: 'Commercial terms', shipment: 'Shipment',
  incoterm: 'Delivery terms (Incoterms® 2020)', paymentTerms: 'Payment terms', deliveryTime: 'Delivery time',
  validUntil: 'Valid until', dueDate: 'Due date', currency: 'Currency', transport: 'Transport',
  modes: { road: 'Road', sea: 'Sea', air: 'Air', rail: 'Rail', courier: 'Courier', multimodal: 'Multimodal' },
  from: 'From', to: 'To', vehicle: 'Vehicle / vessel', origin: 'Country of origin',
  cols: { no: 'No', description: 'Description', hs: 'HS Code', qty: 'Qty', unit: 'Unit', unitPrice: 'Unit Price', disc: 'Disc %', amount: 'Amount' },
  subtotal: 'Subtotal', taxBase: 'Taxable amount', vat: 'VAT', total: 'Total', totalQty: 'Total quantity',
  payments: 'Payments received', paid: 'Total paid', balance: 'Balance due', paymentDate: 'Date', paymentNote: 'Note', amount: 'Amount',
  bank: 'Bank details', bankName: 'Bank', branch: 'Branch', iban: 'IBAN', swift: 'SWIFT', accountCurrency: 'Currency',
  notes: 'Notes', signature: 'Authorised signature & stamp', forSeller: (n) => `For and on behalf of ${n}`,
  pkCols: { no: 'Pkg No', type: 'Type', contents: 'Contents', qty: 'Qty', net: 'Net kg', gross: 'Gross kg', dims: 'Dimensions (cm)', vol: 'm³' },
  marks: 'Marks & numbers', packages: 'Packages', netWeight: 'Total net weight', grossWeight: 'Total gross weight', volume: 'Total volume',
  declaration: 'We hereby certify that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
  originDecl: (c) => `Country of origin of the goods: ${c}`,
};

const tr = {
  locale: 'tr-TR',
  titles: { quote: 'Fiyat Teklifi', proforma: 'Proforma Fatura', invoice: 'Ticari Fatura', 'packing-list': 'Çeki Listesi' },
  draft: 'TASLAK',
  cancelled: 'İPTAL',
  number: 'No', date: 'Tarih', page: 'Sayfa',
  seller: 'Satıcı / İhracatçı', buyer: 'Alıcı', consignee: 'Teslim alan', sameAsBuyer: 'Alıcı ile aynı',
  taxId: 'Vergi No', taxOffice: 'Vergi dairesi', phone: 'Telefon', email: 'E-posta', web: 'Web', country: 'Ülke',
  references: 'Referanslar',
  refs: { quote: 'Teklif', proforma: 'Proforma', invoice: 'Fatura', customerOrder: 'Müşteri siparişi', order: 'Sipariş', packingList: 'Çeki listesi', eInvoice: 'e-Fatura no' },
  terms: 'Ticari şartlar', shipment: 'Sevkiyat',
  incoterm: 'Teslim şekli (Incoterms® 2020)', paymentTerms: 'Ödeme şekli', deliveryTime: 'Teslim süresi',
  validUntil: 'Geçerlilik', dueDate: 'Vade', currency: 'Para birimi', transport: 'Taşıma',
  modes: { road: 'Karayolu', sea: 'Denizyolu', air: 'Havayolu', rail: 'Demiryolu', courier: 'Kurye', multimodal: 'Kombine' },
  from: 'Çıkış', to: 'Varış', vehicle: 'Araç / gemi', origin: 'Menşe ülke',
  cols: { no: 'No', description: 'Açıklama', hs: 'GTİP', qty: 'Miktar', unit: 'Birim', unitPrice: 'Birim Fiyat', disc: 'İsk. %', amount: 'Tutar' },
  subtotal: 'Ara toplam', taxBase: 'KDV matrahı', vat: 'KDV', total: 'Genel toplam', totalQty: 'Toplam miktar',
  payments: 'Alınan ödemeler', paid: 'Ödenen', balance: 'Kalan bakiye', paymentDate: 'Tarih', paymentNote: 'Not', amount: 'Tutar',
  bank: 'Banka bilgileri', bankName: 'Banka', branch: 'Şube', iban: 'IBAN', swift: 'SWIFT', accountCurrency: 'Döviz',
  notes: 'Notlar', signature: 'Yetkili imza ve kaşe', forSeller: (n) => `${n} adına`,
  pkCols: { no: 'Koli No', type: 'Ambalaj', contents: 'İçerik', qty: 'Miktar', net: 'Net kg', gross: 'Brüt kg', dims: 'Ölçü (cm)', vol: 'm³' },
  marks: 'Marka ve işaretler', packages: 'Koli adedi', netWeight: 'Toplam net ağırlık', grossWeight: 'Toplam brüt ağırlık', volume: 'Toplam hacim',
  declaration: 'Bu faturada yazılı malların fiyatının gerçek olduğunu ve tüm bilgilerin doğru olduğunu beyan ederiz.',
  originDecl: (c) => `Malların menşe ülkesi: ${c}`,
};

const DICTS = { en, tr };
export function labelsFor(lang) { return DICTS[lang] || en; }
export const LANGS = Object.keys(DICTS);
