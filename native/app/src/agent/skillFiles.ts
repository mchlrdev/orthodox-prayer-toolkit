/** "Save skill…": the two skills into a folder the user chooses. */
import { AlertDialog } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { mkdir, stat } from "fs/promises";
import { homedir } from "os";
import { join } from "path";
import { AgentFiles } from "agent-server";
import { Files } from "toolkit-native";
import { toast } from "../ui/Feedback";

const SKILLS = [
  { folder: "orthodox-prayer-toolkit", document: "toolkit-skill" },
  { folder: "encode-prayer", document: "encode-prayer" },
];

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function write(): Promise<void> {
  const usual = join(homedir(), ".claude", "skills");
  const folder = await FileDialog.openFolder({
    title: "Save the skills (Claude Code reads ~/.claude/skills)",
    buttonLabel: "Save here",
    directory: (await isFolder(usual)) ? usual : homedir(),
  });
  if (!folder) return;
  const targets = SKILLS.map((skill) => ({ ...skill, file: join(folder, skill.folder, "SKILL.md") }));
  const there = targets.filter((t) => Files.realPath(t.file) !== null);
  if (there.length > 0) {
    const { action } = await AlertDialog.show({
      title: "Replace the skills?",
      description: there.map((t) => t.file).join("\n"),
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "replace", label: "Replace" },
      ],
    });
    if (action !== "replace") return;
  }
  for (const target of targets) {
    await mkdir(join(folder, target.folder), { recursive: true });
    Files.writeText(target.file, AgentFiles.document(target.document) ?? "");
  }
  toast({ color: "dark", title: "Skills saved", message: folder });
}

export function saveSkills(): void {
  void write().catch((error: unknown) => {
    toast({ color: "accent", title: "Could not save the skills", message: error instanceof Error ? error.message : String(error) });
  });
}
