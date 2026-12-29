/**
 * Putting the native app on this computer. In every case the old app stays
 * whole until the new one is in place; macOS replaces it (and restores it when
 * anything fails), Windows and Linux install beside it.
 */
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Why the running app cannot be replaced; null when it can. */
export function macInstallProblem(appBundle: string): string | null {
  const move = "Move the app into the Applications folder, start it there and try again.";
  if (!appBundle.endsWith(".app") || appBundle.includes("/AppTranslocation/")) return move;
  try {
    accessSync(dirname(appBundle), constants.W_OK);
    accessSync(appBundle, constants.W_OK);
  } catch {
    return `The app's folder cannot be changed. ${move}`;
  }
  return null;
}

/**
 * Args: pid of the old app, the unpacked new app, the old app, a log, the file
 * that says why it failed, the command that opens an app.
 */
export function macInstallScript(): string {
  return `#!/bin/bash
set -u
pid=$1 new=$2 old=$3 log=$4 failed=$5 open=$6
exec >>"$log" 2>&1
echo "move start $(date) pid=$pid"
wait_s=\${MOVE_WAIT:-60}
settle=\${MOVE_SETTLE:-5}

for ((i = 0; i < wait_s * 4; i++)); do
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.25
done
if kill -0 "$pid" 2>/dev/null; then
  echo "The old app did not quit." | tee "$failed"
  exit 1
fi

# The real path: what a running app's path is compared with.
parent=$(cd "$(dirname "$old")" && pwd -P) || exit 1
name=$(basename "$old")
old="$parent/$name"
stage="$parent/.$name.new"
aside="$parent/\${name%.app} (old).app"
[ -e "$aside" ] && aside="$parent/\${name%.app} (old $$).app"

give_up() {
  echo "$1" | tee "$failed"
  rm -rf "$stage"
  "$open" "$old"
  exit 1
}
restore() {
  if [ -e "$old" ]; then mv "$old" "$stage" || give_up "$1 The old app is at: $aside"; fi
  mv "$aside" "$old" || { echo "$1 The old app is at: $aside" | tee "$failed"; exit 1; }
  give_up "$1"
}
running() { ps -axo comm= | grep -qF "$old/Contents/MacOS/"; }

# Onto the same disk first, with the old app still in place.
rm -rf "$stage"
ditto "$new" "$stage" || give_up "The new app could not be copied."
mv "$old" "$aside" || give_up "The old app could not be moved."
mv "$stage" "$old" || restore "The new app could not be put in place."

"$open" "$old" || restore "The new app did not open."
for ((i = 0; i < wait_s * 4; i++)); do
  running && break
  sleep 0.25
done
sleep "$settle"
running || restore "The new app did not start."

mv "$aside" "$HOME/.Trash/\${name%.app} (old $(date +%Y-%m-%d\\ %H.%M.%S)).app" || echo "old app kept at $aside"
rm -rf "$new"
echo "move done $(date)"
`;
}

/** Runs the native installer and gives the installed program. */
export async function installWindows(
  setup: string,
  dir: string,
  run: (file: string, args: string[]) => Promise<number | null>,
): Promise<string> {
  const code = await run(setup, ["/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/DIR=${dir}`]);
  if (code !== 0) throw new Error(`The installer stopped (code ${code}).`);
  const exe = join(dir, "Orthodox Prayer Toolkit.exe");
  if (!existsSync(exe)) throw new Error("The installer did not install the app.");
  return exe;
}

/**
 * Moves an unpacked package (`staging/<folder>/`) to `target` and lists it in
 * the desktop's menu. Gives the program.
 */
export function installLinux(options: {
  staging: string;
  target: string;
  applications: string;
  id: string;
  missingLibraries: (program: string) => string[];
}): string {
  const { staging, target, applications, id } = options;
  const [folder] = readdirSync(staging);
  if (!folder) throw new Error("The download holds no app.");
  const root = join(staging, folder);
  const entry = readFileSync(join(root, `${id}.desktop`), "utf8");
  // Exec=<name> [%F], the name quoted when it has spaces.
  const name = /^Exec=(?:"([^"]+)"|(\S+))/m.exec(entry)?.slice(1).find(Boolean)?.split("/").pop();
  if (!name || !existsSync(join(root, name))) throw new Error("The download holds no app.");
  const missing = options.missingLibraries(join(root, name));
  if (missing.length > 0) throw new Error(`This system is missing: ${missing.join(", ")}`);

  const aside = `${target}.old`;
  rmSync(aside, { recursive: true, force: true });
  mkdirSync(dirname(target), { recursive: true });
  if (existsSync(target)) renameSync(target, aside);
  try {
    renameSync(root, target);
  } catch (error) {
    if (existsSync(aside)) renameSync(aside, target);
    throw error;
  }
  rmSync(aside, { recursive: true, force: true });

  const program = join(target, name);
  mkdirSync(applications, { recursive: true });
  writeFileSync(
    join(applications, `${id}.desktop`),
    entry.replace(/^Exec=(?:"[^"]+"|\S+)/m, () => `Exec="${program}"`).replace(/^Icon=.*$/m, () => `Icon=${join(target, `${id}.png`)}`),
  );
  return program;
}
