/** One language HearHere can explain a word in. */
export interface ExplainLanguage {
  /** Stable id sent to the server and used in the cache key. */
  id: string;
  /** Label shown in the picker. */
  label: string;
  /** BCP-47 prefix used to find a speech voice. */
  speechLang: string;
}
export declare const languages: ExplainLanguage[];
export declare const languageIds: string[];
