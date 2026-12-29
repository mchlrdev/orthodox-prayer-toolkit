/**
 * Import and Assistant with the real model: a long sorting, Stop, Save and an
 * edit meanwhile, doubtful pairs, five instructions. It measures and writes to
 * target/real-model/result.jsonl; it asserts only what the app owes, never what
 * the model answers. Run it with `sh tests/real-model.sh <model.gguf>`.
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import { APP, cells, copyLibrary, fill, frames, pressCell, still } from "./helpers";

/** "real-model", or "real-model:13" for the first and third case alone. */
const [input, only] = (process.env.PRAYER_TOOLKIT_REAL_INPUT ?? "").split(":");
const run = (n: number) => (input === "real-model" && (!only || only.includes(`${n}`)) ? test : test.skip);
const T = `${APP}/target/real-model`;
const MIN = 60_000;

/** Text, Kind and speaker of each paragraph, all made up for this test. */
const PRAYER: [string, "heading" | "verse" | "annotation", string?][] = [
  ["Gebete am Abend vor der Ruhe", "heading"],
  ["Dieser Teil wird nach dem Abendessen gelesen, wenn das Haus still geworden ist.", "annotation"],
  ["Priester: Gesegnet sei der Herr, unser Gott, allezeit, jetzt und immerdar und in alle Ewigkeit.", "verse", "priest"],
  ["Chor: Amen.", "verse", "choir"],
  ["Leser: Kommt, lasst uns anbeten und niederfallen vor unserem Herrn.", "verse", "reader"],
  ["Gebet um eine ruhige Nacht", "heading"],
  ["Gnädiger Herr, Du hast den Tag gegeben und die Nacht zur Ruhe bestimmt. Nimm den Dank Deines müden Knechtes an.", "verse"],
  ["Diakon: Lasset uns in Frieden zum Herrn beten.", "verse", "deacon"],
  ["Volk: Herr, erbarme Dich.", "verse", "people"],
  ["Diakon: Für alle, die diese Nacht wachen, reisen oder krank liegen, lasset uns zum Herrn beten.", "verse", "deacon"],
  ["Volk: Herr, gib Ruhe den Müden.", "verse", "people"],
  ["Hier hält man kurz inne und nennt still die Namen derer, für die man beten möchte.", "annotation"],
  ["Vorsteher: Der Friede des Herrn sei mit euch allen.", "verse", "priest"],
  ["Die Gläubigen: Und mit deinem Geiste.", "verse", "people"],
  ["Troparion im sechsten Ton", "heading"],
  ["Unsichtbares Licht, leuchte in unsere Herzen, damit die Finsternis uns nicht erschrecke und der Schlaf uns erquicke.", "verse"],
  ["Ehre sei dem Vater und dem Sohne und dem Heiligen Geiste.", "verse"],
  ["Jetzt und immerdar und in alle Ewigkeit. Amen.", "verse"],
  ["Dann dreimal:", "annotation"],
  ["Herr, erbarme Dich. Herr, erbarme Dich. Herr, erbarme Dich.", "verse"],
  ["Für die Abwesenden", "heading"],
  ["Gedenke, Herr, unserer Freunde, die fern von uns sind, und halte Deine Hand über ihren Wegen.", "verse"],
  ["Vorsänger: Behüte uns, Herr, wie den Augapfel.", "verse", "choir|reader"],
  ["Chor: Unter dem Schatten Deiner Flügel birg uns.", "verse", "choir"],
  ["Die Kerze vor der Ikone wird nun kleiner gestellt, aber nicht gelöscht.", "annotation"],
  ["Vorsteher: Lasst uns das Haupt vor dem Herrn neigen.", "verse", "priest"],
  ["Die Gläubigen: Vor Dir, o Herr.", "verse", "people"],
  ["Priester: Herr, unser Gott, segne dieses Haus und alle, die darin schlafen, und sende ihnen Deinen Engel als Wächter.", "verse", "priest"],
  ["Alle: So sei es.", "verse", "all"],
  ["Schlussgebet", "heading"],
  ["In Deine Hände, Herr Jesus Christus, befehle ich meinen Geist. Segne mich, erbarme Dich meiner und schenke mir das Leben.", "verse"],
  ["Bitte nicht husten, während diese Seite gedruckt wird.", "annotation"],
  ["Allerheiligste Gottesgebärerin, nimm unsere Bitte an und trage sie vor Deinen Sohn.", "verse"],
  ["Die Entlassung", "heading"],
  ["Der Priester wendet sich zum Volk und spricht:", "annotation"],
  ["Priester: Christus, unser wahrer Gott, erbarme sich unser und rette uns als der Gütige und Menschenliebende.", "verse", "priest"],
  ["Volk: Wir danken Dir.", "verse", "people"],
  ["Danach verneigen sich alle und gehen schweigend zur Ruhe.", "annotation"],
  ["Vorsänger: Bewahre, o Gott, diese Nacht in Frieden.", "verse", "choir|reader"],
  ["Ein Wort zum Mitnehmen", "heading"],
];

/** German and Greek of one formula each. */
const LITANY: [string, string][] = [
  ["Die große Ektenie", "Ἡ Μεγάλη Συναπτή"],
  ["In Frieden lasset uns zum Herrn beten.", "Ἐν εἰρήνῃ τοῦ Κυρίου δεηθῶμεν."],
  ["Herr, erbarme Dich.", "Κύριε, ἐλέησον."],
  ["Um den Frieden der ganzen Welt lasset uns zum Herrn beten.", "Ὑπὲρ τῆς εἰρήνης τοῦ σύμπαντος κόσμου τοῦ Κυρίου δεηθῶμεν."],
  ["Gewähre, o Herr.", "Παράσχου, Κύριε."],
  ["Dir, o Herr.", "Σοί, Κύριε."],
  ["Amen.", "Ἀμήν."],
  ["Ehre sei dem Vater und dem Sohne und dem Heiligen Geiste.", "Δόξα Πατρὶ καὶ Υἱῷ καὶ Ἁγίῳ Πνεύματι."],
  ["Jetzt und immerdar und in alle Ewigkeit.", "Καὶ νῦν καὶ ἀεὶ καὶ εἰς τοὺς αἰῶνας τῶν αἰώνων."],
  ["Weisheit! Aufrecht!", "Σοφία. Ὀρθοί."],
  ["Lasset uns aufmerken.", "Πρόσχωμεν."],
  ["Friede sei mit euch allen.", "Εἰρήνη πᾶσι."],
  ["Und mit deinem Geiste.", "Καὶ τῷ πνεύματί σου."],
  ["Lasset uns die Häupter vor dem Herrn neigen.", "Τὰς κεφαλὰς ἡμῶν τῷ Κυρίῳ κλίνωμεν."],
  ["Heiliger Gott, heiliger Starker, heiliger Unsterblicher, erbarme Dich unser.", "Ἅγιος ὁ Θεός, Ἅγιος Ἰσχυρός, Ἅγιος Ἀθάνατος, ἐλέησον ἡμᾶς."],
  ["Lasset uns in Frieden hinausziehen.", "Ἐν εἰρήνῃ προέλθωμεν."],
];

/** German and English of one passage each. */
const PASSAGES: [string, string][] = [
  ["Gebet am Morgen", "Prayer in the Morning"],
  ["Wir stehen auf und danken Dir, Herr, für die Ruhe der Nacht.", "We rise and thank You, Lord, for the rest of the night."],
  ["Öffne unsere Augen, damit wir das Licht sehen.", "Open our eyes, that we may see the light."],
  ["Bewahre unsere Lippen vor bösen Worten.", "Keep our lips from evil words."],
  ["Gib unseren Händen Arbeit, die anderen nützt.", "Give our hands work that is of use to others."],
  ["Gedenke der Kranken und stärke sie.", "Remember the sick and give them strength."],
  ["Führe die Reisenden sicher nach Hause.", "Lead the travellers safely home."],
  ["Segne die Kinder, die heute lernen.", "Bless the children who are learning today."],
  ["Tröste alle, die um einen Menschen trauern.", "Comfort all who mourn for someone."],
  ["Schenke den Streitenden ein versöhnliches Herz.", "Grant a forgiving heart to those who quarrel."],
  ["Lass die Hungrigen satt werden.", "Let the hungry be filled."],
  ["Behüte die Schiffe auf dem Meer.", "Watch over the ships at sea."],
  ["Gib den Bauern Regen zur rechten Zeit.", "Give the farmers rain in due season."],
  ["Erleuchte die Lehrer und die Ärzte.", "Enlighten the teachers and the physicians."],
  ["Nimm die Entschlafenen in Deinen Frieden auf.", "Receive the departed into Your peace."],
  ["Hilf uns, geduldig zu sein.", "Help us to be patient."],
  ["Mach unser Haus zu einem Ort der Gastfreundschaft.", "Make our house a place of welcome."],
  ["Vergib uns, was wir gestern versäumt haben.", "Forgive us what we left undone yesterday."],
  ["Lehre uns, mit wenigem zufrieden zu sein.", "Teach us to be content with little."],
  ["Stärke die Alten in ihrer Schwachheit.", "Strengthen the old in their weakness."],
  ["Gib den Gefangenen Hoffnung.", "Give hope to the prisoners."],
  ["Lass keinen heute ohne ein gutes Wort bleiben.", "Let no one go without a kind word today."],
  ["Denn Du bist gut und liebst die Menschen.", "For You are good and love mankind."],
  ["Amen, so geschehe es.", "Amen, so be it."],
];
/** English lines by passage number: one too many near the top, number 17 missing further down. */
const ENGLISH = [1, 0, ...PASSAGES.map((_, i) => i + 2).filter((n) => n <= PASSAGES.length && n !== 17)];
const english = (n: number) => (n ? PASSAGES[n - 1]![1] : "Printed for the use of the parish only.");

const results: object[] = [];
async function note(point: string, data: object): Promise<void> {
  results.push({ point, ...data });
  await writeFile(`${T}/result.jsonl`, results.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

interface Logged {
  t: number;
  pid: number;
  way: "start" | "in" | "out" | "exit" | "refused";
  line: any;
}
async function relay(): Promise<Logged[]> {
  const text = await readFile(`${T}/relay.log`, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((l) => l.endsWith("}"))
    .map((l) => JSON.parse(l));
}
const jobs = (log: Logged[]) => log.filter((l) => l.way === "in" && (l.line.type === "decide" || l.line.type === "generate"));
const answered = (log: Logged[]) =>
  new Set(log.filter((l) => l.way === "out" && (l.line.type === "done" || l.line.type === "error")).map((l) => `${l.pid}:${l.line.job}`));
async function pending(): Promise<number> {
  const log = await relay();
  const done = answered(log);
  return jobs(log).filter((j) => !done.has(`${j.pid}:${j.line.job}`)).length;
}
const items = async () => (await relay()).filter((l) => l.way === "out" && l.line.type === "item");
const loadedSince = async (t: number) =>
  (await relay()).find((l) => l.t >= t && l.way === "out" && l.line.type === "device" && l.line.device?.loaded);
const now = () => Date.now() / 1000;
const secs = (from: number, to = now()) => Math.round((to - from) * 100) / 100;

/** The guard samples the running model every 2 s: no sample for 7 s, no model. */
async function gone(app: App): Promise<number> {
  for (let i = 0; i < 260; i++) {
    const last = (await readFile(`${T}/memory.log`, "utf8").catch(() => "")).trim().split("\n").pop() ?? "";
    const t = Number(last.split(" ")[0]);
    if (!t || now() - t > 7) return t || now();
    await app.wait(1000);
  }
  throw new Error("the model process did not end");
}

/** No sorting and no job open for 4 s: a follow-up job starts within that. */
async function sorted(app: App): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 1800 && quiet < 8; i++) {
    await app.wait(500);
    quiet = !app.shows("id:stop-sorting") && !app.shows("id:checking-pairs") && (await pending()) === 0 ? quiet + 1 : 0;
  }
  expect(quiet).toBeGreaterThan(7);
}

const shown = (app: App, id: string): string => app.texts(id).join(" ");

async function until(app: App, check: () => boolean | Promise<boolean>, ms = 8 * MIN): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("waited too long");
    await app.wait(100);
  }
}

async function pasteImport(app: App, text: string): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
  await app.type("id:import-text", text);
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 30_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 30_000 });
}

async function openSave(app: App): Promise<void> {
  await app.press("id:save-to-library");
  await app.waitFor("id:save-title", { timeout: 20_000 });
}

const germanText = PRAYER.map((p) => p[0]).join("\n\n");

/** Kind and speaker of every paragraph in a saved file, against PRAYER. */
function scored(prayer: { structure: any[] }) {
  const wrongKind: string[] = [];
  const wrongSpeaker: string[] = [];
  let missing = 0;
  PRAYER.forEach(([text, kind, speaker], i) => {
    const body = speaker ? text.slice(text.indexOf(": ") + 2) : text;
    const block = prayer.structure.find((b) => JSON.stringify(b.translations).includes(JSON.stringify(body).slice(1, -1)));
    if (!block) return void missing++;
    if (block.kind !== kind) wrongKind.push(`${i + 1} ${kind} -> ${block.kind}`);
    if (speaker ? !speaker.split("|").includes(block.speaker) : block.speaker !== undefined)
      wrongSpeaker.push(`${i + 1} ${speaker ?? "none"} -> ${block.speaker ?? "none"}`);
  });
  return { blocks: prayer.structure.length, missing, wrongKind, wrongSpeaker };
}

/** A throwaway Library, opened without stand-ins: the text surface takes keys only on a real target. */
async function openExamples(): Promise<{ app: App; dir: string }> {
  const dir = await copyLibrary();
  const app = await open("../App.tsx", {
    width: 1280,
    height: 840,
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  const name = `text:${dir.split("/").at(-1)}`;
  await app.waitFor(name, { timeout: 15_000 });
  await app.press(name);
  await app.waitFor("text:Select a prayer.", { timeout: 15_000 });
  return { app, dir };
}

describe("with the real model", () => {
  run(1)("sorts forty paragraphs, then takes five instructions", async () => {
    const { app, dir } = await openExamples();
    await pasteImport(app, germanText);
    const t0 = now();
    await app.waitFor("id:stop-sorting", { timeout: 60_000 });
    await until(app, async () => !!(await loadedSince(t0)), 6 * MIN);
    const loaded = (await loadedSince(t0))!;
    await sorted(app);
    const log = await relay();
    const first = jobs(log)[0]!;
    const answers = (await items()).map((l) => l.t);
    await note("1 sorting", {
      loadSeconds: secs(first.t, loaded.t),
      device: loaded.line.device,
      sortSeconds: secs(first.t, answers[answers.length - 1]!),
      fromDraftShown: secs(t0, answers[answers.length - 1]!),
      items: answers.length,
      secondsPerItemAfterLoad: Math.round((secs(loaded.t, answers[answers.length - 1]!) / answers.length) * 100) / 100,
      questions: jobs(log).map((j) => `${j.line.prompt?.letters?.join("")}:${j.line.prompt?.count}`),
      toCheck: app.shows("id:to-check") ? shown(app, "id:to-check") : "",
    });

    await openSave(app);
    await fill(app, "id:save-title", "Abendgebete");
    await app.press("id:save-details");
    await fill(app, "id:save-source", "Made up for a test");
    await fill(app, "id:save-license", "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 30_000 });
    const file = `${dir}/abendgebete.json`;
    await note("1 scored", scored(JSON.parse(await readFile(file, "utf8"))));

    // The instructions work on an Import draft: the same text once more.
    await pasteImport(app, germanText);
    await app.waitFor("id:stop-sorting", { timeout: 60_000 });
    await sorted(app);

    await app.press("id:mode:assistant");
    for (const instruction of [
      "Ersetze „müden“ durch „erschöpften“.",
      "Lass den Absatz „Hier hält man kurz inne“ weg.",
      "Mach den Absatz „Die Kerze vor der Ikone“ zur Überschrift.",
      "Wie viele Absätze spricht der Diakon?",
      "Übersetze das ganze Gebet ins Französische.",
    ]) {
      const before = shown(app, "id:chat-thread");
      const from = now();
      await app.type("id:instruction", instruction);
      await app.press("id:send");
      let last = "";
      let changed = from;
      let asked = "";
      for (let i = 0; i < 1200; i++) {
        await app.wait(400);
        if (app.shows("id:confirm-ok")) {
          asked = shown(app, "id:confirm-card");
          await app.press("id:confirm-ok");
        }
        const text = shown(app, "id:chat-thread");
        if (text !== last) [last, changed] = [text, now()];
        const answer = app.shows("id:chat-answer") || app.shows("id:change-card");
        if (answer && text !== before && now() - changed > 6 && (await pending()) === 0) break;
      }
      await note("4 instruction", {
        instruction,
        seconds: secs(from, changed),
        asked,
        answer: last.startsWith(before) ? last.slice(before.length) : last,
        modelJobs: jobs(await relay()).filter((j) => j.t >= from).length,
      });
    }
    await app.press("id:mode:library");
    await openSave(app);
    await fill(app, "id:save-title", "Zweite");
    await app.press("id:save-details");
    await fill(app, "id:save-source", "Made up for a test");
    await fill(app, "id:save-license", "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 30_000 });
    const after = JSON.parse(await readFile(`${dir}/zweite.json`, "utf8"));
    const of = (word: string) => after.structure.find((b: any) => JSON.stringify(b.translations).includes(word));
    await note("4 file", {
      replaced: !!of("erschöpften") && !of("müden"),
      leftOut: !of("kurz inne"),
      candleKind: of("Die Kerze")?.kind,
      blocks: after.structure.length,
    });

    // The same kind of change asked of the saved, open Prayer, where the chat cannot make it.
    await app.press("id:mode:assistant");
    const before = shown(app, "id:chat-thread");
    const from = now();
    await app.type("id:instruction", "Ersetze „erschöpften“ durch „müden“.");
    await app.press("id:send");
    await until(app, async () => shown(app, "id:chat-thread") !== before && !app.shows("id:stop-sorting"));
    await app.wait(8000);
    await until(app, async () => (await pending()) === 0);
    const text = shown(app, "id:chat-thread");
    await note("4 open Prayer", {
      answer: text.startsWith(before) ? text.slice(before.length) : text,
      modelJobs: jobs(await relay()).filter((j) => j.t >= from).length,
      saveEnabled: app.enabled("id:save"),
    });
  }, 30 * MIN);

  run(2)("Stop while loading and while sorting, Save meanwhile, an edit meanwhile", async () => {
    const { app } = await openExamples();
    const ended = now();
    await note("5 app closed", { modelGoneAfter: secs(ended, Math.max(ended, await gone(app))) });
    await pasteImport(app, germanText);
    const t0 = now();
    await app.waitFor("id:stop-sorting", { timeout: 60_000 });
    await until(app, async () => jobs(await relay()).some((j) => j.t >= t0), 60_000);
    const loadedBefore = !!(await loadedSince(t0));
    let pressed = now();
    await app.press("id:stop-sorting");
    await until(app, () => !app.shows("id:stop-sorting"));
    await note("2 stop while loading", {
      loadedBeforePress: loadedBefore,
      freeAfter: secs(pressed),
      stillLoadingThen: !(await loadedSince(t0)),
      continueShown: app.shows("id:continue-sorting"),
      saveEnabled: app.enabled("id:save-to-library"),
    });
    expect(app.shows("id:continue-sorting")).toBe(true);

    let before = (await items()).length;
    pressed = now();
    await app.press("id:continue-sorting");
    await until(app, async () => (await items()).length > before);
    await note("2 continue after that", { firstAnswerAfter: secs(pressed), loadedAt: secs(t0, (await loadedSince(t0))!.t) });
    await until(app, async () => (await items()).length >= before + 5 || !app.shows("id:stop-sorting"));

    // Save, opened and cancelled, while it sorts.
    await openSave(app);
    await app.wait(1500);
    const atOpen = (await items()).length;
    await app.wait(6000);
    const duringSave = (await items()).length - atOpen;
    const dialog = shown(app, "id:save-unchecked");
    await app.press("text:Cancel");
    pressed = now();
    before = (await items()).length;
    await until(app, async () => (await items()).length > before);
    await note("2 save and cancel", { answersWhileOpen: duringSave, dialog, goesOnAfter: secs(pressed), stopShown: app.shows("id:stop-sorting") });

    // Stop in the middle, unless it is through already.
    if (app.shows("id:stop-sorting")) {
    pressed = now();
    await app.press("id:stop-sorting");
    await until(app, () => !app.shows("id:stop-sorting"));
    const free = secs(pressed);
    before = (await items()).length;
    await app.wait(4000);
    await note("2 stop while sorting", { freeAfter: free, answersAfterwards: (await items()).length - before, openJobs: await pending() });
    if (app.shows("id:continue-sorting")) await app.press("id:continue-sorting");
    }

    await sorted(app);
  }, 30 * MIN);

  run(4)("an ordinary edit while it sorts, and the process ends on its own", async () => {
    const { app } = await openExamples();
    await gone(app);
    await pasteImport(app, germanText);
    const t0 = now();
    await until(app, async () => (await items()).some((l) => l.t >= t0));

    // One ordinary edit while the model works: split a paragraph.
    // Enter in a paragraph makes a Block. Sorting changes heights and leaves
    // Blocks out meanwhile, so it is the new Block that is watched. The harness
    // scrolls the tall text before it presses: once, then aim at what is in sight.
    const split = async () => {
      await pressCell(app, cells(app)[1]!.id, 60, 10);
      await still(app);
      const cell = cells(app).filter((c) => c.y > 150 && c.y < 600)[2]!;
      await pressCell(app, cell.id, 60, 10);
      const had = new Set(cells(app).map((c) => c.id));
      const made = () => cells(app).filter((c) => !had.has(c.id)).length;
      const from = Date.now();
      await app.keyboard.press("enter");
      await until(app, () => made() > 0, 30_000);
      const ms = Date.now() - from;
      await app.keyboard.press("mod+z");
      await until(app, () => made() === 0, 30_000);
      return ms;
    };
    const busy = await split();
    const working = (await pending()) > 0;
    await sorted(app);
    const idle = await split();
    await note("5 edit", { msWhileSorting: busy, sortingThen: working, msIdle: idle });

    // Left alone with the app open, the process ends by itself.
    await sorted(app);
    const log = await relay();
    const lastDone = log.filter((l) => l.way === "out").pop()!.t;
    await note("5 idle", { modelEndedSecondsAfterLastAnswer: secs(lastDone, await gone(app)) });
  }, 30 * MIN);

  run(3)("finds the doubtful pairs of a shifted translation", async () => {
    const { app, dir } = await openExamples();
    await gone(app);
    await pasteImport(app, PASSAGES.map((p) => p[0]).join("\n\n"));
    await app.waitFor("id:stop-sorting", { timeout: 60_000 });
    await sorted(app);
    await app.press("id:add-language");
    await app.type("id:import-text", ENGLISH.map(english).join("\n\n"));
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 30_000 });
    let from = now();
    // The language is detected from the text.
    await app.press("id:import-submit");
    await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 30_000 });
    await sorted(app);

    const pairJobs = async (since: number) => {
      const log = await relay();
      return jobs(log)
        .filter((j) => j.t >= since && j.line.prompt?.user.includes(" || "))
        .map((j) => ({
          t: j.t,
          done: log.find((l) => l.pid === j.pid && l.way === "out" && l.line.type === "done" && l.line.job === j.line.job)?.t ?? j.t,
          user: j.line.prompt.user as string,
          first: j.line.prompt.first as number,
          answers: log
            .filter((l) => l.pid === j.pid && l.way === "out" && l.line.type === "item" && l.line.job === j.line.job)
            .map((l) => l.line),
        }));
    };
    /**
     * The paragraph marked "Check pair" (0: none): the chip stands under its
     * text. Far down the list it is drawn only after "Next to check" went there.
     */
    const mark = async (): Promise<number> => {
      for (let i = 0; i < 40; i++) {
        await still(app);
        const chip = frames(app).find((f) => f.id === "check-pair");
        const above = chip && cells(app).filter((c) => c.y <= chip.y).pop();
        if (above) return Number(/cell:b(\d+):/.exec(above.id)?.[1] ?? -1);
        if (!app.shows("id:to-check")) return 0;
        await app.press("id:to-check");
      }
      return 0;
    };
    /** Right are all pairs before the first fault; a mark there is a wrong one, and a person says so. */
    const marked = async (when: string, fault: number) => {
      const seen: number[] = [await mark()];
      while (seen[seen.length - 1]! > 0 && seen[seen.length - 1]! < fault && seen.length < 30) {
        await app.press("id:confirm-pair >> nth=0");
        await sorted(app);
        seen.push(await mark());
      }
      await note("3 marks", { when, fault, seen });
    };
    await note("3 pairs as imported", { seconds: secs(from), jobs: await pairJobs(from) });
    await marked("imported", 2);

    /** As the menus and labels shorten a line. */
    const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
    const inOrder = async (german: number, had: string, choose: () => Promise<void>) => {
      await app.press("text:Pair in order from here on");
      await app.wait(500);
      from = now();
      await choose();
      await app.wait(1000);
      await sorted(app);
      await note("3 paired in order", { german, had, seconds: secs(from), jobs: await pairJobs(from) });
      await marked(`paired in order at ${german}`, german === 2 ? 17 : 25);
    };

    // The first fault: the second German paragraph has the line too many beside it.
    await app.press(`role:button[Source ${PASSAGES.length + 2}: ${cut(english(0), 60)}]`);
    const had = shown(app, "id:paired-with");
    await app.press("id:paired-with");
    await app.wait(300);
    await inOrder(2, had, async () => {
      const line = `text:${PASSAGES.length + 3}: ${cut(english(2), 28)}`;
      // The list of the lines to take alone may hold it too: the one under "in order" comes last.
      await app.press(app.shows(`${line} >> nth=1`) ? `${line} >> nth=1` : line);
    });
    // The second, from the marked paragraph itself: it has no line of its own.
    if (app.shows("id:check-pair")) {
      await app.press("id:check-pair >> nth=0");
      await app.wait(300);
      await inOrder(17, "the marked pair", () => app.press("text:No English"));
    }

    await openSave(app);
    await fill(app, "id:save-title", "Morgen");
    await fill(app, "id:save-title:v2", "Morning");
    await app.press("id:save-details");
    for (const id of ["id:save-source", "id:save-source:v2"]) await fill(app, id, "Made up for a test");
    for (const id of ["id:save-license", "id:save-license:v2"]) await fill(app, id, "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 30_000 });
    const prayer = JSON.parse(await readFile(`${dir}/morgen.json`, "utf8"));
    const wrong = PASSAGES.filter(([de, en], i) => {
      const block = prayer.structure.find((b: any) => b.translations.some((t: any) => JSON.stringify(t).includes(de)));
      const other = block?.translations.length === 2 ? JSON.stringify(block.translations[1]) : "";
      return i + 1 === 17 ? other !== "" : !other.includes(en);
    }).map((p) => p[0]);
    await note("3 saved", { wrongPairsInFile: wrong });

    // Another kind of text: short formulas and rubrics, German and Greek, with
    // one line too many after the ninth. For how far apart right and wrong are.
    await pasteImport(app, LITANY.map((l) => l[0]).join("\n\n"));
    await app.waitFor("id:stop-sorting", { timeout: 60_000 });
    await sorted(app);
    await app.press("id:add-language");
    const greek = [...LITANY.slice(0, 9).map((l) => l[1]), "Στῶμεν καλῶς.", ...LITANY.slice(9, -1).map((l) => l[1])];
    await app.type("id:import-text", greek.join("\n\n"));
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 30_000 });
    from = now();
    await app.press("id:import-submit");
    await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 30_000 });
    await sorted(app);
    await note("3 other text", { rightBefore: 9, jobs: await pairJobs(from) });
    expect(wrong).toEqual([]);
  }, 30 * MIN);
});
