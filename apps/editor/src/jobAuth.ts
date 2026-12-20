import { currentSession } from "./supabase";

export async function jobAuth() {
  const token = (await currentSession())?.access_token;
  if (!token) throw new Error("Sign in to use this service.");
  return { authorization: "Bearer " + token };
}

export async function uploadHeaders(metadata: object) {
  return {
    ...await jobAuth(),
    "content-type": "application/octet-stream",
    "x-job-metadata": encodeURIComponent(JSON.stringify(metadata)),
  };
}
