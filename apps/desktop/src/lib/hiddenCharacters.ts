/** Matches a character that a reader cannot see, or that changes the order or place of the text around it. */
export const HIDDEN_CHARACTER = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\u2028\u2029\u2800]/u;

const EVERY_HIDDEN_CHARACTER = new RegExp(HIDDEN_CHARACTER, "gu");

export function stripHiddenCharacters(text: string): string {
  return text.replace(EVERY_HIDDEN_CHARACTER, "");
}
