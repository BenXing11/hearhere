/* One printed page per explanation language, all A4 portrait: the same
   passage, so switching the picker switches the page the reader points at.
   Simple English is the bundled English page. */
const DEMO_PAGES: Record<string, string> = {
  simple: '/demo/english.png',
  tamil: '/demo/tamil.png',
  hindi: '/demo/hindi.png',
  spanish: '/demo/spanish.png',
};

export function demoPageImage(language: string): string {
  return DEMO_PAGES[language] ?? DEMO_PAGES.simple;
}
