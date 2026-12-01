---
name: encode-prayer
description: >-
  Encode liturgical prayers from PDF, websites, scans, or other sources into
  Orthodox Prayer Toolkit JSON. Use when generating prayer JSON, ingesting a
  prayer, converting an existing text, or when headings vs annotations / rubrics
  vs verse are unclear.
---

# Encode prayer JSON

Turn a source (PDF, website, scan, Word, plain text) into one `{id}.json`.

This file is the whole skill. Encode from it. The editor validates on open.

Always emit a markdown `json` fence so the prayer can be copied. Agents may also write `{id}.json` (do not overwrite an existing id). Stop after the JSON: remaining uncertainties as short bullets **above** the fence.

## Steps

1. **Read the entire source**, first line through last. The page title becomes `variants[].title`. The first rubric or spoken line after the title is the first block — encode it. Completion: every paragraph of the source is encoded or deliberately left out as not part of the prayer (see **Role**); no empty `text` / `lines`.
2. **Outline by role** (see below). Show it before JSON unless the user said to skip questions.
3. **Encode one prayer object.** One source page is one file. Filename `{id}.json` (`id`: kebab-case preferred, e.g. `vater-unser`; letters, digits, spaces, `_` and `-` are allowed, see `docs/prayer-format.md`).

## Shape

```json
{
  "id": "slug",
  "type": "prayer",
  "book": "horologion",
  "occasion": "osterwoche",
  "variants": [
    {
      "lang": "de",
      "variant": "standard",
      "title": "Display title from the source",
      "license": "unknown",
      "source": "https://…"
    }
  ],
  "structure": []
}
```

| On the prayer | Keys |
|---------------|------|
| Required | `id`, `type`, `variants` (≥1), `structure` (≥1) |
| Optional | `book`, `occasion`, `tone`, `description`, `kinds` |
| Omit if unknown | `book`, `occasion`, `tone`, `description` — do not invent |

| On a variant | Keys |
|--------------|------|
| Required | `lang`, `variant`, `title`, `license`, `source` |
| Optional | `rtl` — write `true` only for a **full** right-to-left edition. Omit for LTR. Never write `false`. `speakers` — printed labels when the file uses Speakers (see **Speakers**) |

| On a block | Keys |
|------------|------|
| Only these | `id`, `kind`, `translations`, optional `speaker` |
| Block `id` | Unique in the file (`h1`, `a1`, `v1`, …) |
| `speaker` | Only when the source marks who speaks. See **Speakers** below |

| On the file | Keys |
|-------------|------|
| `kinds` | Only when a block uses a custom kind. See **Custom kinds** below. Never list `heading`, `subheading`, `annotation`, `verse`; never write `"kinds": []` |
| `formatVersion` | `3` when `kinds` is present; else `2` when the file uses `speaker` or a variant `speakers` map; otherwise omit it |

`tone` is prayer-level only, integer `1`–`8`. Set it when the **whole** prayer is one Oktoechos tone. Several tones in one source → omit `tone`. Tone wording in headings stays (“… im 5. Ton”).

Unclear license/source → `"unknown"` / `"draft"` (or the URL if that is the source).

Missing a translation: omit that entry. Empty strings are invalid.

## Role (kind)

Classify by **role**, not by color or typeface. Genre labels and rubrics often look identical in print.

| Kind | Role | Payload |
|------|------|---------|
| `heading` | Names the item that follows (“Ostertroparion im 5. Ton”, “Psalm 50”) | `text` |
| `subheading` | Second heading level only | `text` |
| `annotation` | Instruction with **no spoken words of its own** (“Dann dreimal das Ostertroparion im 5. Ton:”, “Stehend.”), including descriptions of what clergy or choir do (“Der Priester betet leise …”), even long ones | `text` |
| `verse` | Words that are said or sung | `lines` |

Not part of the prayer → leave it out: site navigation, page numbers, running headers, copyright, “print this page”.

A short genre label on its own line is a `heading`: “2. Kondakion”, “Ikos 3”, “Troparion, 4. Ton”, “Тропарь, глас 4”.

Spoken liturgical text is `verse`: Gloria Patri / “Ehre sei dem Vater…”, “Jetzt und immerdar… Amen.”, “Herr, erbarme Dich!”, Trisagion, Amen-formulas, Theotokia, hymns. A trailing colon does not make a doxology a rubric.

Glued **genre label** → split:

> Troparion im 4. Ton: Dein Märtyrer Prokopius, Herr, …

→ `heading` “Troparion im 4. Ton” then `verse` with the prayer.

Glued **rubric + spoken words on one line** → one `verse`, rubric as a `note` run:

> Dann vierzigmal: Herr, erbarme Dich!

```json
{
  "id": "v1",
  "kind": "verse",
  "translations": [
    {
      "lang": "de",
      "variant": "standard",
      "lines": [
        [
          { "t": "note", "v": "Dann vierzigmal:" },
          { "t": "text", "v": " Herr, erbarme Dich!" }
        ]
      ]
    }
  ]
}
```

Same pattern for “Dann dreimal: Herr, erbarme Dich!”, and for a bracketed instruction inside spoken words (“(dreimal)”, “[Verneigung]”, “(3)”, “(oder …)”): that bracket becomes a `note` run where it stands. Spaces around the note live on the `text` run, not inside `note`.

Standalone instruction that only introduces a named hymn stays an `annotation` block, then heading/verse as usual.

Prefer the four kinds above. Custom `kind` strings only when the source clearly needs one.

### Custom kinds

A custom kind must be declared in the top-level `kinds` array, or the file is invalid (`kind-undeclared`). The four kinds above are built in and never go into `kinds`.

```json
"formatVersion": 3,
"kinds": [{ "id": "refrain", "speaker": true }]
```

- One entry per custom kind, in the order first used. Id: letter first, then letters, digits, `_`, `-`.
- Add `"speaker": true` only if blocks of that kind carry a `speaker`. Otherwise omit it (never `false`).
- With `kinds` present, `formatVersion` is `3`.

## One edition

`variants[]` lists **full editions** of the whole prayer (same structure, another language throughout).

Greek, Church Slavonic, or other languages printed **inside** a German (etc.) page are further `verse` blocks of that same `(lang, variant)`, in source order. They are not extra variants and not parallel `translations[]` on the German block.

Register `el` / `cu` / … only when the source is a complete parallel edition.

A full Arabic / Syriac / other RTL source is one variant with `"rtl": true`. Snippets of those scripts inside an LTR page stay on that LTR variant — omit `rtl`. Do not put `rtl` on blocks. Kind `dir` lives in library `styles.json` (inherit unless the user asked to override a kind); do not invent kind-direction tokens while encoding.

## Speakers

Liturgical dialogue often prefixes a line with who says it: "Priester:", "Diakon:", "Chor:", "Volk:". Encode the role as data, not text.

Set a Speaker only when the source marks the speaker. Do not infer one from a verse that sounds like a reply.

1. Remove the label from the text. The block's `lines` / `text` start with the words spoken.
2. Set `speaker` on the block. Use a preset id where it fits: `bishop`, `priest`, `deacon`, `reader`, `cantor`, `choir`, `people`, `all`. Otherwise a short custom id (`psalmist`), letters, digits, `_` and `-` only, starting with a letter.
3. Add a `speakers` map on **each** variant that has the block. Give `name` as printed in that language and `short` as the book's abbreviation when the source shows one. Omit a field you do not know; do not invent it.
4. One Speaker per block, the same id for every variant.

```json
{
  "id": "d1",
  "kind": "verse",
  "speaker": "priest",
  "translations": [
    { "lang": "de", "variant": "standard", "lines": ["Christus ist auferstanden!"] }
  ]
}
```

```json
"variants": [
  {
    "lang": "de",
    "variant": "standard",
    "title": "…",
    "license": "unknown",
    "source": "draft",
    "speakers": {
      "priest": { "name": "Priester", "short": "P" },
      "people": { "name": "Volk", "short": "V" }
    }
  }
]
```

Source: `Priester: Christus ist auferstanden!` → block `speaker: "priest"`, text `Christus ist auferstanden!`. Source with no marked speaker → no `speaker`, no `speakers`.

- A label on its own line (“Priester:”) belongs to the words that follow: one block, no block for the label.
- A label after a sentence end inside a line (“… in die Ewigkeit. V: Amen.”) starts a new block.
- A rubric naming the speaker before the words (“Der Priester leise: Herr …”) → `speaker` set, the rubric stays as a `note` run (see **Role**).

Do not put `speaker` on `heading`, `subheading` or `annotation`; the editor does not offer it there. Speakers are for `verse` and custom kinds whose `kinds` entry has `"speaker": true`.

## Verse payload

`verse` always uses `lines`. The editor shows only `lines` for verse; `text` on a verse is invisible.

- Stanzaic hymn → one array item per poetic line.
- Continuous prose, including `/` `//` chant marks → **one** array item; keep the slashes in the string.
- Inline notes sit inside a line (that item is a run array).

```json
"lines": ["Die Auferstehung Christi haben wir geschaut, / so lasset uns anbeten den heiligen Herrn Jesus, / Den allein sündelosen."]
```

HTML wrapping and comma breaks are not extra array items. Heading / annotation / subheading always use `text`. A translation has either `text` or `lines`, not both.

## Library files

Each prayer is `{id}.json`. That is the whole document.

`manifest.json` is optional **collection** meta only (`description`, `defaultVariant`). It does not list prayers. Leave it unchanged.

`.orthodox-prayer-toolkit/styles.json` and `templates.json` are library styling and kind templates. Encoding never needs them: custom kinds go into the prayer's own `kinds`. Leave them unchanged.

## Outline (before JSON)

```
- heading: Ostergebete
- subheading: Ostertroparion im 5. Ton
- annotation: Dann dreimal das Ostertroparion im 5. Ton:
- verse: Christus ist erstanden…                 (German, poetic lines)
- verse: Χριστός ανέστη…                         (same edition, next block)
- verse [priest]: Christus ist auferstanden!     (label stripped)
- verse [people]: Wahrhaftig, er ist auferstanden!
- refrain [choir]: Christus ist erstanden von den Toten.  (custom kind)
- verse: Dann vierzigmal: Herr, erbarme Dich!    (note run + text)
- verse: Die Auferstehung Christi… / so lasset uns…  (one line, slashes kept)
```

Ask only where heading vs annotation vs verse is still ambiguous.

## Encode example

One file covering the encode rules. This source is LTR and one Oktoechos tone — omit `rtl`; set `tone` to `5`. A full RTL edition would add `"rtl": true` on **that** variant, not invent a second language here.

**Source**

```
Ostergebete
Ostertroparion im 5. Ton
Dann dreimal das Ostertroparion im 5. Ton:
Christus ist erstanden von den Toten,
hat zertreten im Tode den Tod.
Χριστός ανέστη εκ νεκρών…
Priester: Christus ist auferstanden!
Volk: Wahrhaftig, er ist auferstanden!
Chor (Kehrvers): Christus ist erstanden von den Toten.
Dann vierzigmal: Herr, erbarme Dich!
Die Auferstehung Christi haben wir geschaut, / so lasset uns anbeten den heiligen Herrn Jesus.
```

**JSON**

```json
{
  "formatVersion": 3,
  "id": "oster-tropar-probe",
  "type": "prayer",
  "book": "horologion",
  "tone": 5,
  "kinds": [{ "id": "refrain", "speaker": true }],
  "variants": [
    {
      "lang": "de",
      "variant": "standard",
      "title": "Ostertroparion",
      "license": "unknown",
      "source": "draft",
      "speakers": {
        "priest": { "name": "Priester", "short": "P" },
        "people": { "name": "Volk", "short": "V" },
        "choir": { "name": "Chor", "short": "Ch" }
      }
    }
  ],
  "structure": [
    {
      "id": "h1",
      "kind": "heading",
      "translations": [
        { "lang": "de", "variant": "standard", "text": "Ostergebete" }
      ]
    },
    {
      "id": "s1",
      "kind": "subheading",
      "translations": [
        { "lang": "de", "variant": "standard", "text": "Ostertroparion im 5. Ton" }
      ]
    },
    {
      "id": "a1",
      "kind": "annotation",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "text": "Dann dreimal das Ostertroparion im 5. Ton:"
        }
      ]
    },
    {
      "id": "v1",
      "kind": "verse",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "lines": [
            "Christus ist erstanden von den Toten,",
            "hat zertreten im Tode den Tod."
          ]
        }
      ]
    },
    {
      "id": "v2",
      "kind": "verse",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "lines": ["Χριστός ανέστη εκ νεκρών…"]
        }
      ]
    },
    {
      "id": "d1",
      "kind": "verse",
      "speaker": "priest",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "lines": ["Christus ist auferstanden!"]
        }
      ]
    },
    {
      "id": "d2",
      "kind": "verse",
      "speaker": "people",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "lines": ["Wahrhaftig, er ist auferstanden!"]
        }
      ]
    },
    {
      "id": "r1",
      "kind": "refrain",
      "speaker": "choir",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "text": "Christus ist erstanden von den Toten."
        }
      ]
    },
    {
      "id": "v3",
      "kind": "verse",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "lines": [
            [
              { "t": "note", "v": "Dann vierzigmal:" },
              { "t": "text", "v": " Herr, erbarme Dich!" }
            ]
          ]
        }
      ]
    },
    {
      "id": "v4",
      "kind": "verse",
      "translations": [
        {
          "lang": "de",
          "variant": "standard",
          "lines": [
            "Die Auferstehung Christi haben wir geschaut, / so lasset uns anbeten den heiligen Herrn Jesus."
          ]
        }
      ]
    }
  ]
}
```

Copy wording from the source. Do not invent parallel titles in other languages.

## Output

````markdown
```json
{ ... }
```
````

- One JSON object, no comments inside the fence.
- Above the fence: proposed filename plus remaining uncertainties.
- Chat: the fence is the deliverable. Do not claim a file was saved.
- Agent: write `{id}.json` **and** show the fence.
