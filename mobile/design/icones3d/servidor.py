"""Serve a pagina de render dos icones 3D e grava os PNG que ela envia (POST /save?name=x.png)."""
import http.server
import os
import re
import sys
from urllib.parse import parse_qs, urlparse

RAIZ = os.path.dirname(os.path.abspath(__file__))
SAIDA = os.path.join(RAIZ, 'out')


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=RAIZ, **k)

    def do_POST(self):
        q = parse_qs(urlparse(self.path).query)
        nome = (q.get('name') or [''])[0]
        if not re.fullmatch(r'[a-z0-9_-]+\.png', nome):
            self.send_response(400); self.end_headers(); return
        n = int(self.headers.get('Content-Length') or 0)
        dados = self.rfile.read(n)
        with open(os.path.join(SAIDA, nome), 'wb') as f:
            f.write(dados)
        self.send_response(200); self.end_headers(); self.wfile.write(b'ok')


if __name__ == '__main__':
    porta = int(sys.argv[1]) if len(sys.argv) > 1 else 8093
    os.makedirs(SAIDA, exist_ok=True)
    http.server.ThreadingHTTPServer(('127.0.0.1', porta), Handler).serve_forever()
