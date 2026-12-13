export interface Env {
  DB: D1Database;
  PHOTOS_BUCKET: R2Bucket;
  FAMILY_PASSCODE?: string;
  APP_ORIGIN?: string;
  GOOGLE_PLACES_API_KEY?: string;
}
