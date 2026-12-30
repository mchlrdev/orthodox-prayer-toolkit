# Drafts and Undo

A Session draft holds a Prayer’s edits until Save. Its print layout can have unsaved work of its own. An [Import draft](import-and-assistant.md) waits for Save to Library. Recovery copies protect both between launches. Only Save writes the Prayer or layout.

## Before leaving text

Fields that commit on idle, Enter or leaving register with `onFlushEdits` in `native/app/src/app/flush.ts`. Electron listens to the same `FLUSH_EDITS_EVENT`. Cover new fields in `tests/flush.test.tsx`.

- Flush before Save, changing Prayer or Library, agent edits, printing, export, closing, quitting and restarting for an update. On exit, `settleEdits` also waits for direct writes to the Library, memory and settings.
- This includes the text editor, pages and Import preview, Prayer settings and extra fields, titles, licences, Sources, language codes, Library description, style prefix, template and Kind names, memory hints, Import title, edition name and delayed print values. Speaker names and ordinary print text fields update as typed.
- Unsubmitted forms such as New Prayer, New Library, Add translation, Add Kind, a new speaker or template, the import input and the chat composer go away on close. A confirmation form has no draft yet.
- When typing cannot be applied, say so. Report failures reading or writing settings, memory, recovery, watched files and layouts. Keep memory changes for the next write.

## Leaving a Prayer or Library

Switching Prayer evicts only clean drafts. Reopening the window keeps the session and rereads clean files. A rescan preserves unsaved text and layouts even when the file disappeared. The last Prayer clicked opens. Save and Save my version keep the target of the original press. Typing during a write is kept or rebased. Saves rely on the host finishing the write when the call returns. Two saves are not queued. Save passes the same validation result to the writer and the draft. Layout edits replace the file object so dirty checks can reuse its serialized text.

Before editing several Prayers together, check that every target is still in the Library and can be opened. If one disappears while the others are being read, name it and apply none of the edits. The Assistant can still explicitly skip unreadable files.

Opening a different Library, including Recent, creating one, Refresh, quit, close and restart ask about unsaved work. Cancel keeps it. New Library drops nothing before the folder is chosen. Discard all checks again before acting, including layout files. An Import draft requires explicit discard, including when an agent requests another import. A running text recognition counts as one for quit, restart and the close button (on macOS too, where a closed window keeps a finished draft but stops the recognition). A waiting agent question comes forward on exit. The crash screen still offers questions about drafts, imports and agent actions.

Use `thisLibrary` or `inLibrary` in `usePrayerSession.ts` across waits. The same folder reopened is another session. Never merge a late write there. Report failures under the original Library name. Screen actions check `stillHere` and pages check `stillOnPages` for the edition too. Cancel stale pictures, PDF, export, creation and language restores with a message. Dismiss action toasts on a switch. Undo of speaker removal acts by path without opening a Prayer.

## Reading and writing

| Action | Rule |
|---|---|
| Agent list, search, read, validation and export, Assistant across Prayers | Use the draft first, otherwise the checked file through `session/libraryPrayer.ts`. Name skipped files or give the count. Agent edits are all or nothing. Flush before checking revisions. Save includes layout changes and identifies clean files. |
| Find and replace, export and PDF | Use the open draft. Name languages left out of print. Copying another print look uses unsaved layouts first and leaves unreadable layouts out. |
| Kind rename | Check files and drafts, including styles and templates, before writing. Refuse on conflicts, damage or incomplete reads. A partial rename can be requested again. |
| Format update | Skip unsaved Prayers and report them. A folder or file that cannot be read blocks the update, Kind rename and claims of unused styles. Name unreadable files and folders. |
| Save, create, import and rename | Check both id and path, including unsaved work and reserved manifest, styles and templates names. Never overwrite a taken name. Read styles, templates and memory again before replacing them. |
| Delete | Ask about loss of unsaved text and layout. Move the current file to the Trash. If there is no Trash, remember the exact Prayer and layout text, including an absent layout, when asking to delete for good. A change to either cancels deletion. Check each file again as it is removed. Name any leftover layout. Trash it or set it aside before reusing the name. |
| Missing Library folder | Keep list, drafts and recovery copies. Refuse writes without recreating the folder. Resume when it returns. |

## Conflicts

`session/savePrayers.ts` is the writer. `session/conflict.ts` blocks ordinary writes to either part during a conflict, including Save all, shortcuts, quit, agent saves and bulk operations. Undo does not clear a conflict. `session/choices.ts` offers only possible actions for each part. On a press read again. If the choice changed, show it and do nothing.

| File | Save my version | Take the file |
|---|---|---|
| Readable and changed | Write mine | One Undo brings mine back |
| Gone | Recreate | Discard my version for missing text |
| Damaged, Trash available | Trash first, then write | Unavailable |
| Damaged without Trash | Unavailable | Confirm permanent discard |
| From a newer app | Unavailable | Confirm giving up mine |

Taking only one part leaves the other unsaved. Taking a file with no Prayer gives up the layout too. Never Undo across an unreadable or newer file that cannot be replaced. A damaged layout waits until an edit is saved. The banner explains the Trash step. A failed Trash stops the save. A failed write keeps the edits. Without a Trash the conflict stays until resolved.

Discard all names how many files are gone or unreadable. It drops unsaved text with its list. For a retained draft it restores the layout from disk, forgets older layout steps and ends Redo without adding a step.

## One history per Prayer

`packages/editor/src/session/history.ts` holds text and layout in order. A layout-only step leaves text alone. Typing in one field can join a step. A fresh edit ends Redo. Opening, creating or importing starts with an empty list. Saving, including rename, keeps the list.

- While pages show, layout edits join the list. Leaving pages, showing another Prayer or replacing a layout removes page edits from the list while keeping their result. Restores stay. Text-only Undo such as agent Undo or restoring a removed language stops at a layout step. Electron has no page steps.
- Watcher and rescan use the same rule. Unsaved work keeps its list and enters conflict. Replacing clean text ends Redo and adds a step if there was history. Identical values do nothing. Replacing layout ends Redo, removes older layout steps and adds a step on visible pages. Taking the file over local work records what was given up, text and layout together where applicable.
- A format update keeps history. A Kind rename renames history too. Newly encountered file content in either operation follows the outside-change rule. Undo says when it took back an outside change, even off screen. Agent Undo says it once in the answer. Redo is silent.
- Agent edits, templates, speaker and Kind edits and Find and replace are ordinary steps. An Assistant or agent Undo across Prayers steps each one, naming any that changed since and were skipped.
- Undo and Redo bring changed text into view even from the Edit menu. Keep the keys in the cell and the caret outside a letter and its accents. A step without text leaves no pending jump. On pages keep the same lines in view through edits, including long Blocks.
- Find searches only while open. It starts from the caret and reveals the hit’s rectangle. Replace waits for hits from the current query. A change to the Prayer, columns, search or replacement cancels a pending Replace all question. Opening Find, changing the query or options, navigating and Replace move the view. Typing, Undo, Replace all, outside changes and agent edits do not restart the search. Switching Text and Pages shows the hit. Pages search and replace only printed columns. Menu wrappers suppress empty menus.

## Recovery copies

`native/app/src/recovery/copies.ts` schedules a private copy about two seconds after the last edit and at most ten seconds apart while typing. The Rust writer in `ext/toolkit-native/src/recovery.rs` receives changed Blocks. Each app locks its own copies. A later launch can claim those of an app that has gone.

Use `onPeek` in `recovery/waiting.ts` for fields holding uncommitted text. A copy includes the Prayer, layout, pending text in all editors, Prayer fields, language metadata, Import title, edition name and the open Import draft with corrections and source paths. It omits page pictures, invalid print numbers, Kind rename forms, unsubmitted forms and settings written directly to disk.

Remove copies when work is saved, discarded, deleted or undone to clean. Normal quit, update restart and closing the last window outside macOS leave none. Keep old copies until replacements reach disk. A full disk or missing folder leaves drafts intact and reports the backup failure. Set damaged or newer copies aside with a notice and Show in Finder.

### Restore

`rows.ts` groups copies by Prayer or import. `restore.ts` reads current files and `packages/editor/src/session/restore.ts` makes unsaved drafts. Restore and Discard write no Library files.

- Offer copies only in their Library, including a link to the same folder. Moving the Library hides them until the original path returns. A switch during restore merges nothing elsewhere. A rename in the app follows the Prayer. Outside rename, move or deletion leaves a missing file. A replacement at the old name is a changed file.
- Show newer work first and leave rows saved or edited since unchecked. Existing edits sit one Undo below restored work. Restore copies oldest first, one step per copy with text and layout together. Redo restores each step. Multiple crashes still give one row without a false conflict from an older copy.
- Close keeps the offer in the Library menu and postpones format update. Confirmed Discard removes the row and its copies. The dialog yields to quit and close. Agent and update questions wait.
- Same file or missing file gives unsaved work. Keep current text for layout-only recovery, unless the Prayer is gone, when the copy supplies text too. A pending file name returns. Save checks collisions before moving it.
- A changed file, including an agent save during reading, asks before overwriting. Use the file takes both changed parts together, reversible in one step. Damaged Prayer text follows the conflict choices above. A failed read leaves the copy. A damaged or newer layout stays separate in a waiting copy for each version, even if text was restored. Never rewrite the originals.
- An Import draft waits if another is open. Keep the recovered words even if the source is missing or unreadable. Name missing files. Show a changed file as it is now with the draft’s original boxes.

### Checks

Run `sh tests/recovery.sh` in `native/app` for the restore matrix, multiple copies and real process kills. `PRAYER_TOOLKIT_DATA` moves the data folder for tests. Debug builds can stop the writer after a chosen number of writes with `PRAYER_TOOLKIT_WRITES`. See also `packages/editor/tests/{choices,conflictCells,outside,pagesHistory}.test.ts` and the [Import and Assistant rules](import-and-assistant.md).
