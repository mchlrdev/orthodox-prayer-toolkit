# Import and Assistant

A Source holds the original paragraphs. An Import draft arranges them in Blocks, with one Variant for each language column. The Reader starts with one verse per paragraph. Its rules run first, then Library memory, then the optional Built-in model.

## The Assistant setting

In the native app the Assistant and the Built-in model are off until turned on (App settings → Assistant, stored by `assistantPrefs.ts`). While off there is no Assistant entry or Memory pane, the model counts as absent (`platform/importHost.ts`), so no process starts and nothing offers a download; an import goes as without a model. A downloaded model file stays. Agent access does not depend on it.

## Decisions

Core’s `importDraft.ts` owns `mayDecide`. Before changing a Block, check the whole proposed change. A Kind or speaker chosen by a person or agent stands, including an explicit choice of no speaker. A fixed memory decision stands too. A rule cannot hide a line someone decided to keep. A suggestion needs a press, so it can offer to replace a machine choice. Dismissing that suggestion is separate.

## Sorting

`packages/import/src/builtInModel/questions.ts` lists open questions in `openNow`. A question follows a Block and its first language words, ignoring line breaks. A label also depends on the Kind a person or agent chose. A pair depends on both texts. Undo can bring back unanswered words.

`useFirstDraft.ts` keeps the run idle, asking, paused for Save, stopped or failed. Stop leaves Continue available while work remains. Adding a translation or pairing in order can check pairs while sorting stays stopped. Save says what remains and Cancel resumes. A failure to read model status offers Try again.

Every run asking about Kinds shows progress and Stop, including retries started by pairing. Edits during model startup use the pending status request. Finishing typing reopens a deferred question even when the text is unchanged.

A pair is asked on its own (`decisionPrompts`), so no answer before it leads it.

The runner in `firstDraft.ts` delivers each answer to `take` in `questions.ts`. Reader rules, memory, model answers and marks amend every matching state, including Redo. They add no Undo step. A Block still being typed in waits for the edit. The label is measured again in each state.

## Assistant

The model's own words only answer a question (`asksQuestion`). Any other instruction that ends without an operation gets the app's own "Nothing changed".

`chatPlan.ts` reads the instruction. `chatTargets.ts` resolves numbers, selections, follow-ups and quoted words. An absent number or quote ends the change. A quote giving a new value does not name a Block. `chatOperations.ts` builds operations and reports skipped Blocks.

- Block searches allow loose spelling. Edits require whole words with their accents, ignoring case. Any run of spaces or line breaks can separate the words.
- A quoted sign or bracket must be present and belongs to the edited range.
- One quote with a word for a Block beside it names the Block (`BLOCK_WORD`): „den Absatz „…“ weg“ leaves the whole paragraph out, also where the quote is a part of it. Without that word, or with "im Absatz" or "das Wort", the words are removed.
- Words inside quotes are only searched for: a quoted “hier” does not point at the current Block.
- Search visible Blocks in the shown language, then in translations. Restore prefers omitted Blocks. Other actions can use an omitted Block only when no visible match exists and the action allows it.
- Name the matching translation even when the model supplied the quote.

## Reading

`ImportDialog.tsx` keeps one input. While a file is being read, its predecessor stays available if reading fails. Typing, pasting, dropping, choosing, removing, switching language or column and closing cancel the old ticket. Check that ticket after each wait, including language pack checks. A file name, automatically filled Source address and temporary folders belong to their input. A user’s Source entry stays. A saved Prayer file is copied separately.

## Review

Core’s `draftChecks` indexes each visible Block once per draft. A Block the sorting left out is to check too, however sure it was, until it is confirmed or brought back; ⌘J reaches its row. Rules, memory, the user and the chat leaving something out ask nothing. Kind and speaker decisions, pairs and unclear words are independent. The first doubtful pair per Variant gets the mark; the model has to be at least 85 % sure that the two differ. A confident speaker label has no question mark. The caret identifies a whole Block or a word. Next to check finishes the shown language first. Right confirms that word or the pending decisions on the Block. Save and the agent’s question name pages that had no text.

## Undo and corrections

`useImportDraft.ts` assigns Block ids for the session. Undo never frees one. `currentStep` gives the current before and after of the last change, including later automatic answers. The answer card, corrections and agent Undo use this identity. A correction starts from the earlier state only while that change is still last. Stopping or failing leaves the original intact.

## From a Source to a saved Prayer

The dialog and agent call `attachSource` in the native Import store. A new import replaces an existing one only after consent. Adding a language keeps edits made during reading. A file belongs to the draft only once it accepts the Source. A new Source starts sorting, a translation or another column starts pair checks.

The first language stays in place. Pair table columns by row and PDF columns by height on the page. A loose translation cannot jump a full-width heading. Without row or page positions use order. Web tables have no column pairing. Moving one translation leaves the displaced line on its original side. Pair in order uses the chosen line or a gap, then follows source order, skipping excluded Blocks. Leftovers stand alone. Only the chosen pair is confirmed. Later pairs are checked again, even if previously paired by hand. The model can flag a pair but cannot separate it.

Save to Library and `import_save` use `importDefaults` and `importSaveOps`. A missing type defaults to prayer. An empty licence or Source field starts with the first Variant’s value. When more than one agent metadata entry names the same Variant, apply the fields in order. Later fields override earlier values of the same field.

The agent asks for missing titles, reviews omissions, additions, repetitions and changes of order, and gets consent. The native store validates the Prayer and hands it to the session as a new file. A collision or failed write keeps the draft open.

## Where to change a rule

| I want to change | Start here |
|---|---|
| Reading a format, OCR or the model process | `native/import/` and `native/app/ext/toolkit-import/` |
| Which input survives a wait | `native/app/src/import/ImportDialog.tsx`, test `import-input.test.tsx` |
| Attaching files and saving | `native/app/src/import/store.ts`, Core `importDraft.ts` |
| Labels, notes and model choices | Core `importDecisions.ts` |
| What a rule can replace | Core `importDraft.ts`, `mayDecide` |
| Similar Blocks or learned corrections | Core `importLike.ts`, `libraryMemory.ts` |
| Open questions, late answers and stopping | `packages/import/src/builtInModel/{questions,useFirstDraft}.ts`, tests `lateSorting` and `lateAnswers` |
| Instruction wording, target or edit | Core `chatPlan.ts`, `chatTargets.ts`, `chatOperations.ts` respectively |
| Applying an instruction | `packages/import/src/builtInModel/chatInstruction.ts` |
| Undo and step identity | `packages/import/src/importDraft/useImportDraft.ts` |
| Review marks and wording differences | Core `importReview.ts` |
| Agent consent and revision checks | `packages/agent/src/tools/import.ts`, `native/app/src/import/agentImport.ts` |

See [Drafts and Undo](drafts-and-undo.md) for what happens while work is pending and after a crash.

## While work is pending

- Stop releases the wait even if the helper is loading or silent. The helper answers cancelled jobs too. A killed model ends its job with an error and the next job starts a new process. Downloads can stop before the server replies.
- The sorting banner shows progress and Stop, or an error with Try again and dismissal. Dismissal leaves unfinished work stopped. Pair checks alone appear in the status bar. Without a model there is no waiting work. Save pauses questions and stops chat. Agent start, apply and save wait for a free app. A second instruction cannot run until the first ends.
- Agent reads belong to the same Library and import. A replacement needs an unchanged draft. A translation can join the latest draft if its Source id is still free. Undo never reuses Source ids. Speaker choices removed by a switch belong to that draft alone.
- Chat and agent wording changes preserve notes on surviving words and edited words inside notes. Typed or changed Blocks are skipped and named. Changing the open Prayer keeps an instruction on its original Prayer. A deleted target is reported. A follow-up in another Prayer asks for a target. Chips clear when the place changes. A different Library or import cancels pending confirmations and starts a fresh conversation.
- A number means the shown language’s number first. A quote elsewhere beats the selection. A missing language has no text. Read-back gives three Blocks and a remaining count. A wording request handles up to twelve Blocks and reports the rest. An instruction that changed nothing cannot undo the previous one. Correction without a Block asks for one. A correction stays in the same Prayer or repeats the same Library targets after confirmation.
- Excluding half a split leaves the other half visible. The Source column strikes only the omitted part. Choosing the same confirmed Kind or speaker adds no step. Confirming a guess does. Checked words follow their Source ranges through splits, merges and pairing. New or changed words stay unchecked. Older drafts keep confirmed Kinds and speakers but never infer word checks from a Block flag.
- The Original pane follows the shown Variant’s file, page and box. A word selected for review has a ring and no note button. A jump to a whole Block keeps it in hand until the caret moves. Use `zoomTo` once. Next to check uses ⌘J, Right uses ⇧⌘J, and accepting a suggestion uses ⌥⌘J.
