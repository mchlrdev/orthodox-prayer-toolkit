# Third-party code

## Typst

The line breaking costs (`src/breaking.rs`: penalties for hyphens and single
words, stretch and shrink limits, the badness formula) and the table of
hanging punctuation (`src/layout.rs`, `overhang`) follow `typst-layout` 0.15.1
(`inline/linebreak.rs`, `inline/line.rs`), rewritten for this kernel.

Copyright the Typst developers. Licensed under the Apache License, Version 2.0:
https://www.apache.org/licenses/LICENSE-2.0

The licences of the crates this kernel links (see `../../Cargo.lock`) have to
ship with any app that includes it.
