"""Une el segmento del asistente (intro/work/asistente.mp4) delante del vídeo del intro (intro/out/tarraco_awards_intro.mp4)
y lo deja listo para la web en public/video/intro.mp4 (crf 25). Orden: python intro/asistente.py && python intro/unir_intro.py
Sin el segmento del asistente, el vídeo del intro se queda como está."""
import os, sys, subprocess
import imageio_ffmpeg
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
FF = imageio_ffmpeg.get_ffmpeg_exe()
a, b = os.path.join(HERE, "work", "asistente.mp4"), os.path.join(HERE, "out", "tarraco_awards_intro.mp4")
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "public", "video", "intro.mp4")
for f in (a, b):
    if not os.path.exists(f): sys.exit("Falta " + f)
subprocess.run([FF, "-y", "-loglevel", "error", "-i", a, "-i", b, "-filter_complex",
                "[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v][a]", "-map", "[v]", "-map", "[a]",
                "-c:v", "libx264", "-crf", "25", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out], check=True)
print("ok", out, round(os.path.getsize(out) / 1e6, 1), "MB")
