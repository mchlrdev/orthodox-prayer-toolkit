import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import {
  findMatchesInPrayer,
  matchAfter,
  replaceAllMatchesInPrayer,
  replaceMatchInPrayer,
  summarizeReplaceAll,
  type FindMatch,
} from "../prayerEdit/findReplace";
import type { ActiveVariant } from "../variant";
import { flushPendingEdits } from "../appCommands";
import { getToolkitApi, isBrowserDev } from "../host";
import {
  scrollFindMatchIntoView,
} from "./highlights";
import {
  clampMatchIndex,
  createDefaultFindReplaceState,
  type FindReplaceState,
} from "./state";
import { useDebouncedValue } from "./useDebouncedValue";
import { useFindReplaceHighlights } from "./useFindReplaceHighlights";

type Args = {
  prayer: Prayer;
  prayerPath: string;
  visibleVariants: ActiveVariant[];
  onChange: (prayer: Prayer) => void;
  scrollRootRef: RefObject<HTMLDivElement | null>;
};

function getSelectionTextInWorkspace(): string {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return "";
  const range = sel.getRangeAt(0);
  const root = range.commonAncestorContainer.parentElement?.closest?.(
    ".workspace-body",
  );
  if (!root) return "";
  return sel.toString();
}

export function useFindReplace({
  prayer,
  prayerPath,
  visibleVariants,
  onChange,
  scrollRootRef,
}: Args) {
  const stateByPathRef = useRef(new Map<string, FindReplaceState>());
  const [state, setState] = useState<FindReplaceState>(() => {
    return (
      stateByPathRef.current.get(prayerPath) ??
      createDefaultFindReplaceState()
    );
  });

  /** Search actions asked for: opening, the query and its options, next, previous, Replace. */
  const [asked, setAsked] = useState(0);
  const seek = useCallback(() => setAsked((n) => n + 1), []);
  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const persistState = useCallback(
    (next: FindReplaceState) => {
      stateByPathRef.current.set(prayerPath, next);
      setState(next);
    },
    [prayerPath],
  );

  useEffect(() => {
    const saved =
      stateByPathRef.current.get(prayerPath) ??
      createDefaultFindReplaceState();
    setState(saved);
  }, [prayerPath]);

  const [debouncedQuery] = useDebouncedValue(state.query, 150);

  // Until the typed query is searched, the last hits stay on screen, but nothing may be replaced.
  const ready = state.open && state.query === debouncedQuery;
  const matches = useMemo(
    () =>
      state.open ? findMatchesInPrayer(prayer, visibleVariants, debouncedQuery, {
        matchCase: state.matchCase,
        wholeWord: state.wholeWord,
      }) : [],
    [
      state.open,
      prayer,
      visibleVariants,
      debouncedQuery,
      state.matchCase,
      state.wholeWord,
    ],
  );

  const activeIndex =
    state.from && matches.length > 0
      ? matchAfter(prayer, visibleVariants, matches, { ...state.from, end: state.from.start, lineMode: false }, "")
      : clampMatchIndex(state.currentIndex, matches.length);
  const currentMatch = matches[activeIndex] ?? null;

  /**
   * Goes up once a search action has its hits (the query is waited for): the
   * one thing that brings a hit into view. A change of the text never does.
   */
  const soughtRef = useRef(0);
  if (state.query === debouncedQuery) soughtRef.current = asked;
  const sought = soughtRef.current;

  const shownRef = useRef(sought);
  useEffect(() => {
    if (shownRef.current === sought) return;
    shownRef.current = sought;
    if (!state.open || !currentMatch || !scrollRootRef.current) return;
    scrollFindMatchIntoView(scrollRootRef.current, currentMatch);
  }, [sought, currentMatch, scrollRootRef, state.open]);

  useFindReplaceHighlights({
    scrollRootRef,
    matches,
    currentIndex: activeIndex,
    query: debouncedQuery,
    enabled: state.open,
  });

  const patch = useCallback(
    (partial: Partial<FindReplaceState>) => {
      persistState({ ...state, ...partial });
      if (["query", "matchCase", "wholeWord", "currentIndex"].some((key) => key in partial)) seek();
    },
    [persistState, seek, state],
  );

  const openFind = useCallback(
    (opts?: { expandReplace?: boolean; from?: FindReplaceState["from"] }) => {
      flushPendingEdits();
      const selection = getSelectionTextInWorkspace();
      const saved =
        stateByPathRef.current.get(prayerPath) ??
        createDefaultFindReplaceState();
      const next = {
        ...saved,
        open: true,
        query: selection || saved.query,
        replaceExpanded: opts?.expandReplace ?? saved.replaceExpanded,
        currentIndex: 0,
        from: opts?.from ?? null,
      };
      persistState(next);
      seek();
      requestAnimationFrame(() => findInputRef.current?.focus());
    },
    [persistState, prayerPath, seek],
  );

  const closeFind = useCallback(() => {
    persistState({ ...state, open: false });
  }, [persistState, state]);

  const toggleFind = useCallback(
    (opts?: { from?: FindReplaceState["from"] }) => {
      if (state.open) closeFind();
      else openFind(opts);
    },
    [closeFind, openFind, state.open],
  );

  /** Cmd+F: opens the bar; with it open, goes to its field with the text selected. */
  const findShortcut = useCallback(
    (opts?: { from?: FindReplaceState["from"] }) => {
      if (!state.open) return openFind(opts);
      const input = findInputRef.current as (HTMLInputElement & { setSelection?(start: number, end: number): void }) | null;
      input?.focus();
      if (input?.setSelection) input.setSelection(0, state.query.length);
      else input?.select?.();
    },
    [openFind, state.open, state.query],
  );

  const goNext = useCallback(() => {
    if (matches.length === 0) return;
    persistState({
      ...state,
      from: null,
      currentIndex: clampMatchIndex(activeIndex + 1, matches.length),
    });
    seek();
  }, [activeIndex, matches.length, persistState, seek, state]);

  const goPrev = useCallback(() => {
    if (matches.length === 0) return;
    persistState({
      ...state,
      from: null,
      currentIndex: clampMatchIndex(activeIndex - 1, matches.length),
    });
    seek();
  }, [activeIndex, matches.length, persistState, seek, state]);

  const replaceCurrent = useCallback(() => {
    if (!ready || !currentMatch) return;
    const nextPrayer = replaceMatchInPrayer(
      prayer,
      currentMatch,
      state.replaceWith,
    );
    onChange(nextPrayer);
    const left = findMatchesInPrayer(nextPrayer, visibleVariants, debouncedQuery, { matchCase: state.matchCase, wholeWord: state.wholeWord });
    patch({ from: null, currentIndex: Math.max(matchAfter(nextPrayer, visibleVariants, left, currentMatch, state.replaceWith), 0) });
  }, [currentMatch, debouncedQuery, onChange, patch, prayer, ready, state.matchCase, state.replaceWith, state.wholeWord, visibleVariants]);

  const columns = state.open ? JSON.stringify(visibleVariants) : "";
  // A stale question must not retain an entire Prayer or become valid again after Undo.
  const search = useMemo(() => Symbol(), [prayer, prayerPath, columns, state]);
  const [question, setQuestion] = useState<typeof search | null>(null);
  const replaceAllOpen = ready && question === search && matches.length > 0;
  const latest = useRef<symbol | null>(null);
  latest.current = replaceAllOpen ? question : null;
  const requestReplaceAll = useCallback(() => {
    if (ready && matches.length > 0) setQuestion(search);
  }, [matches.length, ready, search]);

  const confirmReplaceAll = useCallback(() => {
    if (!replaceAllOpen || latest.current !== question) return;
    const nextPrayer = replaceAllMatchesInPrayer(
      prayer,
      matches,
      state.replaceWith,
    );
    onChange(nextPrayer);
    setQuestion(null);
  }, [matches, onChange, prayer, question, replaceAllOpen, state.replaceWith]);

  const replaceAllSummary = useMemo(
    () => summarizeReplaceAll(matches),
    [matches],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const target = event.target;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement;

      if (state.open && event.key === "Escape") {
        event.preventDefault();
        closeFind();
        return;
      }

      if (mod && event.key.toLowerCase() === "f" && !event.shiftKey) {
        event.preventDefault();
        findShortcut();
        return;
      }

      if (mod && event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openFind({ expandReplace: true });
        requestAnimationFrame(() => replaceInputRef.current?.focus());
        return;
      }

      if (!state.open) return;

      if (event.key === "Enter" && inInput) {
        event.preventDefault();
        if (event.shiftKey) goPrev();
        else goNext();
        return;
      }

      if (mod && event.key.toLowerCase() === "g") {
        event.preventDefault();
        if (event.shiftKey) goPrev();
        else goNext();
        return;
      }

      if (event.key === "F3") {
        event.preventDefault();
        if (event.shiftKey) goPrev();
        else goNext();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeFind, findShortcut, goNext, goPrev, openFind, state.open]);

  useEffect(() => {
    if (isBrowserDev()) return;
    const api = getToolkitApi();
    if (!api.onFindRequested) return;
    const unsubFind = api.onFindRequested(() => openFind());
    const unsubNext = api.onFindNextRequested?.(() => {
      if (!state.open) openFind();
      else goNext();
    });
    return () => {
      unsubFind();
      unsubNext?.();
    };
  }, [goNext, openFind, state.open]);

  return {
    state,
    debouncedQuery,
    matches,
    activeIndex,
    currentMatch,
    sought,
    findInputRef,
    replaceInputRef,
    replaceAllOpen,
    replaceAllSummary,
    patch,
    openFind,
    closeFind,
    toggleFind,
    findShortcut,
    goNext,
    goPrev,
    replaceCurrent,
    requestReplaceAll,
    confirmReplaceAll,
    cancelReplaceAll: () => setQuestion(null),
  };
}

export type { FindMatch };
