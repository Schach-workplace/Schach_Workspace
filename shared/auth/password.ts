export const passwordRequirement = 'Use at least 8 characters.';

export function newPasswordProblem(password: string): string {
  let characters = 0;
  let bytes = 0;
  for (const character of password) {
    characters++;
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x7f) bytes++;
    else if (codePoint <= 0x7ff) bytes += 2;
    else if (codePoint <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  if (characters < 8) return passwordRequirement;
  if (bytes > 256) return 'Use at most 256 UTF-8 bytes.';
  return '';
}
