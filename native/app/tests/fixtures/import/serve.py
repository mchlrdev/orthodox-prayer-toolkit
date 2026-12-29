#!/usr/bin/env python3
"""Serves the made-up pages of the import tests on this computer only, one of
them in windows-1251 as older Russian and Church Slavonic sites are."""
import http.server, pathlib, sys, time

RUSSIAN = "<!doctype html><title>x</title><h2>Выдуманный тропарь</h2><p>Свидетельница Твоя, Господи, пела Тебе в саду.</p><p>Спаси души наши.</p>"
def blank_pdf():
    """One empty page: a scan as far as the reader can tell."""
    objects = [b"<</Type/Catalog/Pages 2 0 R>>", b"<</Type/Pages/Kids[3 0 R]/Count 1>>", b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>"]
    out, at = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        at.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    table = len(out)
    out += b"xref\n0 4\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % a for a in at)
    return out + b"trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n" % table


PAGES = {
    "/scan.pdf": ("application/pdf", blank_pdf()),
    "/ru.html": ("text/html; charset=windows-1251", RUSSIAN.encode("cp1251")),
    "/page.html": ("text/html; charset=utf-8", "<!doctype html><title>x</title><h2>Erfundene Seite</h2><p>Aus dem Netz gelesen.</p><p>Amen.</p>".encode()),
    # A name in windows-1251, as the address carries it.
    "/%EC%EE%EB.pdf": ("application/pdf", (pathlib.Path(__file__).parent / "page.pdf").read_bytes()),
    "/page.pdf": ("application/pdf", (pathlib.Path(__file__).parent / "page.pdf").read_bytes()),
}


class Pages(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/moved":
            self.send_response(302)
            self.send_header("Location", "file:///etc/hosts")
            self.end_headers()
            return
        # One that answers when the test lets it (the gate file named on the command line).
        if self.path == "/held":
            end = time.time() + 30
            while not pathlib.Path(sys.argv[2]).exists() and time.time() < end:
                time.sleep(0.05)
            self.path = "/page.html"
        # A server that takes its time: the dialog may be closed meanwhile.
        if self.path == "/slow":
            time.sleep(3)
            self.path = "/page.html"
        kind, body = PAGES.get(self.path, ("text/html", None))
        self.send_response(200 if body else 404)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body or b"")))
        self.end_headers()
        self.wfile.write(body or b"")

    def log_message(self, *args):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Pages).serve_forever()
