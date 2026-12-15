import { HttpsError } from "firebase-functions/v2/https";

// Admin SDK can infer the runtime project without populating app.options.projectId.
export function courseProjectId(
  configured: string | undefined,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const id =
    configured?.trim() ||
    environment.GCLOUD_PROJECT?.trim() ||
    environment.GOOGLE_CLOUD_PROJECT?.trim();
  if (!id) throw new HttpsError("failed-precondition", "Firebase project binding is unavailable.");
  return id;
}
