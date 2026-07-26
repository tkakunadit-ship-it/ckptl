# Video Layout Editor

Editor layout video 100% di browser — pilih video dari device, atur crop/rasio/frame/warna, lalu export. Video **tidak pernah diupload ke server**; semua diproses & disimpan lokal (IndexedDB) di browser kamu. Tidak ada akun/login sama sekali — buka, langsung pakai.

## Menjalankan

```bash
npm install
npm run dev
```

Buka `http://localhost:3000`.

## Fitur inti

- Crop/posisi (drag), zoom, rotasi, rasio (9:16, 1:1, 4:5, 16:9), warna frame & background
- Auto-save & auto-restore sesi terakhir di device yang sama
- Export ke file video (webm/mp4 tergantung dukungan browser)

## 10 fitur otomatis tambahan

1. **Auto-deteksi rasio** — begitu video dimuat, rasio 9:16/1:1/4:5/16:9 otomatis dipilih sesuai orientasi videonya.
2. **Auto-fit setelah rotasi** — zoom otomatis disesuaikan tiap kali rotasi diubah supaya tidak ada celah hitam di pinggir.
3. **Auto-snap ke tengah** — saat menggeser video, posisi otomatis "nempel" ke tengah kanvas dengan garis bantu.
4. **Undo/Redo otomatis** — setiap perubahan layout otomatis tercatat, tinggal tekan Undo/Redo atau Ctrl+Z.
5. **Riwayat versi lokal + thumbnail otomatis** — simpan beberapa versi layout (dengan thumbnail preview otomatis), bisa dipakai ulang kapan saja — bahkan untuk video lain.
6. **Safe-zone overlay otomatis** — panduan area caption/tombol UI TikTok/Reels/Shorts, menyesuaikan otomatis dengan rasio yang dipilih.
7. **Gesture otomatis** — cubit (pinch) untuk zoom, ketuk dua kali untuk reset posisi/zoom.
8. **Kontrol keyboard otomatis** — panah untuk geser, +/- untuk zoom, [ ] untuk rotasi, R untuk reset, Spasi untuk play/pause.
9. **Estimasi ukuran & durasi export otomatis** — perkiraan ukuran file dan durasi hasil export dihitung ulang otomatis tiap kamu ubah rasio.
10. **Saran warna otomatis dari video** — warna dominan video disampel otomatis dan bisa langsung dipakai sebagai warna background/frame.
