import VideoEditor from "@/components/VideoEditor";

export default function Home() {
  return (
    <div className="container" style={{ maxWidth: 440 }}>
      <div className="card">
        <h1>Video Layout Editor</h1>
        <p className="muted">
          Atur posisi, crop, dan frame video-mu langsung di browser. File video
          gak pernah dikirim ke server — semua diproses & disimpan lokal di
          device kamu sendiri. Setelah selesai, tinggal export dan lanjut edit
          di Alight Motion.
        </p>
      </div>

      <VideoEditor />
    </div>
  );
}
