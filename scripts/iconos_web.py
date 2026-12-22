"""Genera css/iconos.css y fonts/ con solo los íconos de Font Awesome que usa la web.

Hay que correrlo de nuevo cada vez que se use un ícono nuevo en la web pública
(el panel usa sus propios estilos).

    pip install fonttools brotli
    npm pack @fortawesome/fontawesome-free@6.5.2 && tar xzf fortawesome-*.tgz
    python3 scripts/iconos_web.py package
"""
import glob
import re
import subprocess
import sys
from pathlib import Path

FA = Path(sys.argv[1]).resolve()
RAIZ = Path(__file__).resolve().parent.parent
FAMILIAS = {
    "fas": ("Font Awesome 6 Free", 900, "fa-solid-900"),
    "fab": ("Font Awesome 6 Brands", 400, "fa-brands-400"),
}

paginas = [p for p in glob.glob(str(RAIZ / "**/*.html"), recursive=True) if "/panel/" not in p]
usados = {"fas": set(), "fab": set()}
for p in paginas:
    for familia, nombre in re.findall(r"\b(fas|fab) fa-([a-z0-9-]+)", Path(p).read_text(encoding="utf-8")):
        usados[familia].add(nombre)

css_fa = (FA / "css/all.css").read_text(encoding="utf-8")
codigos = {}
for selectores, codigo in re.findall(r'([^{}]+)\{\s*content:\s*"\\([0-9a-f]+)"', css_fa):
    for nombre in re.findall(r"\.fa-([a-z0-9-]+)::?before", selectores):
        codigos[nombre] = codigo

(RAIZ / "css").mkdir(exist_ok=True)
(RAIZ / "fonts").mkdir(exist_ok=True)
css = [
    "/* Generado por scripts/iconos_web.py. Font Awesome Free 6.5.2 (fontawesome.com), licencia SIL OFL 1.1 */",
    ".fas,.fab{display:inline-block;font-style:normal;font-variant:normal;line-height:1;text-rendering:auto;"
    "-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}",
]
for clase, (familia, peso, archivo) in FAMILIAS.items():
    nombres = sorted(usados[clase])
    subprocess.run([
        "pyftsubset", str(FA / f"webfonts/{archivo}.ttf"),
        "--unicodes=" + ",".join("U+" + codigos[n] for n in nombres),
        "--flavor=woff2", f"--output-file={RAIZ / 'fonts' / (archivo + '.woff2')}",
    ], check=True)
    css.append(
        f'@font-face{{font-family:"{familia}";font-style:normal;font-weight:{peso};font-display:block;'
        f'src:url("../fonts/{archivo}.woff2") format("woff2")}}'
    )
    css.append(f'.{clase}{{font-family:"{familia}";font-weight:{peso}}}')
    css += [f'.fa-{n}::before{{content:"\\{codigos[n]}"}}' for n in nombres]
(RAIZ / "css/iconos.css").write_text("\n".join(css) + "\n", encoding="utf-8")
