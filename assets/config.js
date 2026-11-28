/* Alamat mesin Apps Script (URL berakhiran /exec). Isi setelah deployment.
   Panitia juga bisa mengisinya langsung di layar masuk / menu Pengaturan. */
window.BSR_CONFIG = {
  api: 'https://script.google.com/macros/s/AKfycbyzxRlxz53zjPgAremGCRF7xJzroGAd-rZBdK721mM-AKUdNY3y5DSH_Z0L5nd4M6mw/exec',

  /* Penjualan sistem ke penyelenggara lomba lain */
  waAdmin: '6281218970872',          // WhatsApp untuk konfirmasi pembayaran (format 62…)
  // Pembayaran langsung di web lewat Midtrans (server di proyek Coach Planner, folder api/).
  // clientKey kosong = cadangan Lynk.id + konfirmasi WhatsApp.
  midtrans: { clientKey: '', production: false, api: 'https://coach-planner-alpha.vercel.app/api/bayar' },
  lynk: 'https://lynk.id/maswahid05/303m7rrvvlly',                        // link produk Lynk.id; kosong = langsung ke WhatsApp
  harga: 'Rp250.000 / lomba (aktif 3 bulan)',                       // contoh: 'Rp350.000 / lomba' (kosong = tidak ditampilkan)
  // Di Lynk.id, isi "link setelah pembelian" dengan: https://<alamat-vercel>/beli.html?sudah=1

  /* Login Google akun admin (Firebase proyek coach-planner-8a3ec, koleksi bsr_*) */
  firebase: {
    apiKey: 'AIzaSyCW1NMcaLLcvfKlJKObPoEzg3JJudhm8LQ',
    authDomain: 'coach-planner-8a3ec.firebaseapp.com',
    projectId: 'coach-planner-8a3ec',
    appId: '1:639970788778:web:9ee8f819bd3ed1ac6d97d3',
  },
};
