/* Akun Google untuk admin lomba (pemilik sistem & pembeli).
   - Pemilik (super admin) = dokumen admins/{uid} di Firestore.
   - Pembeli = dokumen bsr_admins/{email}: nama lomba, alamat mesin Apps Script miliknya, masa aktif.
   Data lomba tetap di spreadsheet masing-masing; Firestore hanya menyimpan daftar akun. */
(function () {
  const BSR = (window.BSR = window.BSR || {});
  const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
  let fb = null, ready = null;

  function load() {
    if (ready) return ready;
    ready = (async () => {
      const cfg = (window.BSR_CONFIG || {}).firebase;
      if (!cfg || !cfg.apiKey) throw new Error('Login Google belum diatur.');
      const [{ initializeApp }, A, F] = await Promise.all([
        import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js')]);
      const app = initializeApp(cfg, 'bsr');
      fb = { auth: A.getAuth(app), db: F.getFirestore(app), A, F };
      A.getRedirectResult(fb.auth).catch(() => { });
      await new Promise(r => { const off = A.onAuthStateChanged(fb.auth, () => { off(); r(); }); });
      return fb;
    })();
    return ready;
  }

  const Akun = (BSR.Akun = {
    load,
    get user() { return fb && fb.auth.currentUser; },
    async masuk() {
      await load();
      const p = new fb.A.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
      try { await fb.A.signInWithPopup(fb.auth, p); }
      catch (e) {
        if (/popup-blocked|operation-not-supported/.test(e.code || '')) { await fb.A.signInWithRedirect(fb.auth, p); return null; }
        throw new Error(pesanGagal(e));
      }
      return fb.auth.currentUser;
    },
    async keluar() { await load(); await fb.A.signOut(fb.auth); },

    /* Peran akun yang sedang masuk: {jenis:'super'|'pembeli'|'tidak-aktif'|'tamu', akun?} */
    async peran() {
      await load();
      const u = fb.auth.currentUser; if (!u) return { jenis: 'tamu' };
      const { F, db } = fb;
      const sup = await F.getDoc(F.doc(db, 'admins', u.uid)).catch(() => null);
      if (sup && sup.exists()) return { jenis: 'super', user: u };
      const s = await F.getDoc(F.doc(db, 'bsr_admins', (u.email || '').toLowerCase())).catch(() => null);
      if (!s || !s.exists()) return { jenis: 'tidak-aktif', user: u };
      const a = s.data();
      if (a.aktif === false) return { jenis: 'tidak-aktif', user: u, akun: a, alasan: 'dinonaktifkan' };
      if (a.sampai && a.sampai < Date.now()) return { jenis: 'tidak-aktif', user: u, akun: a, alasan: 'habis' };
      return { jenis: 'pembeli', user: u, akun: a };
    },

    /* ---- super admin ---- */
    async daftar() {
      await load(); const { F, db } = fb;
      const qs = await F.getDocs(F.collection(db, 'bsr_admins'));
      return qs.docs.map(d => d.data()).sort((a, b) => (b.dibuat || 0) - (a.dibuat || 0));
    },
    async simpan(a) {
      await load(); const { F, db } = fb;
      a.email = String(a.email || '').trim().toLowerCase();
      a.lomba = slug(a.lomba);   // boleh kosong: pembeli mengisinya sendiri
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email)) throw new Error('Email tidak valid.');
      if (a.api && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(a.api)) throw new Error('Alamat mesin harus URL Apps Script berakhiran /exec.');
      const lama = await F.getDoc(F.doc(db, 'bsr_admins', a.email));
      const prev = lama.exists() ? lama.data() : null;
      // kode lomba harus unik antar pembeli
      if (a.lomba) {
        const sama = await F.getDocs(F.query(F.collection(db, 'bsr_admins'), F.where('lomba', '==', a.lomba)));
        if (sama.docs.some(d => d.id !== a.email)) throw new Error('Kode lomba "' + a.lomba + '" sudah dipakai. Ganti kodenya.');
      }
      const data = { email: a.email, nama: a.nama || '', kontak: a.kontak || '', lomba: a.lomba, api: a.api || '', aktif: a.aktif !== false, sampai: a.sampai ? Math.round(a.sampai) : null, dibuat: (prev && prev.dibuat) || Date.now(), diubah: Date.now() };
      await F.setDoc(F.doc(db, 'bsr_admins', a.email), data);
      if (prev && prev.lomba && prev.lomba !== a.lomba) await F.deleteDoc(F.doc(db, 'bsr_lomba', prev.lomba)).catch(() => { });
      // data publik untuk halaman pendaftaran daftar.html?lomba=kode (tanpa email)
      // mesin Apps Script juga membaca dokumen ini untuk memeriksa masa aktif (aktif & sampai).
      // Dinonaktifkan = aktif:false (bukan dihapus) agar kode tetap milik pembeli ini.
      if (data.lomba) await F.setDoc(F.doc(db, 'bsr_lomba', data.lomba), { nama: data.nama, api: data.api, aktif: data.aktif, sampai: data.sampai }, { merge: true });
      return data;
    },
    async templat() {
      await load(); const { F, db } = fb;
      const s = await F.getDoc(F.doc(db, 'bsr_umum', 'templat')).catch(() => null);
      return s && s.exists() ? s.data().url || '' : '';
    },
    async setTemplat(url) {
      await load(); const { F, db } = fb;
      await F.setDoc(F.doc(db, 'bsr_umum', 'templat'), { url: url || '', diubah: Date.now() });
    },

    /* ---- pembeli: mengatur nama lomba, kode, dan mesinnya sendiri ---- */
    async aturLomba(akun, x) {
      await load(); const { F, db } = fb;
      const u = fb.auth.currentUser; if (!u) throw new Error('Masuk dengan Google dulu.');
      const email = (u.email || '').toLowerCase();
      const nama = String(x.nama || '').trim().slice(0, 100);
      const kode = slug(x.lomba || nama);
      const api = String(x.api || '').trim();
      if (!nama) throw new Error('Nama lomba wajib diisi.');
      if (!kode || kode.length < 3) throw new Error('Kode lomba minimal 3 huruf/angka.');
      if (api && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(api)) throw new Error('Alamat mesin harus URL Apps Script berakhiran /exec.');
      const ada = await F.getDoc(F.doc(db, 'bsr_lomba', kode));
      if (ada.exists()) {
        const o = ada.data().uid || null;
        if (o ? o !== u.uid : akun.lomba !== kode) throw new Error('Kode "' + kode + '" sudah dipakai lomba lain. Ganti kodenya, misalnya tambahkan tahun atau nama kota.');
      }
      const b = F.writeBatch(db);
      b.set(F.doc(db, 'bsr_lomba', kode), { nama, api, uid: u.uid, aktif: true, sampai: akun.sampai == null ? null : akun.sampai });
      if (akun.lomba && akun.lomba !== kode) {
        const lama = await F.getDoc(F.doc(db, 'bsr_lomba', akun.lomba)).catch(() => null);
        if (lama && lama.exists() && lama.data().uid === u.uid) b.delete(F.doc(db, 'bsr_lomba', akun.lomba));
      }
      const ubah = { nama, lomba: kode, api, diubah: Date.now() };
      if (x.kontak != null) ubah.kontak = String(x.kontak).trim().slice(0, 30);
      b.update(F.doc(db, 'bsr_admins', email), ubah);
      await b.commit();
      return Object.assign(akun, ubah);
    },
    async hapus(email) {
      await load(); const { F, db } = fb;
      const s = await F.getDoc(F.doc(db, 'bsr_admins', email));
      if (s.exists() && s.data().lomba) await F.deleteDoc(F.doc(db, 'bsr_lomba', s.data().lomba)).catch(() => { });
      await F.deleteDoc(F.doc(db, 'bsr_admins', email));
    },
  });

  /* Super admin: periksa mesin lomba (GET /exec) — versi, kode lomba yang terikat, masa aktif */
  BSR.cekMesin = async function (api) {
    let r;
    try { r = await fetch(api, { redirect: 'follow' }); } catch (e) { throw new Error('Mesin tidak terjangkau. Periksa URL /exec dan akses "Siapa saja".'); }
    let j; try { j = await r.json(); } catch (e) { throw new Error('Jawaban mesin tidak terbaca. Pastikan deployment aksesnya "Siapa saja".'); }
    if (!j || j.app !== 'BSR') throw new Error('URL ini bukan mesin Benteng Spirit Run.');
    return j;
  };

  /* Halaman pendaftaran publik: cari mesin lomba lewat kode (REST, tanpa login) */
  BSR.cariLomba = async function (kode) {
    const cfg = (window.BSR_CONFIG || {}).firebase || {};
    const url = 'https://firestore.googleapis.com/v1/projects/' + cfg.projectId + '/databases/(default)/documents/bsr_lomba/' + encodeURIComponent(slug(kode)) + '?key=' + cfg.apiKey;
    const r = await fetch(url);
    if (!r.ok) return null;
    const j = await r.json(); const f = j.fields || {};
    return { nama: f.nama && f.nama.stringValue, api: f.api && f.api.stringValue };
  };

  function slug(t) { return String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }
  BSR.slug = slug;
  function pesanGagal(e) {
    const c = (e && e.code) || '';
    const M = {
      'auth/popup-closed-by-user': 'Jendela login ditutup sebelum selesai. Coba lagi.',
      'auth/cancelled-popup-request': 'Login dibatalkan. Coba lagi.',
      'auth/network-request-failed': 'Koneksi internet bermasalah. Coba lagi.',
      'auth/unauthorized-domain': 'Alamat web ini belum diizinkan untuk login Google.',
      'auth/web-storage-unsupported': 'Browser memblokir penyimpanan login. Matikan mode penyamaran atau pakai Chrome.',
    };
    return M[c] || ('Gagal masuk: ' + (c || (e && e.message) || 'coba lagi'));
  }
})();
