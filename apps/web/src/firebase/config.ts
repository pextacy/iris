import rawConfig from "@config/firebase.json";
import type { FirebaseOptions } from "firebase/app";

/** Shape of the committed public web config in config/firebase.json. */
export interface IrisFirebaseConfig extends FirebaseOptions {
  recaptchaEnterpriseSiteKey?: string;
}

const PLACEHOLDER = "REPLACE_ME";

export const firebaseConfig = rawConfig as IrisFirebaseConfig;

function isReal(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && !value.includes(PLACEHOLDER);
}

/** True when the owner has replaced the placeholder values needed to talk to Firebase. */
export const isFirebaseConfigured: boolean =
  isReal(firebaseConfig.apiKey) && isReal(firebaseConfig.projectId) && isReal(firebaseConfig.appId);

/** reCAPTCHA Enterprise site key, or null when it is still a placeholder. */
export const recaptchaSiteKey: string | null = isReal(firebaseConfig.recaptchaEnterpriseSiteKey)
  ? firebaseConfig.recaptchaEnterpriseSiteKey
  : null;

/** Options passed to initializeApp (our extra keys removed). */
export function firebaseAppOptions(): FirebaseOptions {
  const { recaptchaEnterpriseSiteKey: _ignored, ...options } = firebaseConfig;
  void _ignored;
  return options;
}
