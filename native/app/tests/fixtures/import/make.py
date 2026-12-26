#!/usr/bin/env python3
"""Writes the small files the import tests read. All text is made up."""
import pathlib, zipfile

here = pathlib.Path(__file__).parent
TITLE = "Troparion der erfundenen Zeugin"
LINES = [
    "Deine Zeugin, o Herr, sang dir im Garten ein neues Lied.",
    "Sie fürchtete die Nacht nicht, denn du warst ihr Licht.",
    "Auf ihre Fürbitten errette unsere Seelen.",
]

(here / "text.txt").write_text(TITLE.upper() + "\n\nTon 4\n\n" + "\n\n".join(LINES) + "\n", encoding="utf-8")
(here / "page.html").write_text(
    "<!doctype html><html><head><meta charset='utf-8'><title>x</title></head><body>"
    f"<h2>{TITLE}</h2>" + "".join(f"<p>{l}</p>" for l in LINES) + "</body></html>",
    encoding="utf-8",
)


def docx(path, body):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        )
        z.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        )
        z.writestr("word/document.xml", body)


W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
para = lambda text, rpr="": f'<w:p><w:r>{rpr}<w:t xml:space="preserve">{text}</w:t></w:r></w:p>'
docx(
    here / "word.docx",
    f'<?xml version="1.0" encoding="UTF-8"?><w:document {W}><w:body>'
    + para(TITLE, "<w:rPr><w:b/><w:caps/></w:rPr>")
    + "".join(para(l) for l in LINES)
    + "</w:body></w:document>",
)
# 1000 paragraphs, for the measurements.
docx(
    here / "thousand.docx",
    f'<?xml version="1.0" encoding="UTF-8"?><w:document {W}><w:body>'
    + "".join(para(f"{LINES[i % 3]} ({i + 1})") for i in range(1000))
    + "</w:body></w:document>",
)
# Hostile: a document that unpacks to far more than any Word file.
docx(here / "bomb.docx", f"<w:document {W}><w:body>" + " " * (400 * 1024 * 1024) + "</w:body></w:document>")
(here / "broken.docx").write_bytes(b"PK\x03\x04 this is not a zip at all")


def pdf(path, lines):
    content = "BT /F1 12 Tf 60 780 Td 18 TL " + " ".join(
        f"({l.replace('(', chr(92) + '(').replace(')', chr(92) + ')')}) Tj T* T*" for l in lines
    ) + " ET"
    stream = content.encode("cp1252")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for n, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % n + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    path.write_bytes(bytes(out))


pdf(here / "page.pdf", [TITLE.upper(), *LINES])
