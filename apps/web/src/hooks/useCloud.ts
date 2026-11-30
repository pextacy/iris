import { useFirebaseStatus, isCloudPossible } from "../firebase/status.ts";
import { useOnline } from "./useOnline.ts";

/** True when a cloud call can be attempted (online + configured + App Check). */
export function useCloudAvailable(): boolean {
  const status = useFirebaseStatus();
  const online = useOnline();
  return online && isCloudPossible(status);
}
