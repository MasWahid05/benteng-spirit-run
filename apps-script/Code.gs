/**
 * SISTEM PERLOMBAAN ATLETIK — BENTENG SPIRIT RUN
 * Mesin (backend) Google Apps Script untuk web panitia.
 *
 * CARA PASANG (sekali saja):
 * 1. Buka spreadsheet → menu Ekstensi → Apps Script.
 * 2. Klik + → Skrip, beri nama AplikasiWeb, tempel seluruh file ini, simpan.
 * 3. Pilih fungsi "setupAplikasiWeb" lalu klik Jalankan (izinkan akses yang diminta).
 * 4. PIN panitia: PIN pertama yang diketik di layar masuk web otomatis menjadi PIN panitia
 *    (atau isi PIN_AWAL di bawah sebelum menjalankan setup).
 *    Salinan untuk pembeli: pakai menu spreadsheet "Benteng Spirit Run › Siapkan untuk lomba baru…".
 * 5. Terapkan → Deployment baru → Jenis: Aplikasi web
 *      - Jalankan sebagai: Saya
 *      - Yang memiliki akses: Siapa saja
 *    Salin URL yang berakhiran /exec lalu tempel di web (menu Pengaturan) atau beri ke Karyawan AI.
 */

const PIN_AWAL = '';  // opsional; kosongkan agar PIN dibuat dari layar masuk web
const PIN_MIN = 6;    // panjang minimal PIN baru

/* LISENSI (khusus salinan untuk pembeli)
 * Salinan pembeli diikat ke kode lomba lewat menu spreadsheet "Benteng Spirit Run › Siapkan untuk lomba baru".
 * Mesin lalu memeriksa masa aktif di daftar akun pemilik (Firestore bsr_lomba/{kode}) — tanpa kode = tanpa batas
 * (dipakai untuk lomba milik pemilik sendiri). Kunci web Firebase di bawah memang publik (sama seperti di web). */
const FB_PROJECT = 'coach-planner-8a3ec';
const FB_KEY = 'AIzaSyCW1NMcaLLcvfKlJKObPoEzg3JJudhm8LQ';
const WA_PEMILIK = '0812-1897-0872';
const WEB_URL = 'https://benteng-spirit-run.vercel.app/';
const SHEET_EST_FORM = 'Form Estafet';
const SHEET_PANDUAN = 'PANDUAN';
const SHEET_DAFTAR = 'Form Responses 1';
const SHEET_REF = 'REFERENSI NOMOR DADA';
const SHEET_ESTAFET_LAMA = 'ESTAFET';
const SHEET_BAJU = 'DATA BAJU ATLET';
const APP = { set: 'APP_PENGATURAN', est: 'APP_ESTAFET', seri: 'APP_SERI', log: 'APP_LOG' };
const KOLOM_LOG = ['Waktu', 'Aksi', 'Keterangan', 'Oleh'];
const KOLOM_SERI = ['Kategori', 'Jenis Kelamin', 'Babak', 'Seri', 'Lintasan', 'No. Dada', 'Nama', 'Klub', 'Waktu', 'Keterangan'];
const KOLOM_EST = ['ID', 'Kategori', 'Nama Sekolah / Klub', 'Nama Tim', 'Pelari 1', 'Pelari 2', 'Pelari 3', 'Pelari 4', 'Cadangan',
  'Pelatih / Official', 'No. WA', 'Dada 1', 'Dada 2', 'Dada 3', 'Dada 4', 'Dada Cadangan', 'Validasi', 'Sumber', 'Waktu Daftar'];
const MIME_BUKTI = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

/* ------------------------------------------------------------------ */
/*  PINTU MASUK                                                        */
/* ------------------------------------------------------------------ */
function doGet() {
  // dipakai juga oleh panel super admin untuk "Cek mesin"
  const l = lisensi_(true);
  return json_({ ok: true, app: 'BSR', versi: VERSI, kode: l.kode, lisensi: l, data: publikInfo_() });
}
const VERSI = '2026.11.29b';

function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const aksi = String(req.action || '');
    const data = req.data || {};
    if (PUBLIK[aksi]) {
      if (aksi !== 'info') cekLisensi_();
      out = PUBLIK[aksi](data);
    } else if (ADMIN[aksi]) {
      cekToken_(req.token);
      cekLisensi_();
      out = ADMIN[aksi](data);
    } else {
      throw new Error('Aksi tidak dikenal: ' + aksi);
    }
    out = { ok: true, data: out };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return json_(out);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ */
/*  SETUP                                                              */
/* ------------------------------------------------------------------ */
function setupAplikasiWeb() {
  if (PIN_AWAL && String(PIN_AWAL).length >= 4) PropertiesService.getScriptProperties().setProperty('ADMIN_PIN', String(PIN_AWAL));
  const ss = ss_();
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());
  sheet_(APP.set, ['Kunci', 'Nilai (JSON)']);
  const est = sheet_(APP.est, KOLOM_EST);
  sheet_(APP.seri, KOLOM_SERI);
  sheetLog_();
  if (est.getLastRow() < 2) imporEstafetLama_();
  const p = pengaturan_();
  simpanPengaturan_(p);
  folderBukti_();
  Logger.log('Setup selesai. Sheet aplikasi siap di: ' + ss.getName());
}

/* ------------------------------------------------------------------ */
/*  AKSI PUBLIK (tanpa PIN)                                            */
/* ------------------------------------------------------------------ */
const PUBLIK = {
  info: () => publikInfo_(),
  login: d => login_(d),
  daftar: d => daftarPerorangan_(d),
  daftarKolektif: d => daftarKolektif_(d),
  daftarEstafet: d => daftarEstafet_(d),
};

/* ------------------------------------------------------------------ */
/*  AKSI ADMIN (wajib token dari PIN)                                  */
/* ------------------------------------------------------------------ */
const ADMIN = {
  muat: () => ({
    keamanan: infoKeamanan_(),
    lomba: infoLomba_(),
    pengaturan: pengaturan_(),
    pendaftar: bacaPendaftar_(),
    estafet: bacaEstafet_(),
    seri: bacaSeri_(),
  }),
  pendaftar: () => bacaPendaftar_(),
  setValid: d => setValid_(d.ids || [d.id], !!d.valid),
  tambah: d => { const p = pengaturan_(); const a = bersihkanAtlet_(d, p, false); const r = tulisPendaftar_(a, ''); log_('tambah', a.nama + ' (' + a.kategori + ')'); return r; },
  ubah: d => ubahPendaftar_(d),
  hapus: d => hapusPendaftar_(d.id),
  simpanPengaturan: d => {
    if (d.baju_kloter1) tulisKloter_(d.baju_kloter1);
    const lama = pengaturan_();
    simpanPengaturan_(Object.assign({}, lama, d));
    const beda = Object.keys(d).filter(k => k !== 'baju_kloter1' && JSON.stringify(d[k]) !== JSON.stringify(lama[k]));
    if (beda.length) log_('pengaturan', 'Diubah: ' + beda.join(', '));
    // pilihan kategori/ukuran & info bayar di Google Form ikut diperbarui
    if (beda.some(k => ['kategori', 'kategori_estafet', 'ukuran', 'info_bayar', 'biaya', 'nama_acara', 'tanggal', 'lokasi'].indexOf(k) >= 0)) {
      try { aturForm_({ perbaruiPilihan: true, diam: true, hanyaOtomatis: true }); } catch (e) { log_('aturForm', 'Gagal memperbarui form: ' + e.message); }
    }
    return pengaturan_();
  },
  gantiPin: d => gantiPin_(d),
  riwayat: d => bacaLog_(d && d.n),
  estafet: () => bacaEstafet_(),
  simpanEstafet: d => { const r = simpanEstafet_(d.rows || []); log_('estafet-ubah', (d.rows || []).length + ' tim disimpan'); return r; },
  imporEstafetLama: () => { imporEstafetLama_(); log_('estafet-impor', 'Impor ulang dari tab ESTAFET lama'); return bacaEstafet_(); },
  simpanSeri: d => { const r = simpanSeri_(d); log_('seri', [d.kategori, d.jk, d.babak || 'Penyisihan'].join(' · ') + ' — ' + (d.rows || []).length + ' baris'); return r; },
  buatForm: d => buatForm_(d),
  formInfo: () => infoForm_(),
  aturForm: d => aturForm_(d),
};

/* ------------------------------------------------------------------ */
/*  AUTENTIKASI                                                        */
/* ------------------------------------------------------------------ */
function login_(d) {
  const cache = CacheService.getScriptCache();
  const gagal = Number(cache.get('gagal') || 0);
  if (gagal >= 15) throw new Error('Terlalu banyak percobaan PIN. Coba lagi 10 menit lagi.');
  const pin = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
  let baru = false;
  if (!pin) {
    // PIN pertama yang diketik panitia menjadi PIN resmi
    const p = String(d.pin || '');
    if (p.length < PIN_MIN) throw new Error('PIN panitia belum dibuat. Ketik PIN baru minimal ' + PIN_MIN + ' karakter.');
    const l = kunci_();
    try {
      const props = PropertiesService.getScriptProperties();
      if (!props.getProperty('ADMIN_PIN')) { props.setProperty('ADMIN_PIN', p); props.setProperty('PIN_DIUBAH', String(Date.now())); }
    } finally { l.releaseLock(); }
    baru = true;
  } else if (String(d.pin || '') !== pin) {
    cache.put('gagal', String(gagal + 1), 600);
    throw new Error('PIN salah.');
  }
  OLEH_ = String(d.oleh || '').trim().slice(0, 80) || 'Panitia (PIN)';
  const token = buatToken_(OLEH_);
  log_('login', baru ? 'PIN panitia dibuat' : 'Panitia masuk');
  return { token: token, pinBaru: baru };
}

/* Token sesi disimpan di cache bersama "generasi PIN": mengganti PIN menaikkan generasi,
   sehingga semua perangkat lain otomatis keluar. */
let OLEH_ = '';
function genPin_() { return PropertiesService.getScriptProperties().getProperty('PIN_VER') || '1'; }
function buatToken_(oleh) {
  const token = Utilities.getUuid();
  CacheService.getScriptCache().put('t_' + token, JSON.stringify({ g: genPin_(), o: oleh }), 21600);
  return token;
}

function cekToken_(token) {
  const cache = CacheService.getScriptCache();
  const v = token && cache.get('t_' + token);
  if (!v) throw new Error('SESI_HABIS');
  let t;
  try { t = JSON.parse(v); } catch (e) { t = { g: '1', o: '' }; }   // token lama (sebelum pembaruan)
  if (typeof t !== 'object' || !t || String(t.g) !== genPin_()) { cache.remove('t_' + token); throw new Error('SESI_HABIS'); }
  OLEH_ = t.o || 'Panitia (PIN)';
  cache.put('t_' + token, v, 21600);
}

function gantiPin_(d) {
  const pin = String(d.pin || '');
  if (pin.length < PIN_MIN) throw new Error('PIN minimal ' + PIN_MIN + ' karakter.');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.indexOf(pin) >= 0 || '9876543210'.indexOf(pin) >= 0) throw new Error('PIN terlalu mudah ditebak (angka sama / berurutan).');
  const props = PropertiesService.getScriptProperties();
  props.setProperty('ADMIN_PIN', pin);
  props.setProperty('PIN_DIUBAH', String(Date.now()));
  props.setProperty('PIN_VER', String(Number(genPin_()) + 1));
  log_('ganti PIN', 'PIN panitia diganti; semua perangkat lain dikeluarkan');
  return { token: buatToken_(OLEH_) };   // perangkat yang mengganti tetap masuk
}

function infoLomba_() { return { kode: kodeLomba_(), linkDaftar: linkDaftar_() }; }

function infoKeamanan_() {
  const t = Number(PropertiesService.getScriptProperties().getProperty('PIN_DIUBAH') || 0);
  const umur = t ? Math.floor((Date.now() - t) / 864e5) : null;
  return { pinDiubah: t || null, pinUmurHari: umur, pinPerluGanti: umur == null || umur > 60, lisensi: lisensi_() };
}

/* ------------------------------------------------------------------ */
/*  LISENSI / MASA AKTIF                                               */
/* ------------------------------------------------------------------ */
function kodeLomba_() { return PropertiesService.getScriptProperties().getProperty('KODE_LOMBA') || ''; }

function lisensi_(paksa) {
  const kode = kodeLomba_();
  if (!kode) return { ok: true, kode: '', bebas: true };
  const cache = CacheService.getScriptCache();
  if (!paksa) { const c = cache.get('lisensi'); if (c) return JSON.parse(c); }
  const props = PropertiesService.getScriptProperties();
  let h, simpan = 600;
  try {
    const r = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + FB_PROJECT + '/databases/(default)/documents/bsr_lomba/' +
      encodeURIComponent(kode) + '?key=' + FB_KEY, { muteHttpExceptions: true });
    const code = r.getResponseCode();
    if (code === 404) h = { ok: false, kode: kode, alasan: 'tidak-terdaftar' };
    else if (code === 200) {
      const f = JSON.parse(r.getContentText()).fields || {};
      const num = x => x ? Number(x.integerValue || x.doubleValue || 0) : 0;
      const sampai = num(f.sampai) || null;
      const aktif = !(f.aktif && f.aktif.booleanValue === false);
      h = { ok: aktif && (!sampai || sampai > Date.now()), kode: kode, sampai: sampai, nama: (f.nama && f.nama.stringValue) || '', alasan: !aktif ? 'dinonaktifkan' : (sampai && sampai <= Date.now()) ? 'habis' : '' };
    } else throw new Error('HTTP ' + code);
    props.setProperty('LISENSI_TERAKHIR', JSON.stringify(h));
  } catch (e) {
    // daftar akun tidak terjangkau sesaat: pakai hasil terakhir, tanggal habis tetap berlaku
    simpan = 120;
    const last = JSON.parse(props.getProperty('LISENSI_TERAKHIR') || 'null');
    h = last ? Object.assign({}, last, { ok: last.ok && (!last.sampai || last.sampai > Date.now()), alasan: last.sampai && last.sampai <= Date.now() ? 'habis' : last.alasan })
      : { ok: true, kode: kode, sementara: true };
  }
  cache.put('lisensi', JSON.stringify(h), simpan);
  return h;
}

function cekLisensi_() {
  const l = lisensi_();
  if (l.ok) return l;
  const M = {
    habis: 'Masa aktif sistem lomba ini sudah habis.',
    dinonaktifkan: 'Sistem lomba ini sedang dinonaktifkan.',
    'tidak-terdaftar': 'Sistem lomba ini belum/tidak lagi terdaftar aktif.',
  };
  throw new Error((M[l.alasan] || 'Sistem lomba ini tidak aktif.') + ' Hubungi admin Benteng Spirit Run (WhatsApp ' + WA_PEMILIK + ') untuk memperpanjang.');
}

/* ------------------------------------------------------------------ */
/*  MENU SPREADSHEET (dipakai pemilik saat menyiapkan salinan pembeli)  */
/* ------------------------------------------------------------------ */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Benteng Spirit Run')
    .addItem('Siapkan untuk lomba baru…', 'menuSiapkanLomba')
    .addItem('Cek masa aktif', 'menuCekLisensi')
    .addItem('Buat ulang Google Form yang hilang', 'menuBangunForm')
    .addSeparator()
    .addItem('Setup ulang sheet aplikasi', 'setupAplikasiWeb')
    .addToUi();
}

function menuSiapkanLomba() {
  const ui = SpreadsheetApp.getUi();
  if (bacaPendaftar_().length) {
    ui.alert('Dibatalkan', 'Spreadsheet ini masih berisi data pendaftar. Siapkan lomba baru hanya dari SALINAN TEMPLAT KOSONG, jangan dari spreadsheet lomba yang berisi data atlet.', ui.ButtonSet.OK);
    return;
  }
  const r = ui.prompt('Siapkan untuk lomba baru', 'Tempel KODE LOMBA dari halaman panduan di web (contoh: cikokol-fun-run-2027):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const kode = String(r.getResponseText() || '').trim().toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(kode)) { ui.alert('Kode lomba tidak valid. Salin persis dari halaman panduan di web.'); return; }
  const props = PropertiesService.getScriptProperties();
  ['ADMIN_PIN', 'PIN_VER', 'PIN_DIUBAH', 'LISENSI_TERAKHIR', 'FORM_AUTO'].forEach(k => props.deleteProperty(k));
  Object.keys(props.getProperties()).filter(k => /^EST_/.test(k)).forEach(k => props.deleteProperty(k));
  props.setProperty('KODE_LOMBA', kode);
  CacheService.getScriptCache().remove('lisensi');
  // kosongkan sisa data aplikasi dari templat (pengaturan tetap, bisa diubah pembeli di panel)
  [APP.set, APP.est, APP.seri, APP.log].forEach(n => { const sh = ss_().getSheetByName(n); if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent(); });
  props.deleteProperty('FOLDER_BUKTI');
  const l = lisensi_(true);
  setupAplikasiWeb();
  log_('siapkan', 'Diikat ke kode lomba ' + kode);
  SpreadsheetApp.getActive().toast('Membuat Google Form pendaftaran & estafet… (±1 menit)', 'Benteng Spirit Run', 60);
  let form = '';
  try { bangunLomba_(); form = 'Google Form pendaftaran perorangan & estafet sudah dibuat dan tersambung (lihat tab PANDUAN).\n\n'; }
  catch (e) { form = 'Google Form belum berhasil dibuat (' + e.message + '). Jalankan menu "Buat ulang Google Form" nanti.\n\n'; }
  ui.alert('Siap untuk "' + kode + '"',
    'Mesin diikat ke kode lomba ini dan PIN lama dihapus.\n' + form +
    'Status masa aktif: ' + teksLisensi_(l) + '\n\n' +
    'Langkah berikutnya:\n1. Terapkan › Deployment baru › Aplikasi web (Jalankan sebagai: Saya, Akses: Siapa saja).\n' +
    '2. Salin URL /exec, kembali ke halaman panduan di web, lalu tempel di langkah 5 "Hubungkan ke panel".', ui.ButtonSet.OK);
}

function menuBangunForm() {
  const ui = SpreadsheetApp.getUi();
  SpreadsheetApp.getActive().toast('Memeriksa Google Form… (±1 menit)', 'Benteng Spirit Run', 60);
  const r = bangunLomba_();
  ui.alert('Google Form', (r.daftar || r.estafet ? 'Form yang hilang sudah dibuat ulang.' : 'Semua form sudah ada.') + ' Tautannya ada di tab PANDUAN.', ui.ButtonSet.OK);
}

function menuCekLisensi() {
  const l = lisensi_(true);
  SpreadsheetApp.getUi().alert('Masa aktif', (l.kode ? 'Kode lomba: ' + l.kode + '\n' : 'Tanpa kode lomba (lomba milik pemilik, tanpa batas).\n') + teksLisensi_(l), SpreadsheetApp.getUi().ButtonSet.OK);
}

function teksLisensi_(l) {
  if (l.bebas) return 'Tanpa batas.';
  if (l.ok) return 'AKTIF' + (l.sampai ? ' sampai ' + Utilities.formatDate(new Date(l.sampai), tz_(), 'd MMM yyyy') : ' tanpa batas') + (l.sementara ? ' (sementara, daftar akun tidak terjangkau)' : '') + '.';
  return { habis: 'HABIS', dinonaktifkan: 'NONAKTIF', 'tidak-terdaftar': 'BELUM TERDAFTAR — simpan dulu nama lomba di halaman panduan web, lalu cek lagi.' }[l.alasan] || 'TIDAK AKTIF';
}

/* ------------------------------------------------------------------ */
/*  UTILITAS SHEET                                                     */
/* ------------------------------------------------------------------ */
function ss_() {
  // Script ini ditempel lewat Ekstensi → Apps Script di spreadsheet lomba (container-bound),
  // jadi spreadsheet dikenali otomatis tanpa menulis ID di kode.
  const aktif = SpreadsheetApp.getActiveSpreadsheet();
  if (aktif) return aktif;
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  if (!id) throw new Error('Spreadsheet tidak dikenali. Jalankan setupAplikasiWeb() dari editor Apps Script spreadsheet lomba.');
  return SpreadsheetApp.openById(id);
}

function sheet_(nama, header) {
  const ss = ss_();
  let sh = ss.getSheetByName(nama);
  if (!sh) {
    sh = ss.insertSheet(nama);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold')
      .setBackground('#0f6b3a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function sheetLog_() {
  const sh = sheet_(APP.log, KOLOM_LOG);
  if (!sh.getRange(1, 4).getValue()) sh.getRange(1, 4).setValue('Oleh').setFontWeight('bold').setBackground('#0f6b3a').setFontColor('#ffffff');
  return sh;
}

function log_(aksi, ket) {
  try { sheetLog_().appendRow([new Date(), aksi, String(ket == null ? '' : ket).slice(0, 500), OLEH_ || 'Publik (halaman daftar)']); } catch (e) { }
}

function bacaLog_(n) {
  const sh = sheetLog_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  const jml = Math.min(Math.max(Number(n) || 300, 1), 1000, last - 1);
  return sh.getRange(last - jml + 1, 1, jml, 4).getValues().reverse()
    .map(r => ({ waktu: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), aksi: String(r[1]), ket: String(r[2]), oleh: String(r[3] || '') }));
}

let TZ_ = null;
function tz_() {
  if (TZ_) return TZ_;
  let t = '';
  try { t = ss_().getSpreadsheetTimeZone(); } catch (e) { }
  if (!t) { try { t = Session.getScriptTimeZone(); } catch (e) { } }
  TZ_ = t || 'Asia/Jakarta';
  return TZ_;
}

function tgl_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  return v == null ? '' : String(v).trim();
}

function teks_(v) {
  if (v == null) return '';
  if (typeof v === 'number') return String(Math.round(v) === v ? v : v).replace(/\.0+$/, '');
  return String(v).trim();
}

function kunci_(lock) {
  const l = LockService.getScriptLock();
  l.waitLock(30000);
  return l;
}

/* ------------------------------------------------------------------ */
/*  PENGATURAN                                                         */
/* ------------------------------------------------------------------ */
function pengaturanAwal_() {
  const pembeli = !!kodeLomba_();
  let namaLomba = '';
  if (pembeli) { try { namaLomba = lisensi_().nama || ''; } catch (e) { } }
  return {
    nama_acara: pembeli ? (namaLomba || 'Lomba Atletik').toUpperCase() : 'BENTENG SPIRIT RUN 2026',
    penyelenggara: pembeli ? '' : 'Pengurus Cabang PASI Kota Tangerang',
    tanggal: pembeli ? '' : 'Sabtu, 12 Desember 2026',
    lokasi: pembeli ? '' : 'Lapangan Ahmad Yani, Kota Tangerang',
    ketua_panitia: '',
    referee: '',
    biaya: pembeli ? 100000 : 160000,
    info_bayar: 'Transfer ke rekening panitia (isi di Pengaturan).',
    pendaftaran_buka: true,
    lintasan_penyisihan: 6,
    lintasan_final: 8,
    tim_estafet_per_seri: 4,
    sheet_pendaftaran: [SHEET_DAFTAR],
    sheet_estafet_form: [],
    kategori: kategoriDariRef_(),
    kategori_estafet: [
      { nama: 'SD Putra', awal: 910, akhir: 923, warna: 'Merah' },
      { nama: 'SD Putri', awal: 924, akhir: 934, warna: 'Merah' },
      { nama: 'SMP Putra', awal: 935, akhir: 967, warna: 'Biru' },
      { nama: 'SMP Putri', awal: 968, akhir: 975, warna: 'Biru' },
      { nama: 'SMA Putra', awal: 976, akhir: 994, warna: 'Abu-abu' },
      { nama: 'SMA Putri', awal: 995, akhir: 997, warna: 'Abu-abu' },
    ],
    ukuran: ['XXS Anak', 'S Kids', 'M Kids', 'L Kids', 'XL Kids', 'XL2 Kids', 'XXL Kids',
      'Dewasa - XS', 'Dewasa - S', 'Dewasa - M', 'Dewasa - L', 'Dewasa - XL', 'Dewasa - XXL'],
    baju_kloter1: {},
  };
}

function kategoriDariRef_() {
  const bawaan = [
    ['TK - 30M', 1, 120, 'Kuning'], ['Kelas 1-2 - 60M', 121, 256, 'Merah'], ['Kelas 3-4 - 60M', 257, 415, 'Merah'],
    ['Kelas 5-6 - 60M', 416, 591, 'Merah'], ['SD - 800M', 592, 621, 'Merah'], ['SMP - 80M', 622, 763, 'Biru'],
    ['SMP - 800M', 764, 805, 'Biru'], ['SMA - 100M', 806, 887, 'Abu-abu'], ['SMA - 800M', 888, 909, 'Abu-abu'],
  ];
  try {
    const sh = ss_().getSheetByName(SHEET_REF);
    if (sh) {
      const v = sh.getRange(5, 1, 9, 7).getValues().filter(r => r[0] && Number(r[1]) >= 0 && Number(r[2]) > 0);
      if (v.length >= 5) return v.map(r => ({ nama: String(r[0]).trim(), awal: Number(r[1]), akhir: Number(r[2]), warna: String(r[4] || ''), ket: String(r[6] || '') }));
    }
  } catch (e) { }
  return bawaan.map(r => ({ nama: r[0], awal: r[1], akhir: r[2], warna: r[3], ket: '' }));
}

function pengaturan_() {
  const p = pengaturanAwal_();
  const sh = ss_().getSheetByName(APP.set);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => {
      if (!r[0]) return;
      try { p[r[0]] = JSON.parse(r[1]); } catch (e) { p[r[0]] = r[1]; }
    });
  }
  const k = bacaKloter_();
  if (k) p.baju_kloter1 = k;
  return p;
}

/* Kloter cetak baju: dibaca & ditulis langsung di tab DATA BAJU ATLET (kolom "KLOTER 1 (SUDAH DICETAK)") */
function lokasiKloter_() {
  const sh = ss_().getSheetByName(SHEET_BAJU);
  if (!sh) return null;
  const v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 40), Math.min(sh.getLastColumn(), 26)).getDisplayValues();
  for (let r = 0; r < v.length; r++) {
    const c = v[r].findIndex(x => /KLOTER 1/i.test(x));
    if (c < 0) continue;
    const lbl = v[r].findIndex(x => /UKURAN/i.test(x));
    if (lbl < 0) continue;
    const baris = [];
    for (let i = r + 1; i < v.length; i++) {
      const u = String(v[i][lbl]).trim();
      if (!u || /TOTAL/i.test(u)) break;
      baris.push({ row: i + 1, ukuran: u.toUpperCase().replace(/\s+/g, ' ') });
    }
    return { sh: sh, col: c + 1, baris: baris };
  }
  return null;
}

let KLOTER_ = undefined;
function bacaKloter_() {
  if (KLOTER_ !== undefined) return KLOTER_;
  KLOTER_ = null;
  try {
    const L = lokasiKloter_();
    if (!L || !L.baris.length) return null;
    const last = L.baris[L.baris.length - 1].row;
    const col = L.sh.getRange(1, L.col, last, 1).getValues();
    const out = {};
    L.baris.forEach(b => { out[b.ukuran] = Number(col[b.row - 1][0]) || 0; });
    KLOTER_ = out;
  } catch (e) { }
  return KLOTER_;
}

function tulisKloter_(map) {
  const L = lokasiKloter_();
  if (!L) return;
  const m = {};
  Object.keys(map).forEach(k => m[String(k).toUpperCase().replace(/\s+/g, ' ')] = Number(map[k]) || 0);
  L.baris.forEach(b => L.sh.getRange(b.row, L.col).setValue(m[b.ukuran] || 0));
  KLOTER_ = undefined;
  log_('kloter', JSON.stringify(m));
}

function simpanPengaturan_(p) {
  const sh = sheet_(APP.set, ['Kunci', 'Nilai (JSON)']);
  const rows = Object.keys(p).map(k => [k, JSON.stringify(p[k])]);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
  sh.getRange(2, 1, rows.length, 2).setValues(rows);
}

function publikInfo_() {
  const p = pengaturan_();
  const l = lisensi_();
  if (!l.ok) p.pendaftaran_buka = false;
  return {
    nama_acara: p.nama_acara, penyelenggara: p.penyelenggara, tanggal: p.tanggal, lokasi: p.lokasi,
    biaya: p.biaya, info_bayar: p.info_bayar, pendaftaran_buka: p.pendaftaran_buka,
    kategori: p.kategori.map(k => k.nama), kategori_estafet: p.kategori_estafet.map(k => k.nama), ukuran: p.ukuran,
  };
}

/* ------------------------------------------------------------------ */
/*  PENDAFTAR                                                          */
/* ------------------------------------------------------------------ */
function petaKolom_(header) {
  const h = header.map(x => String(x || '').toLowerCase().trim());
  const cari = (...kata) => h.findIndex(x => kata.some(k => x.indexOf(k) >= 0));
  return {
    ts: 0,
    nama: cari('nama atlet', 'nama lengkap'),
    klub: cari('club', 'klub', 'asal sekolah'),
    jk: cari('jenis kelamin'),
    tgl: cari('tanggal lahir'),
    kategori: cari('kategori'),
    bukti: cari('bukti'),
    ukuran: cari('ukuran'),
    telp: cari('tlp', 'telp', 'whatsapp', 'nomor hp'),
    nik: cari('nik'),
    valid: cari('validasi'),
    dada: cari('no. dada', 'nomor dada'),
  };
}

function bacaPendaftar_() {
  const p = pengaturan_();
  const ss = ss_();
  const out = [];
  (p.sheet_pendaftaran || [SHEET_DAFTAR]).forEach(nama => {
    const sh = ss.getSheetByName(nama);
    if (!sh || sh.getLastRow() < 2) return;
    const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    const k = petaKolom_(v[0]);
    if (k.nama < 0) return;
    for (let r = 1; r < v.length; r++) {
      const b = v[r];
      const nm = teks_(b[k.nama]);
      if (!nm) continue;
      out.push({
        id: nama + '!' + (r + 1),
        sheet: nama,
        ts: b[0] instanceof Date ? b[0].toISOString() : teks_(b[0]),
        nama: nm,
        klub: k.klub >= 0 ? teks_(b[k.klub]) : '',
        jk: k.jk >= 0 ? teks_(b[k.jk]) : '',
        tgl: k.tgl >= 0 ? tgl_(b[k.tgl]) : '',
        kategori: k.kategori >= 0 ? teks_(b[k.kategori]) : '',
        bukti: k.bukti >= 0 ? teks_(b[k.bukti]) : '',
        ukuran: k.ukuran >= 0 ? teks_(b[k.ukuran]) : '',
        telp: k.telp >= 0 ? teks_(b[k.telp]) : '',
        nik: k.nik >= 0 ? teks_(b[k.nik]) : '',
        valid: k.valid >= 0 ? b[k.valid] === true || String(b[k.valid]).toUpperCase() === 'TRUE' : false,
        dadaSheet: k.dada >= 0 && b[k.dada] !== '' && !isNaN(Number(b[k.dada])) ? Number(b[k.dada]) : null,
      });
    }
  });
  return out;
}

function lokasi_(id) {
  const i = String(id).lastIndexOf('!');
  const sh = ss_().getSheetByName(String(id).slice(0, i));
  const row = Number(String(id).slice(i + 1));
  if (!sh || !(row > 1)) throw new Error('Data tidak ditemukan. Muat ulang halaman.');
  const k = petaKolom_(sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]);
  return { sh: sh, row: row, k: k };
}

function setValid_(ids, valid) {
  const l = kunci_();
  try {
    ids.forEach(id => {
      const x = lokasi_(id);
      if (x.k.valid < 0) throw new Error('Kolom "Validasi Pembayaran" tidak ada di ' + x.sh.getName());
      x.sh.getRange(x.row, x.k.valid + 1).setValue(valid);
    });
    SpreadsheetApp.flush();
  } finally { l.releaseLock(); }
  log_('validasi', ids.length + ' data → ' + valid);
  return bacaPendaftar_();
}

function bersihkanAtlet_(d, p, ketat) {
  const nama = String(d.nama || '').trim().replace(/\s+/g, ' ');
  if (nama.length < 2 || nama.length > 90) throw new Error('Nama atlet wajib diisi (2–90 huruf).');
  const klub = String(d.klub || '').trim().slice(0, 120);
  if (!klub) throw new Error('Nama club / asal sekolah wajib diisi.');
  const jk = /putri/i.test(d.jk) ? 'Putri' : /putra/i.test(d.jk) ? 'Putra' : '';
  if (!jk) throw new Error('Pilih jenis kelamin.');
  const kats = (Array.isArray(d.kategori) ? d.kategori : String(d.kategori || '').split(','))
    .map(s => String(s).trim()).filter(Boolean);
  const daftarKat = p.kategori.map(k => k.nama);
  if (!kats.length) throw new Error('Pilih kategori perlombaan.');
  if (ketat && kats.some(k => daftarKat.indexOf(k) < 0)) throw new Error('Kategori tidak dikenal.');
  const telp = String(d.telp || '').replace(/[^\d+]/g, '');
  if (ketat && (telp.length < 9 || telp.length > 15)) throw new Error('Nomor telepon tidak valid.');
  const nik = String(d.nik || '').replace(/\D/g, '');
  if (ketat && nik.length !== 16) throw new Error('NIK harus 16 angka.');
  const ukuran = String(d.ukuran || '').trim();
  if (ketat && p.ukuran.indexOf(ukuran) < 0) throw new Error('Pilih ukuran baju.');
  const tgl = String(d.tgl || '').trim();
  if (ketat && !/^\d{4}-\d{2}-\d{2}$/.test(tgl)) throw new Error('Tanggal lahir tidak valid.');
  return { nama: nama, klub: klub, jk: jk, kategori: kats.join(', '), telp: telp, nik: nik, ukuran: ukuran, tgl: tgl, bukti: String(d.bukti || '') };
}

function tulisPendaftar_(a, bukti) {
  const l = kunci_();
  try {
    const sh = ss_().getSheetByName(SHEET_DAFTAR);
    const lebar = sh.getLastColumn();
    const k = petaKolom_(sh.getRange(1, 1, 1, lebar).getValues()[0]);
    // baris kosong pertama sesudah data terakhir (kolom Timestamp & Nama)
    const n = Math.max(sh.getLastRow(), 2);
    const a1 = sh.getRange(1, 1, n, Math.max(k.nama + 1, 2)).getValues();
    let akhir = 1;
    for (let i = a1.length - 1; i >= 0; i--) { if (a1[i][0] !== '' || a1[i][k.nama] !== '') { akhir = i + 1; break; } }
    const row = akhir + 1;
    const set = (idx, val) => { if (idx >= 0) sh.getRange(row, idx + 1).setValue(val); };
    set(0, new Date());
    set(k.nama, a.nama);
    set(k.klub, a.klub);
    set(k.jk, a.jk);
    if (k.tgl >= 0 && a.tgl) { const t = a.tgl.split('-'); set(k.tgl, new Date(Number(t[0]), Number(t[1]) - 1, Number(t[2]))); }
    set(k.kategori, a.kategori);
    set(k.bukti, bukti || a.bukti || '');
    set(k.ukuran, a.ukuran);
    if (k.telp >= 0) sh.getRange(row, k.telp + 1).setNumberFormat('@').setValue(a.telp);
    if (k.nik >= 0) sh.getRange(row, k.nik + 1).setNumberFormat('@').setValue(a.nik);
    if (k.valid >= 0) {
      const c = sh.getRange(row, k.valid + 1);
      if (!c.getDataValidation()) c.insertCheckboxes();
      c.setValue(false);
    }
    if (k.dada >= 0 && row > 2) {
      const c = sh.getRange(row, k.dada + 1);
      const atas = sh.getRange(row - 1, k.dada + 1);
      if (!c.getFormula() && atas.getFormula()) atas.copyTo(c, SpreadsheetApp.CopyPasteType.PASTE_FORMULA, false);
    }
    SpreadsheetApp.flush();
    return { id: SHEET_DAFTAR + '!' + row };
  } finally { l.releaseLock(); }
}

function ubahPendaftar_(d) {
  const p = pengaturan_();
  const a = bersihkanAtlet_(d, p, false);
  const l = kunci_();
  try {
    const x = lokasi_(d.id);
    const set = (idx, val) => { if (idx >= 0) x.sh.getRange(x.row, idx + 1).setValue(val); };
    set(x.k.nama, a.nama); set(x.k.klub, a.klub); set(x.k.jk, a.jk); set(x.k.kategori, a.kategori); set(x.k.ukuran, a.ukuran);
    if (x.k.tgl >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(a.tgl)) { const t = a.tgl.split('-'); set(x.k.tgl, new Date(+t[0], +t[1] - 1, +t[2])); }
    if (x.k.telp >= 0) x.sh.getRange(x.row, x.k.telp + 1).setNumberFormat('@').setValue(a.telp);
    if (x.k.nik >= 0) x.sh.getRange(x.row, x.k.nik + 1).setNumberFormat('@').setValue(a.nik);
    if (d.bukti !== undefined) set(x.k.bukti, String(d.bukti));
    SpreadsheetApp.flush();
  } finally { l.releaseLock(); }
  log_('ubah', d.id + ' ' + a.nama);
  return bacaPendaftar_();
}

function hapusPendaftar_(id) {
  const l = kunci_();
  try {
    const x = lokasi_(id);
    const nama = x.k.nama >= 0 ? x.sh.getRange(x.row, x.k.nama + 1).getValue() : '';
    x.sh.deleteRow(x.row);
    log_('hapus', id + ' ' + nama);
  } finally { l.releaseLock(); }
  return bacaPendaftar_();
}

/* ------------------------------------------------------------------ */
/*  PENDAFTARAN PUBLIK                                                 */
/* ------------------------------------------------------------------ */
function folderBukti_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FOLDER_BUKTI');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  const f = DriveApp.createFolder('Bukti Pembayaran - ' + pengaturan_().nama_acara);
  props.setProperty('FOLDER_BUKTI', f.getId());
  return f;
}

function simpanBukti_(b, label) {
  if (!b || !b.base64) throw new Error('Unggah bukti pembayaran (foto/PDF).');
  const mime = String(b.mime || '');
  if (MIME_BUKTI.indexOf(mime) < 0) throw new Error('Bukti harus berupa foto (JPG/PNG/WEBP) atau PDF.');
  const bytes = Utilities.base64Decode(String(b.base64));
  if (bytes.length > 5 * 1024 * 1024) throw new Error('Ukuran bukti maksimal 5 MB.');
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[mime];
  const nama = (label || 'bukti').replace(/[^\w\- ]+/g, '').slice(0, 60) + ' - ' +
    Utilities.formatDate(new Date(), tz_(), 'yyyyMMdd-HHmmss') + '.' + ext;
  const f = folderBukti_().createFile(Utilities.newBlob(bytes, mime, nama));
  return 'https://drive.google.com/open?id=' + f.getId();
}

function cekBuka_() {
  const p = pengaturan_();
  if (!p.pendaftaran_buka) throw new Error('Pendaftaran sudah ditutup panitia.');
  return p;
}

function daftarPerorangan_(d) {
  const p = cekBuka_();
  const a = bersihkanAtlet_(d, p, true);
  const link = simpanBukti_(d.bukti, a.nama);
  tulisPendaftar_(a, link);
  log_('daftar', a.nama + ' (' + a.kategori + ')');
  return { nama: a.nama, kategori: a.kategori };
}

function daftarKolektif_(d) {
  const p = cekBuka_();
  const klub = String(d.klub || '').trim();
  if (!klub) throw new Error('Nama club / sekolah wajib diisi.');
  const list = (d.atlet || []).filter(x => x && String(x.nama || '').trim());
  if (!list.length) throw new Error('Isi minimal satu atlet.');
  if (list.length > 80) throw new Error('Maksimal 80 atlet sekali kirim.');
  const bersih = list.map((x, i) => {
    try { return bersihkanAtlet_(Object.assign({}, x, { klub: klub }), p, true); }
    catch (e) { throw new Error('Baris ' + (i + 1) + ': ' + e.message); }
  });
  const link = simpanBukti_(d.bukti, 'Kolektif ' + klub);
  bersih.forEach(a => tulisPendaftar_(a, link));
  const slot = bersih.reduce((s, a) => s + a.kategori.split(',').length, 0);
  log_('kolektif', klub + ' — ' + bersih.length + ' atlet; official ' + String(d.official || '') + ' ' + String(d.wa || ''));
  return { jumlah: bersih.length, slot: slot, biaya: slot * Number(p.biaya || 0) };
}

function daftarEstafet_(d) {
  const p = cekBuka_();
  const kat = String(d.kategori || '');
  if (p.kategori_estafet.map(k => k.nama).indexOf(kat) < 0) throw new Error('Pilih kategori estafet.');
  const pel = (d.pelari || []).map(x => String(x || '').trim().slice(0, 90));
  if (pel.slice(0, 4).some(x => !x)) throw new Error('Isi nama keempat pelari.');
  if (!String(d.klub || '').trim()) throw new Error('Nama sekolah / klub wajib diisi.');
  const l = kunci_();
  try {
    const sh = sheet_(APP.est, KOLOM_EST);
    const row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, KOLOM_EST.length).setNumberFormat('@').setValues([[
      Utilities.getUuid().slice(0, 8), kat, String(d.klub).trim().slice(0, 120), String(d.tim || d.klub).trim().slice(0, 120),
      pel[0], pel[1], pel[2], pel[3], pel[4] || '', String(d.pelatih || '').slice(0, 90), String(d.wa || '').replace(/[^\d+]/g, ''),
      '', '', '', '', '', false, 'Web', new Date().toISOString()]]);
  } finally { l.releaseLock(); }
  log_('estafet', d.klub + ' — ' + kat);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/*  ESTAFET                                                            */
/* ------------------------------------------------------------------ */
function bacaEstafet_() {
  sinkronFormEstafet_();
  const sh = sheet_(APP.est, KOLOM_EST);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, KOLOM_EST.length).getValues().filter(r => r[1] || r[2]).map(r => ({
    id: teks_(r[0]), kategori: teks_(r[1]), klub: teks_(r[2]), tim: teks_(r[3]),
    pelari: [teks_(r[4]), teks_(r[5]), teks_(r[6]), teks_(r[7]), teks_(r[8])],
    pelatih: teks_(r[9]), wa: teks_(r[10]),
    dada: [teks_(r[11]), teks_(r[12]), teks_(r[13]), teks_(r[14]), teks_(r[15])],
    valid: r[16] === true || String(r[16]).toUpperCase() === 'TRUE', sumber: teks_(r[17]),
    ts: r[18] instanceof Date ? r[18].toISOString() : teks_(r[18]),
  }));
}

function simpanEstafet_(rows) {
  const l = kunci_();
  try {
    const sh = sheet_(APP.est, KOLOM_EST);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, KOLOM_EST.length).clearContent();
    if (rows.length) {
      const v = rows.map(t => [t.id || Utilities.getUuid().slice(0, 8), t.kategori, t.klub, t.tim]
        .concat((t.pelari || []).concat(['', '', '', '', '']).slice(0, 5))
        .concat([t.pelatih || '', t.wa || ''])
        .concat((t.dada || []).concat(['', '', '', '', '']).slice(0, 5))
        .concat([!!t.valid, t.sumber || '', t.ts || '']));
      sh.getRange(2, 1, v.length, KOLOM_EST.length).setNumberFormat('@').setValues(v);
    }
  } finally { l.releaseLock(); }
  return bacaEstafet_();
}

function imporEstafetLama_() {
  const sh = ss_().getSheetByName(SHEET_ESTAFET_LAMA);
  if (!sh) return;
  const v = sh.getRange(8, 2, Math.max(sh.getLastRow() - 7, 1), 16).getValues();
  const rows = [];
  v.forEach(r => {
    if (!r[1] || !r[3]) return; // C kosong / E kosong
    if (String(r[1]).toLowerCase().indexOf('nama sekolah') >= 0) return;
    rows.push({
      kategori: String(r[3]).trim(), klub: teks_(r[1]), tim: teks_(r[2]) || teks_(r[1]),
      pelari: [teks_(r[4]), teks_(r[5]), teks_(r[6]), teks_(r[7]), teks_(r[8])],
      pelatih: teks_(r[9]), wa: teks_(r[10]),
      dada: [teks_(r[11]), teks_(r[12]), teks_(r[13]), teks_(r[14]), teks_(r[15])],
      valid: true, sumber: 'Sheet ESTAFET', ts: '',
    });
  });
  if (rows.length) simpanEstafet_(rows);
}

function sinkronFormEstafet_() {
  const p = pengaturan_();
  const daftar = p.sheet_estafet_form || [];
  if (!daftar.length) return;
  const props = PropertiesService.getScriptProperties();
  const ss = ss_();
  daftar.forEach(nama => {
    const sh = ss.getSheetByName(nama);
    if (!sh || sh.getLastRow() < 2) return;
    const sudah = Number(props.getProperty('EST_' + nama) || 1);
    if (sh.getLastRow() <= sudah) return;
    const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(x => String(x).toLowerCase());
    const c = kata => head.findIndex(h => h.indexOf(kata) >= 0);
    const baru = sh.getRange(sudah + 1, 1, sh.getLastRow() - sudah, head.length).getValues();
    const est = sheet_(APP.est, KOLOM_EST);
    baru.forEach(r => {
      const g = i => (i >= 0 ? teks_(r[i]) : '');
      if (!g(c('sekolah')) && !g(c('pelari 1'))) return;
      est.appendRow([Utilities.getUuid().slice(0, 8), g(c('kategori')), g(c('sekolah')), g(c('nama tim')),
        g(c('pelari 1')), g(c('pelari 2')), g(c('pelari 3')), g(c('pelari 4')), g(c('cadangan')),
        g(c('pelatih')), g(c('whatsapp')), '', '', '', '', '', false, 'Google Form',
        r[0] instanceof Date ? r[0].toISOString() : '']);
    });
    props.setProperty('EST_' + nama, String(sh.getLastRow()));
  });
}

/* ------------------------------------------------------------------ */
/*  SERI, WAKTU, FINAL                                                 */
/* ------------------------------------------------------------------ */
function bacaSeri_() {
  const sh = sheet_(APP.seri, KOLOM_SERI);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, KOLOM_SERI.length).getDisplayValues().filter(r => r[0]).map(r => ({
    kategori: r[0], jk: r[1], babak: r[2], seri: Number(r[3]) || 1, lintasan: Number(r[4]) || 0,
    dada: r[5], nama: r[6], klub: r[7], waktu: r[8], ket: r[9],
  }));
}

/** d = {kategori, jk, babak, rows:[...]} → ganti semua baris untuk kunci tsb. babak kosong = semua babak */
function simpanSeri_(d) {
  const l = kunci_();
  try {
    const semua = bacaSeri_().filter(r => !(r.kategori === d.kategori && r.jk === d.jk && (!d.babak || r.babak === d.babak)));
    (d.rows || []).forEach(r => semua.push({
      kategori: d.kategori, jk: d.jk, babak: r.babak || d.babak || 'Penyisihan', seri: r.seri, lintasan: r.lintasan,
      dada: r.dada || '', nama: r.nama || '', klub: r.klub || '', waktu: r.waktu || '', ket: r.ket || '',
    }));
    const sh = sheet_(APP.seri, KOLOM_SERI);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, KOLOM_SERI.length).clearContent();
    if (semua.length) {
      sh.getRange(2, 1, semua.length, KOLOM_SERI.length).setNumberFormat('@').setValues(
        semua.map(r => [r.kategori, r.jk, r.babak, String(r.seri), String(r.lintasan), String(r.dada), r.nama, r.klub, String(r.waktu), r.ket]));
    }
  } finally { l.releaseLock(); }
  return bacaSeri_();
}

/* ------------------------------------------------------------------ */
/*  GOOGLE FORM                                                        */
/* ------------------------------------------------------------------ */
function infoForm_() {
  const ss = ss_();
  const out = { terhubung: [] };
  try {
    const url = ss.getFormUrl();
    if (url) {
      const f = FormApp.openByUrl(url);
      out.utama = { judul: f.getTitle(), editUrl: f.getEditUrl(), publikUrl: f.getPublishedUrl(), buka: f.isAcceptingResponses() };
    }
  } catch (e) { out.utamaError = String(e.message || e); }
  ss.getSheets().forEach(sh => {
    try {
      const u = sh.getFormUrl();
      if (u) {
        const f = FormApp.openByUrl(u);
        out.terhubung.push({ sheet: sh.getName(), judul: f.getTitle(), editUrl: f.getEditUrl(), publikUrl: f.getPublishedUrl(), buka: f.isAcceptingResponses(), id: f.getId() });
      }
    } catch (e) { }
  });
  return out;
}

/** Buka / tutup form & perbarui pilihan kategori + ukuran pada form yang terhubung */
function aturForm_(d) {
  const p = pengaturan_();
  const hasil = [];
  ss_().getSheets().forEach(sh => {
    let u; try { u = sh.getFormUrl(); } catch (e) { }
    if (!u) return;
    if (d.sheet && d.sheet !== sh.getName()) return;
    const f = FormApp.openByUrl(u);
    if (d.hanyaOtomatis && formOtomatis_().indexOf(f.getId()) < 0) return;
    if (d.buka !== undefined) f.setAcceptingResponses(!!d.buka);
    if (d.perbaruiPilihan) {
      if (formOtomatis_().indexOf(f.getId()) >= 0) {
        const est = sh.getName() === SHEET_EST_FORM;
        f.setTitle((est ? 'Pendaftaran Estafet ' : 'Pendaftaran ') + p.nama_acara);
        f.setDescription(deskripsiForm_(p, est));
      }
      f.getItems(FormApp.ItemType.SECTION_HEADER).forEach(it => {
        if (/pembayaran/i.test(it.getTitle())) it.asSectionHeaderItem().setHelpText(teksBayar_(p));
      });
      f.getItems().forEach(it => {
        const t = it.getTitle().toLowerCase();
        const pilihan = t.indexOf('kategori estafet') >= 0 ? p.kategori_estafet.map(k => k.nama)
          : t.indexOf('kategori') >= 0 ? p.kategori.map(k => k.nama)
            : t.indexOf('ukuran') >= 0 ? p.ukuran : null;
        if (!pilihan) return;
        const tipe = it.getType();
        if (tipe === FormApp.ItemType.MULTIPLE_CHOICE) it.asMultipleChoiceItem().setChoiceValues(pilihan);
        else if (tipe === FormApp.ItemType.CHECKBOX) it.asCheckboxItem().setChoiceValues(pilihan);
        else if (tipe === FormApp.ItemType.LIST) it.asListItem().setChoiceValues(pilihan);
      });
    }
    hasil.push(sh.getName());
  });
  if (!d.diam) log_('aturForm', JSON.stringify(d));
  return infoForm_();
}

function formOtomatis_() { return JSON.parse(PropertiesService.getScriptProperties().getProperty('FORM_AUTO') || '[]'); }
function teksBayar_(p) {
  return String(p.info_bayar || '') + '\nBiaya: Rp ' + Number(p.biaya || 0).toLocaleString('id-ID') + ' per kategori.' +
    '\nSetelah transfer, unggah bukti pembayaran (bila ada pertanyaan unggah) atau kirim ke panitia.';
}
function deskripsiForm_(p, est) {
  return [p.nama_acara, [p.tanggal, p.lokasi].filter(Boolean).join(' — '), p.penyelenggara ? 'Penyelenggara: ' + p.penyelenggara : '',
    est ? 'Satu formulir untuk satu tim estafet (4 pelari + 1 cadangan).' : 'Satu formulir untuk satu atlet. Boleh memilih lebih dari satu kategori.',
    'Pendaftaran juga bisa lewat web (bisa unggah bukti bayar & daftar kolektif): ' + linkDaftar_()].filter(Boolean).join('\n');
}
function linkDaftar_() { const k = kodeLomba_(); return WEB_URL + 'daftar.html' + (k ? '?lomba=' + k : ''); }

/**
 * d = {jenis:'perorangan'|'estafet', judul, deskripsi, multiKategori, kategori:[], ukuran:[]}
 * Form baru otomatis tersambung ke spreadsheet ini (tab baru) dan langsung terbaca web.
 */
function buatForm_(d) {
  const p = pengaturan_();
  const judul = String(d.judul || ('Pendaftaran ' + p.nama_acara)).slice(0, 120);
  const form = FormApp.create(judul);
  form.setDescription(String(d.deskripsi || deskripsiForm_(p, d.jenis === 'estafet')));
  form.setCollectEmail(false);
  form.setProgressBar(false);
  form.setConfirmationMessage('Terima kasih! Pendaftaran sudah kami terima. Panitia akan memvalidasi pembayaran dan mengumumkan nomor dada.');

  const wajib = (it) => it.setRequired(true);
  if (d.jenis === 'estafet') {
    wajib(form.addTextItem().setTitle('Nama Sekolah / Klub'));
    wajib(form.addTextItem().setTitle('Nama Tim / Regu'));
    wajib(form.addMultipleChoiceItem().setTitle('Kategori Estafet').setChoiceValues(d.kategori && d.kategori.length ? d.kategori : p.kategori_estafet.map(k => k.nama)));
    [1, 2, 3, 4].forEach(i => wajib(form.addTextItem().setTitle('Pelari ' + i)));
    form.addTextItem().setTitle('Pelari Cadangan');
    wajib(form.addTextItem().setTitle('Nama Pelatih / Official'));
    wajib(form.addTextItem().setTitle('No. Kontak / WhatsApp').setValidation(
      FormApp.createTextValidation().setHelpText('Isi angka saja, 9–15 digit.').requireTextMatchesPattern('^[0-9+ -]{9,18}$').build()));
  } else {
    wajib(form.addTextItem().setTitle('Nama Atlet').setHelpText('Tulis nama lengkap sesuai akta/KK.'));
    wajib(form.addTextItem().setTitle('Nama Club / Asal Sekolah'));
    wajib(form.addMultipleChoiceItem().setTitle('Jenis Kelamin').setChoiceValues(['Putra', 'Putri']));
    wajib(form.addDateItem().setTitle('Tanggal Lahir'));
    const kats = d.kategori && d.kategori.length ? d.kategori : p.kategori.map(k => k.nama);
    if (d.multiKategori) wajib(form.addCheckboxItem().setTitle('Kategori Perlombaan').setChoiceValues(kats));
    else wajib(form.addMultipleChoiceItem().setTitle('Kategori Perlombaan').setChoiceValues(kats));
    form.addSectionHeaderItem().setTitle('Pembayaran').setHelpText(teksBayar_(p));
    wajib(form.addListItem().setTitle('Ukuran Baju/Jersey').setChoiceValues(d.ukuran && d.ukuran.length ? d.ukuran : p.ukuran));
    wajib(form.addTextItem().setTitle('Nomor Tlp Aktif').setValidation(
      FormApp.createTextValidation().setHelpText('Isi angka saja, 9–15 digit.').requireTextMatchesPattern('^[0-9+]{9,15}$').build()));
    wajib(form.addTextItem().setTitle('Masukan NIK').setValidation(
      FormApp.createTextValidation().setHelpText('NIK harus 16 angka.').requireTextMatchesPattern('^[0-9]{16}$').build()));
  }

  const ss = ss_();
  const sebelum = ss.getSheets().map(s => s.getSheetId());
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  // tab jawaban dibuat Google beberapa detik kemudian
  let baru = null;
  for (let i = 0; i < 8 && !baru; i++) {
    SpreadsheetApp.flush();
    Utilities.sleep(1500);
    baru = SpreadsheetApp.openById(ss.getId()).getSheets().filter(s => sebelum.indexOf(s.getSheetId()) < 0)[0];
  }
  let namaSheet = '';
  if (baru) {
    namaSheet = d.namaSheet || ((d.jenis === 'estafet' ? 'Form Estafet ' : 'Form Daftar ') + Utilities.formatDate(new Date(), tz_(), 'dd-MM HHmm'));
    try { baru.setName(namaSheet); } catch (e) { namaSheet = baru.getName(); }
    if (d.jenis !== 'estafet') {
      // kolom tambahan agar sama dengan Form Responses 1
      const lebar = baru.getLastColumn();
      baru.getRange(1, lebar + 1, 1, 2).setValues([['Validasi Pembayaran', 'No. Dada']]);
      baru.getRange(2, lebar + 1, 1000, 1).insertCheckboxes();
    }
  }
  const p2 = pengaturan_();
  const tambah = (arr, x) => (arr || []).indexOf(x) >= 0 ? arr : (arr || []).concat([x]);
  if (namaSheet) {
    if (d.jenis === 'estafet') p2.sheet_estafet_form = tambah(p2.sheet_estafet_form, namaSheet);
    else p2.sheet_pendaftaran = tambah(d.namaSheet === SHEET_DAFTAR ? [] : (p2.sheet_pendaftaran || [SHEET_DAFTAR]), namaSheet);
    simpanPengaturan_(p2);
  }
  if (d.otomatis) PropertiesService.getScriptProperties().setProperty('FORM_AUTO', JSON.stringify(formOtomatis_().concat([form.getId()])));
  log_('buatForm', judul + ' → ' + namaSheet);
  return { judul: judul, editUrl: form.getEditUrl(), publikUrl: form.getPublishedUrl(), sheet: namaSheet, form: d.otomatis ? null : infoForm_() };
}

/* ------------------------------------------------------------------ */
/*  PEMBANGUN LOMBA BARU: Google Form + tab jawaban + panduan         */
/* ------------------------------------------------------------------ */
function adaForm_(nama) {
  const sh = ss_().getSheetByName(nama);
  if (!sh) return false;
  try { return !!sh.getFormUrl(); } catch (e) { return false; }
}

function bangunLomba_() {
  const ss = ss_();
  const hasil = {};
  // tab bawaan kosong / tab jawaban lama tanpa form: hapus agar nama bisa dipakai form baru
  [SHEET_DAFTAR, SHEET_EST_FORM].forEach(n => {
    const sh = ss.getSheetByName(n);
    if (sh && !adaForm_(n) && sh.getLastRow() <= 1 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
  if (!adaForm_(SHEET_DAFTAR)) {
    const r = buatForm_({ jenis: 'perorangan', multiKategori: true, namaSheet: SHEET_DAFTAR, otomatis: true });
    hasil.daftar = r;
    const sh = ss_().getSheetByName(SHEET_DAFTAR);
    if (sh) {
      sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#0f6b3a').setFontColor('#ffffff');
      sh.setFrozenRows(1);
    }
  }
  if (!adaForm_(SHEET_EST_FORM)) hasil.estafet = buatForm_({ jenis: 'estafet', namaSheet: SHEET_EST_FORM, otomatis: true });
  // buang lembar kosong bawaan (Sheet1 / Lembar1)
  ss_().getSheets().forEach(sh => {
    if (/^(Sheet|Lembar|Sheet )\d+$/.test(sh.getName()) && sh.getLastRow() === 0 && ss_().getSheets().length > 1) ss_().deleteSheet(sh);
  });
  tulisPanduan_();
  return hasil;
}

function tulisPanduan_() {
  const ss = ss_();
  let sh = ss.getSheetByName(SHEET_PANDUAN);
  if (!sh) sh = ss.insertSheet(SHEET_PANDUAN, 0);
  sh.clear();
  const f = infoForm_().terhubung;
  const link = n => { const x = f.filter(t => t.sheet === n)[0]; return x || {}; };
  const d = link(SHEET_DAFTAR), e = link(SHEET_EST_FORM);
  const rows = [
    ['PANDUAN SISTEM PERLOMBAAN — ' + pengaturan_().nama_acara, ''],
    ['', ''],
    ['Panel panitia (kelola semua data)', WEB_URL + 'login.html'],
    ['Pendaftaran atlet lewat web (bisa unggah bukti & daftar kolektif)', linkDaftar_()],
    ['Google Form pendaftaran perorangan — tautan untuk atlet', d.publikUrl || '-'],
    ['Google Form pendaftaran perorangan — edit', d.editUrl || '-'],
    ['Google Form estafet — tautan untuk tim', e.publikUrl || '-'],
    ['Google Form estafet — edit', e.editUrl || '-'],
    ['', ''],
    ['LANGKAH AWAL', ''],
    ['1. Masuk panel → Pengaturan: isi nama acara, tanggal, lokasi, biaya, info pembayaran, kategori & rentang nomor dada, ukuran baju. Simpan.', 'Pilihan di Google Form ikut diperbarui otomatis.'],
    ['2. (Opsional) Edit Google Form perorangan → + → Upload file → judul "Bukti Pembayaran".', 'Google tidak mengizinkan pertanyaan unggah dibuat otomatis.'],
    ['3. Bagikan tautan pendaftaran web dan/atau Google Form ke peserta.', ''],
    ['4. Validasi pembayaran di menu Pendaftar & Validasi, lalu cetak nomor dada, seri, dan hasil dari panel.', ''],
    ['', ''],
    ['JANGAN', ''],
    ['• Mengubah nama tab "' + SHEET_DAFTAR + '", "' + SHEET_EST_FORM + '", atau tab yang diawali APP_.', 'Web membaca data dari tab-tab ini.'],
    ['• Mengubah judul pertanyaan Google Form (boleh menambah pertanyaan baru).', 'Kolom dikenali dari judul pertanyaan.'],
    ['• Menghapus kolom "Validasi Pembayaran" dan "No. Dada".', ''],
  ];
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange('A1').setFontSize(14).setFontWeight('bold');
  sh.getRange('A10').setFontWeight('bold'); sh.getRange('A16').setFontWeight('bold');
  sh.getRange('A3:A8').setFontWeight('bold');
  sh.setColumnWidth(1, 560); sh.setColumnWidth(2, 520);
  sh.getRange(1, 1, rows.length, 2).setWrap(true).setVerticalAlignment('top');
  ss.setActiveSheet(sh);
}
