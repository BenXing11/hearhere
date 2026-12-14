/**
 * The languages HearHere can explain a word in. One shared source:
 * the client picker and the server validator both import this, so the
 * two can never drift apart.
 */
export const languages = [
  { id: 'simple', label: 'Simple English', speechLang: 'en' },
  { id: 'tamil', label: 'Tamil', speechLang: 'ta' },
  { id: 'hindi', label: 'Hindi', speechLang: 'hi' },
  { id: 'spanish', label: 'Spanish', speechLang: 'es' },
];

export const languageIds = languages.map((l) => l.id);
