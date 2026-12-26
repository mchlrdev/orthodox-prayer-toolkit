/** A file error as a sentence, without the system's words and numbers. */
export function plainError(err: unknown, denied = "This Library cannot be written to."): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/permission denied|access is denied|EACCES|EPERM|EROFS|read-only file system|write protected|os error (1|13|30)\b/i.test(message)) return denied;
  if (/ENOSPC|no space left|not enough space|os error 28\b/i.test(message)) return "The disk is full.";
  if (/ENAMETOOLONG|(name|extension) (is )?too long|os error 63\b/i.test(message)) return "The name is too long.";
  if (/ENOENT|no such file|cannot find the (file|path)/i.test(message)) return "The file or folder is not there.";
  // The system's number says nothing to anyone.
  return message.replace(/\.?\s*\(os error \d+\)/g, "");
}
